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
import {
  ANTIGRAVITY_RUNNING_TERMINALS_CAPABILITY,
  antigravityAskAnswerParams,
  antigravityListParams,
  antigravitySelectParams,
  claudeAskAnswerParams,
  claudeSelectParams,
  codexSelectParams,
  type RunningSessionsChoice
} from './accountSwitch'
import type {
  ActivityNotification,
  AgentJournalCursor,
  AgentLaunchResult,
  AgentSessionAttachResult,
  AgentSessionCurrentRequestsPiece,
  AgentSessionFindInput,
  AgentSessionFindResult,
  AgentSessionHistoryPage,
  AgentSessionMcpServer,
  AgentSessionMutationResult,
  AgentSessionOptionsResult,
  AgentSessionQueuedMessage,
  AgentSessionQueuedMessageWire,
  AgentSessionQuestionAnswer,
  AgentSessionReadVisualImageResult,
  AgentSessionReadVisualResult,
  AgentSessionStatusSummary,
  AgentSessionSummary,
  AgentSessionWireRefusal,
  ArtifactSummary,
  AutomationSummary,
  SpeechDictationMethod,
  SpeechSetupState,
  FileEntry,
  GitCommitEntry,
  GitDiffFile,
  GitStatus,
  GitStatusEntry,
  TaskFolderFileChange,
  TaskFolderRepoStatus,
  TaskFolderStatus,
  HostInfo,
  HostSessionTabsSnapshot,
  ListeningPortInfo,
  LocalBranchesResult,
  MutationEnvelope,
  PluginSummary,
  RegisteredStructuredAgent,
  RepoSummary,
  SearchMatch,
  SkillSummary,
  TaskItem,
  TerminalSessionInfo,
  WorktreeSummary
} from './types'

export * from './types'
export * from './accountSwitch'
export { createTextAppendReader } from './agentSessionTextAppend'
export type {
  TextAppendReader,
  TextAppendReadResult,
  TextAppendRules
} from './agentSessionTextAppend'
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

/** A fresh session id for `agentApi.create`; keep it to retry the same create with the same id. */
export function generateAgentSessionId(): string {
  return generateUuid()
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input)
  if (globalThis.crypto?.subtle) {
    const copy = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(copy).set(bytes)
    const digest = await globalThis.crypto.subtle.digest('SHA-256', copy)
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  }
  // A non-cryptographic stand-in would send a fingerprint the host always refuses (or worse,
  // matches wrongly), so fail loudly instead.
  throw new Error(
    'Secure hashing (crypto.subtle) is unavailable in this context; the app must run over HTTPS or in the native shell to send agent messages.'
  )
}

export class AgentSessionRefusalError extends Error {
  readonly code: string
  readonly details?: Record<string, unknown>
  readonly refusal: AgentSessionWireRefusal

  constructor(refusal: AgentSessionWireRefusal) {
    super(refusal.message || `Agent session refused (${refusal.code})`)
    this.name = 'AgentSessionRefusalError'
    this.code = refusal.code
    this.details = refusal.details
    this.refusal = refusal
  }
}

/**
 * Unwraps `{ ok: true, fence, cursor, value } | { ok: false, refusal }` returned by
 * `agentSession.*` mutation RPCs, throwing `AgentSessionRefusalError` on refusal.
 */
export function unwrapAgentSessionMutation<T>(
  res: unknown
): { ok: true; replayed: boolean; fence: number; cursor?: AgentJournalCursor; value: T } {
  if (typeof res === 'object' && res !== null) {
    const obj = res as Record<string, unknown>
    if (obj.ok === false && typeof obj.refusal === 'object' && obj.refusal !== null) {
      const ref = obj.refusal as Record<string, unknown>
      throw new AgentSessionRefusalError({
        code: typeof ref.code === 'string' ? ref.code : 'agent_session_refused',
        message:
          typeof ref.message === 'string' && ref.message
            ? ref.message
            : `Agent session operation refused (${String(ref.code ?? 'unknown')})`,
        ...(typeof ref.details === 'object' && ref.details !== null
          ? { details: ref.details as Record<string, unknown> }
          : {}),
        ...(ref.createAttemptRefusedBeforeCommit === true
          ? { createAttemptRefusedBeforeCommit: true }
          : {})
      })
    }
    if (obj.ok === true) {
      // Any ok:true reply is a success. The host may omit `value` (e.g. `{ ok, fence, cursor }`);
      // take its fence/cursor and never invent fence 1 when the reply carries one.
      return {
        ok: true,
        replayed: Boolean(obj.replayed),
        fence:
          typeof obj.fence === 'number' && Number.isInteger(obj.fence) && obj.fence >= 1
            ? obj.fence
            : 1,
        cursor:
          typeof obj.cursor === 'object' && obj.cursor !== null
            ? (obj.cursor as AgentJournalCursor)
            : undefined,
        value: ('value' in obj ? obj.value : undefined) as T
      }
    }
  }
  return { ok: true, replayed: false, fence: 1, value: res as T }
}

/**
 * Canonical JSON serialization matching `orca-new`'s `agent-session-mutation-envelope.ts`:
 * recursively sorts object keys lexicographically and omits keys with value `undefined`.
 */
export function canonicalizeAgentSessionValue(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value ?? null)
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalizeAgentSessionValue).join(',')}]`
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalizeAgentSessionValue(entry)}`).join(',')}}`
}

/**
 * Generates an Orca host-authority operation ID matching `/^(\d{13})-[0-9a-f]{32}$/`.
 */
export const AGENT_OPERATION_ID_PATTERN = /^(\d{13})-[0-9a-f]{32}$/

/** Whether `value` is a host-acceptable `clientOperationId` (`<13-digit ms>-<32 hex>`). */
export function isAgentOperationId(value: unknown): value is string {
  return typeof value === 'string' && AGENT_OPERATION_ID_PATTERN.test(value)
}

function requireAgentOperationId(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  if (!isAgentOperationId(value)) {
    throw new Error('clientOperationId must match /^(\\d{13})-[0-9a-f]{32}$/')
  }
  return value
}

export function generateAgentOperationId(): string {
  const bytes = new Uint8Array(16)
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  const hex32 = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${Math.trunc(Date.now())}-${hex32}`
}

/**
 * Computes the exact SHA-256 `payloadFingerprint` expected by `orca-new` for every
 * structured agent session mutation: `sha256(canonicalize({ method, sessionId, fields }))`.
 */
export async function computeAgentSessionPayloadFingerprint(input: {
  method: string
  sessionId: string
  fields: Record<string, unknown>
}): Promise<string> {
  const canonical = canonicalizeAgentSessionValue({
    method: input.method,
    sessionId: input.sessionId,
    fields: input.fields
  })
  return sha256Hex(canonical)
}

/**
 * Builds an Orca structured-agent `MutationEnvelope` matching `orca-new`'s strict Zod &
 * fingerprint contract:
 * - `clientOperationId`: `${13-digit-ms}-${32-hex}`
 * - `expectedRuntimeFence`: `null` ONLY on `agentSession.create`, positive integer (`>= 1`) otherwise
 * - `payloadFingerprint`: SHA-256 of canonical `{ method, sessionId, fields }`
 */
export async function createMutationEnvelope(
  method: string,
  sessionId: string,
  fields: Record<string, unknown>,
  expectedRuntimeFence: number | null = null,
  clientOperationId?: string
): Promise<MutationEnvelope> {
  const payloadFingerprint = await computeAgentSessionPayloadFingerprint({
    method,
    sessionId,
    fields
  })
  const normalizedFence =
    method === 'agentSession.create'
      ? null
      : typeof expectedRuntimeFence === 'number' &&
          Number.isInteger(expectedRuntimeFence) &&
          expectedRuntimeFence >= 1
        ? expectedRuntimeFence
        : 1
  return {
    clientOperationId: clientOperationId ?? generateAgentOperationId(),
    sessionId,
    expectedRuntimeFence: normalizedFence,
    payloadFingerprint
  }
}

/**
 * Message-body keys the host strips before hashing (orca-new `agentSessionMessagePayload`):
 * sender/provenance metadata the provider never receives. Keep in step with the host list.
 */
const MESSAGE_BODY_NON_FINGERPRINTED_KEYS = [
  'from',
  'typedBy',
  'origin',
  'asker',
  'connectorConversation',
  'leaveEligible',
  'connectorDelivery',
  'connectorClaim',
  'carriedCards',
  'carriedAskers',
  'memorySource',
  'triggeredBy',
  'automationRun',
  'itemOwner'
] as const

/**
 * The body-only hash a queued card stores, used as `expectedBodyFingerprint` for
 * `queuedMessageUpdate` / `queuedMessageEditHold`. Mirrors orca-new
 * `agentSessionSendBodyFingerprint`: sha256(canonical `{method:'agentSession.send', sessionId,
 * fields:{body}}`), with sender metadata stripped from `message` bodies.
 */
export async function agentSessionSendBodyFingerprint(
  sessionId: string,
  body: unknown
): Promise<string> {
  let payload = body
  if (typeof body === 'object' && body !== null && (body as { kind?: unknown }).kind === 'message') {
    const copy: Record<string, unknown> = { ...(body as Record<string, unknown>) }
    for (const key of MESSAGE_BODY_NON_FINGERPRINTED_KEYS) delete copy[key]
    payload = copy
  }
  return computeAgentSessionPayloadFingerprint({
    method: 'agentSession.send',
    sessionId,
    fields: { body: payload }
  })
}

/**
 * Turns a host queued card (`{ messageId, position, body, state, ... }`) into the client
 * `AgentSessionQueuedMessage`. Pure; never throws on odd input and never yields an object for
 * `returnedRejection` (a plain label: rejection kind, else `returnedReason`).
 */
export function normalizeQueuedMessage(raw: unknown): AgentSessionQueuedMessage {
  const card = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<
    AgentSessionQueuedMessageWire
  > &
    Record<string, unknown>
  const body = typeof card.body === 'object' && card.body !== null ? card.body : undefined
  const blocks = Array.isArray(body?.blocks) ? body.blocks : []
  const text = blocks
    .flatMap((block) =>
      block && block.type === 'text' && typeof block.text === 'string' ? [block.text] : []
    )
    .join('\n')
  const images = blocks.flatMap((block) =>
    block && block.type === 'image-ref'
      ? [
          {
            type: 'image-ref' as const,
            ...(typeof block.path === 'string' ? { path: block.path } : {}),
            ...(typeof block.url === 'string' ? { url: block.url } : {}),
            ...(typeof block.alt === 'string' ? { alt: block.alt } : {})
          }
        ]
      : []
  )
  const skills = Array.isArray(body?.skills)
    ? body.skills.filter(
        (s) => s && typeof s.name === 'string' && typeof s.path === 'string'
      )
    : []
  const rejection = card.returnedRejection
  const rejectionKind =
    typeof rejection === 'string'
      ? rejection
      : typeof rejection === 'object' && rejection !== null && typeof rejection.kind === 'string'
        ? rejection.kind
        : undefined
  const returnedReason =
    typeof card.returnedReason === 'string' && card.returnedReason ? card.returnedReason : undefined
  return {
    messageId: typeof card.messageId === 'string' ? card.messageId : '',
    text,
    ...(typeof card.state === 'string' ? { state: card.state } : {}),
    ...(typeof card.position === 'number' ? { position: card.position } : {}),
    ...(images.length > 0 ? { images } : {}),
    ...(skills.length > 0 ? { skills } : {}),
    ...(card.paused ? { paused: true, held: true } : {}),
    ...(typeof card.pausedReason === 'string' ? { pausedReason: card.pausedReason } : {}),
    ...(card.steers ? { steers: true } : {}),
    ...(returnedReason ? { returnedReason } : {}),
    ...(rejectionKind || returnedReason
      ? { returnedRejection: (rejectionKind ?? returnedReason) as string }
      : {}),
    ...(typeof card.batchRevision === 'string' ? { batchRevision: card.batchRevision } : {}),
    ...(typeof card.batchBlock === 'string' ? { batchBlock: card.batchBlock } : {}),
    ...(body ? { body } : {})
  }
}

/** The model the host reports for a session, or undefined when absent (optional-model hosts). */
export function optionsCurrentModel(
  options: Pick<AgentSessionOptionsResult, 'current'> | null | undefined
): string | undefined {
  const model = options?.current?.model
  return typeof model === 'string' && model.trim() ? model : undefined
}

/** One line of a line diff: kept (' '), removed ('-') or added ('+'), with 1-based line numbers. */
export type LineDiffOp = { type: ' ' | '-' | '+'; line: string; oldLine: number; newLine: number }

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
  const ops = diffLineOps(origLines, modLines)
  return unifiedDiffFromOps(filePath, ops, contextLines)
}

/**
 * The LCS line diff of two line lists (common prefix and suffix trimmed first). Inputs over
 * 2M line pairs fall back to one replacement block: every old line removed, every new one added.
 */
export function diffLineOps(origLines: readonly string[], modLines: readonly string[]): LineDiffOp[] {
  // Guard against huge files by falling back to a single replacement hunk
  const maxMatrix = 2_000_000
  const ops: LineDiffOp[] = []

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
  return ops
}

function unifiedDiffFromOps(filePath: string, ops: readonly LineDiffOp[], contextLines: number): string {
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

  /** Host change notices (`reposChanged`, `worktreesChanged`, `worktreeRowsChanged`, …) for live sidebar refresh. */
  subscribeClientEvents: (
    handlers: RpcSubscriptionHandlers<{ type?: string; [key: string]: unknown }>
  ): RpcSubscriptionHandle => orcaRpc.subscribe('runtime.clientEvents.subscribe', {}, handlers),

  listRepos: (opts?: RpcCallOptions) => orcaRpc.call<RepoSummary[]>('repo.list', {}, opts),
  showRepo: (repoId: string) => orcaRpc.call<RepoSummary>('repo.show', { repo: repoId }),
  addRepo: (path: string, kind?: 'git' | 'folder', displayName?: string) =>
    orcaRpc.call<RepoSummary>('repo.add', {
      path,
      ...(kind ? { kind } : {}),
      ...(displayName?.trim() ? { displayName: displayName.trim() } : {})
    }),
  cloneRepo: (params: { url: string; destination: string; folderName?: string }) =>
    orcaRpc.call<RepoSummary>('repo.clone', {
      url: params.url.trim(),
      destination: params.destination.trim(),
      ...(params.folderName?.trim() ? { folderName: params.folderName.trim() } : {})
    }),
  updateRepo: (repo: string, updates: Record<string, unknown>) =>
    orcaRpc.call<RepoSummary>('repo.update', { repo, updates }),
  setRepoBaseRef: (repo: string, ref: string) =>
    orcaRpc.call<unknown>('repo.setBaseRef', { repo, ref: ref.trim() }),
  setRepoHidden: (repo: string, hidden: boolean) =>
    orcaRpc.call<unknown>('repo.setHidden', { repo, hidden }),
  getRepoHooks: (repo: string) => orcaRpc.call<unknown>('repo.hooks', { repo }),
  listSparsePresets: (repo: string) =>
    orcaRpc.call<unknown>('repo.sparsePresets', { repo }),
  saveSparsePreset: (params: { repo: string; id?: string; name: string; directories: string[] }) =>
    orcaRpc.call<unknown>('repo.saveSparsePreset', params),
  removeSparsePreset: (repo: string, presetId: string) =>
    orcaRpc.call<unknown>('repo.removeSparsePreset', { repo, presetId }),
  readIssueCommand: (repo: string) =>
    orcaRpc.call<unknown>('repo.issueCommandRead', { repo }),
  writeIssueCommand: (repo: string, content: string) =>
    orcaRpc.call<unknown>('repo.issueCommandWrite', { repo, content }),
  removeRepo: (repoId: string) => orcaRpc.call<void>('repo.rm', { repo: repoId }),

  listProjectGroups: (opts?: RpcCallOptions) =>
    orcaRpc.call<unknown>('projectGroup.list', null, opts),
  createProjectGroup: (params: {
    name: string
    parentPath?: string
    parentGroupId?: string | null
    createdFrom?: 'manual' | 'folder-scan' | 'migration'
  }) =>
    orcaRpc.call<unknown>('projectGroup.create', {
      name: params.name.trim(),
      ...(params.parentPath?.trim() ? { parentPath: params.parentPath.trim() } : {}),
      ...(params.parentGroupId !== undefined ? { parentGroupId: params.parentGroupId } : {}),
      ...(params.createdFrom ? { createdFrom: params.createdFrom } : {})
    }),
  updateProjectGroup: (
    groupId: string,
    updates: {
      name?: string
      color?: string | null
      isCollapsed?: boolean
      tabOrder?: number
      rootProjectOrder?: number | null
    }
  ) => orcaRpc.call<unknown>('projectGroup.update', { groupId, updates }),
  deleteProjectGroup: (groupId: string) =>
    orcaRpc.call<unknown>('projectGroup.delete', { groupId }),
  moveProjectToGroup: (repo: string, groupId: string | null, order?: number) =>
    orcaRpc.call<unknown>('projectGroup.moveProject', {
      repo,
      groupId,
      ...(order !== undefined ? { order } : {})
    }),
  scanNestedProjectGroup: (path: string) =>
    orcaRpc.call<{
      selectedPath: string
      selectedPathKind: string
      repos: Array<{ path: string; displayName: string; depth: number }>
      truncated?: boolean
    }>('projectGroup.scanNested', { path }),
  importNestedProjectGroup: (params: {
    parentPath: string
    groupName?: string
    projectPaths: string[]
    mode: 'group' | 'separate'
  }) => orcaRpc.call<unknown>('projectGroup.importNested', params),
  listFolderWorkspaces: (opts?: RpcCallOptions) =>
    orcaRpc.call<unknown>('folderWorkspace.list', null, opts),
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

  /** Workspaces whose host notifications are muted (`ui.get` → `notificationsMutedByWorktree`), by worktree id. */
  getMutedWorkspaces: async (): Promise<Record<string, true>> => {
    const raw = await orcaRpc.call<unknown>('ui.get', undefined)
    const ui = typeof raw === 'object' && raw !== null ? (raw as { ui?: unknown }).ui : undefined
    const map =
      typeof ui === 'object' && ui !== null
        ? (ui as { notificationsMutedByWorktree?: unknown }).notificationsMutedByWorktree
        : undefined
    const out: Record<string, true> = {}
    if (typeof map === 'object' && map !== null) {
      for (const [id, v] of Object.entries(map as Record<string, unknown>)) {
        if (v === true) out[id] = true
      }
    }
    return out
  },

  /** Mutes or unmutes a workspace's host notifications (`ui.setWorkspaceNotificationMuted`, strict params). */
  setWorkspaceNotificationMuted: (worktreeId: string, muted: boolean) =>
    orcaRpc.call<unknown>('ui.setWorkspaceNotificationMuted', { worktreeId, muted }),
  createWorktree: async (params: {
    repoId: string
    branch?: string
    baseBranch?: string
    name?: string
    parentWorktree?: string
    memberBaseBranches?: Record<string, string>
    botOwner?: string
  }): Promise<WorktreeSummary> => {
    const res = await orcaRpc.call<WorktreeSummary | { worktree: WorktreeSummary }>(
      'worktree.create',
      {
        repo: params.repoId,
        // The host sanitizes `name` unconditionally and rejects an empty one, so a branch-only
        // request falls back to the branch (its `/` becomes `-` in the folder name).
        ...(params.name || params.branch ? { name: params.name || params.branch } : {}),
        ...(params.baseBranch ? { baseBranch: params.baseBranch } : {}),
        ...(params.branch ? { branchNameOverride: params.branch } : {}),
        ...(params.parentWorktree ? { parentWorktree: params.parentWorktree } : {}),
        ...(params.memberBaseBranches && Object.keys(params.memberBaseBranches).length > 0
          ? { memberBaseBranches: params.memberBaseBranches }
          : {}),
        ...(params.botOwner ? { botOwner: params.botOwner } : {})
      }
    )
    if (res && typeof res === 'object' && 'worktree' in res && res.worktree) {
      return res.worktree as WorktreeSummary
    }
    return res as WorktreeSummary
  },
  setWorktree: (
    worktree: string,
    updates: {
      displayName?: string
      comment?: string
      isPinned?: boolean
      isUnread?: boolean
      acknowledgeAttention?: boolean
      isArchived?: boolean
      parentWorktree?: string
    }
  ) => orcaRpc.call<unknown>('worktree.set', { worktree, ...updates }),
  sleepWorktree: (worktree: string) =>
    orcaRpc.call<unknown>('worktree.sleep', { worktree }),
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
// Terminals (PTY + Binary TerminalStreamFrame v1) & Agent Launch
// ---------------------------------------------------------------------------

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

  const agentIdentity =
    typeof inner.agentIdentity === 'object' && inner.agentIdentity !== null
      ? (inner.agentIdentity as Record<string, unknown>)
      : null

  const launchAgent =
    typeof inner.launchAgent === 'string'
      ? inner.launchAgent
      : typeof inner.agentId === 'string'
        ? inner.agentId
        : typeof agentIdentity?.agent === 'string'
          ? agentIdentity.agent
          : typeof agentIdentity?.id === 'string'
            ? agentIdentity.id
            : null

  const connected =
    typeof inner.connected === 'boolean'
      ? inner.connected
      : typeof inner.running === 'boolean'
        ? inner.running
        : undefined

  return {
    ...inner,
    id,
    handle: handle || undefined,
    terminal: handle || undefined,
    ptyId: typeof inner.ptyId === 'string' ? inner.ptyId : undefined,
    title:
      typeof inner.title === 'string' && inner.title
        ? inner.title
        : typeof root.title === 'string' && root.title
          ? root.title
          : undefined,
    paneTitle: typeof inner.paneTitle === 'string' ? inner.paneTitle : undefined,
    cwd:
      typeof inner.cwd === 'string'
        ? inner.cwd
        : typeof inner.worktreePath === 'string'
          ? inner.worktreePath
          : undefined,
    worktreeId: typeof inner.worktreeId === 'string' ? inner.worktreeId : undefined,
    worktreePath: typeof inner.worktreePath === 'string' ? inner.worktreePath : undefined,
    branch: typeof inner.branch === 'string' ? inner.branch : undefined,
    tabId: typeof inner.tabId === 'string' ? inner.tabId : undefined,
    leafId: typeof inner.leafId === 'string' ? inner.leafId : undefined,
    paneKey: typeof inner.paneKey === 'string' ? inner.paneKey : undefined,
    cols: typeof inner.cols === 'number' ? inner.cols : undefined,
    rows: typeof inner.rows === 'number' ? inner.rows : undefined,
    agentId: launchAgent,
    launchAgent,
    agentIdentity,
    running: connected,
    connected,
    writable: typeof inner.writable === 'boolean' ? inner.writable : undefined,
    preview: typeof inner.preview === 'string' ? inner.preview : undefined,
    lastOutputAt: typeof inner.lastOutputAt === 'number' ? inner.lastOutputAt : undefined,
    exitCause: typeof inner.exitCause === 'string' ? inner.exitCause : null,
    attention: inner.attention
  }
}

export const terminalApi = {
  list: async (
    worktreeOrParams?:
      | string
      | {
          worktree?: string
          limit?: number
          handles?: string[]
          includePreview?: boolean
          includeAttention?: boolean
        }
  ): Promise<TerminalSessionInfo[]> => {
    const params =
      typeof worktreeOrParams === 'string'
        ? { worktree: worktreeOrParams, includePreview: true, includeAttention: true }
        : worktreeOrParams
          ? { includePreview: true, includeAttention: true, ...worktreeOrParams }
          : { includePreview: true, includeAttention: true }
    const raw = await orcaRpc.call<unknown>('terminal.list', params)
    const list = Array.isArray(raw)
      ? raw
      : typeof raw === 'object' &&
          raw !== null &&
          Array.isArray((raw as { terminals?: unknown[] }).terminals)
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
  closeTab: (terminal: string) => orcaRpc.call<void>('terminal.closeTab', { terminal }),
  stop: (worktree: string) => orcaRpc.call<void>('terminal.stop', { worktree }),
  rename: (terminal: string, title: string | null) =>
    orcaRpc.call<void>('terminal.rename', { terminal, title }),
  setPaneTitle: (terminal: string, title: string) =>
    orcaRpc.call<void>('terminal.setPaneTitle', { terminal, title }),
  send: (terminal: string, text: string, opts?: { enter?: boolean; interrupt?: boolean }) =>
    orcaRpc.call<void>('terminal.send', {
      terminal,
      text,
      ...(opts?.enter !== undefined ? { enter: opts.enter } : {}),
      ...(opts?.interrupt !== undefined ? { interrupt: opts.interrupt } : {})
    }),
  read: (terminal: string) => orcaRpc.call<string>('terminal.read', { terminal }),
  clearBuffer: (terminal: string) => orcaRpc.call<void>('terminal.clearBuffer', { terminal }),
  resetInputModes: (terminal: string) =>
    orcaRpc.call<void>('terminal.resetInputModes', { terminal }),
  agentStatus: (terminal: string) =>
    orcaRpc.call<{
      agentStatus?: {
        handle: string
        isRunningAgent: boolean
        status: 'working' | 'permission' | 'idle' | null
      }
    }>('terminal.agentStatus', { terminal }),
  isRunningAgent: (terminal: string) =>
    orcaRpc.call<{ isRunningAgent?: boolean }>('terminal.isRunningAgent', { terminal }),
  inspectProcess: (terminal: string, scanChildProcesses = false) =>
    orcaRpc.call<unknown>('terminal.inspectProcess', { terminal, scanChildProcesses }),
  resizeForClient: (params: {
    terminal: string
    mode: 'mobile-fit' | 'restore'
    cols?: number
    rows?: number
    clientId: string
  }) => orcaRpc.call<void>('terminal.resizeForClient', params),
  updateViewport: async (
    terminal: string,
    cols: number,
    rows: number,
    clientId = 'orca-client',
    claim = true
  ) => {
    try {
      await orcaRpc.call<void>('terminal.updateViewport', {
        terminal,
        client: { id: clientId, type: 'desktop' },
        viewport: { cols, rows },
        ...(claim ? { claim: true } : {})
      })
    } catch {
      // Older desktop hosts may only support resizeForClient
      await orcaRpc
        .call<void>('terminal.resizeForClient', {
          terminal,
          mode: 'restore',
          cols,
          rows,
          clientId
        })
        .catch(() => {})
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
  unsubscribe: (
    requestIdOrParams:
      | string
      | { requestId?: string; subscriptionId?: string; client?: { id: string; type: 'mobile' | 'desktop' } }
  ) => {
    const params =
      typeof requestIdOrParams === 'string'
        ? { requestId: requestIdOrParams }
        : requestIdOrParams
    return orcaRpc.call<void>('terminal.unsubscribe', params)
  },
  openMultiplex: (handlers: RpcSubscriptionHandlers<unknown>): RpcSubscriptionHandle =>
    orcaRpc.subscribe('terminal.multiplex', {}, handlers),
  getQuickCommands: () => orcaRpc.call<unknown>('settings.getTerminalQuickCommands', undefined),
  ensureAgentSession: async (params: {
    worktree: string
    agent: string
    providerSession: {
      key: 'session_id' | 'conversation_id'
      id: string
      transcriptPath?: string
      effort?: string
    }
    ompResumeFilePath?: string
    agentArgs?: string | null
    launchPreferences?: { model?: string; effort?: string; mode?: string }
    presentation?: 'background' | 'focused'
  }): Promise<TerminalSessionInfo> => {
    const worktree = params.worktree.trim() || '__floating__'
    const cleanPrefs =
      params.launchPreferences &&
      Object.values(params.launchPreferences).some((v) => typeof v === 'string' && v.trim())
        ? {
            ...(params.launchPreferences.model?.trim()
              ? { model: params.launchPreferences.model.trim() }
              : {}),
            ...(params.launchPreferences.effort?.trim()
              ? { effort: params.launchPreferences.effort.trim() }
              : {}),
            ...(params.launchPreferences.mode?.trim()
              ? { mode: params.launchPreferences.mode.trim() }
              : {})
          }
        : undefined
    const raw = await orcaRpc.call<unknown>('terminal.ensureAgentSession', {
      kind: 'explicit',
      worktree,
      agent: params.agent,
      providerSession: params.providerSession,
      ...(params.ompResumeFilePath ? { ompResumeFilePath: params.ompResumeFilePath } : {}),
      ...(params.agentArgs !== undefined ? { agentArgs: params.agentArgs } : {}),
      ...(cleanPrefs ? { launchPreferences: cleanPrefs } : {}),
      presentation: params.presentation ?? 'background'
    })
    return normalizeTerminalSessionInfo(raw)
  },
  createAgentSession: async (params: {
    clientOperationId?: string
    worktree?: string
    worktreeId?: string
    cwd?: string
    agent?: string
    agentId?: string
    prompt?: string
    promptDelivery?: 'auto-submit' | 'draft'
    agentArgs?: string | null
    extraAgentArgs?: string
    sessionOptions?: Record<string, string>
    launchPreferences?: { model?: string; effort?: string; mode?: string }
    startupCwd?: string
    presentation?: 'background' | 'focused'
    viewMode?: 'terminal' | 'chat'
  }): Promise<TerminalSessionInfo> => {
    const rawWorktree =
      params.worktree ?? (params.worktreeId ? `id:${params.worktreeId}` : params.cwd ?? '')
    const worktree = rawWorktree.trim() || '__floating__'
    const agent = (params.agent ?? params.agentId ?? 'claude').trim() || 'claude'
    const trimmedPrompt = params.prompt?.trim()
    const cleanPrefs =
      params.launchPreferences &&
      Object.values(params.launchPreferences).some((v) => typeof v === 'string' && v.trim())
        ? {
            ...(params.launchPreferences.model?.trim()
              ? { model: params.launchPreferences.model.trim() }
              : {}),
            ...(params.launchPreferences.effort?.trim()
              ? { effort: params.launchPreferences.effort.trim() }
              : {}),
            ...(params.launchPreferences.mode?.trim()
              ? { mode: params.launchPreferences.mode.trim() }
              : {})
          }
        : undefined
    const raw = await orcaRpc.call<unknown>('terminal.createAgentSession', {
      clientOperationId: params.clientOperationId ?? generateAgentOperationId(),
      worktree,
      agent,
      ...(trimmedPrompt ? { prompt: trimmedPrompt } : {}),
      ...(trimmedPrompt && params.promptDelivery ? { promptDelivery: params.promptDelivery } : {}),
      ...(params.agentArgs !== undefined ? { agentArgs: params.agentArgs } : {}),
      ...(params.extraAgentArgs?.trim() ? { extraAgentArgs: params.extraAgentArgs.trim() } : {}),
      ...(params.sessionOptions && Object.keys(params.sessionOptions).length > 0
        ? { sessionOptions: params.sessionOptions }
        : {}),
      ...(cleanPrefs ? { launchPreferences: cleanPrefs } : {}),
      ...(params.startupCwd?.trim() ? { startupCwd: params.startupCwd.trim() } : {}),
      presentation: params.presentation ?? 'background',
      ...(params.viewMode ? { viewMode: params.viewMode } : {})
    })
    return normalizeTerminalSessionInfo(raw)
  }
}

export const agentLaunchApi = {
  launch: async (params: {
    agent: string
    worktree: string
    surface?: 'terminal' | 'chat'
    operationId?: string
    prompt?: { text: string; delivery: 'submit' | 'draft' }
    sessionOptions?: Record<string, string>
    chatOptions?: Record<string, string>
    reuseTerminal?: { handle: string }
    agentArgs?: string | null
    cwd?: string
    presentation?: 'focused' | 'background'
  }): Promise<AgentLaunchResult> => {
    const worktree = params.worktree.trim() || '__floating__'
    const supportsSurface = orcaRpc.hasServerCapability('agent.launch.surface.v1')
    const supportsDraft = orcaRpc.hasServerCapability('agent.launch.draft-prompt.v1')
    const supportsChatOpts = orcaRpc.hasServerCapability('agent.launch.chat-options.v1')
    const promptPayload =
      params.prompt && params.prompt.text.trim()
        ? {
            text: params.prompt.text.trim(),
            delivery:
              params.prompt.delivery === 'draft' && !supportsDraft
                ? ('submit' as const)
                : params.prompt.delivery
          }
        : undefined
    return orcaRpc.call<AgentLaunchResult>('agent.launch', {
      agent: params.agent,
      operationId: params.operationId ?? generateAgentOperationId(),
      target: { kind: 'existing', worktree },
      ...(promptPayload ? { prompt: promptPayload } : {}),
      ...(params.sessionOptions && Object.keys(params.sessionOptions).length > 0
        ? { sessionOptions: params.sessionOptions }
        : {}),
      ...(supportsChatOpts && params.chatOptions && Object.keys(params.chatOptions).length > 0
        ? { chatOptions: params.chatOptions }
        : {}),
      ...(params.reuseTerminal ? { reuseTerminal: params.reuseTerminal } : {}),
      ...(params.agentArgs !== undefined ? { agentArgs: params.agentArgs } : {}),
      ...(params.cwd?.trim() ? { cwd: params.cwd.trim() } : {}),
      presentation: params.presentation ?? 'background',
      ...(params.surface && supportsSurface ? { surface: params.surface } : {})
    })
  },
  launchReplay: (operationId: string) =>
    orcaRpc.call<AgentLaunchResult>('agent.launchReplay', { operationId }),
  listOpenAgents: () => orcaRpc.call<unknown>('agent.list', {}),
  installedAgents: (params?: { worktreeId?: string; repoId?: string }) =>
    orcaRpc.call<{
      agents?: string[]
      settings?: { disabledTuiAgents?: string[]; defaultTuiAgent?: string }
    }>('preflight.installedAgents', params ?? {}),
  detectAgents: (params?: { worktreeId?: string; repoId?: string }) =>
    orcaRpc.call<string[]>('preflight.detectAgents', params ?? {}),
  refreshAgents: (params?: { worktreeId?: string; repoId?: string; userInitiated?: boolean }) =>
    orcaRpc.call<unknown>('preflight.refreshAgents', { userInitiated: true, ...(params ?? {}) }),
  checkCliUpdates: (agents?: string[]) =>
    orcaRpc.call<{
      updates: Array<{
        agent: string
        installedVersion: string
        latestVersion: string
        command: string
        runnable: boolean
      }>
      current?: string[]
    }>('agentCliUpdate.check', agents ? { agents } : {}),
  runCliUpdate: (agent: string) =>
    orcaRpc.call<
      | { ok: true }
      | { ok: false; output: string; command?: string }
    >('agentCliUpdate.run', { agent }),
  getAgentLaunchSettings: () =>
    orcaRpc.call<{ settings?: Record<string, unknown> }>('settings.getAgentLaunch', undefined),
  listSessionTabs: (worktree?: string) =>
    orcaRpc.call<HostSessionTabsSnapshot | { workspaces?: HostSessionTabsSnapshot[] }>(
      worktree ? 'session.tabs.list' : 'session.tabs.listAll',
      worktree ? { worktree } : null
    ),
  subscribeSessionTabs: (
    handlers: RpcSubscriptionHandlers<HostSessionTabsSnapshot>,
    worktree: string
  ): RpcSubscriptionHandle =>
    orcaRpc.subscribe('session.tabs.subscribe', { worktree }, handlers)
}

export const sessionTabsApi = {
  list: (worktree: string) =>
    orcaRpc.call<HostSessionTabsSnapshot>('session.tabs.list', { worktree }),
  listAll: () =>
    orcaRpc.call<
      | HostSessionTabsSnapshot[]
      | { workspaces?: HostSessionTabsSnapshot[]; snapshots?: HostSessionTabsSnapshot[] }
    >('session.tabs.listAll', null),
  subscribe: (
    worktree: string,
    handlers: RpcSubscriptionHandlers<HostSessionTabsSnapshot>
  ): RpcSubscriptionHandle =>
    orcaRpc.subscribe('session.tabs.subscribe', { worktree }, handlers),
  unsubscribe: (worktree: string, subscriptionId?: string) =>
    orcaRpc.call<{ unsubscribed?: boolean }>('session.tabs.unsubscribe', {
      worktree,
      ...(subscriptionId ? { subscriptionId } : {})
    }),
  activate: (worktree: string, tabId: string, leafId?: string) =>
    orcaRpc.call<HostSessionTabsSnapshot>('session.tabs.activate', {
      worktree,
      tabId,
      ...(leafId ? { leafId } : {}),
      navigation: 'caller'
    }),
  close: (worktree: string, tabId: string, terminal?: string) =>
    orcaRpc.call<Record<string, unknown>>('session.tabs.close', {
      worktree,
      tabId,
      reason: 'user',
      ...(terminal ? { terminal } : {})
    }),
  /**
   * Pops the host's closed-tab stack (`session.tabs.reopenClosed`, always allowed to phones).
   * `reopened` is `true` (a tab came back, `tabId`), `'client'` (a desktop's own browser tab, nothing for
   * this client to do) or `false` (nothing to reopen). A host without the method throws `method_not_found`.
   */
  reopenClosed: async (worktree: string): Promise<{ reopened: boolean; tabId?: string }> => {
    const raw = await orcaRpc.call<unknown>('session.tabs.reopenClosed', { worktree })
    const obj = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
    const tabId = typeof obj.tabId === 'string' && obj.tabId ? obj.tabId : undefined
    return { reopened: obj.reopened === true, ...(tabId ? { tabId } : {}) }
  }
}

// ---------------------------------------------------------------------------
// Structured AI Agent Sessions + Attachments + AI Vault
// ---------------------------------------------------------------------------

export interface SendMessageBlock {
  type: 'text'
  text: string
}

export interface SendImageRefBlock {
  type: 'image-ref'
  path?: string
  url?: string
  alt?: string
}

export type AgentSendBlock = SendMessageBlock | SendImageRefBlock

export interface AgentSendSkillRef {
  name: string
  path: string
}

export const agentApi = {
  listRegisteredAgents: async (): Promise<RegisteredStructuredAgent[]> => {
    const raw = await orcaRpc.call<unknown>('agentSession.agents', {})
    if (Array.isArray(raw)) return raw as RegisteredStructuredAgent[]
    if (
      typeof raw === 'object' &&
      raw !== null &&
      Array.isArray((raw as { agents?: unknown[] }).agents)
    ) {
      return (raw as { agents: RegisteredStructuredAgent[] }).agents
    }
    return []
  },

  createSupport: (params: {
    worktree: string
    agent: string
    resumeFrom?: { providerSessionId: string; closingPaneKeys?: string[] }
  }) => {
    const supportsResumeAdmission = orcaRpc.hasServerCapability(
      'agent-session.structured.resume-writer-admission.v1'
    )
    return orcaRpc.call<{
      supported: boolean
      reason?: string
      seedOptions?: Record<string, string>
    }>('agentSession.createSupport', {
      worktree: params.worktree,
      agent: params.agent,
      ...(params.resumeFrom && supportsResumeAdmission ? { resumeFrom: params.resumeFrom } : {})
    })
  },

  options: (sessionId: string) =>
    orcaRpc.call<AgentSessionOptionsResult>('agentSession.options', { sessionId }),

  modelCatalog: (
    agent: string,
    sessionId?: string,
    worktree?: string,
    extra?: { waitForListing?: boolean; savedOnly?: boolean; relist?: true; selectedModel?: string }
  ) =>
    orcaRpc.call<unknown>('agentSession.modelCatalog', {
      agent,
      ...(sessionId ? { sessionId } : {}),
      ...(worktree ? { worktree } : {}),
      ...(extra?.waitForListing !== undefined ? { waitForListing: extra.waitForListing } : {}),
      ...(extra?.savedOnly !== undefined &&
      orcaRpc.hasServerCapability('agent-session.model-catalog.saved-only.v1')
        ? { savedOnly: extra.savedOnly }
        : {}),
      ...(extra?.relist === true &&
      orcaRpc.hasServerCapability('agent-session.model-catalog.relist.v1')
        ? { relist: true }
        : {}),
      ...(extra?.selectedModel &&
      orcaRpc.hasServerCapability('agent-session.model-catalog.model-efforts.v1')
        ? { selectedModel: extra.selectedModel }
        : {})
    }),

  create: async (params: {
    worktree?: string
    cwd?: string
    agent?: string
    agentId?: string
    prompt?: string
    blocks?: AgentSendBlock[]
    skills?: AgentSendSkillRef[]
    firstMessage?: {
      clientMessageId: string
      body: {
        kind: 'message'
        role: 'user'
        blocks: AgentSendBlock[]
        skills?: AgentSendSkillRef[]
      }
      selection?: Record<string, unknown>
    }
    resumeFrom?: { providerSessionId: string; cliSource?: { workspaceId: string; paneKey: string } }
    forkFrom?: { sessionId: string; throughItemId: string }
    options?: Record<string, string>
    optionsMode?: 'replace-model-selection'
    userConversationName?: string
    /**
     * Reuse on a retry after a lost reply so the host replays instead of creating twice. A retry
     * must also pass the same `sessionId` (and params) or the payload fingerprint differs.
     */
    clientOperationId?: string
    sessionId?: string
  }): Promise<AgentSessionSummary & { attach?: AgentSessionAttachResult }> => {
    const clientOperationId = requireAgentOperationId(params.clientOperationId)
    const sessionId = params.sessionId?.trim() || generateUuid()
    const worktree = (params.worktree ?? params.cwd ?? '').trim()
    if (!worktree) {
      throw new Error('agentApi.create requires a non-empty worktree selector')
    }
    const agent = (params.agent ?? params.agentId ?? 'claude').trim() || 'claude'

    let firstMessage = params.firstMessage
    if (!firstMessage && (params.blocks?.length || params.prompt?.trim())) {
      const blocks: AgentSendBlock[] =
        params.blocks && params.blocks.length > 0
          ? params.blocks
          : [{ type: 'text', text: params.prompt!.trim() }]
      firstMessage = {
        // Stable across a same-operation retry so the fingerprint does not change.
        clientMessageId: clientOperationId ?? generateUuid(),
        body: {
          kind: 'message',
          role: 'user',
          blocks,
          ...(params.skills && params.skills.length > 0 ? { skills: params.skills } : {})
        }
      }
    }

    const cleanOptions =
      !params.forkFrom && params.options && Object.keys(params.options).length > 0
        ? params.options
        : undefined

    const fields: Record<string, unknown> = {
      worktree,
      agent,
      ...(params.resumeFrom ? { resumeFrom: params.resumeFrom } : {}),
      ...(params.forkFrom ? { forkFrom: params.forkFrom } : {}),
      ...(firstMessage ? { firstMessage } : {}),
      ...(cleanOptions ? { options: cleanOptions } : {}),
      ...(params.optionsMode && !params.forkFrom ? { optionsMode: params.optionsMode } : {})
    }

    const envelope = await createMutationEnvelope(
      'agentSession.create',
      sessionId,
      fields,
      null,
      clientOperationId
    )
    const raw = await orcaRpc.call<AgentSessionMutationResult<AgentSessionAttachResult>>(
      'agentSession.create',
      {
        envelope,
        ...fields
      }
    )
    const unwrapped = unwrapAgentSessionMutation<AgentSessionAttachResult>(raw)
    const resolvedId = unwrapped.value?.sessionId || sessionId
    const resolvedFence = unwrapped.value?.fence ?? unwrapped.fence ?? 1
    const desiredName = params.userConversationName?.trim()
    if (desiredName) {
      await orcaRpc
        .call<void>('agentSession.rename', { sessionId: resolvedId, name: desiredName })
        .catch(() => {})
    }
    return {
      id: resolvedId,
      sessionId: resolvedId,
      fence: resolvedFence,
      page: unwrapped.value?.page,
      attach: unwrapped.value,
      agentId: agent,
      title: desiredName || `${agent} · chat`
    }
  },

  ensure: (params: { worktree?: string; cwd?: string; agent?: string; sessionId?: string }) =>
    orcaRpc.call<AgentSessionSummary>('agentSession.ensure', params),

  reveal: (sessionId: string) =>
    orcaRpc.call<unknown>('agentSession.reveal', { sessionId, navigation: 'caller' }),

  history: (
    sessionId: string,
    direction: 'tail' | 'before' | 'after' = 'tail',
    cursor?: AgentJournalCursor,
    limit?: number,
    fromSequence?: number
  ) =>
    orcaRpc.call<{
      ok: boolean
      reset?: string
      page: AgentSessionHistoryPage
      fence?: number
      providerSession?: Record<string, unknown>
    }>('agentSession.history', {
      sessionId,
      direction,
      ...(cursor ? { cursor } : {}),
      ...(limit !== undefined ? { limit } : {}),
      // Host refinement: fromSequence is valid only with direction 'before', a cursor, and a
      // positive integer below cursor.sequence; otherwise the strict schema rejects the call.
      ...(fromSequence !== undefined &&
      direction === 'before' &&
      cursor !== undefined &&
      Number.isInteger(fromSequence) &&
      fromSequence > 0 &&
      fromSequence < cursor.sequence
        ? { fromSequence }
        : {})
    }),

  /**
   * One piece of the host's complete pending approval/question set. Called only for a version the
   * stream published (`currentRequests` marker); plain call, not a mutation envelope.
   */
  currentRequests: (sessionId: string, version: string, cursor?: number) =>
    orcaRpc.call<AgentSessionCurrentRequestsPiece>('agentSession.currentRequests', {
      sessionId,
      version,
      ...(cursor !== undefined ? { cursor } : {})
    }),

  /**
   * Host-side find over the whole stored session. Not in orca-new's mobile allowlist and with no
   * capability string today, so callers must treat a refusal as "unsupported" and fall back.
   */
  find: (sessionId: string, input: AgentSessionFindInput) =>
    orcaRpc.call<AgentSessionFindResult>('agentSession.find', { sessionId, ...input }),

  /** Continue the exact Orca-interrupted turn; the host rechecks the cut. Plain call (no envelope). */
  continueInterrupted: (sessionId: string, turnItemId: string) =>
    orcaRpc.call<{ outcome?: string; reason?: string }>('agentSession.continueInterrupted', {
      sessionId,
      turnItemId
    }),

  /** Chats a host restart cut off (`{ sessions, failed? }`); phones gate on restart-resume.phone.v1. */
  restartResumable: () =>
    orcaRpc.call<{ sessions?: Array<{ sessionId?: string }>; failed?: unknown[] }>(
      'agentSession.restartResumable',
      {}
    ),

  /** Waits for the host's own launch continuation to reserve its chats; answers the rows it took.
   *  Strict params (`until: 'taken'` only). `method_not_found` is an older host that takes none. */
  restartLaunchSettled: () =>
    orcaRpc.call<{ sessions?: Array<{ sessionId?: string }> }>('agentSession.restartLaunchSettled', {
      until: 'taken'
    }),

  /**
   * Waits until the host's own launch continuation has finished (`until: 'settled'`, a paired client following
   * along; it also tells the host this client has seen the answer). Answers the chats it continued and, when
   * the host has an answer, the refreshed restart offers. Older hosts only take `until: 'taken'` and reject
   * this with invalid params (or `method_not_found`), so callers treat any failure as "no news".
   * Can stay pending for as long as the continuation runs.
   */
  restartLaunchSettledDone: async (
    opts?: RpcCallOptions
  ): Promise<{ continuedSessionIds: string[]; hasAnswer: boolean }> => {
    const raw = await orcaRpc.call<unknown>(
      'agentSession.restartLaunchSettled',
      { until: 'settled' },
      opts
    )
    const obj = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
    const ids = Array.isArray(obj.continuedSessionIds)
      ? obj.continuedSessionIds.filter((v): v is string => typeof v === 'string')
      : []
    return { continuedSessionIds: ids, hasAnswer: Array.isArray(obj.sessions) }
  },

  /** Withdraws a scheduled usage-limit auto-continue (strict params, the cut's own reset). */
  cancelUsageLimitContinue: (params: { sessionId: string; turnItemId: string; resetsAt: number }) =>
    orcaRpc.call<{ ok: true }>('agentSession.cancelUsageLimitContinue', {
      sessionId: params.sessionId,
      turnItemId: params.turnItemId,
      resetsAt: params.resetsAt
    }),

  /** Re-arms a cancelled usage-limit auto-continue (same strict params as cancel). */
  resumeUsageLimitContinue: (params: { sessionId: string; turnItemId: string; resetsAt: number }) =>
    orcaRpc.call<{ ok: true }>('agentSession.resumeUsageLimitContinue', {
      sessionId: params.sessionId,
      turnItemId: params.turnItemId,
      resetsAt: params.resetsAt
    }),

  /** Reattach and ask the named offered chats to continue (absent ids = every offer). */
  restartContinue: (sessionIds?: string[]) =>
    orcaRpc.call<{
      continued?: Array<{ sessionId?: string; outcome?: string }>
      resumed?: Array<{ sessionId?: string; outcome?: string }>
      skipped?: unknown
      sessions?: Array<{ sessionId?: string }>
      failed?: unknown[]
    }>('agentSession.restartContinue', sessionIds ? { sessionIds } : {}),

  /** Abandon the named offers (all when absent). */
  restartResumableDismiss: (sessionIds?: string[]) =>
    orcaRpc.call<{ dismissed?: unknown; sessions?: Array<{ sessionId?: string }> }>(
      'agentSession.restartResumableDismiss',
      sessionIds ? { sessionIds } : {}
    ),

  item: (sessionId: string, itemId: string) =>
    orcaRpc.call<{ item: Record<string, unknown> | null }>('agentSession.item', {
      sessionId,
      itemId
    }),

  /**
   * One `::orca-visual` file from the chat's scratch folder (phone allowlist; no capability string,
   * older hosts refuse the method, so callers treat any failure as "unavailable"). `file` is a bare
   * `.html` name; `knownRevision` (hex digest) answers `unchanged` without the bytes. Plain read call.
   */
  readVisual: (sessionId: string, file: string, knownRevision?: string) =>
    orcaRpc.call<AgentSessionReadVisualResult>(
      'agentSession.readVisual',
      { sessionId, file, ...(knownRevision ? { knownRevision } : {}) },
      { timeoutMs: 15_000 }
    ),

  /** One page of an image a visual names; `offset` (multiple of 3) and `maxBytes` (<= 8 MiB) page and cap it. */
  readVisualImage: (params: {
    sessionId: string
    src: string
    knownRevision?: string
    offset?: number
    maxBytes?: number
  }) =>
    orcaRpc.call<AgentSessionReadVisualImageResult>('agentSession.readVisualImage', params, {
      timeoutMs: 15_000
    }),

  send: async (params: {
    sessionId: string
    text?: string
    blocks?: AgentSendBlock[]
    skills?: AgentSendSkillRef[]
    delivery?: 'queue-if-active'
    options?: Record<string, string>
    selection?: Record<string, unknown>
    expectedRuntimeFence?: number | null
    /**
     * Reuse the id from the first attempt when retrying after a lost reply: the host then replays
     * the recorded outcome instead of delivering twice. Payload must be identical.
     */
    clientOperationId?: string
    /** Host `SendParams.retryUnknown` (literal true). Not part of the payload fingerprint. */
    retryUnknown?: true
    /**
     * A usage-limit Continue: names the stopped turn. Sent only when the host advertises
     * `agent-session.send-usage-limit-continuation.v1` (strict older hosts reject the key).
     */
    usageLimitContinuationOfTurnItemId?: string
  }) => {
    const clientOperationId = requireAgentOperationId(params.clientOperationId)
    const blocks: AgentSendBlock[] =
      params.blocks && params.blocks.length > 0
        ? params.blocks
        : [{ type: 'text', text: params.text ?? '' }]
    const body = {
      kind: 'message' as const,
      role: 'user' as const,
      blocks,
      ...(params.skills && params.skills.length > 0 ? { skills: params.skills } : {})
    }
    const cleanOptions =
      !params.selection && params.options && Object.keys(params.options).length > 0
        ? params.options
        : undefined
    const fields: Record<string, unknown> = {
      body,
      ...(params.delivery ? { delivery: params.delivery } : {}),
      ...(cleanOptions ? { options: cleanOptions } : {}),
      ...(params.selection ? { selection: params.selection } : {}),
      ...(params.usageLimitContinuationOfTurnItemId &&
      orcaRpc.hasServerCapability('agent-session.send-usage-limit-continuation.v1')
        ? { usageLimitContinuationOfTurnItemId: params.usageLimitContinuationOfTurnItemId }
        : {})
    }
    const envelope = await createMutationEnvelope(
      'agentSession.send',
      params.sessionId,
      fields,
      params.expectedRuntimeFence ?? 1,
      clientOperationId
    )
    const raw = await orcaRpc.call<AgentSessionMutationResult<Record<string, unknown>>>(
      'agentSession.send',
      { envelope, ...(params.retryUnknown === true ? { retryUnknown: true } : {}), ...fields }
    )
    return unwrapAgentSessionMutation<Record<string, unknown>>(raw)
  },

  cancel: async (
    sessionId: string,
    expectedRuntimeFence: number | null = 1,
    opts?: {
      turnId?: string
      scope?: 'background-tasks'
      taskId?: string
      prompt?: { itemId: string; expectedRevision: number }
    }
  ) => {
    const fields: Record<string, unknown> = {
      ...(opts?.turnId ? { turnId: opts.turnId } : {}),
      ...(opts?.scope ? { scope: opts.scope } : {}),
      ...(opts?.taskId ? { taskId: opts.taskId } : {}),
      ...(opts?.prompt ? { prompt: opts.prompt } : {})
    }
    const envelope = await createMutationEnvelope(
      'agentSession.cancel',
      sessionId,
      fields,
      expectedRuntimeFence
    )
    const raw = await orcaRpc.call<AgentSessionMutationResult<Record<string, unknown>>>(
      'agentSession.cancel',
      { envelope, ...fields }
    )
    return unwrapAgentSessionMutation<Record<string, unknown>>(raw)
  },

  close: (sessionId: string) => orcaRpc.call<void>('agentSession.close', { sessionId }),
  delete: (sessionId: string) => orcaRpc.call<void>('agentSession.delete', { sessionId }),
  rename: (sessionId: string, name: string, expectedName?: string | null) =>
    orcaRpc.call<{ name: string | null; applied: boolean }>('agentSession.rename', {
      sessionId,
      name,
      ...(expectedName !== undefined ? { expectedName } : {})
    }),
  regenerateName: (sessionId: string) =>
    orcaRpc.call<{ accepted: boolean }>('agentSession.regenerateName', { sessionId }),

  setOption: async (
    sessionId: string,
    key: string,
    value: unknown,
    expectedRuntimeFence: number | null = 1
  ) => {
    const strVal = String(value)
    const fields = { key, value: strVal }
    const envelope = await createMutationEnvelope(
      'agentSession.setOption',
      sessionId,
      fields,
      expectedRuntimeFence
    )
    const raw = await orcaRpc.call<AgentSessionMutationResult<Record<string, unknown>>>(
      'agentSession.setOption',
      { envelope, ...fields }
    )
    return unwrapAgentSessionMutation<Record<string, unknown>>(raw)
  },

  commands: (sessionId: string) =>
    orcaRpc.call<{
      commands?: Array<{
        name: string
        kind?: 'command' | 'skill'
        description?: string
        argumentHint?: string
        builtin?: true
        path?: string
      }>
      commandsPending?: boolean
    }>('agentSession.commands', { sessionId }),

  /**
   * Whether the host recorded a send whose acknowledgement was lost. Only for hosts advertising
   * `agent-session.send-recorded.v1`; any failure to ask means "not proven", never "not sent".
   */
  sendRecorded: async (sessionId: string, clientMessageId: string): Promise<boolean> => {
    const res = await orcaRpc.call<{ recorded?: unknown } | null>('agentSession.sendRecorded', {
      sessionId,
      clientMessageId
    })
    return res?.recorded === true
  },

  conversationCommand: async (params: {
    sessionId: string
    command: 'clear' | 'compact'
    instructions?: string
    delivery?: 'queue-if-active'
    expectedRuntimeFence?: number | null
  }) => {
    const fields: Record<string, unknown> =
      params.command === 'clear'
        ? { command: 'clear' }
        : {
            command: 'compact',
            ...(params.instructions?.trim() ? { instructions: params.instructions.trim() } : {}),
            ...(params.delivery ? { delivery: params.delivery } : {})
          }
    const envelope = await createMutationEnvelope(
      'agentSession.conversationCommand',
      params.sessionId,
      fields,
      params.expectedRuntimeFence ?? 1
    )
    const raw = await orcaRpc.call<AgentSessionMutationResult<Record<string, unknown>>>(
      'agentSession.conversationCommand',
      { envelope, ...fields }
    )
    return unwrapAgentSessionMutation<Record<string, unknown>>(raw)
  },

  respondToApproval: async (params: {
    sessionId: string
    itemId: string
    expectedRevision: number
    optionId: string
    feedback?: string
    expectedRuntimeFence?: number | null
  }) => {
    const fields: Record<string, unknown> = {
      itemId: params.itemId,
      expectedRevision: params.expectedRevision,
      optionId: params.optionId,
      ...(params.feedback !== undefined && params.feedback.length > 0
        ? { feedback: params.feedback }
        : {})
    }
    // CRITICAL: host computes fingerprint with method 'agentSession.respondTo:approval'
    const envelope = await createMutationEnvelope(
      'agentSession.respondTo:approval',
      params.sessionId,
      fields,
      params.expectedRuntimeFence ?? 1
    )
    const raw = await orcaRpc.call<AgentSessionMutationResult<Record<string, unknown>>>(
      'agentSession.respondToApproval',
      { envelope, ...fields }
    )
    return unwrapAgentSessionMutation<Record<string, unknown>>(raw)
  },

  respondToQuestion: async (params: {
    sessionId: string
    itemId: string
    expectedRevision: number
    optionId?: string
    answers?: AgentSessionQuestionAnswer[]
    expectedRuntimeFence?: number | null
  }) => {
    // Host enforces XOR between optionId and answers
    const useAnswers = Array.isArray(params.answers) && params.answers.length > 0
    const fields: Record<string, unknown> = {
      itemId: params.itemId,
      expectedRevision: params.expectedRevision,
      ...(useAnswers
        ? { answers: params.answers }
        : params.optionId !== undefined
          ? { optionId: params.optionId }
          : {})
    }
    // CRITICAL: host computes fingerprint with method 'agentSession.respondTo:question'
    const envelope = await createMutationEnvelope(
      'agentSession.respondTo:question',
      params.sessionId,
      fields,
      params.expectedRuntimeFence ?? 1
    )
    const raw = await orcaRpc.call<AgentSessionMutationResult<Record<string, unknown>>>(
      'agentSession.respondToQuestion',
      { envelope, ...fields }
    )
    return unwrapAgentSessionMutation<Record<string, unknown>>(raw)
  },

  skipAsyncQuestions: (sessionId: string, itemId: string) =>
    orcaRpc.call<{ ok?: boolean }>('agentSession.skipAsyncQuestions', { sessionId, itemId }),

  rewindCheckpoint: (sessionId: string, itemId: string) =>
    orcaRpc.call<{ canRestoreFiles: boolean; reason?: string }>('agentSession.rewindCheckpoint', {
      sessionId,
      itemId
    }),

  rewind: async (params: {
    sessionId: string
    itemId: string
    expectedEpoch: string
    restoreFiles?: boolean
    expectedRuntimeFence?: number | null
  }) => {
    const supportsRestoreFiles = orcaRpc.hasServerCapability('agent-session.rewind-files.v1')
    const fields: Record<string, unknown> = {
      itemId: params.itemId,
      expectedEpoch: params.expectedEpoch,
      ...(params.restoreFiles !== undefined && supportsRestoreFiles
        ? { restoreFiles: params.restoreFiles }
        : {})
    }
    const envelope = await createMutationEnvelope(
      'agentSession.rewind',
      params.sessionId,
      fields,
      params.expectedRuntimeFence ?? 1
    )
    const raw = await orcaRpc.call<AgentSessionMutationResult<Record<string, unknown>>>(
      'agentSession.rewind',
      { envelope, ...fields }
    )
    return unwrapAgentSessionMutation<Record<string, unknown>>(raw)
  },

  threadGoal: async (params: {
    sessionId: string
    change:
      | { kind: 'set'; objective: string }
      | { kind: 'status'; status: 'active' | 'paused' }
      | { kind: 'clear' }
    expectedRuntimeFence?: number | null
  }) => {
    const fields = { change: params.change }
    const envelope = await createMutationEnvelope(
      'agentSession.threadGoal',
      params.sessionId,
      fields,
      params.expectedRuntimeFence ?? 1
    )
    const raw = await orcaRpc.call<AgentSessionMutationResult<Record<string, unknown>>>(
      'agentSession.threadGoal',
      { envelope, ...fields }
    )
    return unwrapAgentSessionMutation<Record<string, unknown>>(raw)
  },

  // Queued message controls
  queuedMessageSend: async (
    sessionId: string,
    messageId: string,
    expectedRuntimeFence: number | null = 1
  ) => {
    const fields = { messageId }
    const envelope = await createMutationEnvelope(
      'agentSession.queuedMessageSend',
      sessionId,
      fields,
      expectedRuntimeFence
    )
    const raw = await orcaRpc.call<AgentSessionMutationResult<Record<string, unknown>>>(
      'agentSession.queuedMessageSend',
      { envelope, ...fields }
    )
    return unwrapAgentSessionMutation<Record<string, unknown>>(raw)
  },

  queuedMessageDelete: async (
    sessionId: string,
    messageId: string,
    expectedRuntimeFence: number | null = 1
  ) => {
    const fields = { messageId }
    const envelope = await createMutationEnvelope(
      'agentSession.queuedMessageDelete',
      sessionId,
      fields,
      expectedRuntimeFence
    )
    const raw = await orcaRpc.call<AgentSessionMutationResult<Record<string, unknown>>>(
      'agentSession.queuedMessageDelete',
      { envelope, ...fields }
    )
    return unwrapAgentSessionMutation<Record<string, unknown>>(raw)
  },

  queuedMessageUpdate: async (params: {
    sessionId: string
    messageId: string
    expectedBodyFingerprint: string
    text: string
    images?: SendImageRefBlock[]
    skills?: AgentSendSkillRef[]
    expectedRuntimeFence?: number | null
  }) => {
    const fields: Record<string, unknown> = {
      messageId: params.messageId,
      expectedBodyFingerprint: params.expectedBodyFingerprint,
      text: params.text,
      // Strict host params: only send these when the host advertises the edit capability.
      ...(params.images && orcaRpc.hasServerCapability('agent-session.queued-message-image-edit.v1')
        ? { images: params.images }
        : {}),
      ...(params.skills && orcaRpc.hasServerCapability('agent-session.queued-message-skills-edit.v1')
        ? { skills: params.skills }
        : {})
    }
    const envelope = await createMutationEnvelope(
      'agentSession.queuedMessageUpdate',
      params.sessionId,
      fields,
      params.expectedRuntimeFence ?? 1
    )
    const raw = await orcaRpc.call<AgentSessionMutationResult<Record<string, unknown>>>(
      'agentSession.queuedMessageUpdate',
      { envelope, ...fields }
    )
    return unwrapAgentSessionMutation<Record<string, unknown>>(raw)
  },

  queuedMessageEditHold: (params: {
    sessionId: string
    messageId: string
    editId: string
    action: 'acquire' | 'renew' | 'release'
    expectedBodyFingerprint?: string
  }) => orcaRpc.call<Record<string, unknown>>('agentSession.queuedMessageEditHold', params),

  queuedMessageMove: async (params: {
    sessionId: string
    messageId: string
    beforeMessageId?: string | null
    afterMessageId?: string
    expectedRuntimeFence?: number | null
  }) => {
    const fields: Record<string, unknown> =
      params.afterMessageId !== undefined
        ? { messageId: params.messageId, afterMessageId: params.afterMessageId }
        : { messageId: params.messageId, beforeMessageId: params.beforeMessageId ?? null }
    const envelope = await createMutationEnvelope(
      'agentSession.queuedMessageMove',
      params.sessionId,
      fields,
      params.expectedRuntimeFence ?? 1
    )
    const raw = await orcaRpc.call<AgentSessionMutationResult<Record<string, unknown>>>(
      'agentSession.queuedMessageMove',
      { envelope, ...fields }
    )
    return unwrapAgentSessionMutation<Record<string, unknown>>(raw)
  },

  queuedMessagesResume: async (sessionId: string, expectedRuntimeFence: number | null = 1) => {
    const fields = {}
    const envelope = await createMutationEnvelope(
      'agentSession.queuedMessagesResume',
      sessionId,
      fields,
      expectedRuntimeFence
    )
    const raw = await orcaRpc.call<AgentSessionMutationResult<Record<string, unknown>>>(
      'agentSession.queuedMessagesResume',
      { envelope }
    )
    return unwrapAgentSessionMutation<Record<string, unknown>>(raw)
  },

  queuedMessagesSendAll: async (
    sessionId: string,
    batch: { revision: string; messageIds: string[] },
    expectedRuntimeFence: number | null = 1
  ) => {
    const fields = { batch }
    const envelope = await createMutationEnvelope(
      'agentSession.queuedMessagesSendAll',
      sessionId,
      fields,
      expectedRuntimeFence
    )
    const raw = await orcaRpc.call<AgentSessionMutationResult<Record<string, unknown>>>(
      'agentSession.queuedMessagesSendAll',
      { envelope, ...fields }
    )
    return unwrapAgentSessionMutation<Record<string, unknown>>(raw)
  },

  accountUsage: (sessionId: string) =>
    orcaRpc.call<Record<string, unknown>>('agentSession.accountUsage', { sessionId }),

  mcp: (
    sessionId: string,
    operation:
      | { action: 'status' }
      | { action: 'signIn'; server: string }
      | { action: 'finishSignIn'; server: string; callbackUrl: string }
      | { action: 'reconnect'; server: string }
      | { action: 'toggle'; server: string; enabled: boolean }
  ) =>
    orcaRpc.call<{
      status: string
      servers?: AgentSessionMcpServer[]
      signIn?: { server: string; url: string; finish: 'callback' | 'external' }
      message?: string | null
    }>('agentSession.mcp', { sessionId, operation }),

  uploadAttachment: async (
    sessionId: string,
    file: { name: string; bytes: Uint8Array }
  ): Promise<{ path: string; name: string }> => {
    const start = await orcaRpc.call<{ uploadId: string }>('agentSessionAttachment.uploadStart', {
      sessionId,
      name: file.name,
      byteLength: file.bytes.byteLength
    })
    const chunkSize = 48 * 1024
    let offset = 0
    try {
      while (offset < file.bytes.byteLength) {
        const slice = file.bytes.subarray(offset, Math.min(file.bytes.byteLength, offset + chunkSize))
        let bin = ''
        for (let i = 0; i < slice.length; i++) {
          bin += String.fromCharCode(slice[i]!)
        }
        const contentBase64 = btoa(bin)
        await orcaRpc.call<void>('agentSessionAttachment.uploadAppend', {
          uploadId: start.uploadId,
          offset,
          contentBase64
        })
        offset += slice.length
      }
      const committed = await orcaRpc.call<{ path: string }>('agentSessionAttachment.uploadCommit', {
        uploadId: start.uploadId
      })
      return { path: committed.path, name: file.name }
    } catch (err) {
      await orcaRpc
        .call<void>('agentSessionAttachment.uploadAbort', { uploadId: start.uploadId })
        .catch(() => {})
      throw err
    }
  },

  subscribe: (
    sessionId: string,
    handlers: RpcSubscriptionHandlers<unknown>,
    opts?: {
      cursor?: AgentJournalCursor
      promptSuggestions?: boolean
      liveTextViewerId?: string
      liveTextShown?: boolean
      /** The viewer's latest report sequence (see `liveTextShown`). */
      liveTextSeq?: number
      /** Stream subscription intent (e.g. 'interactive' | 'background' | 'preview'). */
      intent?: string
      /**
       * Request `textAppend`/`toolOutputAppend` (default true) when the host advertises them. Frames
       * then carry deltas that MUST be fed in order through `createTextAppendReader`; on a reader
       * mismatch discard the stream and resubscribe with `appends: false`.
       */
      appends?: boolean
    }
  ): RpcSubscriptionHandle => {
    const capabilities: Record<string, unknown> = {}
    if (opts?.appends !== false && orcaRpc.hasServerCapability('agent-session.text-append.v1')) {
      capabilities.textAppend = 1
      if (orcaRpc.hasServerCapability('agent-session.tool-output-append.v1')) {
        capabilities.toolOutputAppend = 1
      }
    }
    if (
      opts?.promptSuggestions !== false &&
      orcaRpc.hasServerCapability('agent-session.prompt-suggestions.v1')
    ) {
      capabilities.promptSuggestions = 1
    }
    if (orcaRpc.hasServerCapability('agent-session.live-text-viewer.v1')) {
      const viewerId =
        opts?.liveTextViewerId && opts.liveTextViewerId.length >= 16
          ? opts.liveTextViewerId
          : `nexora-${generateUuid().replace(/-/g, '').slice(0, 24)}`
      capabilities.liveTextViewer = {
        id: viewerId,
        shown: opts?.liveTextShown !== false,
        // The host ignores a report older than the viewer's last one, so a resubscribe continues the sequence.
        seq: opts?.liveTextSeq ?? 0
      }
    }
    return orcaRpc.subscribe(
      'agentSession.subscribe',
      {
        sessionId,
        ...(opts?.cursor ? { cursor: opts.cursor } : {}),
        ...(opts?.intent ? { intent: opts.intent } : {}),
        ...(Object.keys(capabilities).length > 0 ? { capabilities } : {})
      },
      handlers
    )
  },

  liveTextShown: (sessionId: string, viewerId: string, shown: boolean, seq: number) =>
    orcaRpc.call<{ ok: boolean }>('agentSession.liveTextShown', {
      sessionId,
      viewerId,
      shown,
      seq
    }),

  subscribeStatus: (
    handlers: RpcSubscriptionHandlers<
      | { type: 'snapshot'; sessions: AgentSessionStatusSummary[] }
      | { type: 'status'; session: AgentSessionStatusSummary }
      | { type: 'removed'; sessionIds: string[] }
      | { type: 'end' }
    >
  ): RpcSubscriptionHandle => orcaRpc.subscribe('agentSession.subscribeStatus', null, handlers),

  unsubscribe: (sessionId: string, subscriptionId?: string) =>
    orcaRpc.call<void>('agentSession.unsubscribe', {
      sessionId,
      ...(subscriptionId ? { subscriptionId } : {})
    }),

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
  prepareSessionResume: (params: Record<string, unknown>) =>
    orcaRpc.call<Record<string, unknown>>('aiVault.prepareSessionResume', params),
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

  /**
   * `git.upstreamStatus`. `fast` asks for the cheap ahead/behind probe (`divergedProbeMode: 'fast'`);
   * the host reads anything else as exact. Hosts that predate the field strip it and answer exactly, so it
   * is safe to send to any host. `git.status` already carries the exact numbers; use this when only the
   * upstream counters are needed.
   */
  upstreamStatus: async (
    worktree: string,
    opts?: { fast?: boolean }
  ): Promise<{ hasUpstream: boolean; upstreamName?: string; ahead: number; behind: number }> => {
    const raw = await orcaRpc.call<unknown>('git.upstreamStatus', {
      worktree,
      ...(opts?.fast ? { divergedProbeMode: 'fast' } : {})
    })
    const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
    return {
      hasUpstream: o.hasUpstream === true,
      ...(typeof o.upstreamName === 'string' ? { upstreamName: o.upstreamName } : {}),
      ahead: typeof o.ahead === 'number' ? o.ahead : 0,
      behind: typeof o.behind === 'number' ? o.behind : 0
    }
  },

  /** Read-only status of every member repository of a Task Folder workspace (`git.taskFolderStatus`). */
  taskFolderStatus: async (worktree: string): Promise<TaskFolderStatus> => {
    const raw = await orcaRpc.call<unknown>('git.taskFolderStatus', { worktree })
    const obj = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
    const str = (v: unknown): string => (typeof v === 'string' ? v : '')
    const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
    const repositories = (Array.isArray(obj.repositories) ? obj.repositories : []).flatMap(
      (item): TaskFolderRepoStatus[] => {
        if (typeof item !== 'object' || item === null) return []
        const r = item as Record<string, unknown>
        const changes = (Array.isArray(r.changes) ? r.changes : []).flatMap(
          (c): TaskFolderFileChange[] => {
            if (typeof c !== 'object' || c === null) return []
            const f = c as Record<string, unknown>
            const path = str(f.path)
            if (!path) return []
            return [
              {
                path,
                ...(typeof f.oldPath === 'string' && f.oldPath ? { oldPath: f.oldPath } : {}),
                indexStatus: str(f.indexStatus),
                worktreeStatus: str(f.worktreeStatus),
                staged: f.staged === true,
                unstaged: f.unstaged === true,
                untracked: f.untracked === true,
                unmerged: f.unmerged === true
              }
            ]
          }
        )
        const rootPath = str(r.rootPath)
        return [
          {
            rootPath,
            relativePath: str(r.relativePath),
            displayName: str(r.displayName) || str(r.relativePath) || rootPath,
            ...(typeof r.memberId === 'string' ? { memberId: r.memberId } : {}),
            ...(typeof r.statusToken === 'string' ? { statusToken: r.statusToken } : {}),
            branch: typeof r.branch === 'string' ? r.branch : null,
            upstream: typeof r.upstream === 'string' ? r.upstream : null,
            ahead: num(r.ahead),
            behind: num(r.behind),
            changes,
            ...(typeof r.error === 'string' && r.error ? { error: r.error } : {})
          }
        ]
      }
    )
    return {
      workspaceRoot: str(obj.workspaceRoot),
      repositories,
      totalChangedFiles: num(obj.totalChangedFiles),
      scannedAt: num(obj.scannedAt)
    }
  },

  /** Unified diff of one file in a Task Folder member (`git.taskFolderMemberDiff`); `rootPath` is the member's. */
  taskFolderMemberDiff: async (
    worktree: string,
    member: { rootPath: string; statusToken?: string },
    file: { path: string; oldPath?: string; untracked?: boolean }
  ): Promise<string> => {
    const raw = await orcaRpc.call<unknown>('git.taskFolderMemberDiff', {
      worktree,
      memberRootPath: member.rootPath,
      ...(member.statusToken ? { expectedStatus: member.statusToken } : {}),
      filePath: file.path,
      ...(file.oldPath ? { oldPath: file.oldPath } : {}),
      ...(file.untracked ? { untracked: true } : {})
    })
    const diff = typeof raw === 'object' && raw !== null ? (raw as { diff?: unknown }).diff : ''
    return typeof diff === 'string' ? diff : ''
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

/** Host capability: file mutations must name the execution host they expect (orca-new `files.mutation-ownership.v1`). */
export const FILE_MUTATION_OWNERSHIP_CAPABILITY = 'files.mutation-ownership.v1'

/**
 * The owner fence a host with mutation ownership requires on `files.write/createFile/createDir/delete/rename`
 * (without it the host answers "Remote file changes require a newer Orca client"). Worktrees this client edits live
 * on the paired host itself, so the expected execution host is `local`; older hosts get no extra key.
 */
export function fileMutationOwner(expectedExecutionHostId = 'local'): { expectedExecutionHostId?: string } {
  return orcaRpc.hasServerCapability(FILE_MUTATION_OWNERSHIP_CAPABILITY) ? { expectedExecutionHostId } : {}
}

const OWNER_REQUIRED = /require a newer Orca client/i

/** A file mutation; when the host demands the owner fence but did not advertise it, retry once with it. */
async function fileMutation(method: string, params: Record<string, unknown>): Promise<void> {
  const owner = fileMutationOwner()
  try {
    await orcaRpc.call<void>(method, { ...params, ...owner })
  } catch (err) {
    if (!owner.expectedExecutionHostId && err instanceof Error && OWNER_REQUIRED.test(err.message)) {
      await orcaRpc.call<void>(method, { ...params, expectedExecutionHostId: 'local' })
      return
    }
    throw err
  }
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
      return fileMutation('files.write', {
        worktree: worktreeOrPath,
        relativePath: relativePathOrContent,
        content
      })
    }
    const target = splitWorktreeAndRelativePath(worktreeOrPath)
    return fileMutation('files.write', {
      worktree: target.worktree,
      relativePath: target.relativePath,
      content: relativePathOrContent
    })
  },
  createFile: (worktree: string, relativePath: string, content = '') =>
    fileMutation('files.createFile', { worktree, relativePath, content }),
  createDir: (worktree: string, relativePath: string) =>
    fileMutation('files.createDir', { worktree, relativePath }),
  delete: (worktree: string, relativePath: string) =>
    fileMutation('files.delete', { worktree, relativePath }),
  rename: (worktree: string, oldRelativePath: string, newRelativePath: string) =>
    fileMutation('files.rename', { worktree, oldRelativePath, newRelativePath }),
  stat: (worktreeOrPath: string, relativePath?: string) =>
    orcaRpc.call<FileEntry>(
      'files.stat',
      splitWorktreeAndRelativePath(worktreeOrPath, relativePath)
    ),
  /**
   * Which workspace-relative paths exist (`files.pathsExist`, at most 128 per call). One entry per input
   * path, in order: `true`/`false`, or `null` when the host refused that path or the answer is unusable
   * (treat `null` as "unknown", never as missing). Rejects when the call itself fails.
   */
  pathsExist: async (worktree: string, relativePaths: string[]): Promise<Array<boolean | null>> => {
    if (relativePaths.length === 0) return []
    const batch = relativePaths.slice(0, 128)
    const raw = await orcaRpc.call<unknown>('files.pathsExist', { worktree, relativePaths: batch })
    const list = Array.isArray(raw) ? raw : []
    return relativePaths.map((_, i) => {
      const entry = i < batch.length ? list[i] : undefined
      return typeof entry === 'object' && entry !== null && typeof (entry as { exists?: unknown }).exists === 'boolean'
        ? (entry as { exists: boolean }).exists
        : null
    })
  },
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
  linearStatus: () => orcaRpc.call<unknown>('linear.status', {}),
  /** Saves a Linear API key on the connected host, so its agents' `orca linear` commands work there. */
  linearConnect: (apiKey: string) =>
    orcaRpc.call<{ ok: boolean; error?: string; viewer?: { displayName?: string; organizationName?: string } }>(
      'linear.connect',
      { apiKey }
    ),
  linearDisconnect: (workspaceId?: string) =>
    orcaRpc.call<{ ok: true }>('linear.disconnect', workspaceId ? { workspaceId } : {})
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

export type AgentPermissionChoice = 'own' | 'ask' | 'accept-edits' | 'auto' | 'full-access'

export type AgentLaunchSettingsMutationPayload =
  | { type: 'default'; agent: string | 'blank' | null; setupOnly?: boolean }
  | { type: 'availability'; agent: string; enabled: boolean }
  | {
      type: 'permission'
      choice: AgentPermissionChoice | 'default'
      agent?: string
      withoutAuto?: true
    }
  | { type: 'command'; agent: string; value: string }
  | { type: 'arguments'; agent: string; value: string }
  | { type: 'user-arguments'; agent: string; value: string }
  | {
      type: 'launch-choices'
      agent: string
      /** model: string|null (null clears); options.effort: string|null (null clears). */
      patch?: { model?: string | null; options?: Record<string, string | null> }
      userArgs?: string
    }
  | { type: 'environment-set'; agent: string; name: string; value: string }
  | { type: 'environment-remove'; agent: string; name: string }

export interface HostTerminalQuickCommand {
  id: string
  label: string
  action?: 'terminal-command' | 'agent-prompt'
  command?: string
  appendEnter?: boolean
  agent?: string
  prompt?: string
  scope?: { type: 'global' } | { type: 'repo'; repoId: string }
}

function unwrapSettingsPayload(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    if (obj.settings && typeof obj.settings === 'object') {
      return obj.settings as Record<string, unknown>
    }
    return obj
  }
  return {}
}

export interface UsageMetricValues {
  cpu: number
  memory: number
  privateMemory?: number
}

export interface HostSessionMemory extends UsageMetricValues {
  sessionId: string
  paneKey: string | null
  pid: number
  label?: string
}

export interface HostChatAgentMemory {
  cpu: number
  memory: number
  agentSessionId: string
  agent: string
  name: string | null
}

export interface HostWorktreeMemory extends UsageMetricValues {
  worktreeId: string
  worktreeName: string
  repoId: string
  repoName: string
  sessions: HostSessionMemory[]
  chats?: HostChatAgentMemory[]
  history: number[]
}

export interface HostMemorySnapshot {
  app: UsageMetricValues & {
    main: UsageMetricValues
    renderer: UsageMetricValues
    other: UsageMetricValues
    history: number[]
  }
  worktrees: HostWorktreeMemory[]
  unattributedTerminalCount?: number
  agentProcesses?: UsageMetricValues
  browserProcesses?: UsageMetricValues
  host: {
    totalMemory: number
    freeMemory: number
    availableMemory: number
    availableMemorySource?: string
    usedMemory: number
    memoryUsagePercent: number
    cpuCoreCount: number
    loadAverage1m: number
  }
  processMemoryMetric?: string
  totalCpu: number
  totalMemory: number
  totalPrivateMemory?: number
  collectedAt: number
}

export interface HostStatsSummary {
  totalAgentsSpawned?: number
  totalPRsCreated?: number
  totalAgentTimeMs?: number
  firstEventAt?: number | null
}

export const monitorApi = {
  // `includeAgents: true` asks a paired host for agent processes and per-chat rows too; without it the host
  // answers terminals only. Hosts that predate the flag declared no params and ignore it.
  getMemorySnapshot: () =>
    orcaRpc.call<HostMemorySnapshot>('diagnostics.memory', { includeAgents: true }),
  getStatsSummary: () => orcaRpc.call<HostStatsSummary>('stats.summary', undefined)
}

/**
 * Host dictation (orca-new `speech.*`; in the paired-desktop allowlist, so a paired client may call
 * them). There is no capability string: the host's own `speech.models.list` answer is the gate.
 */
export const speechApi = {
  /** Setup state: `enabled`, the selected model and its readiness. A refusal means no dictation here. */
  setup: (worktreeId?: string, opts?: RpcCallOptions) =>
    orcaRpc.call<SpeechSetupState>(
      'speech.models.list',
      worktreeId ? { worktreeId } : {},
      opts ?? { timeoutMs: 15_000 }
    ),
  /** One dictation call; `timeoutMs` defaults to the client's standard request timeout. */
  dictation: <T = unknown>(method: SpeechDictationMethod, params: unknown, timeoutMs?: number) =>
    orcaRpc.call<T>(method, params, timeoutMs ? { timeoutMs } : undefined)
}

/**
 * Provider account switching (see `accountSwitch.ts`). Selection applies before slow usage
 * refreshes on the host, so calls wait 30 s (as orca-new's clients) before reporting a failure.
 */
const ACCOUNT_SWITCH_TIMEOUT_MS = 30_000
export const accountSwitchApi = {
  selectClaude: (accountId: string | null, choice?: RunningSessionsChoice) =>
    orcaRpc.call<unknown>('accounts.selectClaude', claudeSelectParams(accountId, choice), {
      timeoutMs: ACCOUNT_SWITCH_TIMEOUT_MS
    }),
  /** Answers the Ask an earlier switch left open: restarts those sessions, switches nothing. */
  restartClaudeSessions: (accountId: string | null, askId?: string) =>
    orcaRpc.call<unknown>('accounts.selectClaude', claudeAskAnswerParams(accountId, askId), {
      timeoutMs: ACCOUNT_SWITCH_TIMEOUT_MS
    }),
  selectCodex: (accountId: string | null) =>
    orcaRpc.call<unknown>('accounts.selectCodex', codexSelectParams(accountId), {
      timeoutMs: ACCOUNT_SWITCH_TIMEOUT_MS
    }),
  listAntigravityAccounts: () =>
    orcaRpc.call<unknown>('accounts.antigravityList', antigravityListParams()),
  selectAntigravityAccount: (accountId: string, choice?: RunningSessionsChoice) =>
    orcaRpc.call<unknown>(
      'accounts.antigravitySelect',
      antigravitySelectParams(accountId, {
        runningTerminals: orcaRpc.hasServerCapability(ANTIGRAVITY_RUNNING_TERMINALS_CAPABILITY),
        ...(choice ? { choice } : {})
      }),
      { timeoutMs: ACCOUNT_SWITCH_TIMEOUT_MS }
    ),
  restartAntigravitySessions: (accountId: string) =>
    orcaRpc.call<unknown>('accounts.antigravitySelect', antigravityAskAnswerParams(accountId), {
      timeoutMs: ACCOUNT_SWITCH_TIMEOUT_MS
    })
}

export const settingsApi = {
  get: async (): Promise<Record<string, unknown>> =>
    unwrapSettingsPayload(await orcaRpc.call<unknown>('settings.get', undefined)),
  update: async (patch: Record<string, unknown>): Promise<Record<string, unknown>> =>
    unwrapSettingsPayload(await orcaRpc.call<unknown>('settings.update', patch)),
  getAgentLaunch: async (): Promise<Record<string, unknown>> =>
    unwrapSettingsPayload(await orcaRpc.call<unknown>('settings.getAgentLaunch', undefined)),
  mutateAgentLaunch: async (
    mutation: AgentLaunchSettingsMutationPayload
  ): Promise<Record<string, unknown>> =>
    unwrapSettingsPayload(await orcaRpc.call<unknown>('settings.mutateAgentLaunch', mutation)),
  listAccounts: (refreshUsage = true) =>
    orcaRpc.call<unknown>('accounts.list', refreshUsage ? { refreshUsage: true } : {}),
  ...accountSwitchApi,
  getTerminalQuickCommands: async (): Promise<HostTerminalQuickCommand[]> => {
    const raw = await orcaRpc.call<unknown>('settings.getTerminalQuickCommands', undefined)
    if (Array.isArray(raw)) return raw as HostTerminalQuickCommand[]
    if (raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).terminalQuickCommands)) {
      return (raw as Record<string, unknown>).terminalQuickCommands as HostTerminalQuickCommand[]
    }
    return []
  },
  upsertTerminalQuickCommand: async (
    command: HostTerminalQuickCommand
  ): Promise<HostTerminalQuickCommand[]> => {
    const payload =
      command.action === 'agent-prompt'
        ? {
            id: command.id,
            label: command.label,
            action: 'agent-prompt' as const,
            agent: command.agent || 'claude',
            prompt: command.prompt ?? '',
            ...(command.scope ? { scope: command.scope } : {})
          }
        : {
            id: command.id,
            label: command.label,
            action: 'terminal-command' as const,
            command: command.command ?? '',
            appendEnter: command.appendEnter !== false,
            ...(command.scope ? { scope: command.scope } : {})
          }
    const raw = await orcaRpc.call<unknown>('settings.updateTerminalQuickCommands', {
      mutation: { type: 'upsert', command: payload }
    })
    if (raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).terminalQuickCommands)) {
      return (raw as Record<string, unknown>).terminalQuickCommands as HostTerminalQuickCommand[]
    }
    return []
  },
  deleteTerminalQuickCommand: async (id: string): Promise<HostTerminalQuickCommand[]> => {
    const raw = await orcaRpc.call<unknown>('settings.updateTerminalQuickCommands', {
      mutation: { type: 'delete', id }
    })
    if (raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).terminalQuickCommands)) {
      return (raw as Record<string, unknown>).terminalQuickCommands as HostTerminalQuickCommand[]
    }
    return []
  }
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
    }) => forkCall<unknown>('fork.promptRefiner.call', { op: 'refine', ...params })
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
    selectClaude: accountSwitchApi.selectClaude,
    restartClaudeSessions: accountSwitchApi.restartClaudeSessions,
    selectCodex: accountSwitchApi.selectCodex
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
      orcaRpc.call<{ accepted: boolean; reason?: string }>('fork.ipad.push.test', null),
    testMobilePush: () =>
      orcaRpc.call<{ accepted?: boolean; reason?: string }>('notifications.testPush', null)
  }
}
