/**
 * Provider account switching (Claude, Codex, Antigravity) as `orca-new`'s paired clients do it.
 *
 * Wire rules (orca-new `src/shared/rpc-contract/accounts/*`):
 * - `accounts.selectClaude` `{ accountId: string | null, runningSessions?, answersAsk?, answersAskId? }`
 *   (non-strict; older hosts strip the extras). Never sends `movesRunningSessions`: that tells the
 *   host the client restarts its own panes, which the iPad cannot do. The host then moves its own
 *   Claude terminals per `runningSessions` and returns the counts in `result.runningSessions`.
 * - `accounts.selectCodex` `{ accountId: string | null }`: no running-session handling.
 * - `accounts.antigravityList` `{ runtime: 'host' }` and `accounts.antigravitySelect`
 *   `{ target: { runtime: 'host' }, accountId, runningSessions?, answersAsk? }` are `.strict()`;
 *   `runningSessions`/`answersAsk` only with `accounts.antigravity-running-terminals.v1`.
 * - Answering an Ask re-sends the same account with `runningSessions: 'restart', answersAsk: true`
 *   (Claude also `answersAskId`); it never switches accounts itself.
 */

export type RunningSessionsChoice = 'ask' | 'restart' | 'keep'
export type SwitchProvider = 'claude' | 'codex' | 'antigravity'

export const ANTIGRAVITY_RUNNING_TERMINALS_CAPABILITY = 'accounts.antigravity-running-terminals.v1'
export const ANTIGRAVITY_HOST_TARGET = { runtime: 'host' } as const

const CHOICE_KEY = 'orca-ipad:account-switch-running-sessions'
const CHOICES: readonly RunningSessionsChoice[] = ['ask', 'restart', 'keep']

export function isRunningSessionsChoice(v: unknown): v is RunningSessionsChoice {
  return typeof v === 'string' && (CHOICES as readonly string[]).includes(v)
}

/** This device's own choice (the host's setting is the owning desktop's; the switching client's wins). */
export function readRunningSessionsChoice(storage: Pick<Storage, 'getItem'> | null = safeStorage()): RunningSessionsChoice {
  const raw = storage?.getItem(CHOICE_KEY)
  return isRunningSessionsChoice(raw) ? raw : 'ask'
}

export function writeRunningSessionsChoice(
  choice: RunningSessionsChoice,
  storage: Pick<Storage, 'setItem'> | null = safeStorage()
): void {
  try {
    storage?.setItem(CHOICE_KEY, choice)
  } catch {
    // Private mode / quota: the choice stays for this switch only.
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function claudeSelectParams(accountId: string | null, choice?: RunningSessionsChoice) {
  return { accountId, ...(choice ? { runningSessions: choice } : {}) }
}

export function claudeAskAnswerParams(accountId: string | null, askId?: string) {
  return {
    accountId,
    runningSessions: 'restart' as const,
    answersAsk: true as const,
    ...(askId ? { answersAskId: askId } : {})
  }
}

export function codexSelectParams(accountId: string | null) {
  return { accountId }
}

export function antigravityListParams() {
  return { ...ANTIGRAVITY_HOST_TARGET }
}

export function antigravitySelectParams(
  accountId: string,
  opts: { runningTerminals: boolean; choice?: RunningSessionsChoice }
) {
  return {
    target: { ...ANTIGRAVITY_HOST_TARGET },
    accountId,
    ...(opts.runningTerminals && opts.choice ? { runningSessions: opts.choice } : {})
  }
}

export function antigravityAskAnswerParams(accountId: string) {
  return {
    target: { ...ANTIGRAVITY_HOST_TARGET },
    accountId,
    runningSessions: 'restart' as const,
    answersAsk: true as const
  }
}

/** Host `ClaudeHostRunningSessionsMove` (Claude and Antigravity select results), primitives only. */
export interface HostRunningSessionsMove {
  restarting: number
  notMoved: number
  canRestart: number
  fresh: number
  askId?: string
}

function count(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0
}

/** `undefined` when the host moved nothing or is older than the running-session move. */
export function readHostRunningSessionsMove(result: unknown): HostRunningSessionsMove | undefined {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return undefined
  const raw = (result as Record<string, unknown>).runningSessions
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const r = raw as Record<string, unknown>
  return {
    restarting: count(r.restarting),
    notMoved: count(r.notMoved),
    canRestart: count(r.canRestart),
    fresh: count(r.fresh),
    ...(typeof r.askId === 'string' && r.askId ? { askId: r.askId } : {})
  }
}

const AGENT_NAME: Record<SwitchProvider, string> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity'
}

function sessions(provider: SwitchProvider, n: number): string {
  return `${n} ${AGENT_NAME[provider]} session${n === 1 ? '' : 's'}`
}

/** What the iPad shows after a switch, mirroring orca-new `announceHostAccountMove`. */
export interface AccountSwitchNotice {
  tone: 'success' | 'warning'
  message: string
  detail?: string
  /** Set when the host left sessions running because the choice was Ask: offer Restart. */
  ask?: { provider: 'claude' | 'antigravity'; accountId: string | null; askId?: string }
}

export function describeAccountSwitch(
  provider: SwitchProvider,
  accountId: string | null,
  move: HostRunningSessionsMove | undefined,
  labels: { previous: string; next: string }
): AccountSwitchNotice {
  const agent = AGENT_NAME[provider]
  if (move && move.restarting > 0) {
    const restarting = `Restarting ${sessions(provider, move.restarting)} on ${labels.next}`
    const notes: string[] = []
    if (move.fresh > 0) {
      notes.push(
        `${move.fresh} start${move.fresh === 1 ? 's a new conversation' : ' new conversations'}, because Orca doesn't know which ${move.fresh === 1 ? 'one it was' : 'ones they were'} in.`
      )
    }
    if (move.notMoved > 0) {
      notes.push(`${sessions(provider, move.notMoved)} may still be on ${labels.previous}.`)
    }
    return { tone: 'success', message: restarting, ...(notes.length ? { detail: notes.join(' ') } : {}) }
  }
  if (move && move.canRestart > 0 && provider !== 'codex') {
    return {
      tone: 'warning',
      message: `${sessions(provider, move.canRestart)} ${move.canRestart === 1 ? 'is' : 'are'} still on ${labels.previous}.`,
      detail: 'Restarting stops any work in progress.',
      ask: { provider, accountId, ...(move.askId ? { askId: move.askId } : {}) }
    }
  }
  if (move && move.notMoved > 0) {
    return {
      tone: 'warning',
      message: `${sessions(provider, move.notMoved)} may still be on ${labels.previous}. Restart ${move.notMoved === 1 ? 'it' : 'them'} manually to switch.`
    }
  }
  return { tone: 'success', message: `${agent} now uses ${labels.next}.` }
}

/** Row label as orca-new shows it: the given name, else the email; null is System default. */
export function accountLabel(
  accounts: ReadonlyArray<{ id: string; label: string }>,
  accountId: string | null
): string {
  if (accountId === null) return 'System default'
  return accounts.find((a) => a.id === accountId)?.label ?? 'the previous account'
}
