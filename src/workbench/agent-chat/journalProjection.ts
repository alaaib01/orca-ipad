import { normalizeQueuedMessage } from '@/rpc'
import { readContextUsage } from './session/chatTelemetry'
import type {
  AgentJournalRenderItem,
  AgentJournalResolution,
  AgentSessionContextUsage,
  AgentSessionPromptOption,
  AgentSessionQueuedMessage,
  AgentSessionQuestionDef
} from '@/rpc'

/** Every queuedMessages publication (snapshot, batch, history page) goes through this. */
export function ingestQueuedMessages(raw: unknown): AgentSessionQueuedMessage[] {
  if (!Array.isArray(raw)) return []
  return raw.map(normalizeQueuedMessage).filter((m) => m.messageId !== '')
}
import type {
  EditPatch,
  ProjectedApproval,
  ProjectedBackgroundTask,
  ProjectedDiff,
  OptimisticSend,
  ProjectedMessage,
  ProjectedQuestion,
  ProjectedStatus,
  ProjectedSubagentEntry,
  ProjectedTimelineItem,
  ProjectedToolCall,
  ProjectedTurn
} from './types'

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null
}

/**
 * Host `mcpApp` (journal tool-call body or tool-call block): keep only the server/tool names as
 * strings for a placeholder row. Snapshot/document paths and the block's itemId stay on the host.
 */
export function readMcpAppRef(raw: unknown): { server: string; tool: string } | undefined {
  const app = asRecord(raw)
  if (!app) return undefined
  const server = typeof app.server === 'string' ? app.server : ''
  const tool = typeof app.tool === 'string' ? app.tool : ''
  return server || tool ? { server, tool } : undefined
}

function normalizePromptOptions(raw: unknown): AgentSessionPromptOption[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((entry): AgentSessionPromptOption | null => {
      if (typeof entry === 'string') return { id: entry, label: entry }
      const obj = asRecord(entry)
      if (!obj) return null
      const id = String(obj.id ?? obj.optionId ?? obj.value ?? obj.label ?? '')
      if (!id) return null
      const label = String(obj.label ?? obj.title ?? obj.name ?? id)
      return {
        id,
        label,
        ...(typeof obj.description === 'string' ? { description: obj.description } : {}),
        ...(typeof obj.preview === 'string' ? { preview: obj.preview } : {}),
        ...(typeof obj.intent === 'string'
          ? { intent: obj.intent as AgentSessionPromptOption['intent'] }
          : {})
      }
    })
    .filter((o): o is AgentSessionPromptOption => o !== null)
}

function normalizeResolution(raw: unknown): AgentJournalResolution {
  const obj = asRecord(raw)
  const stateRaw = typeof obj?.state === 'string' ? obj.state : 'pending'
  const state: AgentJournalResolution['state'] =
    stateRaw === 'resolved' || stateRaw === 'cancelled' ? stateRaw : 'pending'
  return {
    state,
    selectedOptionId:
      typeof obj?.selectedOptionId === 'string' ? obj.selectedOptionId : null,
    ...(Array.isArray(obj?.answers) ? { answers: obj.answers as AgentJournalResolution['answers'] } : {}),
    ...(typeof obj?.feedback === 'string' ? { feedback: obj.feedback } : {}),
    resolvedBy: typeof obj?.resolvedBy === 'string' ? obj.resolvedBy : null,
    ...(asRecord(obj?.resolvedByDevice)
      ? { resolvedByDevice: obj!.resolvedByDevice as AgentJournalResolution['resolvedByDevice'] }
      : {}),
    resolvedAt: typeof obj?.resolvedAt === 'number' ? obj.resolvedAt : null
  }
}

function normalizeSubagentEntry(raw: unknown): ProjectedSubagentEntry | null {
  const obj = asRecord(raw)
  if (!obj) return null
  const id = String(obj.id ?? obj.agentId ?? '')
  const label = String(obj.label ?? obj.name ?? obj.agentType ?? id ?? 'Subagent')
  if (!id && !label) return null
  return {
    id: id || label,
    label,
    state: typeof obj.state === 'string' ? obj.state : 'working',
    ...(typeof obj.agentType === 'string' ? { agentType: obj.agentType } : {}),
    ...(typeof obj.model === 'string' ? { model: obj.model } : {}),
    ...(typeof obj.effort === 'string' ? { effort: obj.effort } : {}),
    ...(typeof obj.tokens === 'number' ? { tokens: obj.tokens } : {}),
    ...(typeof obj.startedAt === 'number' ? { startedAt: obj.startedAt } : {}),
    ...(typeof obj.settledAt === 'number' ? { settledAt: obj.settledAt } : {}),
    ...(asRecord(obj.operation)
      ? { operation: obj.operation as ProjectedSubagentEntry['operation'] }
      : {}),
    ...(typeof obj.lastMessage === 'string' ? { lastMessage: obj.lastMessage } : {}),
    ...(typeof obj.run === 'string' && obj.run ? { run: obj.run } : {}),
    ...(typeof obj.parentId === 'string' && obj.parentId ? { parentId: obj.parentId } : {})
  }
}

/** A `background-task` block (host schema: taskId, kind, state, label required-ish; the rest optional). */
export function normalizeBackgroundTask(raw: unknown): ProjectedBackgroundTask | null {
  const obj = asRecord(raw)
  if (!obj) return null
  const taskId = typeof obj.taskId === 'string' ? obj.taskId : ''
  if (!taskId) return null
  const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label : taskId
  return {
    taskId,
    kind: typeof obj.kind === 'string' ? obj.kind : 'unknown',
    label,
    state: typeof obj.state === 'string' && obj.state ? obj.state : 'working',
    ...(typeof obj.summary === 'string' && obj.summary ? { summary: obj.summary } : {}),
    ...(typeof obj.error === 'string' && obj.error ? { error: obj.error } : {}),
    ...(typeof obj.outputFile === 'string' ? { outputFile: obj.outputFile } : {}),
    ...(typeof obj.tokens === 'number' ? { tokens: obj.tokens } : {}),
    ...(typeof obj.startedAt === 'number' ? { startedAt: obj.startedAt } : {}),
    ...(typeof obj.settledAt === 'number' ? { settledAt: obj.settledAt } : {})
  }
}

/** A raw journal item's producing subagent: orca-new `agentJournalItemSubagentId` (a background task's own row belongs to its parent). */
export function journalItemSubagentId(raw: Record<string, unknown>): string | null {
  const agentId = typeof raw.agentId === 'string' ? raw.agentId : undefined
  const body = asRecord(raw.body)
  const blocks = Array.isArray(raw.blocks)
    ? raw.blocks
    : body?.kind === 'message' && Array.isArray(body.blocks)
      ? body.blocks
      : []
  if (
    agentId !== undefined &&
    raw.producerKind === 'background' &&
    typeof raw.parentAgentId === 'string' &&
    blocks.some((block) => {
      const b = asRecord(block)
      return b?.type === 'background-task' && b.taskId === agentId
    })
  ) {
    return raw.parentAgentId
  }
  return agentId ?? null
}

function isProviderRetryStatus(raw: Record<string, unknown>): boolean {
  const body = asRecord(raw.body) ?? raw
  const kind = String(body.kind ?? body.type ?? 'message').toLowerCase()
  return kind === 'status' && asRecord(body.failure)?.kind === 'providerRetrying'
}

/**
 * Provider-retry status rows, as orca-new `collapseProviderRetryRuns`: hide root retries the host
 * also showed on the live activity line (`liveRetryShown`), and keep only the latest row of each
 * agent's run of consecutive retries. A row of any other kind ends that agent's run (turn
 * lifecycle rows are not messages and do not); a context clear ends every run.
 */
export function collapseProviderRetryRows<T extends Record<string, unknown>>(
  sorted: readonly T[]
): T[] {
  if (!sorted.some(isProviderRetryStatus)) return sorted as T[]
  const openRuns = new Map<string | null, number>()
  const drawn: (T | null)[] = []
  for (const raw of sorted) {
    const body = asRecord(raw.body) ?? raw
    const kind = String(body.kind ?? body.type ?? 'message').toLowerCase()
    if (kind === 'status' && body.contextClear) openRuns.clear()
    if (!isProviderRetryStatus(raw)) {
      if (openRuns.size > 0 && kind !== 'turn') openRuns.delete(journalItemSubagentId(raw))
      drawn.push(raw)
      continue
    }
    const agent = journalItemSubagentId(raw)
    if (body.liveRetryShown === true && agent === null) continue
    const previous = openRuns.get(agent)
    if (previous !== undefined) drawn[previous] = null
    openRuns.set(agent, drawn.length)
    drawn.push(raw)
  }
  return drawn.filter((row): row is T => row !== null)
}

export interface ProjectedTodoItem {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
}

export interface ProjectedChangedFile {
  path: string
  added: number
  removed: number
  itemId: string
}

export interface JournalProjectionResult {
  items: ProjectedTimelineItem[]
  pendingApprovals: ProjectedApproval[]
  pendingQuestions: ProjectedQuestion[]
  streaming: boolean
  activeTurn: ProjectedTurn | null
  latestContextUsage: AgentSessionContextUsage | null
  todos: ProjectedTodoItem[]
  changedFiles: ProjectedChangedFile[]
  /**
   * The host's real ordering key per item id (absent when the item carried no numeric `sequence`,
   * whose `sequence` on the projected item is then only a positional fallback).
   */
  sequenceMeta?: ReadonlyMap<string, { sequence: number; sequenceIndex: number }>
}

/**
 * Safely merges an incoming journal render item into the client map:
 * - Expects whole items: `textAppend` deltas are rebuilt upstream by `createTextAppendReader`.
 * - Never lets a lower `revision` from a stale history page overwrite a newer live `revision`
 *   when `preserveNewer` is true.
 */
export function mergeJournalItem(
  existing: AgentJournalRenderItem | Record<string, unknown> | undefined,
  incoming: AgentJournalRenderItem | Record<string, unknown>,
  preserveNewer = false
): AgentJournalRenderItem | Record<string, unknown> {
  const inc = incoming as Record<string, unknown>
  const prev = existing as Record<string, unknown> | undefined

  if (preserveNewer && prev) {
    const prevRev = typeof prev.revision === 'number' ? prev.revision : 0
    const incRev = typeof inc.revision === 'number' ? inc.revision : 0
    if (prevRev > incRev) {
      return prev
    }
  }

  return incoming
}

/** True for an unreconstructed append delta (empty text plus `textAppend`); never store one. */
export function isTextAppendDelta(item: unknown): boolean {
  return typeof item === 'object' && item !== null && 'textAppend' in item
}

/**
 * Folds items and tombstones into the journal map. Items must already be whole: feed the stream
 * frame through `createTextAppendReader().read` first. A row still carrying `textAppend` is
 * dropped (never stored blank). Returns whether a message item was merged.
 */
export function applyJournalItems(
  map: Map<string, AgentJournalRenderItem | Record<string, unknown>>,
  items: unknown,
  removedItemIds: unknown,
  preserveNewer = false
): boolean {
  if (Array.isArray(removedItemIds)) {
    for (const rid of removedItemIds) if (typeof rid === 'string') map.delete(rid)
  }
  let sawMessage = false
  if (!Array.isArray(items)) return sawMessage
  for (const raw of items) {
    const item = asRecord(raw)
    if (!item || isTextAppendDelta(item)) continue
    const key = String(item.itemId ?? item.id ?? '')
    if (!key) continue
    const merged = mergeJournalItem(map.get(key), item, preserveNewer)
    map.set(key, merged)
    if (asRecord((merged as Record<string, unknown>).body)?.kind === 'message') sawMessage = true
  }
  return sawMessage
}

/* ----------------------------- Reconnect backoff ---------------------------- */

export const RECONNECT_FIRST_DELAY_MS = 750
export const RECONNECT_MAX_DELAY_MS = 30_000
/** A stream must stay up this long before its next failure counts as fresh, not a repeat. */
export const RECONNECT_STABLE_STREAM_MS = 10_000

/** 750 ms doubling to 30 s; resets only after a delivering stream stayed up for 10 s. */
export function createReconnectBackoff(now: () => number = Date.now) {
  let next = RECONNECT_FIRST_DELAY_MS
  let deliveringSince: number | null = null
  return {
    /** A frame arrived on the current stream. */
    noteDelivered(): void {
      deliveringSince ??= now()
    },
    /** The stream failed: the wait before the next open. */
    nextDelay(): number {
      if (deliveringSince !== null && now() - deliveringSince >= RECONNECT_STABLE_STREAM_MS) {
        next = RECONNECT_FIRST_DELAY_MS
      }
      deliveringSince = null
      const delay = next
      next = Math.min(delay * 2, RECONNECT_MAX_DELAY_MS)
      return delay
    },
    reset(): void {
      next = RECONNECT_FIRST_DELAY_MS
      deliveringSince = null
    }
  }
}

const FINAL_STREAM_ERROR_CODES = new Set([
  'session_not_found',
  'agent_session_not_found',
  'session_closed',
  'agent_session_closed',
  'selector_not_found'
])

/** Refusals no retry can fix: the session is closed or gone, or its journal is unreadable for good. */
export function isFinalStreamError(err: unknown): boolean {
  const e = asRecord(err)
  if (!e) return false
  const code = typeof e.code === 'string' ? e.code : ''
  if (FINAL_STREAM_ERROR_CODES.has(code)) return true
  const message = typeof e.message === 'string' ? e.message : ''
  if (FINAL_STREAM_ERROR_CODES.has(message)) return true
  const data = asRecord(e.data)
  const details = asRecord(asRecord(data?.refusal)?.details) ?? asRecord(data?.details)
  const reason = details?.reason
  return (
    (code === 'agent_session_journal_unreadable' || data?.code === 'agent_session_journal_unreadable') &&
    (reason === 'journalCorrupt' || reason === 'journalWrittenByNewerOrca')
  )
}

/* ------------------------- Optimistic sends & submissions ------------------------ */

export interface JournalCursorLike {
  epoch: string
  sequence: number
}

/** Journal item id the host gives an Orca-keyed user row (`orca:<clientMessageId>`). */
export function orcaJournalItemId(clientMessageId: string): string {
  return `orca:${encodeURIComponent(clientMessageId)}`
}

/** Whether the journal now holds the send: its row, the provider item it adopted, or a read past its ack. */
export function isOptimisticSendSettled(
  send: OptimisticSend,
  ctx: { itemIds: ReadonlySet<string>; cursor: JournalCursorLike | null }
): boolean {
  if (ctx.itemIds.has(orcaJournalItemId(send.clientMessageId))) return true
  if (send.providerItemId && ctx.itemIds.has(send.providerItemId)) return true
  const ack = send.ackCursor
  return Boolean(
    send.status === 'pending' &&
      ack &&
      ctx.cursor &&
      ctx.cursor.epoch === ack.epoch &&
      ctx.cursor.sequence >= ack.sequence
  )
}

/** Retires settled sends; the rest keep their order. Never matches by text. */
export function settleOptimisticSends(
  sends: readonly OptimisticSend[],
  ctx: { itemIds: ReadonlySet<string>; cursor: JournalCursorLike | null }
): OptimisticSend[] {
  const kept = sends.filter((s) => !isOptimisticSendSettled(s, ctx))
  return kept.length === sends.length ? (sends as OptimisticSend[]) : kept
}

/**
 * Applies host submission rows to the optimistic sends: `pending`/`unknown` keep the bubble,
 * `rejected` marks it failed in place (or hands it over when the host kept the text as a queued
 * card), and `accepted` records the adopted provider item so the journal row can retire it.
 */
export function applySubmissionsToSends(
  sends: readonly OptimisticSend[],
  submissions: Iterable<Record<string, unknown>>
): OptimisticSend[] {
  const byId = new Map<string, Record<string, unknown>>()
  for (const s of submissions) {
    if (typeof s.clientMessageId === 'string') byId.set(s.clientMessageId, s)
  }
  if (byId.size === 0) return sends as OptimisticSend[]
  let changed = false
  const out: OptimisticSend[] = []
  for (const send of sends) {
    const sub = byId.get(send.clientMessageId)
    if (!sub) {
      out.push(send)
      continue
    }
    if (sub.dispatchState === 'rejected') {
      if (sub.keptAsQueuedMessageId !== undefined || sub.queuedMessageId !== undefined) {
        changed = true // the queued card holds the text now
        continue
      }
      const reason =
        typeof sub.reason === 'string' && sub.reason ? sub.reason : 'Message not sent'
      if (send.status === 'failed' && send.reason === reason) {
        out.push(send)
      } else {
        changed = true
        out.push({
          ...send,
          status: 'failed',
          reason,
          message: { ...send.message, failed: true, failureReason: reason }
        })
      }
      continue
    }
    if (
      sub.dispatchState === 'accepted' &&
      typeof sub.providerItemId === 'string' &&
      sub.providerItemId &&
      send.providerItemId !== sub.providerItemId
    ) {
      changed = true
      out.push({ ...send, providerItemId: sub.providerItemId })
      continue
    }
    out.push(send)
  }
  return changed ? out : (sends as OptimisticSend[])
}

/**
 * Marks a still-pending send failed after its acknowledgement was lost. A bubble the stream already
 * settled, accepted or failed is left alone, so a late timer never overrides the host's answer.
 */
export function markSendFailed(
  sends: readonly OptimisticSend[],
  clientMessageId: string,
  kind: 'not-sent' | 'unconfirmed'
): OptimisticSend[] {
  const target = sends.find((s) => s.clientMessageId === clientMessageId)
  if (!target || target.status !== 'pending' || target.providerItemId || target.ackCursor) {
    return sends as OptimisticSend[]
  }
  const reason = kind === 'not-sent' ? 'Not sent' : "Couldn't confirm it was sent"
  return sends.map((s) =>
    s.clientMessageId === clientMessageId
      ? {
          ...s,
          status: 'failed',
          reason,
          failureKind: kind,
          message: { ...s.message, failed: true, failureReason: reason, failureKind: kind }
        }
      : s
  )
}

/**
 * Folds a send reply (`{ clientMessageId, submission | queued }`) into the optimistic sends:
 * a queued receipt hands the text to the queue rail (withdrawn marks it failed), a submission is
 * applied like a stream submission row, and the reply cursor becomes the ack for cursor coverage.
 */
export function applySendReply(
  sends: readonly OptimisticSend[],
  clientMessageId: string,
  reply: {
    queued?: { state?: string }
    submission?: Record<string, unknown>
  },
  ackCursor?: JournalCursorLike
): OptimisticSend[] {
  const target = sends.find((s) => s.clientMessageId === clientMessageId)
  if (!target) return sends as OptimisticSend[]
  if (reply.queued) {
    if (reply.queued.state !== 'withdrawn') {
      return sends.filter((s) => s.clientMessageId !== clientMessageId)
    }
    const reason = 'Message not sent'
    return sends.map((s) =>
      s.clientMessageId === clientMessageId
        ? { ...s, status: 'failed', reason, message: { ...s.message, failed: true, failureReason: reason } }
        : s
    )
  }
  const acked = sends.map((s) =>
    s.clientMessageId === clientMessageId && ackCursor ? { ...s, ackCursor } : s
  )
  return reply.submission
    ? applySubmissionsToSends(acked, [{ ...reply.submission, clientMessageId }])
    : acked
}

/**
 * Runs `attempt` (attempt number from 0), retrying with doubling backoff while the outcome is
 * unknown (same operation id, so the host replays instead of delivering twice). Stops after
 * `attempts` tries, when `canRetry()` is false (disconnected, session changed) or on a
 * definitive failure, which is rethrown.
 */
export async function retryWhileUnknown<T>(args: {
  attempt: (n: number) => Promise<T>
  isUnknown: (err: unknown) => boolean
  canRetry: () => boolean
  attempts?: number
  baseDelayMs?: number
  sleep?: (ms: number) => Promise<void>
}): Promise<T> {
  const max = args.attempts ?? 3
  const base = args.baseDelayMs ?? 800
  const sleep = args.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  for (let n = 0; ; n++) {
    try {
      return await args.attempt(n)
    } catch (err) {
      if (!args.isUnknown(err) || n + 1 >= max) throw err
      await sleep(base * 2 ** n)
      if (!args.canRetry()) throw err
    }
  }
}

/** Builds the optimistic user bubble for a send (sorted last until the journal row arrives). */
export function createOptimisticSend(input: {
  clientMessageId: string
  sessionId: string | null
  text: string
  images: Array<{ path: string; name: string }>
  skills: Array<{ name: string; path: string }>
  now?: number
}): OptimisticSend {
  const message: ProjectedMessage = {
    kind: 'message',
    itemId: `opt-${input.clientMessageId}`,
    sequence: Number.MAX_SAFE_INTEGER - 1,
    observedAt: input.now ?? Date.now(),
    role: 'user',
    text: input.text,
    images: input.images.map((i) => ({ path: i.path, alt: i.name })),
    skills: input.skills.length > 0 ? input.skills : undefined,
    optimistic: true,
    clientMessageId: input.clientMessageId
  }
  return {
    clientMessageId: input.clientMessageId,
    sessionId: input.sessionId,
    message,
    status: 'pending'
  }
}
function extractTodosFromTool(name: string, input: unknown): ProjectedTodoItem[] | null {
  const lower = name.toLowerCase()
  const obj = asRecord(input)
  if (!obj) return null

  if (lower.includes('todowrite') || lower.includes('todo_write')) {
    const arr = Array.isArray(obj.todos) ? obj.todos : null
    if (!arr) return null
    return arr
      .map((entry): ProjectedTodoItem | null => {
        const o = asRecord(entry)
        if (!o) return null
        const content = String(o.content ?? o.activeForm ?? o.title ?? '').trim()
        if (!content) return null
        const st = String(o.status ?? 'pending').toLowerCase()
        const status: ProjectedTodoItem['status'] =
          st === 'completed' || st === 'done'
            ? 'completed'
            : st === 'in_progress' || st === 'in-progress' || st === 'running'
              ? 'in_progress'
              : 'pending'
        return { content, status }
      })
      .filter((x): x is ProjectedTodoItem => x !== null)
  }

  if (lower === 'update_plan' || lower === 'update_steps' || lower.includes('plan')) {
    const arr = Array.isArray(obj.plan)
      ? obj.plan
      : Array.isArray(obj.steps)
        ? obj.steps
        : null
    if (!arr) return null
    return arr
      .map((entry): ProjectedTodoItem | null => {
        const o = asRecord(entry)
        if (!o) return null
        const content = String(o.step ?? o.title ?? o.content ?? '').trim()
        if (!content) return null
        const st = String(o.status ?? 'pending').toLowerCase()
        const status: ProjectedTodoItem['status'] =
          st === 'completed' || st === 'done'
            ? 'completed'
            : st === 'in_progress' || st === 'in-progress' || st === 'running'
              ? 'in_progress'
              : 'pending'
        return { content, status }
      })
      .filter((x): x is ProjectedTodoItem => x !== null)
  }

  return null
}

function countDiffLines(patch: string): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const line of patch.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) added += 1
    else if (line.startsWith('-') && !line.startsWith('---')) removed += 1
  }
  return { added, removed }
}

const FIRST_SEEN_LIMIT = 5000
const firstSeen = new Map<string, number>()

/**
 * Stable time for an item that carries no `observedAt`: when it was first projected. A fresh
 * `Date.now()` on every projection would change the item and defeat the row memo.
 * (Optimistic sends get theirs once, in `createOptimisticSend`.)
 */
export function firstSeenAt(
  itemId: string,
  now: number = Date.now(),
  sessionId: string = ''
): number {
  const key = `${sessionId}\u0000${itemId}`
  const known = firstSeen.get(key)
  if (known !== undefined) {
    // Refresh on read (LRU): items still on screen are never the eviction victims.
    firstSeen.delete(key)
    firstSeen.set(key, known)
    return known
  }
  if (firstSeen.size >= FIRST_SEEN_LIMIT) {
    const oldest = firstSeen.keys().next().value
    if (oldest !== undefined) firstSeen.delete(oldest)
  }
  firstSeen.set(key, now)
  return now
}

/**
 * Projects raw `AgentJournalRenderItem[]` (from `agentSession.history` / `subscribe`)
 * ordered strictly by `(sequence, sequenceIndex ?? 0)` into typed timeline entries.
 * Handles both canonical `orca-new` `item.body.*` items and legacy flat fallback items.
 */
export function projectJournalItems(
  rawItems: Iterable<AgentJournalRenderItem | Record<string, unknown>>,
  opts?: {
    serverWorking?: boolean | null
    optimisticMessages?: ProjectedMessage[]
    /** Namespaces the first-seen time cache so ids from different sessions never collide. */
    sessionId?: string
  }
): JournalProjectionResult {
  const ordered = Array.from(rawItems).sort((a, b) => {
    const seqA = typeof a.sequence === 'number' ? a.sequence : Number.MAX_SAFE_INTEGER
    const seqB = typeof b.sequence === 'number' ? b.sequence : Number.MAX_SAFE_INTEGER
    if (seqA !== seqB) return seqA - seqB
    const idxA = typeof a.sequenceIndex === 'number' ? a.sequenceIndex : 0
    const idxB = typeof b.sequenceIndex === 'number' ? b.sequenceIndex : 0
    return idxA - idxB
  })
  const sorted = collapseProviderRetryRows(ordered as Array<Record<string, unknown>>)

  const timeline: ProjectedTimelineItem[] = []
  const sequenceMeta = new Map<string, { sequence: number; sequenceIndex: number }>()
  const pendingApprovals: ProjectedApproval[] = []
  const pendingQuestions: ProjectedQuestion[] = []
  let activeTurn: ProjectedTurn | null = null
  let latestContextUsage: AgentSessionContextUsage | null = null
  let anyRunningItem = false
  let latestTodos: ProjectedTodoItem[] = []
  const changedFileMap = new Map<string, ProjectedChangedFile>()

  // Track tool results by callId so inline tool-call blocks can merge their outputs
  const inlineToolsByCallId = new Map<string, ProjectedToolCall>()

  for (let i = 0; i < sorted.length; i++) {
    const raw = sorted[i] as Record<string, unknown>
    const realId = raw.itemId ?? raw.id
    const itemId = String(realId ?? `item-${i}`)
    const sequence = typeof raw.sequence === 'number' ? raw.sequence : i + 1
    if (typeof raw.sequence === 'number') {
      sequenceMeta.set(itemId, {
        sequence: raw.sequence,
        sequenceIndex: typeof raw.sequenceIndex === 'number' ? raw.sequenceIndex : 0
      })
    }
    // Fallback ids (`item-${i}`) shift with order and repeat across sessions: never cache them.
    const observedAt =
      typeof raw.observedAt === 'number'
        ? raw.observedAt
        : realId === undefined || realId === null
          ? Date.now()
          : firstSeenAt(itemId, Date.now(), opts?.sessionId)
    const revision = typeof raw.revision === 'number' ? raw.revision : 1
    const shortened = raw.shortened === true

    // Canonical items carry structured payload in `raw.body`; fall back to `raw` if flat
    const body = asRecord(raw.body) ?? raw
    const kind = String(body.kind ?? body.type ?? 'message').toLowerCase()

    // 1. Turn lifecycle item
    if (kind === 'turn') {
      const state = typeof body.state === 'string' ? body.state : 'running'
      const ctxUsage = readContextUsage(body.contextUsage)
      if (ctxUsage) latestContextUsage = ctxUsage
      const turn: ProjectedTurn = {
        kind: 'turn',
        itemId,
        sequence,
        observedAt,
        turnId: typeof body.turnId === 'string' ? body.turnId : itemId,
        state,
        ...(typeof body.outcome === 'string' ? { outcome: body.outcome } : {}),
        ...(body.steered === true ? { steered: true } : {}),
        ...(typeof body.startedAt === 'number' ? { startedAt: body.startedAt } : {}),
        ...(typeof body.completedAt === 'number' ? { completedAt: body.completedAt } : {}),
        ...(typeof body.durationMs === 'number' ? { durationMs: body.durationMs } : {}),
        ...(ctxUsage ? { contextUsage: ctxUsage } : {})
      }
      if (state === 'running') {
        activeTurn = turn
        anyRunningItem = true
      } else if (activeTurn && activeTurn.turnId === turn.turnId) {
        activeTurn = null
      }
      timeline.push(turn)
      continue
    }

    // 2. Approval prompt item
    if (kind === 'approval' || kind === 'approval_request') {
      const resolution = normalizeResolution(body.resolution)
      const options = normalizePromptOptions(body.options)
      const approval: ProjectedApproval = {
        kind: 'approval',
        itemId,
        revision,
        sequence,
        observedAt,
        title: String(body.title ?? body.displayName ?? body.toolName ?? 'Approval Required'),
        ...(typeof body.displayName === 'string' ? { displayName: body.displayName } : {}),
        ...(typeof body.toolName === 'string' ? { toolName: body.toolName } : {}),
        ...(typeof body.description === 'string' ? { description: body.description } : {}),
        ...(typeof body.decisionReason === 'string' ? { decisionReason: body.decisionReason } : {}),
        ...(typeof body.blockedPath === 'string' ? { blockedPath: body.blockedPath } : {}),
        ...(asRecord(body.matchedAskRule)
          ? { matchedAskRule: body.matchedAskRule as ProjectedApproval['matchedAskRule'] }
          : {}),
        ...(asRecord(body.subject)
          ? { subject: body.subject as ProjectedApproval['subject'] }
          : {}),
        ...(body.declineFeedback === true ? { declineFeedback: true } : {}),
        detail:
          typeof body.detail === 'string'
            ? body.detail
            : body.input !== undefined
              ? typeof body.input === 'string'
                ? body.input
                : JSON.stringify(body.input, null, 2)
              : null,
        options:
          options.length > 0
            ? options
            : [
                { id: 'allow', label: 'Allow once', intent: 'allow_once' },
                { id: 'deny', label: 'Deny', intent: 'reject_once' }
              ],
        resolution
      }
      if (resolution.state === 'pending') {
        pendingApprovals.push(approval)
      }
      timeline.push(approval)
      continue
    }

    // 3. Question prompt item
    if (kind === 'question' || kind === 'user_question') {
      const resolution = normalizeResolution(body.resolution)
      const fallbackOptions = normalizePromptOptions(body.options)
      const promptText = String(body.question ?? body.prompt ?? 'Agent needs your input')
      const rawQuestions = Array.isArray(body.questions) ? body.questions : null
      const questions: AgentSessionQuestionDef[] =
        rawQuestions && rawQuestions.length > 0
          ? rawQuestions
              .map((q, qIdx): AgentSessionQuestionDef | null => {
                const qo = asRecord(q)
                if (!qo) return null
                return {
                  id: String(qo.id ?? qo.freeTextQuestionId ?? `q${qIdx + 1}`),
                  question: String(qo.question ?? promptText),
                  ...(typeof qo.header === 'string' ? { header: qo.header } : {}),
                  multiSelect: Boolean(qo.multiSelect),
                  options: normalizePromptOptions(qo.options),
                  ...(typeof qo.freeTextQuestionId === 'string'
                    ? { freeTextQuestionId: qo.freeTextQuestionId }
                    : {}),
                  ...(asRecord(qo.freeTextInput)
                    ? { freeTextInput: qo.freeTextInput as AgentSessionQuestionDef['freeTextInput'] }
                    : {}),
                  ...(qo.skippable === true ? { skippable: true } : {})
                }
              })
              .filter((q): q is AgentSessionQuestionDef => q !== null)
          : [
              {
                id:
                  typeof body.freeTextQuestionId === 'string'
                    ? body.freeTextQuestionId
                    : 'q1',
                question: promptText,
                multiSelect: false,
                options: fallbackOptions,
                ...(typeof body.freeTextQuestionId === 'string'
                  ? { freeTextQuestionId: body.freeTextQuestionId }
                  : {}),
                ...(asRecord(body.freeTextInput)
                  ? { freeTextInput: body.freeTextInput as AgentSessionQuestionDef['freeTextInput'] }
                  : {})
              }
            ]

      const qItem: ProjectedQuestion = {
        kind: 'question',
        itemId,
        revision,
        sequence,
        observedAt,
        question: promptText,
        options: fallbackOptions,
        questions,
        ...(typeof body.freeTextQuestionId === 'string'
          ? { freeTextQuestionId: body.freeTextQuestionId }
          : {}),
        resolution
      }
      if (resolution.state === 'pending') {
        pendingQuestions.push(qItem)
      }
      timeline.push(qItem)
      continue
    }

    // 4. Standalone tool-call item
    if (kind === 'tool-call' || kind === 'tool_call' || kind === 'tool') {
      const stateRaw = String(body.state ?? body.status ?? 'running').toLowerCase()
      const state: ProjectedToolCall['state'] =
        stateRaw === 'completed' || stateRaw === 'done' || stateRaw === 'success'
          ? 'completed'
          : stateRaw === 'failed' || stateRaw === 'error'
            ? 'failed'
            : 'running'
      if (state === 'running') anyRunningItem = true

      const outObj = asRecord(body.output)
      const outputHead =
        typeof outObj?.head === 'string'
          ? outObj.head
          : typeof body.output === 'string'
            ? body.output
            : body.result !== undefined
              ? typeof body.result === 'string'
                ? body.result
                : JSON.stringify(body.result, null, 2)
              : undefined

      const tool: ProjectedToolCall = {
        kind: 'tool-call',
        itemId,
        sequence,
        observedAt,
        name: String(body.name ?? body.toolName ?? 'tool'),
        ...(typeof body.callId === 'string' ? { callId: body.callId } : {}),
        state,
        ...(typeof body.endedAs === 'string' ? { endedAs: body.endedAs } : {}),
        ...(body.input !== undefined ? { input: body.input } : {}),
        ...(outputHead !== undefined ? { outputHead } : {}),
        ...(typeof outObj?.byteLength === 'number' ? { outputByteLength: outObj.byteLength } : {}),
        ...(outObj?.truncated === true ? { outputTruncated: true } : {}),
        ...(shortened ? { shortened: true } : {}),
        ...(typeof body.error === 'string' ? { error: body.error } : {}),
        ...(typeof body.exitCode === 'number' ? { exitCode: body.exitCode } : {}),
        ...(typeof body.durationMs === 'number' ? { durationMs: body.durationMs } : {}),
        ...(asRecord(body.mcpIdentity)
          ? { mcpIdentity: body.mcpIdentity as { server: string; tool: string } }
          : {}),
        ...(readMcpAppRef(body.mcpApp) ? { mcpApp: readMcpAppRef(body.mcpApp) } : {}),
        ...(Array.isArray(body.webSearchResults)
          ? {
              webSearchResults: body.webSearchResults as Array<{ title: string; url: string }>
            }
          : {})
      }
      const parsedTodos = extractTodosFromTool(tool.name, tool.input)
      if (parsedTodos && parsedTodos.length > 0) {
        latestTodos = parsedTodos
      }
      timeline.push(tool)
      continue
    }

    // 5. Standalone diff item
    if (kind === 'diff') {
      const patchObj = asRecord(body.patch)
      const patchHead =
        typeof patchObj?.head === 'string'
          ? patchObj.head
          : typeof body.patch === 'string'
            ? body.patch
            : ''
      const diffItem: ProjectedDiff = {
        kind: 'diff',
        itemId,
        sequence,
        observedAt,
        path: String(body.path ?? (Array.isArray(body.paths) ? body.paths[0] : 'diff')),
        ...(Array.isArray(body.paths) ? { paths: body.paths.map(String) } : {}),
        patchHead,
        ...(patchObj?.truncated === true ? { truncated: true } : {}),
        ...(shortened ? { shortened: true } : {})
      }
      const counts = countDiffLines(patchHead)
      const fileList = diffItem.paths && diffItem.paths.length > 0 ? diffItem.paths : [diffItem.path]
      for (const fp of fileList) {
        if (!fp || fp === 'diff') continue
        const prev = changedFileMap.get(fp)
        changedFileMap.set(fp, {
          path: fp,
          added: (prev?.added ?? 0) + counts.added,
          removed: (prev?.removed ?? 0) + counts.removed,
          itemId
        })
      }
      timeline.push(diffItem)
      continue
    }

    // 6. Status / divider / legacy turnLifecycle item
    if (kind === 'status') {
      const legacyTurn = asRecord(body.turnLifecycle)
      if (legacyTurn) {
        const state = typeof legacyTurn.state === 'string' ? legacyTurn.state : 'completed'
        const ctxUsage = readContextUsage(legacyTurn.contextUsage)
        if (ctxUsage) latestContextUsage = ctxUsage
        if (state === 'running') anyRunningItem = true
        const turn: ProjectedTurn = {
          kind: 'turn',
          itemId,
          sequence,
          observedAt,
          turnId: typeof legacyTurn.turnId === 'string' ? legacyTurn.turnId : itemId,
          state,
          ...(typeof legacyTurn.outcome === 'string' ? { outcome: legacyTurn.outcome } : {}),
          ...(typeof legacyTurn.startedAt === 'number' ? { startedAt: legacyTurn.startedAt } : {}),
          ...(typeof legacyTurn.completedAt === 'number'
            ? { completedAt: legacyTurn.completedAt }
            : {}),
          ...(typeof legacyTurn.durationMs === 'number'
            ? { durationMs: legacyTurn.durationMs }
            : {}),
          ...(ctxUsage ? { contextUsage: ctxUsage } : {})
        }
        if (state === 'running') activeTurn = turn
        else if (activeTurn?.turnId === turn.turnId) activeTurn = null
        timeline.push(turn)
        continue
      }

      let dividerKind: ProjectedStatus['dividerKind']
      if (body.contextClear || body.harnessSwitch) latestContextUsage = null
      if (body.contextClear) dividerKind = 'context-clear'
      else if (body.compaction) dividerKind = 'compaction'
      else if (body.forkedFrom) dividerKind = 'forked-from'
      else if (body.harnessSwitch) dividerKind = 'harness-switch'
      else if (body.threadGoal) dividerKind = 'thread-goal'
      else if (body.failure) dividerKind = 'failure'
      else if (body.orcaStop) dividerKind = 'stop'

      const text = typeof body.text === 'string' ? body.text : ''
      if (!text && !dividerKind) continue

      const statusItem: ProjectedStatus = {
        kind: 'status',
        itemId,
        sequence,
        observedAt,
        text:
          text ||
          (dividerKind === 'context-clear'
            ? 'Context cleared'
            : dividerKind === 'compaction'
              ? 'Context compacted'
              : dividerKind === 'forked-from'
                ? 'Forked conversation'
                : dividerKind === 'harness-switch'
                  ? 'Switched agent harness'
                  : dividerKind === 'stop'
                    ? 'Turn stopped'
                    : 'Status update'),
        ...(typeof body.tone === 'string' ? { tone: body.tone } : {}),
        ...(typeof body.presentation === 'string' ? { presentation: body.presentation } : {}),
        ...(dividerKind ? { dividerKind } : {}),
        meta: body
      }
      timeline.push(statusItem)
      continue
    }

    // 7. Message item (user | assistant | reasoning | tool | system | orca-card)
    if (
      kind === 'message' ||
      kind === 'user' ||
      kind === 'assistant' ||
      kind === 'reasoning' ||
      kind === 'thinking' ||
      kind === 'orca-card'
    ) {
      const roleRaw = String(
        body.role ??
          (kind === 'user'
            ? 'user'
            : kind === 'reasoning' || kind === 'thinking'
              ? 'reasoning'
              : kind === 'orca-card'
                ? 'system'
                : 'assistant')
      ).toLowerCase()
      const role: ProjectedMessage['role'] =
        roleRaw === 'user'
          ? 'user'
          : roleRaw === 'reasoning' || roleRaw === 'thinking'
            ? 'reasoning'
            : roleRaw === 'tool'
              ? 'tool'
              : roleRaw === 'system'
                ? 'system'
                : 'assistant'

      const blocks = Array.isArray(body.blocks) ? body.blocks : []
      const textParts: string[] = []
      const images: Array<{ path?: string; url?: string; alt?: string }> = []
      const inlineTools: ProjectedToolCall[] = []
      const subagents: ProjectedSubagentEntry[] = []
      const backgroundTasks: ProjectedBackgroundTask[] = []

      for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
        const blk = blocks[bIdx]
        if (typeof blk === 'string') {
          if (blk) textParts.push(blk)
          continue
        }
        const bo = asRecord(blk)
        if (!bo) continue
        const bType = String(bo.type ?? 'text')
        if (bType === 'text' || bType === 'markdown' || bType === 'thinking' || bType === 'reasoning') {
          const val =
            typeof bo.text === 'string'
              ? bo.text
              : typeof bo.markdown === 'string'
                ? bo.markdown
                : typeof bo.content === 'string'
                  ? bo.content
                  : ''
          if (val) textParts.push(val)
        } else if (bType === 'image-ref') {
          images.push({
            ...(typeof bo.path === 'string' ? { path: bo.path } : {}),
            ...(typeof bo.url === 'string' ? { url: bo.url } : {}),
            ...(typeof bo.alt === 'string' ? { alt: bo.alt } : {})
          })
        } else if (bType === 'tool-call') {
          const st = String(bo.state ?? 'completed').toLowerCase()
          const toolState: ProjectedToolCall['state'] =
            st === 'running' ? 'running' : st === 'failed' || st === 'error' ? 'failed' : 'completed'
          if (toolState === 'running') anyRunningItem = true
          const tc: ProjectedToolCall = {
            kind: 'tool-call',
            itemId: `${itemId}-tool-${bIdx}`,
            sequence,
            observedAt,
            name: String(bo.name ?? 'tool'),
            ...(typeof bo.callId === 'string' ? { callId: bo.callId } : {}),
            state: toolState,
            ...(bo.input !== undefined ? { input: bo.input } : {}),
            ...(typeof bo.exitCode === 'number' ? { exitCode: bo.exitCode } : {}),
            ...(typeof bo.durationMs === 'number' ? { durationMs: bo.durationMs } : {}),
            ...(asRecord(bo.mcpIdentity)
              ? { mcpIdentity: bo.mcpIdentity as { server: string; tool: string } }
              : {}),
            ...(readMcpAppRef(bo.mcpApp) ? { mcpApp: readMcpAppRef(bo.mcpApp) } : {}),
            ...(Array.isArray(bo.webSearchResults)
              ? { webSearchResults: bo.webSearchResults as Array<{ title: string; url: string }> }
              : {})
          }
          const parsedTodos = extractTodosFromTool(tc.name, tc.input)
          if (parsedTodos && parsedTodos.length > 0) latestTodos = parsedTodos
          if (tc.callId) inlineToolsByCallId.set(tc.callId, tc)
          inlineTools.push(tc)
        } else if (bType === 'tool-result') {
          const callId = typeof bo.callId === 'string' ? bo.callId : undefined
          const target = callId ? inlineToolsByCallId.get(callId) : undefined
          const outText = typeof bo.output === 'string' ? bo.output : ''
          const editPatch = asRecord(bo.editPatch) as EditPatch | null
          if (editPatch?.filePath && Array.isArray(editPatch.hunks)) {
            const patchText = editPatch.hunks.flatMap((h) => h.lines ?? []).join('\n')
            const counts = countDiffLines(patchText)
            const prev = changedFileMap.get(editPatch.filePath)
            changedFileMap.set(editPatch.filePath, {
              path: editPatch.filePath,
              added: (prev?.added ?? 0) + counts.added,
              removed: (prev?.removed ?? 0) + counts.removed,
              itemId
            })
          }
          if (target) {
            target.outputHead = outText
            target.state = bo.isError ? 'failed' : 'completed'
            if (editPatch) target.editPatch = editPatch
            if (typeof bo.fullOutputItemId === 'string') {
              target.fullOutputItemId = bo.fullOutputItemId
              target.outputTruncated = true
            }
          } else if (outText || editPatch) {
            inlineTools.push({
              kind: 'tool-call',
              itemId: `${itemId}-res-${bIdx}`,
              sequence,
              observedAt,
              name: callId ? `Result (${callId.slice(0, 8)})` : 'Tool Result',
              callId,
              state: bo.isError ? 'failed' : 'completed',
              outputHead: outText,
              ...(editPatch ? { editPatch } : {}),
              ...(typeof bo.fullOutputItemId === 'string'
                ? { fullOutputItemId: bo.fullOutputItemId, outputTruncated: true }
                : {})
            })
          }
        } else if (bType === 'subagent-group' && Array.isArray(bo.agents)) {
          for (const ag of bo.agents) {
            const norm = normalizeSubagentEntry(ag)
            if (norm) subagents.push(norm)
          }
        } else if (bType === 'subagent') {
          const norm = normalizeSubagentEntry(bo)
          if (norm) subagents.push(norm)
        } else if (bType === 'background-task') {
          const task = normalizeBackgroundTask(bo)
          if (task) backgroundTasks.push(task)
        } else if (typeof bo.text === 'string' && bo.text) {
          // Never silently drop unknown future text-bearing blocks
          textParts.push(bo.text)
        }
      }

      if (textParts.length === 0) {
        if (typeof body.text === 'string' && body.text) textParts.push(body.text)
        else if (typeof body.content === 'string' && body.content) textParts.push(body.content)
        else if (typeof body.summary === 'string' && body.summary) textParts.push(body.summary)
        else if (typeof body.title === 'string' && body.title) textParts.push(body.title)
      }

      const text = textParts.join('\n')
      const msgState =
        body.state === 'running' || body.state === 'completed'
          ? (body.state as 'running' | 'completed')
          : undefined

      if (
        !text &&
        images.length === 0 &&
        inlineTools.length === 0 &&
        subagents.length === 0 &&
        backgroundTasks.length === 0 &&
        msgState !== 'running'
      ) {
        continue
      }

      if ((role === 'reasoning' || role === 'assistant') && msgState === 'running') {
        anyRunningItem = true
      }

      const msg: ProjectedMessage = {
        kind: 'message',
        itemId,
        sequence,
        observedAt,
        role,
        text,
        ...(msgState ? { state: msgState } : {}),
        ...(typeof body.completedAt === 'number' ? { completedAt: body.completedAt } : {}),
        ...(Array.isArray(body.skills)
          ? { skills: body.skills as Array<{ name: string; path: string }> }
          : {}),
        ...(asRecord(body.command)
          ? { command: body.command as { name: string; instructions?: string } }
          : {}),
        ...(typeof body.sentAs === 'string' ? { sentAs: body.sentAs } : {}),
        ...(images.length > 0 ? { images } : {}),
        ...(inlineTools.length > 0 ? { inlineTools } : {}),
        ...(subagents.length > 0 ? { subagents } : {}),
        ...(backgroundTasks.length > 0 ? { backgroundTasks } : {}),
        ...(shortened ? { shortened: true } : {})
      }
      timeline.push(msg)
    }
  }

  // Reconcile optimistic user messages that haven't appeared in the journal yet
  if (opts?.optimisticMessages && opts.optimisticMessages.length > 0) {
    // Bubbles are keyed by clientMessageId and retired by the caller (`settleOptimisticSends`),
    // never matched by text, so two identical sends both show.
    for (const opt of opts.optimisticMessages) timeline.push(opt)
  }

  const streaming =
    opts?.serverWorking === true ||
    activeTurn !== null ||
    (opts?.serverWorking !== false && anyRunningItem)

  return {
    items: timeline,
    pendingApprovals,
    pendingQuestions,
    streaming,
    activeTurn,
    latestContextUsage,
    todos: latestTodos,
    changedFiles: Array.from(changedFileMap.values()),
    sequenceMeta
  }
}
