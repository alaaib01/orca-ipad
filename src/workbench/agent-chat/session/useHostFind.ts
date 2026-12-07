import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { agentApi, orcaRpc } from '@/rpc'
import {
  FIND_DEBOUNCE_MS,
  findPosition,
  findSupportFor,
  firstFindRequest,
  forgetFindRefusals,
  hostFindAvailable,
  isFindUnsupportedError,
  rememberFindRefusal,
  normalizeFindQuery,
  readFindResult,
  stepFindRequest,
  type FindSupport,
  type HostFindView
} from './hostFind'
import type { AgentSessionFindResult } from '@/rpc/types'

export interface UseHostFindArgs {
  sessionId: string | null
  connected: boolean
  open: boolean
  query: string
  /** The loaded transcript's own matches (the fallback), and its active index. */
  localMatches: readonly string[]
  localIdx: number
  setLocalIdx: (update: (i: number) => number) => void
  /** Loads the history holding the match; resolves true once its row is held. */
  ensureLoaded: (hit: { itemId: string; sequence: number }) => Promise<boolean>
}

export interface HostFindNav extends HostFindView {
  next: () => void
  prev: () => void
  /** A transient failure line (not "unsupported", which silently falls back). */
  error: string | null
}

/**
 * Search over the whole session on the host, with "n of m" and next/previous that load the needed
 * history page. Falls back to the loaded-transcript search when the host refuses `agentSession.find`.
 */
export function useHostFind(args: UseHostFindArgs): HostFindNav {
  const { sessionId, connected, open, query, localMatches, localIdx, setLocalIdx, ensureLoaded } = args
  const [result, setResult] = useState<AgentSessionFindResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const supportRef = useRef<FindSupport>(findSupportFor(sessionId))
  const [unsupported, setUnsupported] = useState(() => findSupportFor(sessionId) === 'unsupported')
  const seq = useRef(0)
  const ensureRef = useRef(ensureLoaded)
  ensureRef.current = ensureLoaded
  const q = normalizeFindQuery(query)

  // A new connection may be a different host (or an upgraded one): earlier refusals no longer hold.
  useEffect(() => {
    forgetFindRefusals()
  }, [connected])
  // Without the host's find capability there is no call at all; the loaded transcript is searched.
  const hostCapable = connected && hostFindAvailable((c) => orcaRpc.hasServerCapability(c))
  useEffect(() => {
    supportRef.current = hostCapable ? findSupportFor(sessionId) : 'unsupported'
    setUnsupported(supportRef.current === 'unsupported')
    setResult(null)
    setError(null)
  }, [sessionId, connected, hostCapable])
  const timerRef = useRef<number | null>(null)
  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = null
  }, [])

  const run = useCallback(
    async (input: ReturnType<typeof firstFindRequest>, mySeq: number) => {
      if (!sessionId) return
      try {
        const next = readFindResult(await agentApi.find(sessionId, input))
        if (mySeq !== seq.current) return
        if (!next) throw new Error('Unexpected find answer')
        supportRef.current = 'supported'
        setResult(next)
        setError(null)
        if (next.match) await ensureRef.current(next.match)
      } catch (err) {
        if (mySeq !== seq.current) return
        if (isFindUnsupportedError(err)) {
          supportRef.current = 'unsupported'
          rememberFindRefusal(sessionId)
          setUnsupported(true)
        } else {
          setError(err instanceof Error ? err.message : 'Search failed')
        }
        setResult(null)
      } finally {
        if (mySeq === seq.current) setBusy(false)
      }
    },
    [sessionId]
  )

  useEffect(() => {
    seq.current += 1
    if (!open || !q || !connected || !sessionId || supportRef.current === 'unsupported') {
      setResult(null)
      setBusy(false)
      return
    }
    const mySeq = seq.current
    setBusy(true)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      void run(firstFindRequest(q), mySeq)
    }, FIND_DEBOUNCE_MS)
    return clearTimer
  }, [open, q, connected, sessionId, run, unsupported, hostCapable, clearTimer])

  const step = useCallback(
    (direction: 1 | -1) => {
      if (!result || result.totalMatches === 0) return
      // A pending debounced first search would answer after this step and overwrite its result.
      clearTimer()
      const mySeq = ++seq.current
      setBusy(true)
      void run(stepFindRequest(q, findPosition(result), result.totalMatches, direction), mySeq)
    },
    [result, q, run, clearTimer]
  )
  const next = useCallback(() => step(1), [step])
  const prev = useCallback(() => step(-1), [step])

  const nextLocal = useCallback(() => {
    if (localMatches.length > 0) setLocalIdx((i) => (i + 1) % localMatches.length)
  }, [localMatches.length, setLocalIdx])
  const prevLocal = useCallback(() => {
    if (localMatches.length > 0) setLocalIdx((i) => (i - 1 + localMatches.length) % localMatches.length)
  }, [localMatches.length, setLocalIdx])

  return useMemo((): HostFindNav => {
    if (result && q) {
      return {
        mode: 'host',
        total: result.totalMatches,
        position: findPosition(result),
        complete: result.complete,
        busy,
        activeId: result.match?.itemId ?? null,
        next,
        prev,
        error
      }
    }
    const total = localMatches.length
    return {
      mode: 'local',
      total,
      position: total > 0 ? (localIdx % total) + 1 : 0,
      complete: true,
      busy: busy && !unsupported,
      activeId: total > 0 ? (localMatches[localIdx % total] ?? null) : null,
      next: nextLocal,
      prev: prevLocal,
      error
    }
  }, [result, q, busy, next, prev, error, localMatches, localIdx, unsupported, nextLocal, prevLocal])
}
