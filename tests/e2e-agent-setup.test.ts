/**
 * Live E2E for Agent Setup: a real `orcad` (from /Volumes/dev/orca-new/out/orcad) with an isolated HOME, a throwaway
 * PostgreSQL cluster (host-helper/pg_fixture.py serve), the backend home registered as an Orca folder project, and
 * the real backend deployed and driven through its mailbox: first through short-lived host terminals, then through
 * the background `serve` loop. Every request first proves it talks to the throwaway database, never the host's own.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pairingRecordFromOffer, parsePairingInput } from '../src/protocol/pairing'
import { orcaRpc, terminalApi, workspacesApi } from '../src/rpc'
import { AiSetupHelperClient, BACKEND_HOME_SUFFIX, BACKEND_WORKSPACE_NAME, BUNDLED_HELPER_VERSION } from '../src/rpc/aiSetupHelper'
import { findAiSetupBackend } from '../src/pages/core/agent-setup/locate'
import type { RepoSummary } from '../src/rpc/types'
import { writeAiSetupFixture as writeFixture } from './support/aiSetupFixture'

const ORCAD_ENTRY = '/Volumes/dev/orca-new/out/orcad/orcad.js'
const PG_FIXTURE = resolve(__dirname, '../host-helper/pg_fixture.py')

interface StoreStatus {
  location: string
  migrated: boolean
  imported: boolean
  release: { id: number } | null
  files: unknown[]
}

function firstLine(child: ChildProcess, what: string, match: (msg: Record<string, unknown>) => boolean) {
  return new Promise<Record<string, unknown>>((resolveLine, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} did not start`)), 30_000)
    const rl = createInterface({ input: child.stdout! })
    rl.on('line', (line) => {
      try {
        const msg = JSON.parse(line.trim()) as Record<string, unknown>
        if (match(msg)) {
          clearTimeout(timer)
          rl.close()
          resolveLine(msg)
        }
      } catch {
        // Not a JSON line.
      }
    })
  })
}

describe.skipIf(!existsSync(ORCAD_ENTRY))('live orcad: Agent Setup backend', () => {
  let orcad: ChildProcess | null = null
  let serve: ChildProcess | null = null
  let pg: ChildProcess | null = null
  let pgEnv: Record<string, string> = {}
  let pgLocation = ''
  let base = ''
  let source = ''
  let home = ''
  let backendHome = ''
  let client: AiSetupHelperClient

  /** A request that must be served by a backend bound to the throwaway database. */
  async function status(): Promise<StoreStatus> {
    const result = await client.call<{ store: StoreStatus }>('status', {}, { timeoutMs: 45_000 })
    expect(result.store.location).toBe(pgLocation)
    return result.store
  }

  beforeAll(async () => {
    base = mkdtempSync(join(tmpdir(), 'orca-agent-setup-e2e-'))
    home = join(base, 'home')
    source = join(base, 'ai-setup')
    backendHome = join(home, BACKEND_HOME_SUFFIX)
    mkdirSync(home)
    writeFixture(source)
    pg = spawn('python3', ['-B', PG_FIXTURE, 'serve'], { stdio: ['pipe', 'pipe', 'inherit'] })
    const started = await firstLine(pg, 'the PostgreSQL fixture', (m) => 'available' in m)
    if (!started.available) throw new Error('PostgreSQL server binaries are needed for this test')
    pgEnv = started.env as Record<string, string>
    pgLocation = started.location as string
    // Terminals inherit orcad's environment: the backend then uses the throwaway database.
    orcad = spawn(process.execPath, [ORCAD_ENTRY, '--port', '0', '--bind', '127.0.0.1', '--json'], {
      env: { ...process.env, ...pgEnv, HOME: home, ORCA_USER_DATA: join(base, 'data') },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const ready = (await firstLine(orcad, 'orcad', (m) => m.type === 'orca_server_ready')) as { pairing?: { url?: string } }
    orcaRpc.connect(pairingRecordFromOffer(parsePairingInput(ready.pairing!.url!)))
    await orcaRpc.waitForConnected(15_000)
    const info = (await workspacesApi.getStatus({ timeoutMs: 8_000 })) as { capabilities?: string[]; runtimeCapabilities?: string[] }
    orcaRpc.setServerCapabilities(info?.capabilities ?? info?.runtimeCapabilities ?? [])
    mkdirSync(join(backendHome, 'bin'), { recursive: true })
    await workspacesApi.addRepo(backendHome, 'folder', BACKEND_WORKSPACE_NAME)
    const listed = (await workspacesApi.listRepos()) as unknown
    const repos = (Array.isArray(listed) ? listed : ((listed as { repos?: unknown[] }).repos ?? [])) as RepoSummary[]
    const backend = findAiSetupBackend(repos)
    expect(backend?.path).toBe(backendHome)
    client = new AiSetupHelperClient({ selector: backend!.selector, root: backend!.path })
  }, 60_000)

  afterAll(async () => {
    serve?.kill('SIGTERM')
    orcaRpc.disconnect()
    orcad?.kill('SIGTERM')
    pg?.stdin?.end()
    await new Promise((r) => setTimeout(r, 1500))
    rmSync(base, { recursive: true, force: true })
  })

  it('deploys the bundled backend through files.write', async () => {
    expect(await client.ensureDeployed()).toBe(true)
    const state = await client.deployState()
    expect(state).toEqual({ deployed: true, remoteVersion: BUNDLED_HELPER_VERSION, upToDate: true })
    expect(await client.ensureDeployed()).toBe(false)
  }, 30_000)

  it('imports ai-setup into the database through a short-lived host terminal', async () => {
    const before = await status()
    expect(before).toMatchObject({ migrated: true, imported: false })
    const imported = await client.call<{ imported: number; release: { id: number } }>('store.import', { path: source }, { timeoutMs: 45_000 })
    expect(imported.release.id).toBe(1)
    const snap = await client.call<{
      status: { root: string; service: { running: boolean }; store: StoreStatus }
      overview: { sets: Array<{ name: string }> }
      rules: { rules: Array<{ id: string }> }
    }>('snapshot', {}, { timeoutMs: 45_000 })
    expect(snap.status.root).toBe(realpathSync(backendHome))
    expect(snap.status.service.running).toBe(false)
    expect(snap.status.store.release?.id).toBe(1)
    expect(snap.overview.sets.map((s) => s.name)).toEqual(['agent-core', 'global', 'frontend'])
    expect(snap.rules.rules.map((r) => r.id)).toEqual(['R-LOCK', 'R-GIT', 'R-CLEAN'])
  }, 120_000)

  it('edits the draft in the database through host terminal requests', async () => {
    await status()
    await client.call('rules.enableSupport', {}, { timeoutMs: 45_000 })
    const file = await client.call<{ content: string }>('file.read', { path: 'rule-sets/agent-core/.claude/hooks/user_override.py' }, { timeoutMs: 45_000 })
    expect(file.content).toContain('switched_off(project, rule)')
    await client.call('skill.create', { set: 'frontend', name: 'e2e-skill', description: 'Use when testing e2e: run' }, { timeoutMs: 45_000 })
    const after = await status()
    expect(after.files).toHaveLength(3)
  }, 180_000)

  it('publishes, installs from the release and serves fast through the background loop', async () => {
    serve = spawn('python3', ['-B', join(backendHome, 'bin/aisetup_helper.py'), 'serve', '--mailbox', backendHome], {
      env: { ...process.env, ...pgEnv, HOME: home },
      stdio: 'ignore'
    })
    const deadline = Date.now() + 10_000
    while (!(await client.daemonRunning()) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 300))
    expect(await client.daemonRunning()).toBe(true)
    await status()
    const published = await client.call<{ release: { id: number } }>('release.publish', { message: 'feat(skills): add e2e-skill' }, { timeoutMs: 20_000 })
    expect(published.release.id).toBe(2)
    const before = await terminalApi.list()
    const logs: string[] = []
    const started = Date.now()
    const result = await client.call<{ code: number; output: string; release: number }>(
      'setup.run',
      { action: 'check', scope: 'global' },
      { timeoutMs: 20_000, onLog: (t) => logs.push(t) }
    )
    expect(result.code).toBe(0)
    expect(result.release).toBe(2)
    expect(result.output).toContain('fake setup check --global')
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(existsSync(join(backendHome, 'releases/2/rule-sets/frontend/skills/e2e-skill/SKILL.md'))).toBe(true)
    expect(existsSync(join(backendHome, 'backups/release-00002.tar.gz'))).toBe(true)
    const after = await terminalApi.list()
    expect(JSON.stringify(after).length).toBeLessThanOrEqual(JSON.stringify(before).length)
    // The service runs with the isolated HOME, so the switch file lands in the test's home.
    await client.call('rules.setSwitch', { rule: 'R-LOCK', enabled: false }, { timeoutMs: 20_000 })
    const switches = JSON.parse(readFileSync(join(home, '.local/state/ai-setup/app/rule-switches.json'), 'utf8'))
    expect(switches.off).toEqual(['R-LOCK'])
  }, 90_000)
})
