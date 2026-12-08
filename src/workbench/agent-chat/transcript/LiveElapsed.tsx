import { memo, useEffect, useRef, useState } from 'react'
import { StatusDot } from '@/components/ui'
import { formatElapsedSeconds, liveTurnStart } from './turns'

/** Wall clock that ticks once a second while `active`; only the component calling it re-renders. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [active])
  return now
}

/**
 * Latches a running turn's start on the client clock the first time the turn is seen (and again
 * when `turnKey` changes), so host/client clock skew cannot make the timer negative or jump.
 */
export function useLiveTurnStart(turnKey: string | null, hostStartedAt: number | null | undefined): number | null {
  const [latch, setLatch] = useState<{ key: string; start: number } | null>(null)
  if (turnKey === null) {
    if (latch !== null) setLatch(null)
    return null
  }
  if (latch?.key === turnKey) return latch.start
  const start = liveTurnStart(hostStartedAt, Date.now())
  setLatch({ key: turnKey, start })
  return start
}

/** What the screen-reader status says: the state only ("Working", then "Done"), never the seconds. */
export function workingAnnouncement(working: boolean, hasWorked: boolean): string {
  return working ? 'Working' : hasWorked ? 'Done' : ''
}

/** Always-mounted visually hidden status region; its text changes only when the state does. */
export function WorkingAnnouncer({
  working,
  sessionId
}: {
  working: boolean
  /** A new session starts again from silence. */
  sessionId?: string | null
}) {
  const hasWorked = useRef(false)
  const lastSession = useRef(sessionId)
  if (lastSession.current !== sessionId) {
    lastSession.current = sessionId
    hasWorked.current = false
  }
  if (working) hasWorked.current = true
  return (
    <div role="status" aria-live="polite" className="sr-only">
      {workingAnnouncement(working, hasWorked.current)}
    </div>
  )
}

/** The live "agent is working" line; owns the per-second timer so the rest of the pane stays still. */
export const WorkingStatusLine = memo(function WorkingStatusLine({
  label,
  startedAt,
  waiting = false
}: {
  label: string
  waiting?: boolean
  /** Start of the running turn (ms); no clock is shown without it. */
  startedAt: number | null
}) {
  const start = useLiveTurnStart(startedAt === null ? null : String(startedAt), startedAt)
  const now = useNow(start !== null)
  const seconds = start === null ? null : Math.max(0, Math.floor((now - start) / 1000))
  // Not a live region: the ticking seconds must not be read out. State changes are announced by
  // <WorkingAnnouncer> instead.
  return (
    <div className="orca-chat-reading-column flex items-center gap-2 text-xs text-muted-foreground px-1 py-1.5">
      <StatusDot kind={waiting ? 'question' : 'working'} pulse={!waiting} size="xs" className="motion-reduce:animate-none shrink-0" />
      <span className="min-w-0 truncate" title={label}>{label.replace(/(?:\.{3}|…)$/, '')}</span>
      {!waiting && seconds !== null && (
        <span aria-hidden className="text-[11px] tabular-nums shrink-0 text-muted-foreground">· {formatElapsedSeconds(seconds)}</span>
      )}
    </div>
  )
})
