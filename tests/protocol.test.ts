import { beforeEach, describe, expect, it } from 'vitest'
import nacl from 'tweetnacl'
import {
  bytesToBase64,
  encodePairingOffer,
  pairingRecordFromOffer,
  parsePairingInput,
  validateEndpoint,
  type PairingOffer
} from '../src/protocol/pairing'
import {
  deriveE2EEV2KeySchedule,
  deriveSharedSecret,
  E2EEv2ClientSession,
  encodeMobileE2EEV2Transcript,
  openMobileE2EEV2Frame,
  sealMobileE2EEV2Frame,
  validateMobileE2EEV2Handshake,
  type MobileE2EEV2Ready
} from '../src/protocol/e2ee'
import {
  decodeTerminalInputAck,
  decodeTerminalStreamFrame,
  decodeTerminalStreamJson,
  decodeTerminalStreamText,
  encodeTerminalInputAck,
  encodeTerminalStreamFrame,
  encodeTerminalStreamJson,
  encodeTerminalStreamText,
  readTerminalStreamFrameId,
  TERMINAL_STREAM_HEADER_BYTES,
  TERMINAL_STREAM_KIND,
  TERMINAL_STREAM_VERSION,
  TerminalStreamOpcode,
  writeTerminalStreamFrameId
} from '../src/protocol/terminal-stream'
import { useWorkbenchStore } from '../src/state/workbenchStore'
import {
  antigravityAskAnswerParams,
  antigravityListParams,
  antigravitySelectParams,
  claudeAskAnswerParams,
  claudeSelectParams,
  codexSelectParams,
  describeAccountSwitch,
  readHostRunningSessionsMove,
  readRunningSessionsChoice
} from '../src/rpc/accountSwitch'
import { readMcpAppRef } from '../src/workbench/agent-chat/journalProjection'
import {
  parseAccountsSnapshot,
  parseAntigravityList
} from '../src/pages/core/settings/ProvidersSection'
import {
  AgentSessionRefusalError,
  canonicalizeAgentSessionValue,
  computeAgentSessionPayloadFingerprint,
  createMutationEnvelope,
  createUnifiedDiff,
  ForkRpcError,
  normalizeGitHubTaskItem,
  normalizeLinearTaskItem,
  normalizeTerminalSessionInfo,
  unwrapAgentSessionMutation,
  unwrapForkEnvelope
} from '../src/rpc'
import {
  findWordRangeInLine,
  normalizeSelectionEndpoints,
  selectionCharLength
} from '../src/workbench/terminalSelection'
import { projectJournalItems } from '../src/workbench/agent-chat/journalProjection'
import { buildSyncedHostTabs } from '../src/state/hostSessionSync'

describe('pairing protocol', () => {
  const sampleOffer: PairingOffer = {
    v: 2,
    endpoint: 'ws://100.64.12.8:6768/',
    deviceToken: 'tok_abc1234567890',
    publicKeyB64: bytesToBase64(nacl.box.keyPair().publicKey),
    pairedDeviceId: 'dev-ipad-pro-13',
    scope: 'mobile',
    hostDescriptor: {
      hostname: 'alaas-mac-studio.local',
      platform: 'darwin',
      orcaVersion: '1.5.0'
    }
  }

  it('roundtrips orca://pair?code=<base64url> deep link', () => {
    const url = encodePairingOffer(sampleOffer)
    expect(url.startsWith('orca://pair?code=')).toBe(true)
    const parsed = parsePairingInput(url)
    expect(parsed.v).toBe(2)
    expect(parsed.endpoint).toBe(sampleOffer.endpoint)
    expect(parsed.deviceToken).toBe(sampleOffer.deviceToken)
    expect(parsed.publicKeyB64).toBe(sampleOffer.publicKeyB64)
    expect(parsed.pairedDeviceId).toBe('dev-ipad-pro-13')
    expect(parsed.scope).toBe('mobile')

    const record = pairingRecordFromOffer(parsed)
    expect(record.hostLabel).toBe('alaas-mac-studio.local')
  })

  it('accepts bare base64url code, fragment link, and raw JSON', () => {
    const url = encodePairingOffer(sampleOffer)
    const code = url.slice('orca://pair?code='.length)

    expect(parsePairingInput(code).deviceToken).toBe(sampleOffer.deviceToken)
    expect(parsePairingInput(`orca://pair#${code}`).deviceToken).toBe(sampleOffer.deviceToken)
    expect(parsePairingInput(JSON.stringify(sampleOffer)).deviceToken).toBe(sampleOffer.deviceToken)
  })

  it('rejects malformed pairing URLs and unsupported versions', () => {
    expect(() => parsePairingInput('orca://pairing?code=abc')).toThrow()
    expect(() => parsePairingInput('   ')).toThrow()
    expect(() =>
      parsePairingInput(JSON.stringify({ ...sampleOffer, v: 1 }))
    ).toThrow(/Unsupported pairing offer version/)
  })

  it('validates LAN, Tailscale, localhost, and rejects embedded credentials', () => {
    expect(validateEndpoint('ws://192.168.1.42:6768').valid).toBe(true)
    expect(validateEndpoint('wss://mac-studio.tail1234.ts.net:6768').valid).toBe(true)
    expect(validateEndpoint('127.0.0.1:6768')).toEqual({
      valid: true,
      normalizedUrl: 'ws://127.0.0.1:6768/'
    })
    expect(validateEndpoint('https://orca.example.com:6768')).toEqual({
      valid: true,
      normalizedUrl: 'wss://orca.example.com:6768/'
    })
    expect(validateEndpoint('ws://user:pass@127.0.0.1:6768').valid).toBe(false)
    expect(validateEndpoint('ftp://127.0.0.1:6768').valid).toBe(false)
  })
})

describe('E2EE v2 client session', () => {
  it('completes handshake, derives matching keys, and roundtrips text + binary frames', async () => {
    const desktopKeys = nacl.box.keyPair()
    const desktopPubB64 = bytesToBase64(desktopKeys.publicKey)
    const desktopNonce = nacl.randomBytes(32)

    const client = E2EEv2ClientSession.create({
      desktopPublicKeyB64: desktopPubB64,
      transport: 'direct'
    })
    client.precomputeSharedSecret()

    const hello = JSON.parse(client.helloText())
    const ready: MobileE2EEV2Ready = {
      type: 'e2ee_ready',
      v: 2,
      desktopPublicKeyB64: desktopPubB64,
      clientNonceB64: hello.clientNonceB64,
      desktopNonceB64: bytesToBase64(desktopNonce),
      selection: {
        framing: 2,
        payloadKinds: ['text', 'binary']
      },
      context: hello.context
    }

    const accepted = await client.acceptReady(ready)
    expect(accepted).toBe(true)
    expect(client.isReady).toBe(true)

    // Simulate desktop side deriving the exact same key schedule
    const handshake = validateMobileE2EEV2Handshake(hello, ready)
    expect(handshake).not.toBeNull()
    const desktopShared = deriveSharedSecret(desktopKeys.secretKey, handshake!.clientPublicKey)
    const desktopSchedule = await deriveE2EEV2KeySchedule({
      sharedSecret: desktopShared,
      transcript: encodeMobileE2EEV2Transcript(handshake!),
      clientNonce: handshake!.clientNonce,
      desktopNonce: handshake!.desktopNonce
    })

    expect(bytesToBase64(desktopSchedule.transcriptHash)).toBe(client.transcriptHashB64)

    // 1. Client -> Desktop encrypted auth frame (counter 0)
    const authWire = client.sealTokenAuth('tok_secret_device')
    const authRaw = Uint8Array.from(atob(authWire), (c) => c.charCodeAt(0))
    const openedAuth = openMobileE2EEV2Frame({
      frame: authRaw,
      key: desktopSchedule.mobileToDesktopKey,
      sessionId: desktopSchedule.sessionId,
      direction: 'mobile-to-desktop',
      payloadKind: 'text',
      expectedCounter: 0n
    })
    expect(openedAuth).not.toBeNull()
    const authJson = JSON.parse(new TextDecoder().decode(openedAuth!))
    expect(authJson).toEqual({
      type: 'e2ee_auth',
      v: 2,
      transcriptHashB64: client.transcriptHashB64,
      deviceToken: 'tok_secret_device'
    })

    // 2. Desktop -> Client authenticated reply (counter 0)
    const authReplyPlain = JSON.stringify({
      type: 'e2ee_authenticated',
      v: 2,
      transcriptHashB64: client.transcriptHashB64
    })
    const authReplyWire = bytesToBase64(
      sealMobileE2EEV2Frame({
        payload: new TextEncoder().encode(authReplyPlain),
        key: desktopSchedule.desktopToMobileKey,
        sessionId: desktopSchedule.sessionId,
        direction: 'desktop-to-mobile',
        payloadKind: 'text',
        counter: 0n
      })
    )
    const decryptedReply = client.openText(authReplyWire)
    expect(decryptedReply).toBe(authReplyPlain)
    expect(client.classifyAuthReply(decryptedReply!)).toEqual({ kind: 'authenticated' })

    // 3. Binary frame roundtrip (counter 1 in each direction)
    const clientPayload = new Uint8Array([0x74, 1, 7, 0, 1, 2, 3, 4])
    const sealedBin = client.sealBinary(clientPayload)
    const desktopOpenedBin = openMobileE2EEV2Frame({
      frame: sealedBin,
      key: desktopSchedule.mobileToDesktopKey,
      sessionId: desktopSchedule.sessionId,
      direction: 'mobile-to-desktop',
      payloadKind: 'binary',
      expectedCounter: 1n
    })
    expect(desktopOpenedBin).toEqual(clientPayload)

    // Tampered binary frame must fail authentication
    const tampered = new Uint8Array(sealedBin)
    tampered[tampered.length - 1] ^= 0xff
    const tamperedOpened = openMobileE2EEV2Frame({
      frame: tampered,
      key: desktopSchedule.mobileToDesktopKey,
      sessionId: desktopSchedule.sessionId,
      direction: 'mobile-to-desktop',
      payloadKind: 'binary',
      expectedCounter: 1n
    })
    expect(tamperedOpened).toBeNull()

    // Desktop -> Client binary frame (counter 1)
    const serverBinPayload = new Uint8Array([0x74, 1, 1, 0, 42, 0, 0, 0])
    const serverSealedBin = sealMobileE2EEV2Frame({
      payload: serverBinPayload,
      key: desktopSchedule.desktopToMobileKey,
      sessionId: desktopSchedule.sessionId,
      direction: 'desktop-to-mobile',
      payloadKind: 'binary',
      counter: 1n
    })
    expect(client.openBinary(serverSealedBin)).toEqual(serverBinPayload)
  })

  it('rejects ready frame with unpinned desktop public key', async () => {
    const pinnedKeys = nacl.box.keyPair()
    const rogueKeys = nacl.box.keyPair()
    const client = E2EEv2ClientSession.create({
      desktopPublicKeyB64: bytesToBase64(pinnedKeys.publicKey),
      transport: 'direct'
    })
    const hello = JSON.parse(client.helloText())
    const rogueReady: MobileE2EEV2Ready = {
      type: 'e2ee_ready',
      v: 2,
      desktopPublicKeyB64: bytesToBase64(rogueKeys.publicKey),
      clientNonceB64: hello.clientNonceB64,
      desktopNonceB64: bytesToBase64(nacl.randomBytes(32)),
      selection: { framing: 2, payloadKinds: ['text', 'binary'] },
      context: hello.context
    }
    expect(await client.acceptReady(rogueReady)).toBe(false)
    expect(client.isReady).toBe(false)
  })
})

describe('TerminalStreamFrame v1', () => {
  it('encodes and decodes exact 16-byte LE header + payload with 64-bit seq', () => {
    const payload = encodeTerminalStreamText('hello orca\r\n')
    const seq = 0x1_0000_002a // > 2^32
    const encoded = encodeTerminalStreamFrame({
      opcode: TerminalStreamOpcode.Output,
      streamId: 77,
      seq,
      payload
    })

    expect(encoded.byteLength).toBe(TERMINAL_STREAM_HEADER_BYTES + payload.byteLength)
    expect(encoded[0]).toBe(TERMINAL_STREAM_KIND)
    expect(encoded[1]).toBe(TERMINAL_STREAM_VERSION)
    expect(encoded[2]).toBe(TerminalStreamOpcode.Output)
    expect(encoded[3]).toBe(0)
    expect(readTerminalStreamFrameId(encoded)).toBe(77)

    const decoded = decodeTerminalStreamFrame(encoded)
    expect(decoded).not.toBeNull()
    expect(decoded!.opcode).toBe(TerminalStreamOpcode.Output)
    expect(decoded!.streamId).toBe(77)
    expect(decoded!.seq).toBe(seq)
    expect(decodeTerminalStreamText(decoded!.payload)).toBe('hello orca\r\n')

    // In-place streamId rewrite
    writeTerminalStreamFrameId(encoded, 99)
    expect(readTerminalStreamFrameId(encoded)).toBe(99)
  })

  it('encodes/decodes JSON payloads and InputAck flags', () => {
    const jsonBytes = encodeTerminalStreamJson({ cols: 120, rows: 40 })
    expect(decodeTerminalStreamJson<{ cols: number; rows: number }>(jsonBytes)).toEqual({
      cols: 120,
      rows: 40
    })

    expect(decodeTerminalInputAck(encodeTerminalInputAck('applied'))).toBe('applied')
    expect(decodeTerminalInputAck(encodeTerminalInputAck('delivery-unknown'))).toBe(
      'delivery-unknown'
    )
    expect(decodeTerminalInputAck(encodeTerminalInputAck('resend'))).toBe('resend')
  })

  it('rejects truncated or invalid magic frames', () => {
    expect(decodeTerminalStreamFrame(new Uint8Array(8))).toBeNull()
    const badMagic = new Uint8Array(16)
    badMagic[0] = 0x75
    badMagic[1] = 1
    badMagic[2] = 1
    expect(decodeTerminalStreamFrame(badMagic)).toBeNull()
  })
})

describe('workbench split-tree store', () => {
  beforeEach(() => {
    useWorkbenchStore.getState().resetWorkbench()
  })

  it('opens tabs, deduplicates same file, splits panes, resizes, and closes panes cleanly', () => {
    const store = useWorkbenchStore.getState()
    expect(store.layout.type).toBe('leaf')
    const mainPane = store.activePaneId

    const t1 = store.openTab({ kind: 'terminal', title: 'zsh', terminalId: 'term-1' })
    const t2 = store.openTab({ kind: 'editor', title: 'App.tsx', filePath: '/repo/src/App.tsx' })
    const t2Dup = store.openTab({
      kind: 'editor',
      title: 'App.tsx',
      filePath: '/repo/src/App.tsx'
    })
    expect(t2Dup).toBe(t2)
    expect(useWorkbenchStore.getState().panes[mainPane]).toHaveLength(2)

    // Split horizontally with an initial agent tab
    const rightPane = useWorkbenchStore
      .getState()
      .splitPane(mainPane, 'horizontal', {
        kind: 'agent-session',
        title: 'Claude',
        sessionId: 'sess-1',
        agentId: 'claude'
      })

    const afterSplit = useWorkbenchStore.getState()
    expect(afterSplit.layout.type).toBe('split')
    expect(afterSplit.activePaneId).toBe(rightPane)
    expect(afterSplit.panes[rightPane]).toHaveLength(1)

    if (afterSplit.layout.type === 'split') {
      useWorkbenchStore.getState().resizeSplit(afterSplit.layout.id, 0.99)
      const resized = useWorkbenchStore.getState().layout
      expect(resized.type === 'split' ? resized.ratio : 0).toBe(0.85)
    }

    // Close a tab in mainPane
    useWorkbenchStore.getState().closeTab(mainPane, t2)
    expect(useWorkbenchStore.getState().panes[mainPane]?.map((t) => t.id)).toEqual([t1])

    // Close rightPane -> layout collapses back to single leaf mainPane
    useWorkbenchStore.getState().closePane(rightPane)
    const collapsed = useWorkbenchStore.getState()
    expect(collapsed.layout).toEqual({ type: 'leaf', paneId: mainPane })
    expect(collapsed.activePaneId).toBe(mainPane)
    expect(collapsed.panes[rightPane]).toBeUndefined()
  })
})

describe('RPC helpers (unwrapForkEnvelope, createUnifiedDiff, createMutationEnvelope)', () => {
  it('unwraps ok:true envelopes and throws ForkRpcError with code and confirmToken on ok:false', () => {
    expect(unwrapForkEnvelope({ ok: true, result: { items: [1, 2] } })).toEqual({ items: [1, 2] })
    expect(unwrapForkEnvelope({ ok: true, runs: ['a'] })).toEqual({ ok: true, runs: ['a'] })

    let caught: unknown
    try {
      unwrapForkEnvelope({
        ok: false,
        error: { code: 'confirm_required', message: 'Confirmation needed' },
        confirmToken: 'tok_confirm_123'
      })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(ForkRpcError)
    expect((caught as ForkRpcError).code).toBe('confirm_required')
    expect((caught as ForkRpcError).confirmToken).toBe('tok_confirm_123')
    expect((caught as ForkRpcError).message).toBe('Confirmation needed')
  })

  it('generates valid unified diffs with hunk headers and +/- lines', () => {
    const diff = createUnifiedDiff('src/app.ts', 'line1\nline2\nline3', 'line1\nline2-edited\nline3\nline4')
    expect(diff).toContain('--- a/src/app.ts')
    expect(diff).toContain('+++ b/src/app.ts')
    expect(diff).toContain('@@ -1,3 +1,4 @@')
    expect(diff).toContain('-line2')
    expect(diff).toContain('+line2-edited')
    expect(diff).toContain('+line4')
    expect(createUnifiedDiff('src/same.ts', 'abc', 'abc')).toBe('')
  })

  it('builds canonical orca-new MutationEnvelope with sorted SHA-256 fingerprint and timestamp-hex operationId', async () => {
    const env1 = await createMutationEnvelope(
      'agentSession.send',
      'sess-42',
      { body: { role: 'user', kind: 'message', blocks: [{ text: 'hello', type: 'text' }] }, delivery: undefined },
      3
    )
    const env2 = await createMutationEnvelope(
      'agentSession.send',
      'sess-42',
      { body: { blocks: [{ type: 'text', text: 'hello' }], kind: 'message', role: 'user' } },
      3
    )
    expect(env1.sessionId).toBe('sess-42')
    expect(env1.expectedRuntimeFence).toBe(3)
    expect(env1.payloadFingerprint).toMatch(/^[a-f0-9]{64}$/)
    expect(env1.payloadFingerprint).toBe(env2.payloadFingerprint)
    expect(env1.clientOperationId).toMatch(/^\d{13}-[0-9a-f]{32}$/)
    expect(env1.clientOperationId).not.toBe(env2.clientOperationId)

    // agentSession.create MUST force expectedRuntimeFence === null
    const createEnv = await createMutationEnvelope(
      'agentSession.create',
      'sess-99',
      { worktree: 'id:wt-1', agent: 'claude' },
      5
    )
    expect(createEnv.expectedRuntimeFence).toBeNull()

    // Canonicalizer sorts keys and omits undefined
    expect(canonicalizeAgentSessionValue({ b: 1, a: undefined, c: { z: true, a: false } })).toBe(
      '{"b":1,"c":{"a":false,"z":true}}'
    )
    const fp = await computeAgentSessionPayloadFingerprint({
      method: 'agentSession.setOption',
      sessionId: 'sess-1',
      fields: { value: 'medium', key: 'effort' }
    })
    expect(fp).toMatch(/^[a-f0-9]{64}$/)
  })

  it('unwraps AgentSessionMutationResult ok/refusal and normalizes terminal launchAgent/connected fields', () => {
    const ok = unwrapAgentSessionMutation<{ sessionId: string }>({
      ok: true,
      replayed: false,
      fence: 4,
      cursor: { epoch: 'ep-1', sequence: 10 },
      value: { sessionId: 'sess-1' }
    })
    expect(ok.fence).toBe(4)
    expect(ok.value.sessionId).toBe('sess-1')

    expect(() =>
      unwrapAgentSessionMutation({
        ok: false,
        refusal: { code: 'agent_session_operation_conflict', message: 'Fingerprint mismatch' }
      })
    ).toThrow(AgentSessionRefusalError)

    const norm = normalizeTerminalSessionInfo({
      terminal: {
        handle: 'term_abc',
        launchAgent: 'claude',
        connected: true,
        worktreePath: '/repo/wt',
        preview: 'Claude Code >'
      },
      disposition: 'created'
    })
    expect(norm.handle).toBe('term_abc')
    expect(norm.agentId).toBe('claude')
    expect(norm.launchAgent).toBe('claude')
    expect(norm.running).toBe(true)
    expect(norm.connected).toBe(true)
    expect(norm.cwd).toBe('/repo/wt')
  })

  it('normalizes Linear and GitHub task payloads into primitive-safe TaskItems (prevents React Error #31)', () => {
    const linear = normalizeLinearTaskItem({
      id: 'lin-1',
      identifier: 'ENG-42',
      title: 'Fix sidebar hierarchy',
      url: 'https://linear.app/team/issue/ENG-42',
      state: { name: 'In Progress', type: 'started', color: '#f2c94c' },
      team: { id: 't1', name: 'Engineering', key: 'ENG' },
      assignee: { id: 'u1', name: 'Alaa Ibrahim', email: 'alaa@example.com' },
      labels: ['ipad', { id: 'l2', name: 'urgent' }],
      branchName: 'alaa/eng-42-sidebar'
    })
    expect(linear.key).toBe('ENG-42')
    expect(linear.state).toBe('In Progress')
    expect(linear.stateColor).toBe('#f2c94c')
    expect(linear.assignee).toBe('Alaa Ibrahim')
    expect(linear.teamName).toBe('Engineering')
    expect(linear.labels).toEqual(['ipad', 'urgent'])
    expect(linear.branchName).toBe('alaa/eng-42-sidebar')

    const github = normalizeGitHubTaskItem(
      {
        id: 'gh-99',
        type: 'pr',
        number: 128,
        title: 'Add collapsible Projects tree',
        state: 'open',
        url: 'https://github.com/org/repo/pull/128',
        author: 'octocat',
        assignees: [{ login: 'dev1' }, { login: 'dev2', name: 'Dev Two' }],
        labels: ['enhancement', { name: 'ui' }],
        branchName: 'feat/projects-tree'
      },
      'repo-1'
    )
    expect(github.key).toBe('#128')
    expect(github.type).toBe('pr')
    expect(github.state).toBe('open')
    expect(github.assignee).toBe('dev1, Dev Two')
    expect(github.author).toBe('octocat')
    expect(github.labels).toEqual(['enhancement', 'ui'])
    expect(github.repoId).toBe('repo-1')
  })

  it('computes word bounds and multi-line selection ranges cleanly for in-place terminal selection', () => {
    const line = 'error in src/workbench/TerminalPane.tsx:42 failed'
    // Tap inside "src/workbench/TerminalPane.tsx:42"
    expect(findWordRangeInLine(line, 18, 80)).toEqual({ startCol: 9, endCol: 41 })
    // Tap on whitespace just after "error"
    expect(findWordRangeInLine(line, 5, 80)).toEqual({ startCol: 0, endCol: 4 })

    const reversed = normalizeSelectionEndpoints({
      anchor: { col: 10, row: 5 },
      focus: { col: 2, row: 3 }
    })
    expect(reversed).toEqual({ start: { col: 2, row: 3 }, end: { col: 10, row: 5 } })
    expect(selectionCharLength(reversed.start, reversed.end, 80)).toBe(2 * 80 + 9)
  })

  it('projects canonical orca-new AgentJournalRenderItem bodies ordered by (sequence, sequenceIndex)', () => {
    const res = projectJournalItems([
      {
        itemId: 'i-approval',
        revision: 2,
        sequence: 4,
        observedAt: 1004,
        body: {
          kind: 'approval',
          title: 'Run shell command',
          toolName: 'Bash',
          detail: 'pnpm test',
          options: [
            { id: 'allow', label: 'Allow', intent: 'allow_once' },
            { id: 'deny', label: 'Deny', intent: 'reject_once' }
          ],
          resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null }
        }
      },
      {
        itemId: 'i-tool',
        revision: 1,
        sequence: 3,
        observedAt: 1003,
        body: {
          kind: 'tool-call',
          name: 'Read',
          state: 'completed',
          input: { file_path: 'src/App.tsx' },
          output: { head: 'export function App() {}', byteLength: 24, digest: 'abc', truncated: false },
          durationMs: 42
        }
      },
      {
        itemId: 'i-user',
        revision: 1,
        sequence: 1,
        observedAt: 1001,
        body: {
          kind: 'message',
          role: 'user',
          blocks: [{ type: 'text', text: 'Inspect App.tsx' }]
        }
      },
      {
        itemId: 'i-reason',
        revision: 1,
        sequence: 2,
        sequenceIndex: 0,
        observedAt: 1002,
        body: {
          kind: 'message',
          role: 'reasoning',
          state: 'completed',
          blocks: [{ type: 'text', text: 'Checking imports...' }]
        }
      },
      {
        itemId: 'i-turn',
        revision: 1,
        sequence: 5,
        observedAt: 1005,
        body: {
          kind: 'turn',
          turnId: 'turn-1',
          state: 'running',
          startedAt: 1000
        }
      }
    ])

    expect(res.items.map((x) => x.itemId)).toEqual([
      'i-user',
      'i-reason',
      'i-tool',
      'i-approval',
      'i-turn'
    ])
    expect(res.pendingApprovals).toHaveLength(1)
    expect(res.pendingApprovals[0]!.toolName).toBe('Bash')
    expect(res.streaming).toBe(true)
    expect(res.activeTurn?.turnId).toBe('turn-1')
  })

  it('reconciles per-worktree remote host tabs (terminals + agent chats) across workspace switches without duplicating mounted tabs', () => {
    useWorkbenchStore.getState().resetWorkbench()

    // Switch to Worktree A and sync 1 terminal + 1 agent chat from host
    useWorkbenchStore.getState().switchWorkspace('wt-a')
    const syncedA = buildSyncedHostTabs({
      worktreeId: 'wt-a',
      worktreePath: '/repo/wt-a',
      sessionTabs: [
        {
          type: 'terminal',
          id: 'host-tab-1',
          title: 'Claude Code',
          terminal: 'term_111',
          status: 'ready',
          launchAgent: 'claude',
          isActive: false
        },
        {
          type: 'agent-session',
          id: 'host-tab-2',
          title: 'Refactor auth',
          sessionId: 'sess-222',
          agent: 'claude',
          isActive: true
        }
      ]
    })
    useWorkbenchStore.getState().syncHostTabs('wt-a', syncedA, 'host-tab-2', { authoritative: true })

    let st = useWorkbenchStore.getState()
    const paneA = st.activePaneId
    expect(st.panes[paneA]).toHaveLength(2)
    expect(st.panes[paneA]![0]!.terminalId).toBe('term_111')
    expect(st.panes[paneA]![1]!.sessionId).toBe('sess-222')
    const firstChatTabId = st.panes[paneA]![1]!.id
    expect(st.activeTabByPane[paneA]).toBe(firstChatTabId)

    // Re-syncing updated title preserves the exact React tab id (no unmount!)
    useWorkbenchStore.getState().syncHostTabs(
      'wt-a',
      [{ ...syncedA[0]! }, { ...syncedA[1]!, title: 'Refactor auth (done)' }],
      'host-tab-2',
      { authoritative: true }
    )
    st = useWorkbenchStore.getState()
    expect(st.panes[paneA]![1]!.id).toBe(firstChatTabId)
    expect(st.panes[paneA]![1]!.title).toBe('Refactor auth (done)')

    // Switch to Worktree B -> clean pane, syncs Worktree B's own tabs
    useWorkbenchStore.getState().switchWorkspace('wt-b')
    st = useWorkbenchStore.getState()
    expect(st.panes[st.activePaneId]).toHaveLength(0)

    // Switch back to Worktree A -> tabs are preserved
    useWorkbenchStore.getState().switchWorkspace('wt-a')
    st = useWorkbenchStore.getState()
    expect(st.panes[st.activePaneId]).toHaveLength(2)
  })
})

describe('provider account switching (orca-new accounts.* contract)', () => {
  it('builds Claude select params without movesRunningSessions (host moves its own terminals)', () => {
    expect(claudeSelectParams('acc-1', 'ask')).toEqual({ accountId: 'acc-1', runningSessions: 'ask' })
    expect(claudeSelectParams(null)).toEqual({ accountId: null })
    expect(claudeSelectParams('a', 'restart')).not.toHaveProperty('movesRunningSessions')
    expect(claudeAskAnswerParams('acc-1', 'ask-9')).toEqual({
      accountId: 'acc-1',
      runningSessions: 'restart',
      answersAsk: true,
      answersAskId: 'ask-9'
    })
    expect(claudeAskAnswerParams('acc-1')).not.toHaveProperty('answersAskId')
    expect(codexSelectParams(null)).toEqual({ accountId: null })
  })

  it('sends the strict Antigravity target and gates runningSessions on the capability', () => {
    expect(antigravityListParams()).toEqual({ runtime: 'host' })
    expect(antigravitySelectParams('g1', { runningTerminals: false, choice: 'restart' })).toEqual({
      target: { runtime: 'host' },
      accountId: 'g1'
    })
    expect(antigravitySelectParams('g1', { runningTerminals: true, choice: 'keep' })).toEqual({
      target: { runtime: 'host' },
      accountId: 'g1',
      runningSessions: 'keep'
    })
    expect(antigravityAskAnswerParams('g1')).toEqual({
      target: { runtime: 'host' },
      accountId: 'g1',
      runningSessions: 'restart',
      answersAsk: true
    })
  })

  it('reads the host running-session move and mirrors announceHostAccountMove', () => {
    expect(readHostRunningSessionsMove({ accounts: [] })).toBeUndefined()
    expect(readHostRunningSessionsMove({ runningSessions: 'x' })).toBeUndefined()
    const labels = { previous: 'a@x', next: 'b@x' }
    const restarted = describeAccountSwitch(
      'claude',
      'b',
      readHostRunningSessionsMove({ runningSessions: { restarting: 2, notMoved: 1, fresh: 0 } }),
      labels
    )
    expect(restarted.message).toBe('Restarting 2 Claude sessions on b@x')
    expect(restarted.detail).toContain('1 Claude session may still be on a@x')
    expect(restarted.ask).toBeUndefined()
    const asked = describeAccountSwitch(
      'claude',
      'b',
      readHostRunningSessionsMove({
        runningSessions: { restarting: 0, notMoved: 3, canRestart: 3, askId: 'k' }
      }),
      labels
    )
    expect(asked.tone).toBe('warning')
    expect(asked.ask).toEqual({ provider: 'claude', accountId: 'b', askId: 'k' })
    const stranded = describeAccountSwitch(
      'antigravity',
      'g',
      { restarting: 0, notMoved: 1, canRestart: 0, fresh: 0 },
      labels
    )
    expect(stranded.message).toContain('Restart it manually')
    expect(describeAccountSwitch('codex', null, undefined, { previous: 'x', next: 'System default' }).message).toBe(
      'Codex now uses System default.'
    )
  })

  it('defaults the per-device running-sessions choice to ask', () => {
    expect(readRunningSessionsChoice({ getItem: () => null })).toBe('ask')
    expect(readRunningSessionsChoice({ getItem: () => 'restart' })).toBe('restart')
    expect(readRunningSessionsChoice({ getItem: () => 'bogus' })).toBe('ask')
  })

  it('parses accounts.list rosters ({ accounts, activeAccountId }) and the agy list', () => {
    const parsed = parseAccountsSnapshot({
      claude: {
        accounts: [
          { id: 'c1', email: 'one@x', displayName: 'Work' },
          { id: 'c2', email: 'two@x' }
        ],
        activeAccountId: 'c2',
        systemDefaultEmail: 'me@x'
      },
      codex: { accounts: [{ id: 'x1', email: 'cx@x' }], activeAccountId: null, systemDefault: { email: 'sd@x' } },
      rateLimits: null
    })
    expect(parsed.claude.map((a) => [a.id, a.label, a.active])).toEqual([
      ['c1', 'Work', false],
      ['c2', 'two@x', true]
    ])
    expect(parsed.claudeActiveId).toBe('c2')
    expect(parsed.claudeRosterKnown).toBe(true)
    expect(parsed.claudeSystemDefault).toBe('me@x')
    expect(parsed.codexActiveId).toBeNull()
    expect(parsed.codexSystemDefault).toBe('sd@x')
    expect(parseAccountsSnapshot(null).claudeRosterKnown).toBe(false)
    const agy = parseAntigravityList({
      accounts: [
        { id: 'g1', email: 'g1@x' },
        { id: 'g2', email: null, displayName: 'Two' }
      ],
      activeAccountId: 'g2'
    })
    expect(agy.map((a) => [a.id, a.label, a.active])).toEqual([
      ['g1', 'g1@x', false],
      ['g2', 'Two', true]
    ])
  })
})

describe('MCP App journal rows (agentSession.mcpApp* is not called by the iPad)', () => {
  it('keeps only server/tool strings from a tool-call body or block mcpApp', () => {
    expect(readMcpAppRef(undefined)).toBeUndefined()
    expect(readMcpAppRef({ server: 'figma', tool: 'board', resourceUri: 'ui://x', snapshotPath: '/p' })).toEqual({
      server: 'figma',
      tool: 'board'
    })
    const res = projectJournalItems([
      {
        itemId: 'tc-app',
        revision: 1,
        sequence: 1,
        observedAt: 1,
        body: {
          kind: 'tool-call',
          name: 'mcp__figma__board',
          state: 'completed',
          mcpApp: {
            server: 'figma',
            tool: 'board',
            resourceUri: 'ui://board',
            snapshotPath: '/s',
            documentPath: '/d'
          }
        }
      },
      {
        itemId: 'msg-app',
        revision: 1,
        sequence: 2,
        observedAt: 2,
        body: {
          kind: 'message',
          role: 'assistant',
          state: 'completed',
          blocks: [
            {
              type: 'tool-call',
              name: 'mcp__figma__board',
              mcpApp: { server: 'figma', tool: 'board', resourceUri: 'ui://b', itemId: 'tc-app' }
            }
          ]
        }
      }
    ])
    const tool = res.items.find((i) => i.itemId === 'tc-app') as { mcpApp?: unknown }
    expect(tool.mcpApp).toEqual({ server: 'figma', tool: 'board' })
    const msg = res.items.find((i) => i.itemId === 'msg-app') as {
      inlineTools?: Array<{ mcpApp?: unknown }>
    }
    expect(msg.inlineTools?.[0]?.mcpApp).toEqual({ server: 'figma', tool: 'board' })
  })
})
