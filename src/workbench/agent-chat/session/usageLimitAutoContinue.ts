// The host's automatic usage-limit continue as a chat shows it (mirrors the desktop's
// native-chat-usage-limit-auto-continue helpers). Only the host decides sends; this is display state.

/** Host capability: the host itself sends the continuation at the cut's reset. */
export const USAGE_LIMIT_AUTO_CONTINUE_CAPABILITY = 'agent-session.usage-limit-auto-continue.v1'

/** How long after its reset a cut can still be continued automatically; older cuts stay manual. */
export const USAGE_LIMIT_MAX_OVERDUE_MS = 24 * 60 * 60 * 1000

export type UsageLimitContinueState = 'scheduled' | 'cancelled' | 'failed' | 'off'

/** `usageLimitContinue` on an `agentSession.subscribeStatus` summary. */
export interface UsageLimitContinuePublished {
  turnItemId: string
  resetsAt: number
  /** When Orca continues instead of `resetsAt`: later while the account still shows spent, earlier after a switch. */
  continueAt?: number
  /** Projected earlier reset among other accounts when automatic switching is on (schedule time only). */
  switchResetAt?: number
  /** The account the chat moved to, itself out of quota until `continueAt`; '' when it has no name. */
  limitedAccount?: string
  state: UsageLimitContinueState
}

export interface UsageLimitCutKey {
  turnItemId: string
  resetsAt?: number
  turnEndedAt?: number
}

const STATES: readonly string[] = ['scheduled', 'cancelled', 'failed', 'off']
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Reads a status summary's `usageLimitContinue`; null when absent or malformed. */
export function readUsageLimitContinue(value: unknown): UsageLimitContinuePublished | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (typeof v.turnItemId !== 'string' || !v.turnItemId) return null
  if (!finite(v.resetsAt) || typeof v.state !== 'string' || !STATES.includes(v.state)) return null
  return {
    turnItemId: v.turnItemId,
    resetsAt: v.resetsAt,
    state: v.state as UsageLimitContinueState,
    ...(finite(v.continueAt) ? { continueAt: v.continueAt } : {}),
    ...(finite(v.switchResetAt) ? { switchResetAt: v.switchResetAt } : {}),
    ...(typeof v.limitedAccount === 'string' ? { limitedAccount: v.limitedAccount } : {})
  }
}

/** A known reset after the turn ended, at most a day ago: Orca could ever continue this cut itself. */
export function isUsageLimitCutSchedulable(
  at: number | undefined,
  turnEndedAt: number | undefined,
  now: number
): boolean {
  return (
    at !== undefined &&
    Number.isFinite(at) &&
    turnEndedAt !== undefined &&
    at > turnEndedAt &&
    now - at <= USAGE_LIMIT_MAX_OVERDUE_MS
  )
}

export type UsageLimitAutoKind = 'scheduled' | 'cancelled' | 'failed'

export interface UsageLimitAutoView {
  /** The reset the host keys this cut by (cancel/re-enable name it); the cut's own, else the host's switch reset. */
  resetsAt: number | undefined
  /** The host's state for exactly this cut; undefined when it speaks of another one. */
  state: UsageLimitContinueState | undefined
  /** What the card shows: null hides the automatic line ("off" means the host's own setting is off). */
  kind: UsageLimitAutoKind | null
  /** When Orca continues on its own. */
  scheduledAt: number | undefined
  /** When manual Continue applies: earlier than the reset after an account switch. */
  continueAt: number | undefined
  limitedAccount: string | undefined
}

/** Joins the host's published state with the chat's latest usage-limit cut. */
export function usageLimitAutoView(
  published: UsageLimitContinuePublished | null | undefined,
  cut: UsageLimitCutKey,
  now: number
): UsageLimitAutoView {
  const sameTurn = published?.turnItemId === cut.turnItemId ? published : undefined
  const resetsAt = cut.resetsAt ?? sameTurn?.resetsAt
  const matched = resetsAt !== undefined && sameTurn?.resetsAt === resetsAt ? sameTurn : undefined
  const state = matched?.state
  const autoAt = matched?.continueAt ?? resetsAt
  const limitedAccount = matched?.limitedAccount
  // A move onto an account itself out of quota waits for that account, even past this reset.
  const continueAt =
    resetsAt === undefined || autoAt === undefined
      ? resetsAt
      : limitedAccount !== undefined
        ? autoAt
        : Math.min(resetsAt, autoAt)
  const schedulable = isUsageLimitCutSchedulable(autoAt, cut.turnEndedAt, now)
  const kind: UsageLimitAutoKind | null =
    state === undefined || state === 'off' || !schedulable ? null : state
  return {
    resetsAt,
    state,
    kind,
    scheduledAt: matched?.switchResetAt ?? autoAt,
    continueAt,
    limitedAccount
  }
}
