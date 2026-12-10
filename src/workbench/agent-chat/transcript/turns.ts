import type {
  ProjectedMessage,
  ProjectedStatus,
  ProjectedTimelineItem,
  ProjectedToolCall,
  ProjectedTurn
} from '../types'

/** Pure transcript structure: tool-run grouping, turn segmentation, fold rules, turn/reasoning/user-message copy. */

export type TranscriptItem = Exclude<ProjectedTimelineItem, ProjectedToolCall | ProjectedTurn>

export type TurnChild =
  | {
      kind: 'item'
      key: string
      item: TranscriptItem
      /** Index of the source item in the visible (turn-less) timeline; for regenerate. */
      index: number
      /** Whether the message's action bar shows (assistant messages only at a response's end). */
      showActions: boolean
    }
  | { kind: 'run'; key: string; calls: ProjectedToolCall[] }

export interface TurnRow {
  kind: 'turn'
  key: string
  turn: ProjectedTurn
  children: TurnChild[]
  /** Keys of children hidden while the turn is collapsed (empty for a running turn). */
  foldedKeys: Set<string>
}

export type TranscriptRow = TurnChild | TurnRow

export interface BuiltTranscript {
  rows: TranscriptRow[]
  /** Assistant message ids that end a response: the only ones that show actions. */
  responseEndIds: Set<string>
}

function hasMessageContent(msg: ProjectedMessage): boolean {
  return Boolean(
    msg.text ||
      msg.state === 'running' ||
      (msg.images && msg.images.length > 0) ||
      (msg.skills && msg.skills.length > 0) ||
      (msg.subagents && msg.subagents.length > 0) ||
      (msg.backgroundTasks && msg.backgroundTasks.length > 0)
  )
}

/**
 * Group consecutive tool calls into runs. Standalone tool-call items and the inline tool blocks of
 * assistant messages merge; any other row ends the run.
 */
export function groupTranscriptChildren(
  items: readonly ProjectedTimelineItem[],
  indexOf: (item: ProjectedTimelineItem) => number
): TurnChild[] {
  const out: TurnChild[] = []
  let run: ProjectedToolCall[] | null = null
  const flush = () => {
    if (run && run.length > 0) {
      out.push({ kind: 'run', key: `run:${run[0].itemId}`, calls: run })
    }
    run = null
  }
  const addCall = (call: ProjectedToolCall) => {
    if (!run) run = []
    run.push(call)
  }
  for (const item of items) {
    if (item.kind === 'turn') continue
    if (item.kind === 'tool-call') {
      addCall(item)
      continue
    }
    if (item.kind === 'message' && item.inlineTools && item.inlineTools.length > 0) {
      const tools = item.inlineTools
      const stripped: ProjectedMessage = { ...item, inlineTools: undefined }
      if (hasMessageContent(stripped)) {
        flush()
        out.push({
          kind: 'item',
          key: item.itemId,
          item: stripped,
          index: indexOf(item),
          showActions: true
        })
      }
      for (const t of tools) addCall(t)
      continue
    }
    flush()
    out.push({ kind: 'item', key: item.itemId, item, index: indexOf(item), showActions: true })
  }
  flush()
  return out
}

function isFailureStatus(item: ProjectedStatus): boolean {
  return item.dividerKind === 'failure' || item.tone === 'error'
}

function isAnswerMessage(item: TranscriptItem): item is ProjectedMessage {
  return item.kind === 'message' && item.role === 'assistant' && item.text.trim().length > 0
}

/**
 * Which children fold behind a settled turn's bar: tool runs, reasoning, intermediate assistant text,
 * diffs and quiet dividers. Never folded: the last assistant text, failures, questions, approvals and
 * rows that outlive the turn (subagents). A running turn never folds.
 */
export function foldTurnChildren(
  children: readonly TurnChild[],
  turnState: string
): Set<string> {
  const folded = new Set<string>()
  if (turnState === 'running') return folded
  let lastAnswerKey: string | null = null
  for (const child of children) {
    if (child.kind === 'item' && isAnswerMessage(child.item)) lastAnswerKey = child.key
  }
  for (const child of children) {
    if (child.kind === 'run') {
      folded.add(child.key)
      continue
    }
    const item = child.item
    switch (item.kind) {
      case 'approval':
      case 'question':
      case 'status':
        break
      case 'diff':
        folded.add(child.key)
        break
      case 'message':
        if (item.subagents && item.subagents.length > 0) break
        if (item.backgroundTasks && item.backgroundTasks.length > 0) break
        if (item.role === 'reasoning' || item.role === 'tool') folded.add(child.key)
        else if (item.role === 'assistant' && child.key !== lastAnswerKey) folded.add(child.key)
        break
    }
  }
  return folded
}

/** True when `revealId` (a message or tool-call id) sits inside a folded child of the turn. */
export function revealNeedsExpand(row: TurnRow, revealId: string | null | undefined): boolean {
  if (!revealId) return false
  return row.children.some(
    (c) =>
      row.foldedKeys.has(c.key) &&
      (c.key === revealId || (c.kind === 'run' && c.calls.some((t) => t.itemId === revealId)))
  )
}

/**
 * Build the transcript rows. A turn item opens a segment that runs to the next turn item or, for a
 * settled turn, the next user message. A user message arriving while the turn is still running is a
 * steering message: it stays inside the segment so one agent turn is never split in two. Segments
 * carry the turn bar and fold. Items outside any turn render flat (still grouped).
 */
export function buildTranscript(items: readonly ProjectedTimelineItem[]): BuiltTranscript {
  const visible = items.filter((it) => it.kind !== 'turn')
  const indexById = new Map<string, number>()
  visible.forEach((it, i) => indexById.set(it.itemId, i))
  const indexOf = (it: ProjectedTimelineItem) => indexById.get(it.itemId) ?? 0

  const rows: TranscriptRow[] = []
  const responseEndIds = new Set<string>()
  let segTurn: ProjectedTurn | null = null
  let seg: ProjectedTimelineItem[] = []

  const commit = () => {
    const children = groupTranscriptChildren(seg, indexOf)
    // The last assistant answer of a settled segment ends the response and carries the actions.
    const settled = !segTurn || segTurn.state !== 'running'
    if (settled) {
      for (let i = children.length - 1; i >= 0; i--) {
        const c = children[i]
        if (c.kind === 'item' && isAnswerMessage(c.item) && c.item.state !== 'running') {
          responseEndIds.add(c.item.itemId)
          break
        }
      }
    }
    if (segTurn) {
      rows.push({
        kind: 'turn',
        key: `turn:${segTurn.itemId}`,
        turn: segTurn,
        children,
        foldedKeys: foldTurnChildren(children, segTurn.state)
      })
    } else {
      rows.push(...children)
    }
    segTurn = null
    seg = []
  }

  for (const item of items) {
    if (item.kind === 'turn') {
      commit()
      segTurn = item
      continue
    }
    if (item.kind === 'message' && item.role === 'user') {
      const running = segTurn as ProjectedTurn | null
      if (running && running.state === 'running') {
        seg.push(item)
        continue
      }
      commit()
      rows.push({
        kind: 'item',
        key: item.itemId,
        item,
        index: indexOf(item),
        showActions: true
      })
      continue
    }
    seg.push(item)
  }
  commit()
  // Settle each assistant message's action bar here so row components need no shared set.
  const settleActions = (c: TurnChild) => {
    if (c.kind === 'item' && c.item.kind === 'message' && c.item.role === 'assistant') {
      c.showActions = responseEndIds.has(c.item.itemId)
    }
  }
  for (const row of rows) {
    if (row.kind === 'turn') row.children.forEach(settleActions)
    else settleActions(row)
  }
  return { rows, responseEndIds }
}

/* ------------------------------- Turn status ------------------------------ */

/** "12s", "1m 20s", "1h 2m 3s" (floored). */
export function formatElapsedSeconds(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  const rem = total % 60
  if (minutes < 60) return `${minutes}m ${rem}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m ${rem}s`
}

export type TurnVerdict = 'working' | 'worked' | 'interrupted' | 'failed'

export function turnVerdict(turn: Pick<ProjectedTurn, 'state' | 'outcome'>): TurnVerdict {
  if (turn.state === 'running') return 'working'
  if (turn.state === 'interrupted') return 'interrupted'
  if (turn.state === 'failed') return 'failed'
  if (turn.outcome === 'cancellation' || turn.outcome === 'superseded') return 'interrupted'
  if (turn.outcome === 'failure') return 'failed'
  return 'worked'
}

/** Settled duration in seconds: the turn's durationMs, else completedAt − startedAt; null if unknown. */
export function settledTurnSeconds(
  turn: Pick<ProjectedTurn, 'durationMs' | 'startedAt' | 'completedAt'>
): number | null {
  if (typeof turn.durationMs === 'number' && turn.durationMs >= 0) return turn.durationMs / 1000
  if (typeof turn.startedAt === 'number' && typeof turn.completedAt === 'number') {
    return Math.max(0, (turn.completedAt - turn.startedAt) / 1000)
  }
  return null
}

export interface TurnStatus {
  verdict: TurnVerdict
  text: string
}

/**
 * Start of a running turn on the client clock. The host start stamp is on the host's clock, so a
 * stamp in the client's future (host ahead) is clamped to the moment the client first saw the turn;
 * the elapsed time can then never be negative or jump. Without a stamp the first sighting applies.
 */
export function liveTurnStart(hostStartedAt: number | null | undefined, firstSeenAt: number): number {
  if (typeof hostStartedAt !== 'number' || !Number.isFinite(hostStartedAt)) return firstSeenAt
  return Math.min(hostStartedAt, firstSeenAt)
}

/**
 * "Working for 12s" while running, then "Worked for 1m 20s" / "Interrupted after …" / "Failed after …".
 * Settled text uses host timestamps only (durationMs, or completedAt − startedAt, clamped at 0); the
 * running text counts from `liveStartMs` (client clock, see `liveTurnStart`) or the host stamp.
 */
export function turnStatus(turn: ProjectedTurn, nowMs: number, liveStartMs?: number): TurnStatus {
  const verdict = turnVerdict(turn)
  if (verdict === 'working') {
    const start = liveStartMs ?? turn.startedAt ?? turn.observedAt
    return { verdict, text: `Working for ${formatElapsedSeconds((nowMs - start) / 1000)}` }
  }
  const secs = settledTurnSeconds(turn)
  const dur = secs === null ? null : formatElapsedSeconds(secs)
  switch (verdict) {
    case 'interrupted':
      return { verdict, text: dur ? `Interrupted after ${dur}` : 'Interrupted' }
    case 'failed':
      return { verdict, text: dur ? `Failed after ${dur}` : 'Failed' }
    default:
      return { verdict, text: dur ? `Worked for ${dur}` : 'Worked' }
  }
}

/* ------------------------------ Reasoning copy ---------------------------- */

/** "Thinking…" while live, "Thought for 4s" once done (completedAt − observedAt). */
export function reasoningLabel(
  msg: Pick<ProjectedMessage, 'state' | 'observedAt' | 'completedAt'>
): string {
  if (msg.state === 'running') return 'Thinking…'
  if (msg.completedAt && msg.observedAt && msg.completedAt >= msg.observedAt) {
    return `Thought for ${formatElapsedSeconds((msg.completedAt - msg.observedAt) / 1000)}`
  }
  return 'Thought'
}

/* ---------------------------- Long user messages -------------------------- */

export const USER_MESSAGE_MAX_LINES = 12
export const USER_MESSAGE_MAX_CHARS = 1200

export function userMessageFolds(text: string): boolean {
  return text.length > USER_MESSAGE_MAX_CHARS || text.split('\n').length > USER_MESSAGE_MAX_LINES
}

/** First `maxLines` lines (and at most `maxChars` chars) of a long message, for the folded view. */
export function foldedUserMessage(text: string): string {
  const lines = text.split('\n').slice(0, USER_MESSAGE_MAX_LINES).join('\n')
  return lines.length > USER_MESSAGE_MAX_CHARS ? lines.slice(0, USER_MESSAGE_MAX_CHARS) : lines
}

/* ------------------------------ Failure notices --------------------------- */

const FAILURE_DETAILS_MIN_CHARS = 160

/** Long or multi-line failure text gets a summary line plus a "Details" disclosure. */
export function splitFailureText(text: string): { summary: string; hasDetails: boolean } {
  const trimmed = text.trim()
  const firstLine = trimmed.split('\n')[0] ?? ''
  if (trimmed.length <= FAILURE_DETAILS_MIN_CHARS && !trimmed.includes('\n')) {
    return { summary: trimmed, hasDetails: false }
  }
  const summary =
    firstLine.length > 120 ? `${firstLine.slice(0, 119)}…` : firstLine
  return { summary, hasDetails: true }
}
