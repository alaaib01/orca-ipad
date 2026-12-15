import type { RpcSubscriptionHandle } from '@/protocol/rpc-client'
import { readUsageLimitContinue, type UsageLimitContinuePublished } from './usageLimitAutoContinue'

/** What a chat reads from its row of the host's `agentSession.subscribeStatus` stream. */
export interface SessionStatusFacts {
  usageLimitContinue: UsageLimitContinuePublished | null
  /** The host says a person's Stop is still ending this session's work. */
  stopping: boolean
  /** A bot's chat: it keeps working when its tab closes (host `keepRunningOnClose`; older hosts omit it). */
  keepRunningOnClose: boolean
}

export const NO_STATUS_FACTS: SessionStatusFacts = {
  usageLimitContinue: null,
  stopping: false,
  keepRunningOnClose: false
}

type StatusEvent =
  | { type: 'snapshot'; sessions: Array<{ sessionId?: string } & Record<string, unknown>> }
  | { type: 'status'; session: { sessionId?: string } & Record<string, unknown> }
  | { type: 'removed'; sessionIds: string[] }
  | { type: 'end' }

export type OpenStatusStream = (handlers: {
  onData: (event: StatusEvent) => void
  onError?: () => void
}) => RpcSubscriptionHandle

export function statusFactsOf(summary: Record<string, unknown> | undefined): SessionStatusFacts {
  if (!summary) return NO_STATUS_FACTS
  return {
    usageLimitContinue: readUsageLimitContinue(summary.usageLimitContinue),
    stopping: summary.stopping === true,
    keepRunningOnClose: summary.keepRunningOnClose === true
  }
}

/** Facts compare equal when nothing a chat shows changed (every status event replaces the summary). */
export function sameStatusFacts(a: SessionStatusFacts, b: SessionStatusFacts): boolean {
  const x = a.usageLimitContinue
  const y = b.usageLimitContinue
  return (
    a.stopping === b.stopping &&
    a.keepRunningOnClose === b.keepRunningOnClose &&
    (x === y ||
      (x !== null &&
        y !== null &&
        x.turnItemId === y.turnItemId &&
        x.resetsAt === y.resetsAt &&
        x.continueAt === y.continueAt &&
        x.switchResetAt === y.switchResetAt &&
        x.limitedAccount === y.limitedAccount &&
        x.state === y.state))
  )
}

/**
 * One reference-counted `agentSession.subscribeStatus` subscription shared by every chat that
 * reads it: opened by the first listener, closed with the last.
 */
export function createStatusFeed(open: OpenStatusStream) {
  const rows = new Map<string, SessionStatusFacts>()
  const listeners = new Map<string, Set<() => void>>()
  let handle: RpcSubscriptionHandle | null = null
  let count = 0

  const notify = (ids: Iterable<string>) => {
    for (const id of ids) for (const l of Array.from(listeners.get(id) ?? [])) l()
  }
  const put = (id: string, facts: SessionStatusFacts) => {
    const prev = rows.get(id) ?? NO_STATUS_FACTS
    rows.set(id, facts)
    if (!sameStatusFacts(prev, facts)) notify([id])
  }
  const onData = (event: StatusEvent) => {
    if (!event || typeof event !== 'object') return
    if (event.type === 'snapshot' && Array.isArray(event.sessions)) {
      const seen = new Set<string>()
      for (const s of event.sessions) {
        if (typeof s?.sessionId !== 'string') continue
        seen.add(s.sessionId)
        put(s.sessionId, statusFactsOf(s))
      }
      const gone = Array.from(rows.keys()).filter((id) => !seen.has(id))
      for (const id of gone) rows.delete(id)
      notify(gone)
    } else if (event.type === 'status' && typeof event.session?.sessionId === 'string') {
      put(event.session.sessionId, statusFactsOf(event.session))
    } else if (event.type === 'removed' && Array.isArray(event.sessionIds)) {
      for (const id of event.sessionIds) rows.delete(id)
      notify(event.sessionIds)
    } else if (event.type === 'end') {
      const ids = Array.from(rows.keys())
      rows.clear()
      notify(ids)
    }
  }

  return {
    get: (sessionId: string): SessionStatusFacts => rows.get(sessionId) ?? NO_STATUS_FACTS,
    subscribe(sessionId: string, listener: () => void): () => void {
      let set = listeners.get(sessionId)
      if (!set) listeners.set(sessionId, (set = new Set()))
      set.add(listener)
      count += 1
      if (count === 1) handle = open({ onData, onError: () => {} })
      let done = false
      return () => {
        if (done) return
        done = true
        set.delete(listener)
        if (set.size === 0) listeners.delete(sessionId)
        count -= 1
        if (count === 0) {
          handle?.unsubscribe()
          handle = null
          rows.clear()
        }
      }
    }
  }
}

export type StatusFeed = ReturnType<typeof createStatusFeed>
