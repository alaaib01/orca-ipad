/**
 * Live E2E for Agent Setup: a real `orcad` (from /Volumes/dev/orca-new/out/orcad) with an isolated HOME, a fake
 * ai-setup checkout registered as an Orca folder project, and the real host helper deployed and driven through the
 * mailbox, first through short-lived host terminals and then through the background `serve` loop.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pairingRecordFromOffer, parsePairingInput } from '../src/protocol/pairing'
import { orcaRpc, terminalApi, workspacesApi } from '../src/rpc'
import { AiSetupHelperClient, BUNDLED_HELPER_VERSION } from '../src/rpc/aiSetupHelper'
import { writeAiSetupFixture as writeFixture } from './support/aiSetupFixture'

const ORCAD_ENTRY = '/Volumes/dev/orca-new/out/orcad/orcad.js'

describe.skipIf(!existsSync(ORCAD_ENTRY))('live orcad: Agent Setup host helper', () => {
  let orcad: ChildProcess | null = null
  let serve: ChildProcess | null = null
  let base = ''
  let root = ''
  let home = ''
  let client: AiSetupHelperClient

  beforeAll(async () => {
    base = mkdtempSync(join(tmpdir(), 'orca-agent-setup-e2e-'))
    home = join(base, 'home')
    root = join(base, 'ai-setup')
    mkdirSync(home)
    writeFixture(root)
    orcad = spawn(process.execPath, [ORCAD_ENTRY, '--port', '0', '--bind', '127.0.0.1', '--json'], {
      env: { ...process.env, HOME: home, ORCA_USER_DATA: join(base, 'data') },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const ready = await new Promise<{ pairing?: { url?: string } }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('orcad did not start')), 20_000)
      const rl = createInterface({ input: orcad!.stdout! })
      rl.on('line', (line) => {
        try {
          const msg = JSON.parse(line.trim())
          if (msg.type === 'orca_server_ready') {
            clearTimeout(timer)
            rl.close()
            resolve(msg)
          }
        } catch {
          // Not a JSON line.
        }
      })
    })
    orcaRpc.connect(pairingRecordFromOffer(parsePairingInput(ready.pairing!.url!)))
    await orcaRpc.waitForConnected(15_000)
    const info = (await workspacesApi.getStatus({ timeoutMs: 8_000 })) as {
      capabilities?: string[]
      runtimeCapabilities?: string[]
    }
    orcaRpc.setServerCapabilities(info?.capabilities ?? info?.runtimeCapabilities ?? [])
    await workspacesApi.addRepo(root, 'folder')
    const listed = (await workspacesApi.listWorktrees()) as unknown
    const list = (Array.isArray(listed) ? listed : ((listed as { worktrees?: unknown[] }).worktrees ?? [])) as Array<{
      id: string
      path: string
    }>
    const wt = list.find((w) => w.path === root)
    expect(wt).toBeTruthy()
    client = new AiSetupHelperClient({ selector: `path:${root}`, root })
  }, 40_000)

  afterAll(async () => {
    serve?.kill('SIGTERM')
    orcaRpc.disconnect()
    orcad?.kill('SIGTERM')
    await new Promise((r) => setTimeout(r, 500))
    rmSync(base, { recursive: true, force: true })
  })

  it('deploys the bundled helper through files.write', async () => {
    expect(await client.ensureDeployed()).toBe(true)
    const state = await client.deployState()
    expect(state).toEqual({ deployed: true, remoteVersion: BUNDLED_HELPER_VERSION, upToDate: true })
    expect(await client.ensureDeployed()).toBe(false)
  }, 30_000)

  it('answers a snapshot through a short-lived host terminal', async () => {
    const snap = await client.call<{
      status: { root: string; service: { running: boolean } }
      overview: { sets: Array<{ name: string; skills: unknown[] }> }
      rules: { rules: Array<{ id: string }> }
    }>('snapshot', {}, { timeoutMs: 45_000 })
    expect(snap.status.root).toBe(realpathSync(root))
    expect(snap.status.service.running).toBe(false)
    expect(snap.overview.sets.map((s) => s.name)).toEqual(['agent-core', 'global', 'frontend'])
    expect(snap.rules.rules.map((r) => r.id)).toEqual(['R-LOCK', 'R-GIT'])
  }, 60_000)

  // Terminal-mode requests run in the host user's login shell (its real HOME), so they only touch the fixture here.
  it('edits the checkout through a host terminal request', async () => {
    await client.call('rules.enableSupport', {}, { timeoutMs: 45_000 })
    expect(readFileSync(join(root, 'rule-sets/agent-core/.claude/hooks/user_override.py'), 'utf8')).toContain('switched_off(project, rule)')
    await client.call('skill.create', { set: 'frontend', name: 'e2e-skill', description: 'Use when testing e2e: run' }, { timeoutMs: 45_000 })
    expect(existsSync(join(root, 'rule-sets/frontend/skills/e2e-skill/SKILL.md'))).toBe(true)
  }, 120_000)

  it('streams installer output, saves switches and serves fast through the background loop', async () => {
    serve = spawn('python3', ['-B', join(root, '.orca-app/bin/aisetup_helper.py'), 'serve', '--mailbox', join(root, '.orca-app')], {
      env: { ...process.env, HOME: home },
      stdio: 'ignore'
    })
    const deadline = Date.now() + 10_000
    while (!(await client.daemonRunning()) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 300))
    expect(await client.daemonRunning()).toBe(true)
    const before = await terminalApi.list()
    const logs: string[] = []
    const started = Date.now()
    const result = await client.call<{ code: number; output: string }>(
      'setup.run',
      { action: 'check', scope: 'global' },
      { timeoutMs: 20_000, onLog: (t) => logs.push(t) }
    )
    expect(result.code).toBe(0)
    expect(result.output).toContain('fake setup check --global')
    expect(Date.now() - started).toBeLessThan(5_000)
    const after = await terminalApi.list()
    expect(JSON.stringify(after).length).toBeLessThanOrEqual(JSON.stringify(before).length)
    // The service runs with the isolated HOME, so the switch file lands in the test's home.
    await client.call('rules.setSwitch', { rule: 'R-LOCK', enabled: false }, { timeoutMs: 20_000 })
    const switches = JSON.parse(readFileSync(join(home, '.local/state/ai-setup/app/rule-switches.json'), 'utf8'))
    expect(switches.off).toEqual(['R-LOCK'])
  }, 60_000)
})
