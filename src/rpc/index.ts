/**
 * Typed domain RPC adapters over the singleton `OrcaRpcClient`.
 * Every RPC method name and parameter shape matches `/Volumes/dev/orca-new` Zod contracts.
 */
import {
  OrcaRpcClient,
  type RpcCallOptions,
  type RpcSubscriptionHandle,
  type RpcSubscriptionHandlers
} from '../protocol/rpc-client'
import type {
  ActivityNotification,
  AgentSessionSummary,
  ArtifactSummary,
  AutomationSummary,
  FileEntry,
  GitCommitEntry,
  GitDiffFile,
  GitStatus,
  GitStatusEntry,
  HostInfo,
  ListeningPortInfo,
  LocalBranchesResult,
  MutationEnvelope,
  PluginSummary,
  RepoSummary,
  SearchMatch,
  SkillSummary,
  TaskItem,
  TerminalSessionInfo,
  WorktreeSummary
} from './types'

export * from './types'
export { OrcaRpcClient, OrcaRpcError } from '../protocol/rpc-client'

/** Singleton RPC client connected to the single paired remote Orca host. */
export const orcaRpc = new OrcaRpcClient()

// ---------------------------------------------------------------------------
// Shared Wire Helpers
// ---------------------------------------------------------------------------

export class ForkRpcError extends Error {
  readonly code: string
  readonly confirmToken?: string

  constructor(message: string, code = 'fork_error', confirmToken?: string) {
    super(message)
    this.name = 'ForkRpcError'
    this.code = code
    if (confirmToken) {
      this.confirmToken = confirmToken
    }
  }
}

/**
 * Unwraps Orca fork RPC envelopes:
 * - `{ ok: true, result: T }` -> returns `result`
 * - `{ ok: true, ...fields }` -> returns the object itself as `T`
 * - `{ ok: false, error?: { code?, message? }, code?, message?, confirmToken? }` -> throws `ForkRpcError`
 * - Non-envelope values -> returned as-is
 */
export function unwrapForkEnvelope<T = unknown>(res: unknown): T {
  if (typeof res !== 'object' || res === null || Array.isArray(res)) {
    return res as T
  }
  const obj = res as Record<string, unknown>
  if (obj.ok === false) {
    const errObj =
      typeof obj.error === 'object' && obj.error !== null
        ? (obj.error as Record<string, unknown>)
        : null
    const code =
      (typeof errObj?.code === 'string' && errObj.code) ||
      (typeof obj.code === 'string' && obj.code) ||
      'fork_error'
    const message =
      (typeof errObj?.message === 'string' && errObj.message) ||
      (typeof obj.message === 'string' && obj.message) ||
      (typeof obj.error === 'string' && obj.error) ||
      `Fork RPC failed (${code})`
    const confirmToken =
      (typeof obj.confirmToken === 'string' && obj.confirmToken) ||
      (typeof errObj?.confirmToken === 'string' && errObj.confirmToken) ||
      undefined
    throw new ForkRpcError(message, code, confirmToken)
  }
  if (obj.ok === true && 'result' in obj) {
    return obj.result as T
  }
  return obj as T
}

function generateUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  const bytes = new Uint8Array(16)
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input)
  if (globalThis.crypto?.subtle) {
    const copy = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(copy).set(bytes)
    const digest = await globalThis.crypto.subtle.digest('SHA-256', copy)
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  }
  // Pure-JS FNV-1a 256-bit fallback when crypto.subtle is unavailable
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  let h3 = 0x9e3779b9
  let h4 = 0x85ebca6b
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!
    h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ (b + i), 0x85ebca6b) >>> 0
    h3 = Math.imul(h3 ^ (b ^ 0x5a), 0xc2b2ae35) >>> 0
    h4 = Math.imul(h4 ^ (b + 31), 0x27d4eb2f) >>> 0
  }
  return [h1, h2, h3, h4, h1 ^ h3, h2 ^ h4, h1 ^ h2, h3 ^ h4]
    .map((n) => (n >>> 0).toString(16).padStart(8, '0'))
    .join('')
}

/**
 * Builds an Orca structured-agent `MutationEnvelope` with SHA-256 `payloadFingerprint`
 * and unique `clientOperationId`.
 */
export async function createMutationEnvelope(
  sessionId: string,
  payload: unknown,
  expectedRuntimeFence: string | null = null
): Promise<MutationEnvelope> {
  const canonical = JSON.stringify(payload ?? {})
  const payloadFingerprint = await sha256Hex(canonical)
  return {
    clientOperationId: generateUuid(),
    sessionId,
    expectedRuntimeFence,
    payloadFingerprint
  }
}

/**
 * Computes a clean unified diff (`--- a/...`, `+++ b/...`, `@@ ... @@`) from
 * original and modified file contents using an LCS line-diff algorithm.
 */
export function createUnifiedDiff(
  filePath: string,
  original: string,
  modified: string,
  contextLines = 3
): string {
  if (original === modified) {
    return ''
  }
  const origLines = original === '' ? [] : original.split('\n')
  const modLines = modified === '' ? [] : modified.split('\n')

  // Guard against huge files by falling back to a single replacement hunk
  const maxMatrix = 2_000_000
  type EditOp = { type: ' ' | '-' | '+'; line: string; oldLine: number; newLine: number }
  const ops: EditOp[] = []

  if (origLines.length * modLines.length > maxMatrix) {
    for (let i = 0; i < origLines.length; i++) {
      ops.push({ type: '-', line: origLines[i]!, oldLine: i + 1, newLine: 0 })
    }
    for (let j = 0; j < modLines.length; j++) {
      ops.push({ type: '+', line: modLines[j]!, oldLine: origLines.length, newLine: j + 1 })
    }
  } else {
    // Trim common prefix and suffix for speed
    let prefix = 0
    while (
      prefix < origLines.length &&
      prefix < modLines.length &&
      origLines[prefix] === modLines[prefix]
    ) {
      prefix++
    }
    let suffix = 0
    while (
      suffix < origLines.length - prefix &&
      suffix < modLines.length - prefix &&
      origLines[origLines.length - 1 - suffix] === modLines[modLines.length - 1 - suffix]
    ) {
      suffix++
    }

    for (let i = 0; i < prefix; i++) {
      ops.push({ type: ' ', line: origLines[i]!, oldLine: i + 1, newLine: i + 1 })
    }

    const a = origLines.slice(prefix, origLines.length - suffix)
    const b = modLines.slice(prefix, modLines.length - suffix)
    const n = a.length
    const m = b.length

    const dp = new Int32Array((n + 1) * (m + 1))
    const stride = m + 1
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (a[i] === b[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)]! + 1
        } else {
          const down = dp[(i + 1) * stride + j]!
          const right = dp[i * stride + (j + 1)]!
          dp[i * stride + j] = down >= right ? down : right
        }
      }
    }

    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        ops.push({ type: ' ', line: a[i]!, oldLine: prefix + i + 1, newLine: prefix + j + 1 })
        i++
        j++
      } else if (dp[(i + 1) * stride + j]! >= dp[i * stride + (j + 1)]!) {
        ops.push({ type: '-', line: a[i]!, oldLine: prefix + i + 1, newLine: prefix + j })
        i++
      } else {
        ops.push({ type: '+', line: b[j]!, oldLine: prefix + i, newLine: prefix + j + 1 })
        j++
      }
    }
    while (i < n) {
      ops.push({ type: '-', line: a[i]!, oldLine: prefix + i + 1, newLine: prefix + j })
      i++
    }
    while (j < m) {
      ops.push({ type: '+', line: b[j]!, oldLine: prefix + i, newLine: prefix + j + 1 })
      j++
    }

    for (let s = 0; s < suffix; s++) {
      const oi = origLines.length - suffix + s
      const mi = modLines.length - suffix + s
      ops.push({ type: ' ', line: origLines[oi]!, oldLine: oi + 1, newLine: mi + 1 })
    }
  }

  // Group into hunks with `contextLines` surrounding each change
  const changeIndices: number[] = []
  for (let idx = 0; idx < ops.length; idx++) {
    if (ops[idx]!.type !== ' ') changeIndices.push(idx)
  }
  if (changeIndices.length === 0) return ''

  const ranges: Array<[number, number]> = []
  for (const idx of changeIndices) {
    const start = Math.max(0, idx - contextLines)
    const end = Math.min(ops.length - 1, idx + contextLines)
    const prev = ranges[ranges.length - 1]
    if (prev && start <= prev[1] + 1) {
      prev[1] = Math.max(prev[1], end)
    } else {
      ranges.push([start, end])
    }
  }

  const cleanPath = filePath.replace(/^\/+/, '')
  const lines: string[] = [`--- a/${cleanPath}`, `+++ b/${cleanPath}`]

  for (const [start, end] of ranges) {
    const slice = ops.slice(start, end + 1)
    let oldCount = 0
    let newCount = 0
    let oldStart = 0
    let newStart = 0
    for (const op of slice) {
      if (op.type !== '+') {
        if (oldStart === 0) oldStart = op.oldLine
        oldCount++
      }
      if (op.type !== '-') {
        if (newStart === 0) newStart = op.newLine
        newCount++
      }
    }
    if (oldStart === 0) oldStart = slice[0]?.oldLine ?? 0
    if (newStart === 0) newStart = slice[0]?.newLine ?? 0
    lines.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`)
    for (const op of slice) {
      lines.push(`${op.type}${op.line}`)
    }
  }

  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// Host & Workspaces
// ---------------------------------------------------------------------------

export const workspacesApi = {
  getStatus: (opts?: RpcCallOptions) => orcaRpc.call<HostInfo>('status.get', undefined, opts),

  listRepos: (opts?: RpcCallOptions) => orcaRpc.call<RepoSummary[]>('repo.list', {}, opts),
  showRepo: (repoId: string) => orcaRpc.call<RepoSummary>('repo.show', { repo: repoId }),
  addRepo: (path: string, kind?: 'git' | 'folder') =>
    orcaRpc.call<RepoSummary>('repo.add', { path, ...(kind ? { kind } : {}) }),
  removeRepo: (repoId: string) => orcaRpc.call<void>('repo.rm', { repo: repoId }),

  listProjectGroups: (opts?: RpcCallOptions) =>
    orcaRpc.call<unknown>('projectGroup.list', undefined, opts),
  listFolderWorkspaces: (opts?: RpcCallOptions) =>
    orcaRpc.call<unknown>('folderWorkspace.list', undefined, opts),
  createFolderWorkspace: (params: { path: string; name?: string; projectGroupId?: string }) =>
    orcaRpc.call<unknown>('folderWorkspace.create', params),
  deleteFolderWorkspace: (folderWorkspaceId: string) =>
    orcaRpc.call<void>('folderWorkspace.delete', { folderWorkspaceId }),

  listWorktrees: (repoId?: string, opts?: RpcCallOptions) =>
    orcaRpc.call<WorktreeSummary[]>(
      'worktree.list',
      repoId ? { repo: repoId } : {},
      opts
    ),
  ps: (opts?: RpcCallOptions) => orcaRpc.call<unknown>('worktree.ps', {}, opts),
  showWorktree: (id: string) => orcaRpc.call<WorktreeSummary>('worktree.show', { worktree: id }),
  createWorktree: async (params: {
    repoId: string
    branch?: string
    baseBranch?: string
    name?: string
  }): Promise<WorktreeSummary> => {
    const res = await orcaRpc.call<WorktreeSummary | { worktree: WorktreeSummary }>(
      'worktree.create',
      {
        repo: params.repoId,
        ...(params.name ? { name: params.name } : {}),
        ...(params.baseBranch ? { baseBranch: params.baseBranch } : {}),
        ...(params.branch ? { branchNameOverride: params.branch } : {})
      }
    )
    if (res && typeof res === 'object' && 'worktree' in res && res.worktree) {
      return res.worktree as WorktreeSummary
    }
    return res as WorktreeSummary
  },
  removeWorktree: (id: string, force?: boolean) =>
    orcaRpc.call<void>('worktree.rm', {
      worktree: id,
      ...(force !== undefined ? { force } : {})
    }),
  archiveWorktree: (id: string) => orcaRpc.call<void>('worktree.archive', { worktree: id }),
  restoreWorktree: (id: string) => orcaRpc.call<void>('worktree.restore', { worktree: id }),
  activateWorktree: (id: string) => orcaRpc.call<void>('worktree.activate', { worktree: id }),

  ports: (params: { repoId?: string; worktree?: string }) =>
    params.repoId
      ? orcaRpc.call<ListeningPortInfo[]>('workspacePorts.scan', { repoId: params.repoId })
      : orcaRpc.call<ListeningPortInfo[]>('workspacePorts.scanHost', {
          ...(params.worktree ? { worktree: params.worktree } : {})
        }),
  scanPorts: (worktreeOrRepoId: string, isRepoId = false) =>
    isRepoId
      ? orcaRpc.call<ListeningPortInfo[]>('workspacePorts.scan', { repoId: worktreeOrRepoId })
      : orcaRpc.call<ListeningPortInfo[]>('workspacePorts.scanHost', { worktree: worktreeOrRepoId }),
  killPort: (pid: number, port?: number) =>
    orcaRpc.call<void>('workspacePorts.kill', {
      pid,
      ...(port !== undefined ? { port } : {})
    })
}

// ---------------------------------------------------------------------------
// Terminals (PTY + Binary TerminalStreamFrame v1)
// ---------------------------------------------------------------------------

function generateAgentOperationId(): string {
  const bytes = new Uint8Array(16)
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  const hex32 = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${Date.now()}-${hex32}`
}

export function normalizeTerminalSessionInfo(raw: unknown): TerminalSessionInfo {
  const root =
    typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  const inner =
    typeof root.terminal === 'object' && root.terminal !== null
      ? (root.terminal as Record<string, unknown>)
      : root

  const handle =
    (typeof inner.handle === 'string' && inner.handle) ||
    (typeof root.handle === 'string' && root.handle) ||
    (typeof root.terminal === 'string' && root.terminal) ||
    (typeof inner.id === 'string' && inner.id) ||
    (typeof root.id === 'string' && root.id) ||
    (typeof inner.ptyId === 'string' && inner.ptyId) ||
    ''

  const id =
    handle ||
    (typeof inner.id === 'string' && inner.id) ||
    (typeof root.id === 'string' && root.id) ||
    ''

  return {
    ...inner,
    id,
    handle: handle || undefined,
    terminal: handle || undefined,
    title:
      typeof inner.title === 'string' && inner.title
        ? inner.title
        : typeof root.title === 'string' && root.title
          ? root.title
          : undefined,
    cwd: typeof inner.cwd === 'string' ? inner.cwd : undefined,
    worktreeId: typeof inner.worktreeId === 'string' ? inner.worktreeId : undefined,
    cols: typeof inner.cols === 'number' ? inner.cols : undefined,
    rows: typeof inner.rows === 'number' ? inner.rows : undefined,
    agentId:
      typeof inner.agentId === 'string' || inner.agentId === null
        ? (inner.agentId as string | null)
        : undefined,
    running: typeof inner.running === 'boolean' ? inner.running : undefined
  }
}

export const terminalApi = {
  list: async (worktree?: string): Promise<TerminalSessionInfo[]> => {
    const raw = await orcaRpc.call<unknown>('terminal.list', worktree ? { worktree } : {})
    const list = Array.isArray(raw)
      ? raw
      : typeof raw === 'object' && raw !== null && Array.isArray((raw as { terminals?: unknown[] }).terminals)
        ? (raw as { terminals: unknown[] }).terminals
        : []
    return list.map(normalizeTerminalSessionInfo).filter((t) => Boolean(t.handle || t.id))
  },
  create: async (params: {
    worktree?: string
    cwd?: string
    worktreeId?: string
    title?: string
    command?: string
    cols?: number
    rows?: number
  }): Promise<TerminalSessionInfo> => {
    const worktree =
      params.worktree ?? (params.worktreeId ? `id:${params.worktreeId}` : params.cwd)
    const raw = await orcaRpc.call<unknown>('terminal.create', {
      ...(worktree ? { worktree } : {}),
      ...(params.title ? { title: params.title } : {}),
      ...(params.command ? { command: params.command } : {}),
      ...(params.cols ? { cols: params.cols } : {}),
      ...(params.rows ? { rows: params.rows } : {})
    })
    return normalizeTerminalSessionInfo(raw)
  },
  close: (terminal: string) => orcaRpc.call<void>('terminal.close', { terminal }),
  stop: (worktree: string) => orcaRpc.call<void>('terminal.stop', { worktree }),
  rename: (terminal: string, title: string) =>
    orcaRpc.call<void>('terminal.rename', { terminal, title }),
  send: (terminal: string, text: string, opts?: { enter?: boolean; interrupt?: boolean }) =>
    orcaRpc.call<void>('terminal.send', {
      terminal,
      text,
      ...(opts?.enter !== undefined ? { enter: opts.enter } : {}),
      ...(opts?.interrupt !== undefined ? { interrupt: opts.interrupt } : {})
    }),
  read: (terminal: string) => orcaRpc.call<string>('terminal.read', { terminal }),
  clearBuffer: (terminal: string) => orcaRpc.call<void>('terminal.clearBuffer', { terminal }),
  resizeForClient: (params: {
    terminal: string
    mode: 'mobile-fit' | 'restore'
    cols?: number
    rows?: number
    clientId: string
  }) => orcaRpc.call<void>('terminal.resizeForClient', params),
  updateViewport: async (terminal: string, cols: number, rows: number, clientId = 'ipad-client') => {
    try {
      await orcaRpc.call<void>('terminal.updateViewport', { terminal, cols, rows })
    } catch {
      await orcaRpc.call<void>('terminal.resizeForClient', {
        terminal,
        mode: 'mobile-fit',
        cols,
        rows,
        clientId
      })
    }
  },
  ackOutput: (streamToken: string, units: number) =>
    orcaRpc.call<void>('terminal.ackOutput', { streamToken, units }),
  subscribe: (
    params: {
      terminal: string
      client?: { id: string; type: 'mobile' | 'desktop' }
      viewport?: { cols: number; rows: number }
      capabilities?: {
        terminalBinaryStream?: 1
        desktopViewportClaims?: 1
        outputAck?: 1
      }
      resume?: { streamToken: string; units: number }
    },
    handlers: RpcSubscriptionHandlers<unknown>
  ): RpcSubscriptionHandle => orcaRpc.subscribe('terminal.subscribe', params, handlers),
  unsubscribe: (terminal: string) => orcaRpc.call<void>('terminal.unsubscribe', { terminal }),
  openMultiplex: (handlers: RpcSubscriptionHandlers<unknown>): RpcSubscriptionHandle =>
    orcaRpc.subscribe('terminal.multiplex', {}, handlers),
  ensureAgentSession: async (params: {
    worktree: string
    agent: string
  }): Promise<TerminalSessionInfo> => {
    const raw = await orcaRpc.call<unknown>('terminal.ensureAgentSession', params)
    return normalizeTerminalSessionInfo(raw)
  },
  createAgentSession: async (params: {
    worktree?: string
    worktreeId?: string
    cwd?: string
    agent?: string
    agentId?: string
  }): Promise<TerminalSessionInfo> => {
    const worktree =
      params.worktree ?? (params.worktreeId ? `id:${params.worktreeId}` : params.cwd ?? '')
    const agent = params.agent ?? params.agentId ?? 'claude'
    const raw = await orcaRpc.call<unknown>('terminal.createAgentSession', {
      clientOperationId: generateAgentOperationId(),
      worktree,
      agent
    })
    return normalizeTerminalSessionInfo(raw)
  }
}

// ---------------------------------------------------------------------------
// Structured AI Agent Sessions + AI Vault
// ---------------------------------------------------------------------------

export const agentApi = {
  listRegisteredAgents: () => orcaRpc.call<unknown>('agentSession.agents', {}),
  modelCatalog: (agent: string, sessionId?: string, worktree?: string) =>
    orcaRpc.call<unknown>('agentSession.modelCatalog', {
      agent,
      ...(sessionId ? { sessionId } : {}),
      ...(worktree ? { worktree } : {})
    }),
  create: async (params: {
    worktree?: string
    cwd?: string
    agent?: string
    agentId?: string
    firstMessage?: unknown
    prompt?: string
    options?: Record<string, string>
  }): Promise<AgentSessionSummary> => {
    const sessionId = generateUuid()
    const worktree = params.worktree ?? params.cwd ?? ''
    const agent = params.agent ?? params.agentId ?? 'claude'
    const firstMessage =
      params.firstMessage ??
      (params.prompt
        ? { kind: 'message', role: 'user', blocks: [{ type: 'text', text: params.prompt }] }
        : undefined)
    const body = {
      worktree,
      agent,
      ...(firstMessage ? { firstMessage } : {}),
      ...(params.options ? { options: params.options } : {})
    }
    const envelope = await createMutationEnvelope(sessionId, body, null)
    return orcaRpc.call<AgentSessionSummary>('agentSession.create', {
      envelope,
      ...body
    })
  },
  ensure: (params: { worktree?: string; cwd?: string; agent?: string; sessionId?: string }) =>
    orcaRpc.call<AgentSessionSummary>('agentSession.ensure', params),
  history: (
    sessionId: string,
    direction: 'tail' | 'before' | 'after' = 'tail',
    cursor?: string,
    limit?: number
  ) =>
    orcaRpc.call<unknown>('agentSession.history', {
      sessionId,
      direction,
      ...(cursor ? { cursor } : {}),
      ...(limit !== undefined ? { limit } : {})
    }),
  send: async (params: {
    sessionId: string
    text: string
    options?: Record<string, string>
    selection?: Record<string, unknown>
    expectedRuntimeFence?: string | null
  }) => {
    const body = {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: params.text }]
    }
    const payload = {
      body,
      ...(params.options ? { options: params.options } : {}),
      ...(params.selection ? { selection: params.selection } : {})
    }
    const envelope = await createMutationEnvelope(
      params.sessionId,
      payload,
      params.expectedRuntimeFence ?? null
    )
    return orcaRpc.call<unknown>('agentSession.send', {
      envelope,
      ...payload
    })
  },
  cancel: async (sessionId: string, expectedRuntimeFence: string | null = null) => {
    const envelope = await createMutationEnvelope(sessionId, { op: 'cancel' }, expectedRuntimeFence)
    return orcaRpc.call<void>('agentSession.cancel', { envelope })
  },
  close: (sessionId: string) => orcaRpc.call<void>('agentSession.close', { sessionId }),
  delete: (sessionId: string) => orcaRpc.call<void>('agentSession.delete', { sessionId }),
  rename: (sessionId: string, name: string) =>
    orcaRpc.call<void>('agentSession.rename', { sessionId, name }),
  setOption: async (
    sessionId: string,
    key: string,
    value: unknown,
    expectedRuntimeFence: string | null = null
  ) => {
    const strVal = String(value)
    const envelope = await createMutationEnvelope(
      sessionId,
      { key, value: strVal },
      expectedRuntimeFence
    )
    return orcaRpc.call<void>('agentSession.setOption', { envelope, key, value: strVal })
  },
  commands: (sessionId: string) => orcaRpc.call<unknown>('agentSession.commands', { sessionId }),
  respondToApproval: async (params: {
    sessionId: string
    itemId: string
    expectedRevision: number
    optionId: string
    feedback?: string
    expectedRuntimeFence?: string | null
  }) => {
    const payload = {
      itemId: params.itemId,
      expectedRevision: params.expectedRevision,
      optionId: params.optionId,
      ...(params.feedback !== undefined ? { feedback: params.feedback } : {})
    }
    const envelope = await createMutationEnvelope(
      params.sessionId,
      payload,
      params.expectedRuntimeFence ?? null
    )
    return orcaRpc.call<void>('agentSession.respondToApproval', { envelope, ...payload })
  },
  respondToQuestion: async (params: {
    sessionId: string
    itemId: string
    expectedRevision: number
    optionId?: string
    answers?: Record<string, unknown> | string | string[]
    expectedRuntimeFence?: string | null
  }) => {
    const payload = {
      itemId: params.itemId,
      expectedRevision: params.expectedRevision,
      ...(params.optionId !== undefined ? { optionId: params.optionId } : {}),
      ...(params.answers !== undefined ? { answers: params.answers } : {})
    }
    const envelope = await createMutationEnvelope(
      params.sessionId,
      payload,
      params.expectedRuntimeFence ?? null
    )
    return orcaRpc.call<void>('agentSession.respondToQuestion', { envelope, ...payload })
  },
  rewind: (sessionId: string, checkpointId: string) =>
    orcaRpc.call<void>('agentSession.rewind', { sessionId, checkpointId }),
  subscribe: (
    sessionId: string,
    handlers: RpcSubscriptionHandlers<unknown>
  ): RpcSubscriptionHandle => orcaRpc.subscribe('agentSession.subscribe', { sessionId }, handlers),
  subscribeStatus: (handlers: RpcSubscriptionHandlers<unknown>): RpcSubscriptionHandle =>
    orcaRpc.subscribe('agentSession.subscribeStatus', {}, handlers),
  unsubscribe: (sessionId: string) =>
    orcaRpc.call<void>('agentSession.unsubscribe', { sessionId }),

  // AI Vault history
  listVaultSessions: (scopePaths?: string[], limit?: number) =>
    orcaRpc.call<unknown>('aiVault.listSessions', {
      ...(scopePaths && scopePaths.length > 0 ? { scopePaths } : {}),
      ...(limit !== undefined ? { limit } : {})
    }),
  searchVaultSessions: (query: string, scopePaths?: string[]) =>
    orcaRpc.call<unknown>('aiVault.searchSessions', {
      query,
      ...(scopePaths && scopePaths.length > 0 ? { scopePaths } : {})
    }),
  deleteVaultSession: (sessionId: string) =>
    orcaRpc.call<void>('aiVault.deleteSession', { sessionId })
}

// ---------------------------------------------------------------------------
// Git & Source Control
// ---------------------------------------------------------------------------

export const gitApi = {
  status: async (worktree: string): Promise<GitStatus> => {
    const raw = (await orcaRpc.call<Record<string, unknown>>('git.status', { worktree })) ?? {}
    const rawEntries = Array.isArray(raw.entries)
      ? (raw.entries as Array<Record<string, unknown>>)
      : []
    const entries: GitStatusEntry[] = rawEntries.map((e) => {
      const area = typeof e.area === 'string' ? e.area : undefined
      return {
        path: String(e.path ?? e.filePath ?? ''),
        status: String(e.status ?? 'M'),
        area,
        staged: area !== undefined ? area === 'staged' : Boolean(e.staged),
        ...(typeof e.origPath === 'string' ? { origPath: e.origPath } : {})
      }
    })
    const upstreamObj =
      typeof raw.upstreamStatus === 'object' && raw.upstreamStatus !== null
        ? (raw.upstreamStatus as Record<string, unknown>)
        : null
    return {
      ...raw,
      branch: String(raw.branch ?? raw.currentBranch ?? ''),
      upstream:
        typeof upstreamObj?.upstreamName === 'string'
          ? upstreamObj.upstreamName
          : typeof raw.upstream === 'string'
            ? raw.upstream
            : null,
      ahead:
        typeof upstreamObj?.ahead === 'number'
          ? upstreamObj.ahead
          : typeof raw.ahead === 'number'
            ? raw.ahead
            : 0,
      behind:
        typeof upstreamObj?.behind === 'number'
          ? upstreamObj.behind
          : typeof raw.behind === 'number'
            ? raw.behind
            : 0,
      entries
    }
  },

  diff: async (
    worktree: string,
    filePath: string,
    staged = false
  ): Promise<GitDiffFile> => {
    const raw = (await orcaRpc.call<Record<string, unknown>>('git.diff', {
      worktree,
      filePath,
      staged
    })) ?? {}
    if (raw.kind === 'text') {
      const originalContent = typeof raw.originalContent === 'string' ? raw.originalContent : ''
      const modifiedContent = typeof raw.modifiedContent === 'string' ? raw.modifiedContent : ''
      return {
        path: filePath,
        kind: 'text',
        originalContent,
        modifiedContent,
        patch: createUnifiedDiff(filePath, originalContent, modifiedContent),
        binary: false
      }
    }
    return {
      path: filePath,
      kind: typeof raw.kind === 'string' ? raw.kind : undefined,
      patch: typeof raw.patch === 'string' ? raw.patch : '',
      binary: raw.kind === 'binary' || Boolean(raw.binary)
    }
  },

  branchDiff: (worktree: string, baseRef?: string) =>
    orcaRpc.call<GitDiffFile[]>('git.branchDiff', {
      worktree,
      ...(baseRef ? { baseRef } : {})
    }),

  stage: (worktree: string, filePath: string) =>
    orcaRpc.call<void>('git.stage', { worktree, filePath }),
  unstage: (worktree: string, filePath: string) =>
    orcaRpc.call<void>('git.unstage', { worktree, filePath }),
  bulkStage: (worktree: string, filePaths: string[]) =>
    orcaRpc.call<void>('git.bulkStage', { worktree, filePaths }),
  bulkUnstage: (worktree: string, filePaths: string[]) =>
    orcaRpc.call<void>('git.bulkUnstage', { worktree, filePaths }),
  discard: (worktree: string, filePath: string) =>
    orcaRpc.call<void>('git.discard', { worktree, filePath }),
  commit: (worktree: string, message: string, amend = false) =>
    orcaRpc.call<unknown>('git.commit', { worktree, message, ...(amend ? { amend: true } : {}) }),
  generateCommitMessage: (worktree: string) =>
    orcaRpc.call<{ message: string }>('git.generateCommitMessage', { worktree }),
  push: (worktree: string, opts?: Record<string, unknown>) =>
    orcaRpc.call<unknown>('git.push', { worktree, ...(opts ?? {}) }),
  pull: (worktree: string) => orcaRpc.call<unknown>('git.pull', { worktree }),
  fetch: (worktree: string) => orcaRpc.call<unknown>('git.fetch', { worktree }),

  localBranches: async (worktree: string): Promise<LocalBranchesResult> => {
    const res = (await orcaRpc.call<Record<string, unknown>>('git.localBranches', {
      worktree
    })) ?? {}
    return {
      current: typeof res.current === 'string' ? res.current : null,
      branches: Array.isArray(res.branches) ? (res.branches as string[]) : []
    }
  },

  switchBranch: (
    worktree: string,
    branch: string,
    kind: 'local' | 'remote' | 'new' = 'local'
  ) =>
    orcaRpc.call<void>('git.switchBranch', {
      worktree,
      target: { kind, name: branch }
    }),

  createBranch: (worktree: string, branch: string, fromRef?: string) =>
    orcaRpc.call<void>('git.createBranch', {
      worktree,
      branch,
      ...(fromRef ? { fromRef } : {})
    }),

  history: async (
    worktree: string,
    limit = 60,
    skip = 0
  ): Promise<GitCommitEntry[]> => {
    const raw = (await orcaRpc.call<unknown>('git.history', {
      worktree,
      limit,
      skip
    })) as { items?: Array<Record<string, unknown>> } | Array<Record<string, unknown>> | null
    const items = Array.isArray(raw)
      ? raw
      : Array.isArray(raw?.items)
        ? raw.items
        : []
    return items.map((item) => {
      const hash = String(item.id ?? item.hash ?? '')
      const shortHash =
        typeof item.displayId === 'string'
          ? item.displayId
          : typeof item.shortHash === 'string'
            ? item.shortHash
            : hash.slice(0, 7)
      const subject = String(item.subject ?? item.message ?? '')
      const refsRaw = Array.isArray(item.references)
        ? item.references
        : Array.isArray(item.refs)
          ? item.refs
          : []
      const refs = refsRaw
        .map((r) => (typeof r === 'string' ? r : typeof (r as { name?: unknown })?.name === 'string' ? (r as { name: string }).name : ''))
        .filter(Boolean)
      return {
        hash,
        shortHash,
        parents: Array.isArray(item.parentIds)
          ? (item.parentIds as string[])
          : Array.isArray(item.parents)
            ? (item.parents as string[])
            : [],
        author: String(item.author ?? ''),
        date: String(item.timestamp ?? item.date ?? ''),
        message: subject,
        subject,
        refs
      }
    })
  },

  commitCompare: (worktree: string, commitId: string) =>
    orcaRpc.call<unknown>('git.commitCompare', { worktree, commitId }),

  commitDiff: async (
    worktree: string,
    filePath: string,
    commitOid: string,
    parentOid?: string
  ): Promise<GitDiffFile> => {
    const raw = (await orcaRpc.call<Record<string, unknown>>('git.commitDiff', {
      worktree,
      filePath,
      commitOid,
      ...(parentOid ? { parentOid } : {})
    })) ?? {}
    if (raw.kind === 'text') {
      const originalContent = typeof raw.originalContent === 'string' ? raw.originalContent : ''
      const modifiedContent = typeof raw.modifiedContent === 'string' ? raw.modifiedContent : ''
      return {
        path: filePath,
        kind: 'text',
        originalContent,
        modifiedContent,
        patch: createUnifiedDiff(filePath, originalContent, modifiedContent),
        binary: false
      }
    }
    return {
      path: filePath,
      kind: typeof raw.kind === 'string' ? raw.kind : undefined,
      patch: typeof raw.patch === 'string' ? raw.patch : '',
      binary: raw.kind === 'binary' || Boolean(raw.binary)
    }
  }
}

// ---------------------------------------------------------------------------
// Filesystem & Ripgrep Search
// ---------------------------------------------------------------------------

function splitWorktreeAndRelativePath(
  worktreeOrPath: string,
  relativePath?: string
): { worktree: string; relativePath: string } {
  if (relativePath !== undefined) {
    return { worktree: worktreeOrPath, relativePath }
  }
  const idx = worktreeOrPath.lastIndexOf('/')
  if (idx > 0) {
    return {
      worktree: worktreeOrPath.slice(0, idx),
      relativePath: worktreeOrPath.slice(idx + 1)
    }
  }
  return { worktree: worktreeOrPath, relativePath: '' }
}

export const filesApi = {
  readDir: async (worktree: string, relativePath = ''): Promise<FileEntry[]> => {
    const raw = (await orcaRpc.call<unknown>('files.readDir', {
      worktree,
      relativePath
    })) as Array<Record<string, unknown>> | { entries?: Array<Record<string, unknown>> } | null
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.entries) ? raw.entries : []
    return list.map((e) => {
      const name = String(e.name ?? '')
      const isDirectory = Boolean(e.isDirectory ?? e.kind === 'directory')
      const isSymlink = Boolean(e.isSymlink ?? e.kind === 'symlink')
      const rel = relativePath ? `${relativePath.replace(/\/+$/, '')}/${name}` : name
      return {
        name,
        isDirectory,
        isSymlink,
        kind: isDirectory ? 'directory' : isSymlink ? 'symlink' : 'file',
        relativePath: rel,
        path: typeof e.path === 'string' ? e.path : rel,
        ...(typeof e.size === 'number' ? { size: e.size } : {}),
        ...(typeof e.mtimeMs === 'number' ? { mtimeMs: e.mtimeMs } : {})
      }
    })
  },
  list: (worktree: string) => orcaRpc.call<FileEntry[]>('files.list', { worktree }),
  read: (worktreeOrPath: string, relativePath?: string) =>
    orcaRpc.call<{ content: string; encoding?: string }>(
      'files.read',
      splitWorktreeAndRelativePath(worktreeOrPath, relativePath)
    ),
  write: (worktreeOrPath: string, relativePathOrContent: string, content?: string) => {
    if (content !== undefined) {
      return orcaRpc.call<void>('files.write', {
        worktree: worktreeOrPath,
        relativePath: relativePathOrContent,
        content
      })
    }
    const target = splitWorktreeAndRelativePath(worktreeOrPath)
    return orcaRpc.call<void>('files.write', {
      worktree: target.worktree,
      relativePath: target.relativePath,
      content: relativePathOrContent
    })
  },
  createFile: (worktree: string, relativePath: string, content = '') =>
    orcaRpc.call<void>('files.createFile', { worktree, relativePath, content }),
  createDir: (worktree: string, relativePath: string) =>
    orcaRpc.call<void>('files.createDir', { worktree, relativePath }),
  delete: (worktree: string, relativePath: string) =>
    orcaRpc.call<void>('files.delete', { worktree, relativePath }),
  rename: (worktree: string, oldRelativePath: string, newRelativePath: string) =>
    orcaRpc.call<void>('files.rename', { worktree, oldRelativePath, newRelativePath }),
  stat: (worktreeOrPath: string, relativePath?: string) =>
    orcaRpc.call<FileEntry>(
      'files.stat',
      splitWorktreeAndRelativePath(worktreeOrPath, relativePath)
    ),
  search: async (
    worktree: string,
    query: string,
    opts?: {
      caseSensitive?: boolean
      useRegex?: boolean
      wholeWord?: boolean
      maxResults?: number
      includePattern?: string
      excludePattern?: string
    }
  ): Promise<SearchMatch[]> => {
    const raw = (await orcaRpc.call<unknown>('files.search', {
      worktree,
      query,
      ...(opts ?? {})
    })) as
      | Array<Record<string, unknown>>
      | { files?: Array<{ relativePath?: string; filePath?: string; matches?: Array<Record<string, unknown>> }> }
      | null
    if (!raw) return []
    if (Array.isArray(raw)) {
      return raw.map((m) => {
        const rel = String(m.relativePath ?? m.path ?? m.filePath ?? '')
        return {
          filePath: String(m.filePath ?? rel),
          relativePath: rel,
          path: rel,
          line: Number(m.line ?? m.lineNumber ?? 1),
          column: typeof m.column === 'number' ? m.column : undefined,
          text: String(m.text ?? m.lineContent ?? '')
        }
      })
    }
    const flat: SearchMatch[] = []
    for (const file of raw.files ?? []) {
      const rel = String(file.relativePath ?? file.filePath ?? '')
      const fp = String(file.filePath ?? rel)
      for (const m of file.matches ?? []) {
        flat.push({
          filePath: fp,
          relativePath: rel,
          path: rel,
          line: Number(m.line ?? m.lineNumber ?? 1),
          column: typeof m.column === 'number' ? m.column : undefined,
          text: String(m.text ?? m.lineContent ?? '')
        })
      }
    }
    return flat
  },
  searchPaths: (worktree: string, query: string) =>
    orcaRpc.call<string[]>('files.searchPaths', { worktree, query }),
  watch: (
    worktree: string,
    handlers: RpcSubscriptionHandlers<unknown>
  ): RpcSubscriptionHandle => orcaRpc.subscribe('files.watch', { worktree }, handlers),
  unwatch: (subscriptionId: string) => orcaRpc.call<void>('files.unwatch', { subscriptionId })
}

// ---------------------------------------------------------------------------
// Core Top-Level Views: Tasks, Activity, Automations, Artifacts, Skills, Plugins, Space, Bots, Settings
// ---------------------------------------------------------------------------

function extractTaskArray(raw: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(raw)) {
    return raw.filter((v): v is Record<string, unknown> => typeof v === 'object' && v !== null)
  }
  if (typeof raw === 'object' && raw !== null) {
    const obj = raw as Record<string, unknown>
    for (const key of ['items', 'issues', 'workItems', 'nodes', 'results']) {
      if (Array.isArray(obj[key])) {
        return (obj[key] as unknown[]).filter(
          (v): v is Record<string, unknown> => typeof v === 'object' && v !== null
        )
      }
    }
  }
  return []
}

function asTaskText(val: unknown): string {
  if (typeof val === 'string') return val
  if (typeof val === 'number' || typeof val === 'boolean') return String(val)
  if (typeof val === 'object' && val !== null) {
    const o = val as Record<string, unknown>
    for (const k of ['name', 'displayName', 'login', 'title', 'label', 'key', 'identifier', 'email', 'id']) {
      if (typeof o[k] === 'string' && o[k]) return o[k] as string
    }
  }
  return ''
}

function asTaskLabels(val: unknown): string[] {
  if (!Array.isArray(val)) return []
  return val
    .map((entry) => asTaskText(entry))
    .map((s) => s.trim())
    .filter(Boolean)
}

function asTaskAssignee(raw: Record<string, unknown>): string | undefined {
  const direct = asTaskText(raw.assignee)
  if (direct) return direct
  if (Array.isArray(raw.assignees) && raw.assignees.length > 0) {
    const names = raw.assignees.map((a) => asTaskText(a)).filter(Boolean)
    if (names.length > 0) return names.join(', ')
  }
  return undefined
}

export function normalizeGitHubTaskItem(
  raw: Record<string, unknown>,
  repoId?: string,
  idx = 0
): TaskItem {
  const num = typeof raw.number === 'number' ? raw.number : undefined
  const type = raw.type === 'pr' ? 'pr' : 'issue'
  const key =
    asTaskText(raw.key) ||
    asTaskText(raw.identifier) ||
    (num !== undefined ? `#${num}` : String(raw.id ?? idx + 1))
  const id = String(raw.id ?? `gh:${repoId ?? 'repo'}:${type}:${num ?? idx}`)
  const stateObj =
    typeof raw.state === 'object' && raw.state !== null
      ? (raw.state as Record<string, unknown>)
      : null
  const state = asTaskText(raw.state) || 'open'
  const stateColor = typeof stateObj?.color === 'string' ? stateObj.color : undefined
  const assignee = asTaskAssignee(raw)
  const author = asTaskText(raw.author) || undefined
  const labels = asTaskLabels(raw.labels)
  return {
    id,
    provider: 'github',
    type,
    key,
    title: asTaskText(raw.title) || 'Untitled',
    state,
    ...(stateColor ? { stateColor } : {}),
    ...(typeof raw.url === 'string' && raw.url ? { url: raw.url } : {}),
    ...(assignee ? { assignee } : {}),
    ...(author ? { author } : {}),
    ...(typeof raw.branchName === 'string' && raw.branchName ? { branchName: raw.branchName } : {}),
    ...(typeof raw.body === 'string' && raw.body
      ? { description: raw.body }
      : typeof raw.description === 'string' && raw.description
        ? { description: raw.description }
        : {}),
    ...(repoId ? { repoId } : {}),
    labels,
    ...(typeof raw.updatedAt === 'string' ? { updatedAt: raw.updatedAt } : {})
  }
}

export function normalizeLinearTaskItem(raw: Record<string, unknown>, idx = 0): TaskItem {
  const key =
    asTaskText(raw.identifier) ||
    asTaskText(raw.key) ||
    String(raw.id ?? `LIN-${idx + 1}`)
  const id = String(raw.id ?? `linear:${key}:${idx}`)
  const stateObj =
    typeof raw.state === 'object' && raw.state !== null
      ? (raw.state as Record<string, unknown>)
      : null
  const state = asTaskText(raw.state) || 'Unknown'
  const stateColor = typeof stateObj?.color === 'string' ? stateObj.color : undefined
  const assignee = asTaskAssignee(raw)
  const teamName = asTaskText(raw.team) || undefined
  const labels = asTaskLabels(raw.labels)
  return {
    id,
    provider: 'linear',
    type: 'issue',
    key,
    title: asTaskText(raw.title) || 'Untitled',
    state,
    ...(stateColor ? { stateColor } : {}),
    ...(typeof raw.url === 'string' && raw.url ? { url: raw.url } : {}),
    ...(assignee ? { assignee } : {}),
    ...(teamName ? { teamName } : {}),
    ...(typeof raw.branchName === 'string' && raw.branchName ? { branchName: raw.branchName } : {}),
    ...(typeof raw.description === 'string' && raw.description
      ? { description: raw.description }
      : {}),
    labels,
    ...(typeof raw.updatedAt === 'string' ? { updatedAt: raw.updatedAt } : {})
  }
}

export const tasksApi = {
  listGitHub: async (repo: string, opts?: Record<string, unknown>): Promise<TaskItem[]> => {
    const raw = await orcaRpc.call<unknown>('github.listWorkItems', {
      repo,
      limit: 50,
      ...(opts ?? {})
    })
    return extractTaskArray(raw).map((item, idx) => normalizeGitHubTaskItem(item, repo, idx))
  },
  prChecks: (repo: string, prNumber: number) =>
    orcaRpc.call<unknown>('github.prChecks', { repo, prNumber }),
  prForBranch: (repo: string, branch: string) =>
    orcaRpc.call<unknown>('github.prForBranch', { repo, branch }),
  listLinear: async (params?: Record<string, unknown>): Promise<TaskItem[]> => {
    const raw = await orcaRpc.call<unknown>('linear.listIssues', {
      limit: 50,
      ...(params ?? {})
    })
    return extractTaskArray(raw).map((item, idx) => normalizeLinearTaskItem(item, idx))
  },
  searchLinear: async (query: string): Promise<TaskItem[]> => {
    const raw = await orcaRpc.call<unknown>('linear.searchIssues', { query })
    return extractTaskArray(raw).map((item, idx) => normalizeLinearTaskItem(item, idx))
  },
  linearStatus: () => orcaRpc.call<unknown>('linear.status', {})
}

export const activityApi = {
  getMissed: async (lastSeenSeq = 0): Promise<ActivityNotification[]> => {
    const res = (await orcaRpc.call<unknown>('notifications.getMissedSince', {
      lastSeenSeq
    })) as { notifications?: ActivityNotification[] } | ActivityNotification[] | null
    if (Array.isArray(res)) return res
    return Array.isArray(res?.notifications) ? res.notifications : []
  },
  subscribe: (handlers: RpcSubscriptionHandlers<ActivityNotification>): RpcSubscriptionHandle =>
    orcaRpc.subscribe('notifications.subscribe', {}, handlers)
}

export const automationsApi = {
  list: () => orcaRpc.call<AutomationSummary[]>('automation.list', {}),
  show: (id: string) => orcaRpc.call<AutomationSummary>('automation.show', { id }),
  create: (params: {
    name: string
    prompt: string
    agentId: string
    rrule?: string
    dtstart?: string
    [key: string]: unknown
  }) => orcaRpc.call<AutomationSummary>('automation.create', params),
  update: (id: string, updates: Record<string, unknown>) =>
    orcaRpc.call<AutomationSummary>('automation.update', { id, updates }),
  delete: (id: string) => orcaRpc.call<void>('automation.delete', { id }),
  runNow: (id: string) => orcaRpc.call<unknown>('automation.runNow', { id }),
  runs: (id: string) => orcaRpc.call<unknown[]>('automation.runs', { id }),
  cancelRun: (runId: string) => orcaRpc.call<void>('automation.cancelRun', { runId })
}

export const artifactsApi = {
  list: (params?: Record<string, unknown>) =>
    orcaRpc.call<ArtifactSummary[]>('artifacts.list', params ?? {}),
  delete: (id: string) => orcaRpc.call<void>('artifacts.delete', { id }),
  share: (id: string) => orcaRpc.call<unknown>('artifacts.share', { id }),
  unshare: (id: string) => orcaRpc.call<void>('artifacts.unshare', { id }),
  getPublishedLink: (id: string) =>
    orcaRpc.call<{ url: string }>('artifacts.getPublishedLink', { id })
}

export const skillsApi = {
  discover: (params?: Record<string, unknown>) =>
    orcaRpc.call<SkillSummary[]>('skills.discover', params ?? {}),
  listManaged: () => orcaRpc.call<SkillSummary[]>('skills.listManagedInstalls', {}),
  install: (params: Record<string, unknown>) => orcaRpc.call<unknown>('skills.install', params),
  remove: (params: Record<string, unknown>) =>
    orcaRpc.call<void>('skills.removeInstall', params)
}

export const pluginsApi = {
  list: () => orcaRpc.call<PluginSummary[]>('plugins.list', {}),
  catalogList: () => orcaRpc.call<PluginSummary[]>('plugins.catalogList', {}),
  setEnabled: (pluginKey: string, enabled: boolean) =>
    orcaRpc.call<void>('plugins.setEnabled', { pluginKey, enabled }),
  install: (params: Record<string, unknown>) => orcaRpc.call<unknown>('plugins.install', params),
  uninstall: (pluginKey: string) => orcaRpc.call<void>('plugins.uninstall', { pluginKey }),
  restart: (pluginKey: string) => orcaRpc.call<void>('plugins.restart', { pluginKey }),
  getLogs: async (pluginKey: string): Promise<string[]> => {
    const res = (await orcaRpc.call<unknown>('plugins.getLogs', { pluginKey })) as
      | { lines?: string[] }
      | string[]
      | null
    if (Array.isArray(res)) return res
    return Array.isArray(res?.lines) ? res.lines : []
  }
}

export const spaceApi = {
  getCachedScan: () => orcaRpc.call<unknown>('workspaceCleanup.getCachedScan', {}),
  scan: (params?: Record<string, unknown>) =>
    orcaRpc.call<unknown>('workspaceCleanup.scan', params ?? {}),
  preview: (params?: Record<string, unknown>) =>
    orcaRpc.call<unknown>('workspaceCleanup.preview', params ?? {}),
  runNow: (params?: Record<string, unknown>) =>
    orcaRpc.call<unknown>('workspaceCleanup.runNow', params ?? {}),
  codexHistoryDiskUsage: () =>
    orcaRpc.call<unknown>('workspaceCleanup.codexHistoryDiskUsage', {})
}

export const botsApi = {
  listChats: (params?: Record<string, unknown>) => orcaRpc.call<unknown>('bots.chats', params ?? {}),
  items: (chat: string) => orcaRpc.call<unknown>('bots.items.list', { chat }),
  listWork: () => orcaRpc.call<unknown>('bots.work.list', {}),
  activity: (botId: string) => orcaRpc.call<unknown>('bots.activity', { botId }),
  connectors: () => orcaRpc.call<unknown>('bots.connectors', {})
}

export const settingsApi = {
  get: () => orcaRpc.call<Record<string, unknown>>('settings.get', {}),
  update: (patch: Record<string, unknown>) =>
    orcaRpc.call<Record<string, unknown>>('settings.update', patch),
  listAccounts: () => orcaRpc.call<unknown>('accounts.list', {}),
  getTerminalQuickCommands: () => orcaRpc.call<unknown>('settings.getTerminalQuickCommands', {}),
  updateTerminalQuickCommands: (commands: unknown) =>
    orcaRpc.call<void>('settings.updateTerminalQuickCommands', { commands })
}

// ---------------------------------------------------------------------------
// All 10 Private Fork Pages + iPad Web Parity (unwrapped via unwrapForkEnvelope)
// ---------------------------------------------------------------------------

async function forkCall<T = unknown>(method: string, params?: unknown): Promise<T> {
  const res = await orcaRpc.call<unknown>(method, params)
  return unwrapForkEnvelope<T>(res)
}

export const forkApi = {
  /** 1. Git Control (`fork.git-control.call` — all repo ops take `cwd: SafeAbsPath`) */
  gitControl: {
    call: <T = unknown>(params: Record<string, unknown>) =>
      forkCall<T>('fork.git-control.call', params),
    repoState: (cwd: string) =>
      forkCall<unknown>('fork.git-control.call', { op: 'repoState', cwd }),
    status: (cwd: string) =>
      forkCall<unknown>('fork.git-control.call', { op: 'status', cwd }),
    diff: (cwd: string, file: string, staged: boolean, untracked?: boolean) =>
      forkCall<unknown>('fork.git-control.call', {
        op: 'diff',
        cwd,
        file,
        staged,
        ...(untracked !== undefined ? { untracked } : {})
      }),
    stage: (cwd: string, paths?: string[], all?: boolean) =>
      forkCall<unknown>('fork.git-control.call', {
        op: 'stage',
        cwd,
        ...(paths ? { paths } : {}),
        ...(all !== undefined ? { all } : {})
      }),
    unstage: (cwd: string, paths?: string[], all?: boolean) =>
      forkCall<unknown>('fork.git-control.call', {
        op: 'unstage',
        cwd,
        ...(paths ? { paths } : {}),
        ...(all !== undefined ? { all } : {})
      }),
    discard: (cwd: string, paths: string[], untracked?: boolean) =>
      forkCall<unknown>('fork.git-control.call', {
        op: 'discard',
        cwd,
        paths,
        ...(untracked !== undefined ? { untracked } : {})
      }),
    commit: (cwd: string, message: string, opts?: { amend?: boolean; signoff?: boolean; pushAfter?: boolean }) =>
      forkCall<unknown>('fork.git-control.call', {
        op: 'commit',
        cwd,
        message,
        ...(opts?.amend !== undefined ? { amend: opts.amend } : {}),
        ...(opts?.signoff !== undefined ? { signoff: opts.signoff } : {}),
        ...(opts?.pushAfter !== undefined ? { pushAfter: opts.pushAfter } : {})
      }),
    aiCommitMessage: (cwd: string, agent: 'claude' | 'codex' | 'gemini' = 'claude', instructions?: string) =>
      forkCall<{ message: string }>('fork.git-control.call', {
        op: 'aiCommitMessage',
        cwd,
        agent,
        ...(instructions ? { instructions } : {})
      }),
    aiPreCommitReview: (cwd: string, agent: 'claude' | 'codex' | 'gemini' = 'claude') =>
      forkCall<{ review: string }>('fork.git-control.call', { op: 'aiPreCommitReview', cwd, agent }),
    preCommitCheck: (cwd: string) =>
      forkCall<unknown>('fork.git-control.call', { op: 'preCommitCheck', cwd }),
    fetch: (cwd: string, opts?: { remote?: string; prune?: boolean; all?: boolean }) =>
      forkCall<unknown>('fork.git-control.call', { op: 'fetch', cwd, ...(opts ?? {}) }),
    pull: (cwd: string, opts?: { mode?: 'merge' | 'rebase' | 'ff-only'; remote?: string; branch?: string }) =>
      forkCall<unknown>('fork.git-control.call', { op: 'pull', cwd, ...(opts ?? {}) }),
    push: (cwd: string, opts?: { remote?: string; branch?: string; forceWithLease?: boolean; tags?: boolean; setUpstream?: boolean }) =>
      forkCall<unknown>('fork.git-control.call', { op: 'push', cwd, ...(opts ?? {}) }),

    // Graph / Log / Refs / Branches
    log: (cwd: string, opts?: { limit?: number; skip?: number; all?: boolean; search?: string; searchMode?: 'all' | 'message' | 'author' | 'file' | 'hash'; ref?: string }) =>
      forkCall<unknown>('fork.git-control.call', { op: 'log', cwd, ...(opts ?? {}) }),
    commitShow: (cwd: string, hash: string) =>
      forkCall<unknown>('fork.git-control.call', { op: 'commitShow', cwd, hash }),
    commitFileDiff: (cwd: string, hash: string, file: string) =>
      forkCall<{ diff: string }>('fork.git-control.call', { op: 'commitFileDiff', cwd, hash, file }),
    refs: (cwd: string) =>
      forkCall<unknown>('fork.git-control.call', { op: 'refs', cwd }),
    checkout: (cwd: string, target: string, opts?: { autoStash?: boolean; createBranch?: boolean }) =>
      forkCall<unknown>('fork.git-control.call', { op: 'checkout', cwd, target, ...(opts ?? {}) }),
    branchCreate: (cwd: string, name: string, opts?: { startPoint?: string; checkout?: boolean }) =>
      forkCall<unknown>('fork.git-control.call', { op: 'branchCreate', cwd, name, ...(opts ?? {}) }),
    branchDelete: (cwd: string, name: string, opts?: { force?: boolean; deleteRemote?: boolean; remote?: string }) =>
      forkCall<unknown>('fork.git-control.call', { op: 'branchDelete', cwd, name, ...(opts ?? {}) }),
    merge: (cwd: string, branch: string, opts?: { noFf?: boolean; squash?: boolean }) =>
      forkCall<unknown>('fork.git-control.call', { op: 'merge', cwd, branch, ...(opts ?? {}) }),
    rebase: (cwd: string, onto: string) =>
      forkCall<unknown>('fork.git-control.call', { op: 'rebase', cwd, onto }),
    cherryPick: (cwd: string, hash: string) =>
      forkCall<unknown>('fork.git-control.call', { op: 'cherryPick', cwd, hash }),
    revert: (cwd: string, hash: string) =>
      forkCall<unknown>('fork.git-control.call', { op: 'revert', cwd, hash }),
    reset: (cwd: string, target: string, mode: 'soft' | 'mixed' | 'hard' = 'mixed') =>
      forkCall<unknown>('fork.git-control.call', { op: 'reset', cwd, target, mode }),

    // Stashes
    stashList: (cwd: string) =>
      forkCall<{ stashes: unknown[] }>('fork.git-control.call', { op: 'stashList', cwd }),
    stashPush: (cwd: string, message?: string, includeUntracked = true) =>
      forkCall<{ pushed: boolean }>('fork.git-control.call', {
        op: 'stashPush',
        cwd,
        ...(message ? { message } : {}),
        includeUntracked
      }),
    stashOp: (cwd: string, action: 'apply' | 'pop' | 'drop', index: number) =>
      forkCall<unknown>('fork.git-control.call', { op: 'stashOp', cwd, action, index }),
    stashShow: (cwd: string, index: number) =>
      forkCall<{ diff: string }>('fork.git-control.call', { op: 'stashShow', cwd, index }),

    // Reflog & Bisect
    reflogList: (cwd: string, limit = 60) =>
      forkCall<{ entries: unknown[] }>('fork.git-control.call', { op: 'reflogList', cwd, limit }),
    bisectAction: (cwd: string, action: 'start' | 'good' | 'bad' | 'skip' | 'reset', opts?: { badRef?: string; goodRef?: string }) =>
      forkCall<{ output: string }>('fork.git-control.call', { op: 'bisectAction', cwd, action, ...(opts ?? {}) }),

    // Conflicts & Sequencer
    conflictsList: (cwd: string) =>
      forkCall<{ files: string[] }>('fork.git-control.call', { op: 'conflictsList', cwd }),
    conflictRead: (cwd: string, file: string) =>
      forkCall<unknown>('fork.git-control.call', { op: 'conflictRead', cwd, file }),
    conflictWrite: (cwd: string, file: string, content: string, stage = true) =>
      forkCall<{ saved: boolean }>('fork.git-control.call', { op: 'conflictWrite', cwd, file, content, stage }),
    sequencerAction: (cwd: string, action: 'continue' | 'skip' | 'abort') =>
      forkCall<{ output: string }>('fork.git-control.call', { op: 'sequencerAction', cwd, action }),
    aiResolveConflict: (cwd: string, file: string, agent: 'claude' | 'codex' | 'gemini' = 'claude') =>
      forkCall<{ resolved: string }>('fork.git-control.call', { op: 'aiResolveConflict', cwd, file, agent }),

    // Reviews (PR / MR)
    forgeListReviews: (cwd: string, opts?: { scope?: 'forMe' | 'mine' | 'all'; state?: 'open' | 'all'; page?: number }) =>
      forkCall<{ provider: string; reviews: unknown[] }>('fork.git-control.call', {
        op: 'forgeListReviews',
        cwd,
        ...(opts ?? {})
      }),
    forgeReviewDetail: (cwd: string, number: number) =>
      forkCall<unknown>('fork.git-control.call', { op: 'forgeReviewDetail', cwd, number }),
    forgeCreateReview: (cwd: string, params: { title: string; body: string; targetBranch?: string; draft?: boolean }) =>
      forkCall<{ url: string }>('fork.git-control.call', { op: 'forgeCreateReview', cwd, ...params }),
    forgeApproveReview: (cwd: string, number: number) =>
      forkCall<{ approved: boolean }>('fork.git-control.call', { op: 'forgeApproveReview', cwd, number }),
    forgeCommentReview: (cwd: string, number: number, body: string) =>
      forkCall<{ commented: boolean }>('fork.git-control.call', { op: 'forgeCommentReview', cwd, number, body }),
    forgeMergeReview: (cwd: string, number: number, opts?: { squash?: boolean; deleteSource?: boolean; whenCiPasses?: boolean }) =>
      forkCall<{ merged: boolean }>('fork.git-control.call', { op: 'forgeMergeReview', cwd, number, ...(opts ?? {}) }),
    aiPreReviewBranch: (cwd: string, targetBranch: string, agent: 'claude' | 'codex' | 'gemini' = 'claude') =>
      forkCall<{ review: string }>('fork.git-control.call', { op: 'aiPreReviewBranch', cwd, targetBranch, agent }),

    // Pipelines / CI
    pipelinesList: (cwd: string, opts?: { branch?: string; limit?: number }) =>
      forkCall<{ provider: string; runs: unknown[] }>('fork.git-control.call', {
        op: 'pipelinesList',
        cwd,
        ...(opts ?? {})
      }),
    pipelineJobs: (cwd: string, runId: string) =>
      forkCall<{ jobs: unknown[] }>('fork.git-control.call', { op: 'pipelineJobs', cwd, runId }),
    pipelineJobLog: (cwd: string, runId: string, jobId: string) =>
      forkCall<{ log: string }>('fork.git-control.call', { op: 'pipelineJobLog', cwd, runId, jobId }),
    pipelineAction: (cwd: string, runId: string, action: 'retry' | 'cancel') =>
      forkCall<unknown>('fork.git-control.call', { op: 'pipelineAction', cwd, runId, action }),

    // Worktrees
    worktreesList: (cwd: string) =>
      forkCall<{ worktrees: unknown[] }>('fork.git-control.call', { op: 'worktreesList', cwd }),
    worktreeAdd: (cwd: string, params: { path: string; branch?: string; newBranch?: string; base?: string }) =>
      forkCall<{ added: boolean }>('fork.git-control.call', { op: 'worktreeAdd', cwd, ...params }),
    worktreeRemove: (cwd: string, path: string, force?: boolean) =>
      forkCall<{ removed: boolean }>('fork.git-control.call', {
        op: 'worktreeRemove',
        cwd,
        path,
        ...(force !== undefined ? { force } : {})
      }),
    worktreeLock: (cwd: string, path: string, lock: boolean) =>
      forkCall<{ locked: boolean }>('fork.git-control.call', { op: 'worktreeLock', cwd, path, lock }),
    worktreePrune: (cwd: string) =>
      forkCall<{ pruned: boolean }>('fork.git-control.call', { op: 'worktreePrune', cwd })
  },

  /** 2. Plans (`fork.plans.call` — all 20 store + sidecar ops) */
  plans: {
    call: <T = unknown>(params: Record<string, unknown>) => forkCall<T>('fork.plans.call', params),
    listProjects: () =>
      forkCall<{ items: Array<{ path: string; name: string }> }>('fork.plans.call', {
        op: 'listProjects'
      }),
    sharedProjects: (cwd: string) =>
      forkCall<{
        current?: { name: string; path: string }
        items: Array<{ name: string; path: string }>
      }>('fork.plans.call', { op: 'sharedProjects', cwd }),
    list: (cwd: string, opts?: { includeArchived?: boolean; project?: string }) =>
      forkCall<unknown>('fork.plans.call', {
        op: 'list',
        cwd,
        ...(opts?.includeArchived !== undefined ? { includeArchived: opts.includeArchived } : {}),
        ...(opts?.project ? { project: opts.project } : {})
      }),
    show: (cwd: string, planId: string, project?: string) =>
      forkCall<unknown>('fork.plans.call', {
        op: 'show',
        cwd,
        planId,
        ...(project ? { project } : {})
      }),
    create: (params: {
      cwd: string
      title: string
      summary: string
      keywords: string
      description?: string
      status?: 'draft' | 'approved'
    }) => forkCall<unknown>('fork.plans.call', { op: 'createPlan', ...params }),
    update: (params: {
      cwd: string
      planId: string
      expectVersion: number
      title?: string
      summary?: string
      keywords?: string
      description?: string
      status?: 'draft' | 'approved' | 'done' | 'abandoned'
    }) => forkCall<unknown>('fork.plans.call', { op: 'updatePlan', ...params }),
    archive: (cwd: string, planId: string, expectVersion: number) =>
      forkCall<unknown>('fork.plans.call', { op: 'archivePlan', cwd, planId, expectVersion }),
    addTask: (
      cwd: string,
      planId: string,
      title: string,
      extra?: {
        description?: string
        phase?: string
        dependsOn?: string[]
        priority?: number
        labels?: string[]
      }
    ) => forkCall<unknown>('fork.plans.call', { op: 'addTask', cwd, planId, title, ...(extra ?? {}) }),
    updateTask: (params: {
      cwd: string
      planId: string
      taskId: string
      expectVersion: number
      status?: 'open' | 'in-progress' | 'blocked' | 'done'
      title?: string
      description?: string
      phase?: string
      priority?: number | null
      labels?: string[]
      dependsOn?: string[]
      result?: string
      evidence?: string[]
    }) => forkCall<unknown>('fork.plans.call', { op: 'updateTask', ...params }),
    deleteTask: (cwd: string, planId: string, taskId: string, expectVersion: number) =>
      forkCall<unknown>('fork.plans.call', {
        op: 'deleteTask',
        cwd,
        planId,
        taskId,
        expectVersion
      }),

    // Sidecar ops (presets, plan/task repo & preset bindings, run history)
    presetsList: () => forkCall<{ items: unknown[] }>('fork.plans.call', { op: 'presetsList' }),
    presetSave: (preset: Record<string, unknown>) =>
      forkCall<unknown>('fork.plans.call', { op: 'presetSave', preset }),
    presetDelete: (presetId: string) =>
      forkCall<{ id: string; deleted: true }>('fork.plans.call', { op: 'presetDelete', presetId }),
    sidecarGet: (planId: string) =>
      forkCall<unknown>('fork.plans.call', { op: 'planSidecarGet', planId }),
    planPresetSet: (planId: string, presetId: string | null) =>
      forkCall<unknown>('fork.plans.call', { op: 'planPresetSet', planId, presetId }),
    taskPresetSet: (planId: string, taskId: string, presetId: string | null) =>
      forkCall<unknown>('fork.plans.call', { op: 'taskPresetSet', planId, taskId, presetId }),
    planReposSet: (planId: string, repoIds: string[]) =>
      forkCall<unknown>('fork.plans.call', { op: 'planReposSet', planId, repoIds }),
    taskRepoSet: (planId: string, taskId: string, repoId: string | null) =>
      forkCall<unknown>('fork.plans.call', { op: 'taskRepoSet', planId, taskId, repoId }),
    runAdd: (planId: string, run: Record<string, unknown>) =>
      forkCall<unknown>('fork.plans.call', { op: 'runAdd', planId, run }),
    runUpdate: (
      planId: string,
      runId: string,
      patch: Record<string, unknown>,
      attempt?: number
    ) =>
      forkCall<unknown>('fork.plans.call', {
        op: 'runUpdate',
        planId,
        runId,
        ...(attempt !== undefined ? { attempt } : {}),
        patch
      })
  },

  /** 3. Reports — agent-store records served through `fork.plans.call` record ops */
  reports: {
    call: <T = unknown>(params: Record<string, unknown>) => forkCall<T>('fork.plans.call', params),
    recordsList: (
      cwd: string,
      opts?: { kind?: string; includeArchived?: boolean; cursor?: number; project?: string }
    ) =>
      forkCall<{ items: unknown[]; nextCursor?: string | number }>('fork.plans.call', {
        op: 'recordsList',
        cwd,
        ...(opts?.kind ? { kind: opts.kind } : {}),
        ...(opts?.includeArchived !== undefined ? { includeArchived: opts.includeArchived } : {}),
        ...(opts?.cursor !== undefined ? { cursor: opts.cursor } : {}),
        ...(opts?.project ? { project: opts.project } : {})
      }),
    recordsShow: (cwd: string, recordId: string, project?: string) =>
      forkCall<unknown>('fork.plans.call', {
        op: 'recordsShow',
        cwd,
        recordId,
        ...(project ? { project } : {})
      }),
    recordsArchive: (cwd: string, recordId: string, expectVersion: number, archived: boolean) =>
      forkCall<unknown>('fork.plans.call', {
        op: 'recordsArchive',
        cwd,
        recordId,
        expectVersion,
        archived
      }),
    recordsUpdate: (cwd: string, recordId: string, expectVersion: number, body: string) =>
      forkCall<unknown>('fork.plans.call', {
        op: 'recordsUpdate',
        cwd,
        recordId,
        expectVersion,
        body
      })
  },

  /** 4. Orchestra (`fork.orchestra.call` — all 11 ops + server orchestration RPC proxy) */
  orchestra: {
    call: <T = unknown>(params: Record<string, unknown>) =>
      forkCall<T>('fork.orchestra.call', params),
    rpc: async <T = unknown>(
      method: string,
      params?: Record<string, unknown>,
      mutation = false
    ): Promise<{ result: T; requestId?: string }> => {
      const unwrapped = await forkCall<Record<string, unknown>>('fork.orchestra.call', {
        op: 'rpc',
        method,
        ...(params !== undefined ? { params } : {}),
        mutation
      })
      if (
        unwrapped &&
        typeof unwrapped === 'object' &&
        'result' in unwrapped
      ) {
        return {
          result: unwrapped.result as T,
          requestId: typeof unwrapped.requestId === 'string' ? unwrapped.requestId : undefined
        }
      }
      return { result: unwrapped as T }
    },
    listTerminals: () =>
      forkCall<Array<{ handle: string; title: string; branch: string; worktreePath: string }>>(
        'fork.orchestra.call',
        { op: 'terminals.list' }
      ),
    listRuns: () => forkCall<unknown[]>('fork.orchestra.call', { op: 'runs.list' }),
    listTemplates: () => forkCall<unknown[]>('fork.orchestra.call', { op: 'templates.list' }),
    saveTemplate: (template: Record<string, unknown>) =>
      forkCall<unknown>('fork.orchestra.call', { op: 'templates.save', template }),
    deleteTemplate: (id: string) =>
      forkCall<null>('fork.orchestra.call', { op: 'templates.delete', id }),
    templateVersions: (id: string) =>
      forkCall<Array<{ savedAt: number; template: Record<string, unknown> }>>(
        'fork.orchestra.call',
        { op: 'templates.versions', id }
      ),
    startRun: (params: {
      templateId: string
      environmentId?: string
      coordinator?: string
      objective?: string
      inputs?: Record<string, string>
      projectId?: string
      resumeFromRunId?: string
    }) =>
      forkCall<unknown>('fork.orchestra.call', {
        op: 'runs.start',
        environmentId: params.environmentId ?? 'fork-local-host',
        coordinator: params.coordinator ?? '',
        templateId: params.templateId,
        ...(params.objective ? { objective: params.objective } : {}),
        ...(params.inputs && Object.keys(params.inputs).length > 0 ? { inputs: params.inputs } : {}),
        ...(params.projectId ? { projectId: params.projectId } : {}),
        ...(params.resumeFromRunId ? { resumeFromRunId: params.resumeFromRunId } : {})
      }),
    decide: (params: {
      id: string
      nodeId: string
      decision: 'approve' | 'reject'
      answer?: string
    }) => forkCall<unknown>('fork.orchestra.call', { op: 'runs.decide', ...params }),
    cancelRun: (id: string) => forkCall<unknown>('fork.orchestra.call', { op: 'runs.cancel', id }),
    clearFinishedRuns: () =>
      forkCall<null>('fork.orchestra.call', { op: 'runs.clearFinished' })
  },

  /** 5. Skills & Agent Context (`fork.skills-context.call` — always wrapped in `{ request, confirmToken? }`) */
  skillsContext: {
    call: <T = unknown>(request: Record<string, unknown>, confirmToken?: string) =>
      forkCall<T>('fork.skills-context.call', {
        request,
        ...(confirmToken ? { confirmToken } : {})
      }),
    catalog: () => forkCall<unknown>('fork.skills-context.call', { request: { op: 'catalog' } }),
    showConfig: () =>
      forkCall<unknown>('fork.skills-context.call', { request: { op: 'showConfig' } }),
    sources: () => forkCall<unknown>('fork.skills-context.call', { request: { op: 'sources' } }),
    validate: (config?: Record<string, unknown>) =>
      forkCall<unknown>('fork.skills-context.call', {
        request: { op: 'validate', ...(config !== undefined ? { config } : {}) }
      }),
    resolve: (config?: Record<string, unknown>) =>
      forkCall<unknown>('fork.skills-context.call', {
        request: { op: 'resolve', ...(config !== undefined ? { config } : {}) }
      }),
    status: (target?: { kind: 'global' } | { kind: 'worktree'; id: string }) =>
      forkCall<unknown>('fork.skills-context.call', {
        request: { op: 'status', ...(target !== undefined ? { target } : {}) }
      }),
    preview: (
      target: { kind: 'global' } | { kind: 'worktree'; id: string },
      config?: Record<string, unknown>
    ) =>
      forkCall<unknown>('fork.skills-context.call', {
        request: { op: 'preview', target, ...(config !== undefined ? { config } : {}) }
      }),
    saveConfig: (config: Record<string, unknown>, confirmToken?: string) =>
      forkCall<unknown>('fork.skills-context.call', {
        request: { op: 'saveConfig', config },
        ...(confirmToken ? { confirmToken } : {})
      }),
    apply: (
      target: { kind: 'global' } | { kind: 'worktree'; id: string },
      confirmToken?: string
    ) =>
      forkCall<unknown>('fork.skills-context.call', {
        request: { op: 'apply', target },
        ...(confirmToken ? { confirmToken } : {})
      }),
    group: (
      params: {
        action: 'create' | 'update' | 'delete'
        name: string
        skills?: string[]
        extends?: string
        description?: string
        config?: Record<string, unknown>
      },
      confirmToken?: string
    ) =>
      forkCall<unknown>('fork.skills-context.call', {
        request: { op: 'group', ...params },
        ...(confirmToken ? { confirmToken } : {})
      })
  },

  /** 6. AI Memory Maintenance (`fork.memoryMaintenance.*`) */
  memoryMaintenance: {
    call: <T = unknown>(params: Record<string, unknown>) =>
      forkCall<T>('fork.memoryMaintenance.call', params),
    capabilities: () =>
      forkCall<unknown>('fork.memoryMaintenance.call', { op: 'capabilities' }),
    preview: (params: Record<string, unknown>) =>
      forkCall<unknown>('fork.memoryMaintenance.call', { op: 'preview', ...params }),
    browse: (
      agent: 'claude' | 'codex',
      scopePaths: string[],
      extra?: { query?: string; tryTask?: { prompt: string; file?: string } }
    ) =>
      forkCall<unknown>('fork.memoryMaintenance.browse', {
        op: 'browse',
        agent,
        hostId: 'local',
        scopePaths,
        ...(extra?.query ? { query: extra.query } : {}),
        ...(extra?.tryTask ? { tryTask: extra.tryTask } : {})
      }),
    cleanup: (
      op: 'classify' | 'archive' | 'delete' | 'summarizeDelete' | 'restore',
      params: Record<string, unknown>
    ) => forkCall<unknown>('fork.memoryMaintenance.cleanup', { op, hostId: 'local', ...params }),
    handoff: (
      op: 'measure' | 'summarize' | 'finish',
      params: Record<string, unknown>
    ) =>
      forkCall<unknown>('fork.memoryMaintenance.handoff', {
        op,
        ...(op !== 'finish' ? { hostId: 'local' } : {}),
        ...params
      }),
    history: async (): Promise<{ runs: unknown[]; stats: unknown }> => {
      const res = await forkCall<Record<string, unknown>>('fork.memoryMaintenance.history', null)
      return {
        runs: Array.isArray(res?.runs) ? res.runs : [],
        stats: res?.stats ?? null
      }
    },
    memory: (
      op: 'propose' | 'audit' | 'reopen' | 'apply' | 'discard',
      params: Record<string, unknown>
    ) =>
      forkCall<unknown>('fork.memoryMaintenance.memory', {
        op,
        ...(op === 'propose' || op === 'audit' || op === 'reopen' ? { hostId: 'local' } : {}),
        ...params
      }),
    triggers: (params: Record<string, unknown>) =>
      forkCall<unknown>('fork.memoryMaintenance.triggers', params)
  },

  /** 7. Prompt Refiner (`fork.promptRefiner.call`) */
  promptRefiner: {
    call: <T = unknown>(params: Record<string, unknown>) =>
      forkCall<T>('fork.promptRefiner.call', params),
    history: (cwd: string) =>
      forkCall<unknown>('fork.promptRefiner.call', { op: 'history', cwd }),
    refine: (params: {
      cwd: string
      roughPrompt: string
      targetModel?: string
      answered?: unknown[]
      agent?: string
      model?: string
    }) => forkCall<unknown>('fork.promptRefiner.call', { op: 'refine', ...params }),
    grill: (params: Record<string, unknown>) =>
      forkCall<unknown>('fork.promptRefiner.call', { op: 'grill', ...params })
  },

  /** 8. AI Usage (`accounts.list` / `accounts.subscribe` for rate limits + `usage.call` for token/cost analytics) */
  usage: {
    call: <T = unknown>(method: string, params?: Record<string, unknown>) =>
      orcaRpc.call<T>('usage.call', { method, ...(params !== undefined ? { params } : {}) }),
    getScanState: (prefix: 'claudeUsage' | 'codexUsage' | 'openCodeUsage' | 'museUsage') =>
      orcaRpc.call<unknown>('usage.call', { method: `${prefix}:getScanState` }),
    setAnalyticsEnabled: (
      prefix: 'claudeUsage' | 'codexUsage' | 'openCodeUsage' | 'museUsage',
      enabled: boolean
    ) => orcaRpc.call<unknown>('usage.call', { method: `${prefix}:setEnabled`, params: { enabled } }),
    refreshAnalytics: (
      prefix: 'claudeUsage' | 'codexUsage' | 'openCodeUsage' | 'museUsage',
      force = true
    ) => orcaRpc.call<unknown>('usage.call', { method: `${prefix}:refresh`, params: { force } }),
    getSnapshot: (
      prefix: 'claudeUsage' | 'codexUsage' | 'openCodeUsage' | 'museUsage',
      scope: 'orca' | 'all' = 'all',
      range: '7d' | '30d' | '90d' | 'all' = '30d',
      limit = 20
    ) =>
      orcaRpc.call<unknown>('usage.call', {
        method: `${prefix}:getSnapshot`,
        params: { scope, range, limit }
      }),
    claudeSummary: (scope: 'orca' | 'all' = 'all', range: '7d' | '30d' | '90d' | 'all' = '30d') =>
      orcaRpc.call<unknown>('usage.call', {
        method: 'claudeUsage:getSummary',
        params: { scope, range }
      }),
    codexSummary: (scope: 'orca' | 'all' = 'all', range: '7d' | '30d' | '90d' | 'all' = '30d') =>
      orcaRpc.call<unknown>('usage.call', {
        method: 'codexUsage:getSummary',
        params: { scope, range }
      }),
    openCodeSummary: (scope: 'orca' | 'all' = 'all', range: '7d' | '30d' | '90d' | 'all' = '30d') =>
      orcaRpc.call<unknown>('usage.call', {
        method: 'openCodeUsage:getSummary',
        params: { scope, range }
      }),
    museSummary: (scope: 'orca' | 'all' = 'all', range: '7d' | '30d' | '90d' | 'all' = '30d') =>
      orcaRpc.call<unknown>('usage.call', {
        method: 'museUsage:getSummary',
        params: { scope, range }
      }),
    accounts: <T = unknown>(params?: {
      refreshUsage?: boolean
      refreshStaleUsage?: boolean
      refreshProvider?: 'grok' | 'cursor' | 'copilot' | 'opencode-go' | 'zcode' | 'deepseek'
      displayedAccounts?: Array<'claude' | 'codex'>
    }) => orcaRpc.call<T>('accounts.list', params ?? { refreshUsage: true }),
    subscribeAccounts: (handlers: RpcSubscriptionHandlers<unknown>): RpcSubscriptionHandle =>
      orcaRpc.subscribe('accounts.subscribe', null, handlers),
    selectClaude: (accountId: string | null) =>
      orcaRpc.call<unknown>('accounts.selectClaude', { accountId }),
    selectCodex: (accountId: string | null) =>
      orcaRpc.call<unknown>('accounts.selectCodex', { accountId })
  },

  /** 9. Engineering Mastery (`fork.mastery.call` — always includes `hostId: 'local'`) */
  mastery: {
    call: <T = unknown>(
      op:
        | 'listPrograms'
        | 'getProgram'
        | 'createProgram'
        | 'listSessions'
        | 'getSession'
        | 'mentorTurn'
        | 'evaluateEvidence'
        | string,
      params?: Record<string, unknown>
    ) =>
      forkCall<T>('fork.mastery.call', {
        op,
        hostId: 'local',
        ...(params ?? {})
      })
  },

  /** iPad Web Parity RPCs (`fork.ipadParity.*` + `fork.ipad.push.*`) */
  ipadParity: {
    hostCalls: <T = unknown>(params: Record<string, unknown>) =>
      forkCall<T>('fork.ipadParity.hostCalls', params),
    notebook: <T = unknown>(params: Record<string, unknown>) =>
      forkCall<T>('fork.ipadParity.notebook.call', params),
    pet: <T = unknown>(params: Record<string, unknown>) =>
      forkCall<T>('fork.ipadParity.pet', params),
    ephemeralVm: <T = unknown>(op: string, params?: Record<string, unknown>) =>
      forkCall<T>(`fork.ipadParity.ephemeralVm.${op}`, params ?? {}),
    registerPush: (params: {
      token: string
      apnsEnvironment: 'sandbox' | 'production'
      filter: {
        onlyWhenDesktopAway?: boolean
        onlyWhenAgentNeedsInput?: boolean
        sound?: boolean
      }
    }) =>
      orcaRpc.call<{ registered: boolean; reason?: string }>('fork.ipad.push.register', {
        token: params.token.toLowerCase(),
        apnsEnvironment: params.apnsEnvironment,
        filter: params.filter
      }),
    registerMobilePush: (params: {
      token: string
      apnsEnvironment: 'sandbox' | 'production'
      filter: {
        onlyWhenDesktopAway?: boolean
        onlyWhenAgentNeedsInput?: boolean
        sound?: boolean
      }
    }) =>
      orcaRpc.call<unknown>('notifications.registerPush', {
        platform: 'ios',
        token: params.token.toLowerCase(),
        apnsEnvironment: params.apnsEnvironment,
        filter: params.filter
      }),
    unregisterPush: () =>
      orcaRpc.call<{ unregistered?: boolean }>('fork.ipad.push.unregister', null),
    unregisterMobilePush: () => orcaRpc.call<void>('notifications.unregisterPush', null),
    testPush: () =>
      orcaRpc.call<{ accepted: boolean; reason?: string }>('fork.ipad.push.test', null)
  }
}
