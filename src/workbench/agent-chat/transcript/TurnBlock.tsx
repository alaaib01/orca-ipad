import { memo, useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Clock } from 'lucide-react'
import { cn } from '@/components/ui'
import type { ProjectedTurn } from '../types'
import { useLiveTurnStart, useNow } from './LiveElapsed'
import { TranscriptChild, childActiveId, type ChildContext } from './TranscriptChild'
import type { TurnRow } from './turns'
import { formatElapsedSeconds, revealNeedsExpand, settledTurnSeconds, turnStatus, turnVerdict } from './turns'
import { turnActivityLabel } from '../session/chatActivity'

/** The turn bar. Owns the per-second clock of a running turn so the children never re-render for it. */
function TurnBar({
  turn,
  foldable,
  expanded,
  onToggle,
  activity
}: {
  turn: ProjectedTurn
  foldable: boolean
  expanded: boolean
  onToggle: () => void
  activity: string
}) {
  const running = turn.state === 'running'
  const liveStart = useLiveTurnStart(running ? turn.turnId : null, turn.startedAt)
  const now = useNow(running)
  const status = turnStatus(turn, now, liveStart ?? undefined)
  const tone =
    status.verdict === 'failed'
      ? 'text-destructive'
      : status.verdict === 'interrupted'
        ? 'text-warning-text'
        : 'text-muted-foreground'
  return foldable ? (
    <button
      type="button"
      aria-expanded={expanded}
      aria-label={`${status.text}${activity ? ` · ${activity}` : ''}. ${expanded ? 'Hide' : 'Show'} execution details`}
      onClick={onToggle}
      className={cn(
        'orca-chat-reading-column flex min-h-7 pointer-coarse:min-h-11 items-center gap-2 px-1.5 py-0.5 rounded-lg text-[11.5px] font-medium text-left cursor-pointer hover-surface active:opacity-70 transition-colors motion-reduce:transition-none',
        tone
      )}
    >
      <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
        {expanded ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
        <span className="orca-tabular">{status.text}</span>
        {activity && <span className="text-muted-foreground">· {activity}</span>}
      </span>
    </button>
  ) : (
    <div className={cn('orca-chat-reading-column flex items-center gap-1.5 px-1.5 py-0.5 text-[11.5px] font-medium select-none', tone)}>
      <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden />
      <span className="orca-tabular min-w-0">{status.text}{activity ? ` · ${activity}` : ''}</span>
    </div>
  )
}

/**
 * A turn's bar plus its children. A settled turn folds its tool runs and reasoning behind the bar
 * (tap to expand); the running turn never folds.
 */
export const TurnBlock = memo(function TurnBlock({
  row,
  ctx,
  revealKey
}: {
  row: TurnRow
  ctx: ChildContext
  /** A child key (e.g. the active search match) that must be visible: expands the fold if hidden. */
  revealKey: string | null
}) {
  const running = row.turn.state === 'running'
  const [expanded, setExpanded] = useState(false)
  const hiddenReveal = revealNeedsExpand(row, revealKey)
  useEffect(() => {
    if (hiddenReveal) setExpanded(true)
  }, [hiddenReveal, revealKey])
  const foldable = !running && row.foldedKeys.size > 0
  const shown =
    foldable && !expanded ? row.children.filter((c) => !row.foldedKeys.has(c.key)) : row.children
  const activity = turnActivityLabel(row.children)
  const finalAnswer = [...row.children].reverse().find((child) => child.kind === 'item' && child.item.kind === 'message' && child.item.role === 'assistant')
  const inlineDuration = !running && !foldable && !activity && turnVerdict(row.turn) === 'worked' && finalAnswer
  const seconds = settledTurnSeconds(row.turn)
  // The transcript owns the single live status at its tail; a turn bar is only
  // the settled execution summary. Avoid two clocks for the same running turn.
  const hasBarContent = !running && !inlineDuration && (foldable || row.children.length > 0 || turnVerdict(row.turn) !== 'worked')

  return (
    <div className="space-y-2">
      {hasBarContent && (
        <TurnBar
          turn={row.turn}
          activity={activity}
          foldable={foldable}
          expanded={expanded}
          onToggle={() => setExpanded((e) => !e)}
        />
      )}
      {shown.map((child) => (
        <div key={child.key} data-row-id={child.key}>
          <TranscriptChild child={child} ctx={ctx} activeId={childActiveId(child, revealKey)}
            turnMeta={inlineDuration && finalAnswer?.key === child.key && seconds !== null ? `· ${formatElapsedSeconds(seconds)}` : undefined} />
        </div>
      ))}
    </div>
  )
})
