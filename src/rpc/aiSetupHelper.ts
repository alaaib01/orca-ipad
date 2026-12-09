/**
 * Client for the ai-setup host helper (`host-helper/aisetup_helper.py`).
 *
 * The app ships the helper's source in its bundle and deploys it to the remote host with `files.write` into
 * `<ai-setup checkout>/.orca-app/bin/`. Requests go through a mailbox in the same folder:
 *   1. the app writes `.orca-app/inbox/<id>.json`;
 *   2. the helper's background service (`serve`) picks it up, or, when no service heartbeat is fresh, the app opens a
 *      short-lived host terminal in the checkout that runs `aisetup_helper.py run <id>` and exits;
 *   3. the app polls `.orca-app/outbox/<id>.json` (and `<id>.log` for live output of long operations).
 * The checkout must be an Orca project on the host: `files.*` and `terminal.create` are scoped to worktrees.
 */
import helperSource from '../../host-helper/aisetup_helper.py?raw'
import { filesApi, terminalApi } from './index'

export const AISETUP_MAILBOX = '.orca-app'
export const HELPER_REL_PATH = `${AISETUP_MAILBOX}/bin/aisetup_helper.py`
export const BUNDLED_HELPER_SOURCE: string = helperSource
export const BUNDLED_HELPER_VERSION: string = parseHelperVersion(helperSource) ?? '0.0.0'
const DAEMON_FRESH_MS = 10_000

export interface AiSetupTarget {
  /** Worktree selector the host resolves (`id:<worktreeId>` or `path:<abs>`). */
  selector: string
  /** Absolute path of the ai-setup checkout on the host. */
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
  const mailbox = `${root.replace(/\/+$/, '')}/${AISETUP_MAILBOX}`
  return `python3 -B ${shellQuote(`${mailbox}/bin/aisetup_helper.py`)} run ${requestId} --mailbox ${shellQuote(mailbox)}; exit`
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
    const remote = await readText(this.target.selector, HELPER_REL_PATH)
    const remoteVersion = remote ? parseHelperVersion(remote) : null
    return {
      deployed: remote !== null,
      remoteVersion,
      upToDate: remote === BUNDLED_HELPER_SOURCE
    }
  }

  /** Writes the bundled helper to the host when it is missing or differs; returns whether it wrote. */
  async ensureDeployed(force = false): Promise<boolean> {
    if (!force) {
      const state = await this.deployState()
      if (state.upToDate) {
        await this.ensureMailboxDirs()
        return false
      }
    }
    await this.ensureMailboxDirs()
    await filesApi.write(this.target.selector, HELPER_REL_PATH, BUNDLED_HELPER_SOURCE)
    return true
  }

  private async ensureMailboxDirs(): Promise<void> {
    if (this.dirsReady) return
    for (const rel of [AISETUP_MAILBOX, `${AISETUP_MAILBOX}/bin`, `${AISETUP_MAILBOX}/inbox`, `${AISETUP_MAILBOX}/outbox`]) {
      await ensureDir(this.target.selector, rel)
    }
    this.dirsReady = true
  }

  async daemonRunning(): Promise<boolean> {
    const text = await readText(this.target.selector, `${AISETUP_MAILBOX}/daemon.json`)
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
    await filesApi.write(this.target.selector, `${AISETUP_MAILBOX}/inbox/${id}.json`, JSON.stringify(request))
    if (await this.daemonRunning()) {
      return this.await<T>(id, opts)
    }
    // No background service: run one request per short-lived terminal, one at a time.
    const run = this.terminalQueue.then(async () => {
      let handle: string | null = null
      try {
        const info = await terminalApi.create({
          worktree: this.target.selector,
          title: 'ai-setup helper',
          command: helperRunCommand(this.target.root, id)
        })
        handle = info.handle ?? info.terminal ?? info.id ?? null
        return await this.await<T>(id, opts)
      } finally {
        if (handle) void terminalApi.close(handle).catch(() => undefined)
      }
    })
    this.terminalQueue = run.catch(() => undefined)
    return run
  }

  private async await<T>(id: string, opts: CallOptions): Promise<T> {
    const deadline = Date.now() + (opts.timeoutMs ?? 90_000)
    const outRel = `${AISETUP_MAILBOX}/outbox/${id}.json`
    const logRel = `${AISETUP_MAILBOX}/outbox/${id}.log`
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
        throw new AiSetupHelperError('invalid_output', 'The helper wrote an unreadable response.')
      }
      if (response.ok) return response.result as T
      throw new AiSetupHelperError(response.error?.code ?? 'failed', response.error?.message ?? 'The helper failed.')
    }
    throw new AiSetupHelperError(
      'timed_out',
      'The host helper did not answer in time. Check that python3 is on the host PATH, or install the helper service.'
    )
  }
}
