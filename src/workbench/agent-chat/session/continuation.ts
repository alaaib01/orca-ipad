/**
 * Cuts the chat can be continued from, derived from raw journal items on each read (never stored).
 * Mirrors orca-new `shared/native-chat/transcript/continuation/*`: the latest root turn, when
 * nothing was requested after it, is either an Orca-stop interruption (`agentSession.continueInterrupted`)
 * or a usage-limit failure (continue = an ordinary send of USAGE_LIMIT_CONTINUE_MESSAGE).
 */

export const USAGE_LIMIT_CONTINUE_MESSAGE =
  'Continue where you left off. Retry with the same models you were using, including for subagents.'

export const CONTINUE_INTERRUPTED_CAPABILITIES = [
  'agent-session.continue-interrupted.v1',
  // Hosts before this advertise v1 but refuse the method from a phone.
  'agent-session.continue-interrupted.phone.v1'
] as const
export const RESTART_RESUME_PHONE_CAPABILITY = 'agent-session.restart-resume.phone.v1' as const
export const SEND_USAGE_LIMIT_CONTINUATION_CAPABILITY =
  'agent-session.send-usage-limit-continuation.v1' as const

type Rec = Record<string, unknown>
export type JournalItem = Rec & { itemId: string }

export interface SubmissionLike {
  clientMessageId?: string
  dispatchState?: string
}

export interface StopCut {
  turnItemId: string
  cause: 'update' | 'quit' | 'crash' | 'reboot'
}

export interface UsageLimitCut {
  turnItemId: string
  resetsAt?: number
  turnEndedAt?: number
}

const STOP_CAUSES = ['update', 'quit', 'crash', 'reboot']
const WINDOWS = ['session', 'weekly', 'weeklyModel', 'credits']
const OUTCOMES = ['success', 'failure', 'cancellation', 'superseded']

const rec = (v: unknown): Rec | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Rec) : null

export function sortJournal(items: Iterable<unknown>): JournalItem[] {
  return Array.from(items)
    .filter((i): i is JournalItem => rec(i) !== null && typeof (i as Rec).itemId === 'string')
    .sort(
      (a, b) =>
        (Number(a.sequence) || 0) - (Number(b.sequence) || 0) ||
        (Number(a.sequenceIndex) || 0) - (Number(b.sequenceIndex) || 0)
    )
}

function turnOf(item: JournalItem): Rec | null {
  const body = rec(item.body)
  if (!body) return null
  if (body.kind === 'turn') return body
  return body.kind === 'status' ? rec(body.turnLifecycle) : null
}

function isRoot(item: JournalItem): boolean {
  // A subagent's rows carry their own agentId; the root chat's carry none.
  return item.agentId === undefined || item.agentId === null
}

function turnScopeId(item: JournalItem): string | null {
  const scope = rec(item.turnScope)
  return scope?.kind === 'turn' && typeof scope.turnItemId === 'string' ? scope.turnItemId : null
}

export function turnVerdict(turn: Rec): string | null {
  const outcome = OUTCOMES.find((o) => o === turn.outcome)
  if (outcome) return outcome
  if (turn.state === 'interrupted') return 'interruption'
  if (turn.state === 'unverifiable') return 'unconfirmed'
  return null
}

function isCommandTurn(turn: Rec | null, commandIds: ReadonlySet<string>): boolean {
  return turn !== null && typeof turn.userItemId === 'string' && commandIds.has(turn.userItemId)
}

/**
 * The latest root turn with no later request: steers, conversation commands and sends a queued
 * card took back are not requests. `ignoreUnconfirmedPending` keeps a cut visible while a send is
 * only pending/unknown. `onPassed` sees every row passed before the turn, newest first.
 */
export function latestTurnSinceRequest(
  items: readonly JournalItem[],
  submissions: readonly SubmissionLike[],
  options?: { ignoreUnconfirmedPending?: boolean; onPassed?: (item: JournalItem) => void }
): { turnItem: JournalItem; verdict: string | null } | null {
  const ignorePending = options?.ignoreUnconfirmedPending === true
  if (!ignorePending && submissions.some((s) => s.dispatchState === 'pending')) return null
  const commandIds = new Set<string>()
  for (const i of items) {
    const b = rec(i.body)
    if (b?.kind === 'message' && b.command !== undefined) commandIds.add(i.itemId)
  }
  const commandTurns = new Set<string>()
  for (const i of items) if (isCommandTurn(turnOf(i), commandIds)) commandTurns.add(i.itemId)
  const ignored = new Set<string>()
  for (const s of submissions) {
    const state = s.dispatchState
    if (typeof s.clientMessageId !== 'string') continue
    if (state === 'returned' || (ignorePending && (state === 'pending' || state === 'unknown'))) {
      ignored.add(s.clientMessageId)
    }
  }
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!
    options?.onPassed?.(item)
    const body = rec(item.body)
    const scoped = turnScopeId(item) !== null
    const isUser = body?.kind === 'message' && body.role === 'user'
    const nonRequest =
      commandTurns.has(item.itemId) ||
      (body?.kind === 'message' && body.command !== undefined) ||
      (scoped && commandTurns.has(turnScopeId(item)!)) ||
      (isUser && scoped)
    if (!isRoot(item) || nonRequest || ignored.has(item.itemId) || ignored.has(String(item.clientMessageId))) {
      continue
    }
    if (isUser) return null
    const turn = turnOf(item)
    if (turn) return { turnItem: item, verdict: turnVerdict(turn) }
  }
  return null
}

export function latestStopCut(
  items: readonly JournalItem[],
  submissions: readonly SubmissionLike[]
): StopCut | null {
  const causes = new Map<string, StopCut['cause']>()
  const latest = latestTurnSinceRequest(items, submissions, {
    onPassed: (item) => {
      const scope = turnScopeId(item)
      const body = rec(item.body)
      const cause = rec(body?.orcaStop)?.cause
      if (scope && body?.kind === 'status' && STOP_CAUSES.includes(String(cause))) {
        causes.set(scope, cause as StopCut['cause'])
      }
    }
  })
  if (!latest || latest.verdict !== 'interruption') return null
  const cause = causes.get(latest.turnItem.itemId)
  return cause ? { turnItemId: latest.turnItem.itemId, cause } : null
}

/** The limit a status row reports, when it is a usage-limit row. */
export function usageLimitOfRow(item: JournalItem): { window?: string; resetsAt?: number } | null {
  const body = rec(item.body)
  if (!isRoot(item) || body?.kind !== 'status') return null
  const failure = rec(body.failure)
  if (failure?.kind !== 'usageLimitReached') return null
  const limit = rec(failure.usageLimit)
  const resetsAt =
    typeof limit?.resetsAt === 'number' && Number.isFinite(limit.resetsAt) && limit.resetsAt > 0
      ? limit.resetsAt
      : undefined
  const window = WINDOWS.find((w) => w === limit?.window)
  return { ...(window ? { window } : {}), ...(resetsAt ? { resetsAt } : {}) }
}

export function latestUsageLimitCut(
  items: readonly JournalItem[],
  submissions: readonly SubmissionLike[],
  options?: { ignoreUnconfirmedPending?: boolean }
): UsageLimitCut | null {
  const latest = latestTurnSinceRequest(items, submissions, options)
  if (!latest || latest.verdict !== 'failure') return null
  const id = latest.turnItem.itemId
  let limit: ReturnType<typeof usageLimitOfRow> = null
  for (const item of items) {
    if (turnScopeId(item) === id && (limit = usageLimitOfRow(item)) !== null) break
  }
  if (limit === null) return null
  const turn = turnOf(latest.turnItem)
  const recoveredAt = latest.turnItem.recoveredAt
  const endedAt = typeof recoveredAt === 'number' ? recoveredAt : turn?.completedAt
  return {
    turnItemId: id,
    ...(limit.resetsAt !== undefined ? { resetsAt: limit.resetsAt } : {}),
    ...(typeof endedAt === 'number' ? { turnEndedAt: endedAt } : {})
  }
}

/* ------------------------------ Continue state ----------------------------- */

export interface InterruptedAttempt {
  asked: string | null
  failedOn: string | null
}
export const NO_ATTEMPT: InterruptedAttempt = { asked: null, failedOn: null }

export type CapabilityState = 'supported' | 'unsupported' | 'unknown'

/** `unknown` until the host's capabilities are known (status.get has answered). */
export function capabilityState(
  hasCap: (cap: string) => boolean,
  caps: readonly string[],
  known: boolean
): CapabilityState {
  if (!known) return 'unknown'
  return caps.every(hasCap) ? 'supported' : 'unsupported'
}

export function interruptedContinueState(input: {
  capability: CapabilityState
  cut: StopCut | null
  isWorking: boolean
  resuming: boolean
  attempt: InterruptedAttempt
}): { offeredTurnItemId: string | null; failed: boolean } {
  const { capability, cut, attempt } = input
  return {
    offeredTurnItemId:
      capability === 'supported' &&
      cut &&
      !input.isWorking &&
      !input.resuming &&
      attempt.asked !== cut.turnItemId
        ? cut.turnItemId
        : null,
    failed: attempt.failedOn !== null && cut?.turnItemId === attempt.failedOn
  }
}

export function failAttempt(attempt: InterruptedAttempt, turnItemId: string): InterruptedAttempt {
  return { asked: attempt.asked === turnItemId ? null : attempt.asked, failedOn: turnItemId }
}

/** An outcome the host answers when it took nothing: refused, or overtaken by a newer turn. */
export function continueOutcomeAccepted(outcome: string | undefined): boolean {
  return outcome !== 'refused' && outcome !== 'superseded'
}

/** False when the host took nothing (`outcome: 'refused'` or `'superseded'`, or a failed call). */
export function continueAccepted(answer: Promise<{ outcome?: string } | undefined>): Promise<boolean> {
  return answer.then(
    (settled) => continueOutcomeAccepted(settled?.outcome),
    () => false
  )
}

/* ------------------------------ Usage-limit card --------------------------- */

export type UsageLimitPhase = 'unknown' | 'waiting' | 'ready'

export function usageLimitPhase(resetsAt: number | undefined, now: number): UsageLimitPhase {
  if (resetsAt === undefined) return 'unknown'
  return now >= resetsAt ? 'ready' : 'waiting'
}

/** "1h 5m 12s", "4m 03s", "12s"; the live countdown to the reset. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`
  return `${s}s`
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

/** The reset in the reader's own clock: time alone today, weekday+time within a week, else date. */
export function formatResetClock(resetsAt: number, now: number, locale?: string): string {
  const at = new Date(resetsAt)
  const time: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }
  if (at.toDateString() === new Date(now).toDateString()) {
    return new Intl.DateTimeFormat(locale, time).format(at)
  }
  if (resetsAt >= now && resetsAt - now < SEVEN_DAYS_MS) {
    return `${new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(at)} ${new Intl.DateTimeFormat(locale, time).format(at)}`
  }
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', ...time }).format(at)
}

export const USAGE_LIMIT_WINDOW_LABEL: Record<string, string> = {
  session: 'session limit',
  weekly: 'weekly limit',
  weeklyModel: 'weekly model limit',
  credits: 'credit limit'
}

/** Restart offers for this chat from `agentSession.restartResumable` rows. */
export function restartOfferFor(rows: unknown, sessionId: string): boolean {
  return (
    Array.isArray(rows) &&
    rows.some((r) => (rec(r)?.sessionId ?? null) === sessionId)
  )
}

/** A resume the host recorded as not carried on (`failed` rows of restartResumable). */
export interface RestartFailure {
  reason: string | null
  /** False when a retry would not run at all; an older host omits it. */
  retryable: boolean
}

/** This chat's failed resume row, if the host lists one. */
export function restartFailureFor(rows: unknown, sessionId: string): RestartFailure | null {
  if (!Array.isArray(rows)) return null
  for (const r of rows) {
    const row = rec(r)
    if (row?.sessionId !== sessionId) continue
    return {
      reason: typeof row.reason === 'string' ? row.reason : null,
      retryable: row.retryable !== false
    }
  }
  return null
}

/**
 * What the restart card offers once the host's own launch continuation has reserved its chats
 * (`restartLaunchSettled {until:'taken'}`): a chat it took is dropped from both offer and failure.
 * `taken: 'unsupported'` is an older host that takes none, so the offer stands as read.
 */
export function restartCardFor(
  input: { sessions: unknown; failed: unknown; taken: unknown },
  sessionId: string
): { offered: boolean; failure: RestartFailure | null } {
  const takenByHost = input.taken !== 'unsupported' && restartOfferFor(input.taken, sessionId)
  if (takenByHost) return { offered: false, failure: null }
  const offered = restartOfferFor(input.sessions, sessionId)
  return { offered, failure: offered ? null : restartFailureFor(input.failed, sessionId) }
}

/** An older host has no such method: matched by the error code only. */
export function isMethodNotFound(error: unknown): boolean {
  const e = error as { code?: unknown; response?: { error?: { code?: unknown } } } | null
  return (e?.code ?? e?.response?.error?.code) === 'method_not_found'
}
