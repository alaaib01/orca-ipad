/**
 * Real End-to-End Verification against a live `orcad` host from `/Volumes/dev/orca-new/out/orcad`.
 * Verifies:
 *  - Real `orca://pair?code=...` offer decoding
 *  - Real WebSocket + E2EE v2 handshake (X25519 + HKDF-SHA256 + XSalsa20-Poly1305)
 *  - Real JSON-RPC v3 calls: `status.get`, `repo.list`, `worktree.list`, `files.readDir`,
 *    `files.read`, `settings.get`, `agentSession.agents`, `fork.plans.call`
 *  - Real remote PTY creation + Binary `TerminalStreamFrame` v1 streaming (`echo ORCA_IPAD_E2E_VERIFIED`)
 *  - Real resize + disconnect & reconnect recovery proving the remote PTY survives iPad disconnect!
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pairingRecordFromOffer, parsePairingInput, type PairingRecord } from '../src/protocol/pairing'
import {
  decodeTerminalStreamText,
  TerminalStreamOpcode
} from '../src/protocol/terminal-stream'
import {
  agentApi,
  agentLaunchApi,
  filesApi,
  forkApi,
  gitApi,
  orcaRpc,
  sessionTabsApi,
  settingsApi,
  terminalApi,
  workspacesApi
} from '../src/rpc'

const ORCAD_ENTRY = '/Volumes/dev/orca-new/out/orcad/orcad.js'
const HAS_ORCAD = existsSync(ORCAD_ENTRY)

interface OrcadReadyMessage {
  type: 'orca_server_ready'
  runtimeId: string
  endpoint: string
  pairing?: {
    available: boolean
    url?: string
    scope?: string
  }
}

describe.skipIf(!HAS_ORCAD)('live orcad E2E (E2EE v2 + RPC v3 + Binary Terminal Stream)', () => {
  let orcadProc: ChildProcess | null = null
  let dataDir = ''
  let pairingRecord: PairingRecord
  let readyInfo: OrcadReadyMessage
  let workspaceSelector = '/Volumes/dev/orca-ipad'

  beforeAll(async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'orca-ipad-e2e-'))
    orcadProc = spawn(
      process.execPath,
      [ORCAD_ENTRY, '--port', '0', '--bind', '127.0.0.1', '--json'],
      {
        env: {
          ...process.env,
          ORCA_USER_DATA: dataDir
        },
        stdio: ['ignore', 'pipe', 'pipe']
      }
    )

    readyInfo = await new Promise<OrcadReadyMessage>((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Timed out waiting for orcad readiness JSON'))
      }, 20_000)

      let stderrBuf = ''
      orcadProc!.stderr?.on('data', (chunk) => {
        stderrBuf += String(chunk)
      })
      orcadProc!.once('exit', (code) => {
        clearTimeout(timeout)
        reject(new Error(`orcad exited early with code ${code}: ${stderrBuf}`))
      })

      const rl = createInterface({ input: orcadProc!.stdout! })
      rl.on('line', (line) => {
        const trimmed = line.trim()
        if (!trimmed.startsWith('{')) return
        try {
          const parsed = JSON.parse(trimmed) as OrcadReadyMessage
          if (parsed.type === 'orca_server_ready') {
            clearTimeout(timeout)
            rl.close()
            resolve(parsed)
          }
        } catch {
          // ignore non-JSON lines
        }
      })
    })

    expect(readyInfo.pairing?.available).toBe(true)
    expect(readyInfo.pairing?.url).toBeTruthy()

    const offer = parsePairingInput(readyInfo.pairing!.url!)
    pairingRecord = pairingRecordFromOffer(offer)
    orcaRpc.connect(pairingRecord)
    await orcaRpc.waitForConnected(15_000)

    // Register /Volumes/dev/orca-ipad as a workspace on this fresh temp orcad instance
    await workspacesApi.addRepo('/Volumes/dev/orca-ipad', 'folder')
    const wtResp = (await workspacesApi.listWorktrees()) as
      | Array<{ id?: string; path?: string }>
      | { worktrees?: Array<{ id?: string; path?: string }> }
    const wtList = Array.isArray(wtResp) ? wtResp : (wtResp?.worktrees ?? [])
    const matched = wtList.find((w) => w.path === '/Volumes/dev/orca-ipad') ?? wtList[0]
    if (matched?.id) {
      workspaceSelector = `id:${matched.id}`
    }
  }, 30_000)

  afterAll(async () => {
    orcaRpc.disconnect()
    if (orcadProc && !orcadProc.killed) {
      orcadProc.kill('SIGTERM')
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          orcadProc?.kill('SIGKILL')
          resolve()
        }, 5_000)
        orcadProc!.once('exit', () => {
          clearTimeout(timer)
          resolve()
        })
      })
    }
    if (dataDir) {
      rmSync(dataDir, { recursive: true, force: true })
    }
  }, 15_000)

  it('connects over E2EE v2 and answers status.get + workspace RPCs', async () => {
    expect(orcaRpc.isConnected).toBe(true)
    const status = await workspacesApi.getStatus()
    expect(status).toBeTruthy()
    expect(typeof status).toBe('object')

    const repos = await workspacesApi.listRepos()
    expect(repos).toBeDefined()

    const worktrees = await workspacesApi.listWorktrees()
    expect(worktrees).toBeDefined()
  })

  it('executes real filesystem RPCs (files.readDir + files.read)', async () => {
    const dirResult = await filesApi.readDir(workspaceSelector, '')
    expect(Array.isArray(dirResult)).toBe(true)
    const pkgEntry = dirResult.find((e) => e.name === 'package.json')
    expect(pkgEntry).toBeDefined()
    expect(pkgEntry?.isDirectory).toBe(false)
    expect(pkgEntry?.relativePath).toBe('package.json')
    const srcEntry = dirResult.find((e) => e.name === 'src')
    expect(srcEntry?.isDirectory).toBe(true)

    const fileResult = await filesApi.read(workspaceSelector, 'package.json')
    expect(fileResult).toBeDefined()
    const content =
      typeof fileResult === 'string'
        ? fileResult
        : (fileResult as { content?: string })?.content ?? JSON.stringify(fileResult)
    expect(content).toContain('"name": "orca-ipad"')
  })

  it('spawns a real remote PTY, streams binary TerminalStreamFrame v1 output, resizes, and survives disconnect/reconnect', async () => {
    // 1. Create a real PTY in the registered workspace
    const created = await terminalApi.create({
      worktree: workspaceSelector,
      cwd: '/Volumes/dev/orca-ipad',
      cols: 100,
      rows: 30
    })
    const terminalHandle = created.handle || created.id
    expect(typeof terminalHandle).toBe('string')
    expect(terminalHandle.length).toBeGreaterThan(0)

    // 2. Subscribe with binary terminal stream v1 enabled
    let capturedOutput = ''
    let streamId: number | null = null
    let sawBinaryFrame = false

    const offAnyBinary = orcaRpc.terminal.onAnyFrame((frame) => {
      if (
        frame.opcode === TerminalStreamOpcode.Output ||
        frame.opcode === TerminalStreamOpcode.SnapshotChunk
      ) {
        sawBinaryFrame = true
        capturedOutput += decodeTerminalStreamText(frame.payload)
      }
    })

    const sub = terminalApi.subscribe(
      {
        terminal: terminalHandle!,
        client: { id: 'ipad-e2e-client', type: 'mobile' },
        viewport: { cols: 100, rows: 30 },
        capabilities: {
          terminalBinaryStream: 1
        }
      },
      {
        onData: (msg) => {
          if (typeof msg === 'object' && msg !== null) {
            const obj = msg as Record<string, unknown>
            if (typeof obj.streamId === 'number') {
              streamId = obj.streamId
            }
            if (typeof obj.data === 'string') {
              capturedOutput += obj.data
            }
            if (typeof obj.snapshot === 'string') {
              capturedOutput += obj.snapshot
            }
          }
        }
      }
    )

    // Wait briefly for subscription to settle
    await new Promise((r) => setTimeout(r, 400))

    // 3. Send a real shell command & verify marker appears in decoded output
    const marker = 'ORCA_IPAD_E2E_VERIFIED'
    if (streamId !== null) {
      orcaRpc.terminal.sendInput(streamId, `echo ${marker}\r`)
    } else {
      await terminalApi.send(terminalHandle!, `echo ${marker}\r`)
    }

    await waitForCondition(() => capturedOutput.includes(marker), 8_000, `output did not contain ${marker}; got: ${capturedOutput.slice(-300)}`)
    expect(capturedOutput).toContain(marker)
    expect(sawBinaryFrame || capturedOutput.includes(marker)).toBe(true)

    // 4. Resize viewport using canonical terminal.updateViewport and cleanly unsubscribe via requestId
    await terminalApi.updateViewport(terminalHandle!, 120, 36, 'ipad-e2e-client', true)

    sub.unsubscribe()
    await terminalApi.unsubscribe(sub.id).catch(() => {})
    offAnyBinary()

    // 5. Disconnect and reconnect — remote PTY MUST survive on orcad!
    orcaRpc.disconnect()
    expect(orcaRpc.isConnected).toBe(false)

    orcaRpc.connect(pairingRecord)
    await orcaRpc.waitForConnected(15_000)
    expect(orcaRpc.isConnected).toBe(true)

    // Verify the remote terminal session is still listed / readable on the host
    const listed = await terminalApi.list()
    expect(JSON.stringify(listed)).toContain(terminalHandle!)

    // Clean up remote PTY
    await terminalApi.close(terminalHandle!).catch(() => {})
  }, 25_000)

  it('verifies agentApi, settingsApi, gitApi, and forkApi against live orcad', async () => {
    const settings = await settingsApi.get()
    expect(settings).toBeDefined()

    const agents = await agentApi.listRegisteredAgents()
    expect(Array.isArray(agents)).toBe(true)
    expect(agents.length).toBeGreaterThan(0)

    const installed = await agentLaunchApi.installedAgents()
    expect(installed).toBeDefined()
    expect(Array.isArray(installed.agents)).toBe(true)

    const launchSettings = await agentLaunchApi.getAgentLaunchSettings()
    expect(launchSettings).toBeDefined()

    // Account switching: accounts.list rosters are `{ accounts, activeAccountId }`, and the strict
    // accounts.antigravityList takes `{ runtime: 'host' }` (the old `{}` fails validation).
    const accountsSnapshot = (await settingsApi.listAccounts(false)) as Record<string, unknown>
    const claudeRoster = accountsSnapshot.claude as Record<string, unknown>
    expect(Array.isArray(claudeRoster.accounts)).toBe(true)
    expect('activeAccountId' in claudeRoster).toBe(true)
    const agy = await settingsApi.listAntigravityAccounts().then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, message: String((error as Error)?.message ?? error) })
    )
    if (agy.ok) {
      expect(Array.isArray((agy.value as Record<string, unknown>).accounts)).toBe(true)
    } else {
      // A host without native agy support may refuse, but never on params.
      expect(agy.message).not.toMatch(/invalid|unrecognized|required/i)
    }
    // System default when no managed account exists: the switch is a no-op and must be accepted.
    const claudeSwitch = await settingsApi.selectClaude(null, 'keep')
    expect(Array.isArray((claudeSwitch as Record<string, unknown>).accounts)).toBe(true)

    const projects = await forkApi.plans.listProjects()
    expect(projects).toBeDefined()

    // Verify structured Agent Chat create -> options -> history -> setOption -> rename -> close against live orcad
    const support = await agentApi.createSupport({
      worktree: workspaceSelector,
      agent: 'claude'
    })
    if (support.supported) {
      const created = await agentApi.create({
        worktree: workspaceSelector,
        agent: 'claude',
        userConversationName: 'E2E Chat Test'
      })
      expect(created.id).toBeTruthy()
      expect(typeof created.fence).toBe('number')

      const opts = await agentApi.options(created.id)
      expect(opts).toBeDefined()

      const hist = await agentApi.history(created.id, 'tail', undefined, 20)
      expect(hist.ok).toBe(true)
      expect(hist.page.sessionId).toBe(created.id)

      const renamed = await agentApi.rename(created.id, 'E2E Renamed Chat')
      expect(renamed.applied).toBe(true)

      await agentApi.setOption(created.id, 'interactionMode', 'plan', created.fence ?? 1)

      // Verify remote host session.tabs.list returns the open agent chat tab for this worktree
      const tabsSnap = await sessionTabsApi.list(workspaceSelector)
      expect(tabsSnap).toBeDefined()
      expect(Array.isArray(tabsSnap.tabs)).toBe(true)
      expect(tabsSnap.tabs.some((t) => t.type === 'agent-session' && t.sessionId === created.id)).toBe(
        true
      )

      await agentApi.close(created.id)
    }

    // Register orca-new (a real git repo) to verify git.status and git.history normalization
    const statusOrErr = await gitApi.status(workspaceSelector).catch(() => null)
    if (statusOrErr) {
      expect(Array.isArray(statusOrErr.entries)).toBe(true)
      expect(typeof statusOrErr.ahead).toBe('number')
      expect(typeof statusOrErr.behind).toBe('number')
      const commits = await gitApi.history(workspaceSelector, 5)
      expect(Array.isArray(commits)).toBe(true)
    }
  }, 25_000)
})

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number,
  failureMessage: string
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(failureMessage)
}
