/**
 * The messages the next send replies to, one per chat pane. Set by the transcript's Reply action and
 * read by that pane's composer strip. In memory only, like orca-new: a reload starts with none.
 * A target carries the session and tab it was picked in; a pane sees only its own, so a reply
 * chosen in one pane never shows or sends in another. A new chat has no session yet, so its target
 * matches by tab until the first send gives it a session.
 */
import { create } from 'zustand'

export interface ReplyTarget {
  /** The message Reply was picked on, so the strip can name it. */
  itemId: string
  /** The message's words; the strip and the quote carry an excerpt of it. */
  text: string
  /** Who wrote the message. Defaults to the agent. */
  author?: 'agent' | 'user'
  /** The session the message belongs to. Absent on a chat that has none yet. */
  sessionId?: string | null
  /** The pane tab the reply was picked in. */
  tabId?: string
}

/** Which pane is asking: its session (null before the first send) and its tab. */
export interface ReplyScope {
  sessionId?: string | null
  tabId?: string
}

interface ReplyState {
  targets: ReplyTarget[]
}

const useReplyStore = create<ReplyState>(() => ({ targets: [] }))

/**
 * Whether `target` belongs to `scope`. A known tab on both sides must agree, as must a known
 * session on both; at least one id has to match positively. A target with no ids is unscoped
 * (callers that predate scoping) and belongs everywhere.
 */
export function replyTargetMatches(target: ReplyTarget, scope: ReplyScope): boolean {
  const tSession = target.sessionId || undefined
  const qSession = scope.sessionId || undefined
  if (target.tabId && scope.tabId && target.tabId !== scope.tabId) return false
  if (tSession && qSession && tSession !== qSession) return false
  if (!tSession && !target.tabId) return true
  return Boolean((target.tabId && scope.tabId) || (tSession && qSession))
}

function find(targets: readonly ReplyTarget[], scope: ReplyScope): ReplyTarget | null {
  for (let i = targets.length - 1; i >= 0; i--) {
    if (replyTargetMatches(targets[i], scope)) return targets[i]
  }
  return null
}

/** Picks a reply target (replacing the one its pane already had); `null` drops every target. */
export function setReplyTarget(target: ReplyTarget | null): void {
  if (!target) {
    if (useReplyStore.getState().targets.length > 0) useReplyStore.setState({ targets: [] })
    return
  }
  const scope: ReplyScope = { sessionId: target.sessionId, tabId: target.tabId }
  const kept = useReplyStore.getState().targets.filter((t) => !replyTargetMatches(t, scope))
  useReplyStore.setState({ targets: [...kept, target] })
}

/** Drops the target of `scope`'s pane; with no scope, every target. Other panes' targets stay. */
export function clearReplyTarget(scope?: ReplyScope): void {
  const { targets } = useReplyStore.getState()
  if (targets.length === 0) return
  if (!scope) {
    useReplyStore.setState({ targets: [] })
    return
  }
  const next = targets.filter((t) => !replyTargetMatches(t, scope))
  if (next.length !== targets.length) useReplyStore.setState({ targets: next })
}

export function getReplyTarget(scope: ReplyScope = {}): ReplyTarget | null {
  return find(useReplyStore.getState().targets, scope)
}

/** The target of the pane with this session and tab; none when the reply was picked elsewhere. */
export function useReplyTarget(sessionId?: string | null, tabId?: string): ReplyTarget | null {
  return useReplyStore((s) => find(s.targets, { sessionId, tabId }))
}
