/**
 * Client for the ai-setup backend (`host-helper/aisetup_helper.py` + `host-helper/aisetup_store.py`).
 *
 * ai-setup has no Git repo: its files live in the host's agent-store Postgres database, and the backend runs on the
 * host in its home folder, `~/.local/state/ai-setup/app/`. The home is an Orca folder project, because the host's
 * `files.*` and `terminal.create` RPCs are scoped to workspaces. The app ships both Python files in its bundle and
 * deploys them to `<home>/bin/` with `files.write`. Requests go through a mailbox in the home:
 *   1. the app writes `inbox/<id>.json`;
 *   2. the backend's service (`serve`) picks it up, or, when no service heartbeat is fresh, the app opens a
 *      short-lived host terminal in the home that runs `aisetup_helper.py run <id>` and exits;
 *   3. the app polls `outbox/<id>.json` (and `<id>.log` for live output of long operations).
 */
import helperSource from '../../host-helper/aisetup_helper.py?raw'
import storeSource from '../../host-helper/aisetup_store.py?raw'
import { filesApi, terminalApi } from './index'

/** The backend home, relative to the host user's home folder. */
export const BACKEND_HOME_SUFFIX = '.local/state/ai-setup/app'
export const BACKEND_WORKSPACE_NAME = 'ai-setup'
export const HELPER_REL_PATH = 'bin/aisetup_helper.py'
export const STORE_REL_PATH = 'bin/aisetup_store.py'
export const BUNDLED_HELPER_SOURCE: string = helperSource
export const BUNDLED_STORE_SOURCE: string = storeSource
export const BUNDLED_HELPER_VERSION: string = parseHelperVersion(helperSource) ?? '0.0.0'
const DAEMON_FRESH_MS = 10_000

export interface AiSetupTarget {
  /** Worktree selector the host resolves (`path:<backend home>`). */
  selector: string
  /** Absolute path of the backend home on the host. */
  root: string
}

export class AiSetupHelperError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'AiSetupHelperError'
  }
}

export interface CallOptions {
  /** Overall deadline; installer and test runs take minutes. */
  timeoutMs?: number
  /** Receives the whole live output so far whenever it grows. */
  onLog?: (text: string) => void
  signal?: AbortSignal
}

export function parseHelperVersion(source: string): string | null {
  const match = /^HELPER_VERSION = "([^"]+)"/m.exec(source)
  return match ? match[1] : null
}

/** The backend home for a host user's home folder (`/Users/me` → `/Users/me/.local/state/ai-setup/app`). */
export function backendHomeFor(userHome: string): string {
  return `${userHome.replace(/\/+$/, '')}/${BACKEND_HOME_SUFFIX}`
}

/** A host user's home folder guessed from known paths (`/Users/<name>/…` or `/home/<name>/…`). */
export function guessUserHome(paths: string[]): string | null {
  for (const path of paths) {
    const match = /^(\/Users\/[^/]+|\/home\/[^/]+)(\/|$)/.exec(path)
    if (match && !match[1].endsWith('/Shared')) return match[1]
  }
  return null
}

export function newRequestId(now = Date.now()): string {
  const bytes = new Uint8Array(8)
  globalThis.crypto.getRandomValues(bytes)
  return `${now}-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
}

/** POSIX single-quote a value for the host shell. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/** The command the fallback terminal runs: one request, then the shell exits so the terminal closes. */
export function helperRunCommand(root: string, requestId: string): string {
  if (!/^[A-Za-z0-9-]{8,80}$/.test(requestId)) throw new Error('invalid request id')
  const home = root.replace(/\/+$/, '')
  return `python3 -B ${shellQuote(`${home}/${HELPER_REL_PATH}`)} run ${requestId} --mailbox ${shellQuote(home)}; exit`
}

/** The one-time command that creates the backend home before Orca can add it as a folder project. */
export function makeHomeCommand(root: string): string {
  return `mkdir -p ${shellQuote(`${root.replace(/\/+$/, '')}/bin`)}; exit`
}

/** The one-time database setup the user runs on the host as the agent-store owner. */
export function migrateCommand(root: string): string {
  return `ORCA_UTIL_MIGRATE_USER=<owner role> python3 -B ${shellQuote(`${root.replace(/\/+$/, '')}/${HELPER_REL_PATH}`)} migrate`
}

export function isDaemonFresh(raw: unknown, now = Date.now()): boolean {
  if (!raw || typeof raw !== 'object') return false
  const at = (raw as { at?: unknown }).at
  return typeof at === 'number' && now - at < DAEMON_FRESH_MS
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(new AiSetupHelperError('aborted', 'Cancelled'))
      },
      { once: true }
    )
  })
}

async function readText(selector: string, rel: string): Promise<string | null> {
  try {
    const res = await filesApi.read(selector, rel)
    return typeof res === 'string' ? res : typeof res?.content === 'string' ? res.content : null
  } catch {
    return null
  }
}

async function ensureDir(selector: string, rel: string): Promise<void> {
  try {
    await filesApi.createDir(selector, rel)
  } catch {
    // Exists already, or the host creates parents on write.
  }
}

export interface HelperDeployState {
  deployed: boolean
  remoteVersion: string | null
  upToDate: boolean
}

export class AiSetupHelperClient {
  private terminalQueue: Promise<unknown> = Promise.resolve()
  private dirsReady = false

  constructor(readonly target: AiSetupTarget) {}

  async deployState(): Promise<HelperDeployState> {
    const [helper, store] = await Promise.all([
      readText(this.target.selector, HELPER_REL_PATH),
      readText(this.target.selector, STORE_REL_PATH)
    ])
    return {
      deployed: helper !== null && store !== null,
      remoteVersion: helper ? parseHelperVersion(helper) : null,
      upToDate: helper === BUNDLED_HELPER_SOURCE && store === BUNDLED_STORE_SOURCE
    }
  }

  /** Writes the bundled backend to the host when it is missing or differs; returns whether it wrote. */
  async ensureDeployed(force = false): Promise<boolean> {
    if (!force) {
      const state = await this.deployState()
      if (state.upToDate) {
        await this.ensureMailboxDirs()
        return false
      }
    }
    await this.ensureMailboxDirs()
    await filesApi.write(this.target.selector, STORE_REL_PATH, BUNDLED_STORE_SOURCE)
    await filesApi.write(this.target.selector, HELPER_REL_PATH, BUNDLED_HELPER_SOURCE)
    return true
  }

  private async ensureMailboxDirs(): Promise<void> {
    if (this.dirsReady) return
    for (const rel of ['bin', 'inbox', 'outbox']) {
      await ensureDir(this.target.selector, rel)
    }
    this.dirsReady = true
  }

  async daemonRunning(): Promise<boolean> {
    const text = await readText(this.target.selector, 'daemon.json')
    if (!text) return false
    try {
      return isDaemonFresh(JSON.parse(text))
    } catch {
      return false
    }
  }

  async call<T = unknown>(op: string, params: Record<string, unknown> = {}, opts: CallOptions = {}): Promise<T> {
    await this.ensureMailboxDirs()
    const id = newRequestId()
    const request = { id, op, params, root: this.target.root, createdAt: new Date().toISOString() }
    await filesApi.write(this.target.selector, `inbox/${id}.json`, JSON.stringify(request))
    if (await this.daemonRunning()) {
      return this.awaitOrWithdraw<T>(id, opts)
    }
    // No background service: run one request per short-lived terminal, one at a time.
    const run = this.terminalQueue.then(async () => {
      let handle: string | null = null
      try {
        const info = await terminalApi.create({
          worktree: this.target.selector,
          title: 'ai-setup backend',
          command: helperRunCommand(this.target.root, id)
        })
        handle = info.handle ?? info.terminal ?? info.id ?? null
        return await this.awaitOrWithdraw<T>(id, opts)
      } finally {
        if (handle) void terminalApi.close(handle).catch(() => undefined)
      }
    })
    this.terminalQueue = run.catch(() => undefined)
    return run
  }

  /**
   * Waits for the answer. A request the app gave up on (timed out or cancelled) is taken back out
   * of the inbox, so a service that starts later never runs an operation the page reported as failed
   * (a claimed request is already renamed away, and the delete then does nothing).
   */
  private async awaitOrWithdraw<T>(id: string, opts: CallOptions): Promise<T> {
    try {
      return await this.await<T>(id, opts)
    } catch (err) {
      if (err instanceof AiSetupHelperError && (err.code === 'timed_out' || err.code === 'aborted')) {
        await filesApi.delete(this.target.selector, `inbox/${id}.json`).catch(() => undefined)
      }
      throw err
    }
  }

  private async await<T>(id: string, opts: CallOptions): Promise<T> {
    const deadline = Date.now() + (opts.timeoutMs ?? 90_000)
    const outRel = `outbox/${id}.json`
    const logRel = `outbox/${id}.log`
    let delay = 250
    let lastLog = ''
    while (Date.now() < deadline) {
      await sleep(delay, opts.signal)
      delay = Math.min(delay * 1.4, 1500)
      if (opts.onLog) {
        const log = await readText(this.target.selector, logRel)
        if (log !== null && log !== lastLog) {
          lastLog = log
          opts.onLog(log)
        }
      }
      const text = await readText(this.target.selector, outRel)
      if (text === null) continue
      void filesApi.delete(this.target.selector, outRel).catch(() => undefined)
      void filesApi.delete(this.target.selector, logRel).catch(() => undefined)
      let response: { ok?: boolean; result?: T; error?: { code?: string; message?: string } }
      try {
        response = JSON.parse(text)
      } catch {
        throw new AiSetupHelperError('invalid_output', 'The backend wrote an unreadable response.')
      }
      if (response.ok) return response.result as T
      throw new AiSetupHelperError(response.error?.code ?? 'failed', response.error?.message ?? 'The backend failed.')
    }
    throw new AiSetupHelperError(
      'timed_out',
      'The ai-setup backend did not answer in time. Check that python3 is on the host PATH, or install the backend service.'
    )
  }
}
