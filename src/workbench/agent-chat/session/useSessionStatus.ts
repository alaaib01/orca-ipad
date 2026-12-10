import { useEffect, useState } from 'react'
import { agentApi } from '@/rpc'
import {
  NO_STATUS_FACTS,
  createStatusFeed,
  sameStatusFacts,
  type SessionStatusFacts
} from './statusFeed'

/** One host status subscription for every chat that reads it, opened on first use. */
const feed = createStatusFeed((handlers) => agentApi.subscribeStatus(handlers))

/**
 * This chat's row of `agentSession.subscribeStatus` (`usageLimitContinue`, `stopping`). Subscribed
 * only while `enabled` (connected with a session); re-subscribed by the caller's connection flips.
 */
export function useSessionStatus(sessionId: string | null, enabled: boolean): SessionStatusFacts {
  const [facts, setFacts] = useState<SessionStatusFacts>(NO_STATUS_FACTS)
  useEffect(() => {
    setFacts(NO_STATUS_FACTS)
    if (!enabled || !sessionId) return
    const read = () => setFacts((cur) => (sameStatusFacts(cur, feed.get(sessionId)) ? cur : feed.get(sessionId)))
    const unsubscribe = feed.subscribe(sessionId, read)
    read()
    return unsubscribe
  }, [sessionId, enabled])
  return facts
}
