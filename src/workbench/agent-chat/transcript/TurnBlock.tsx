import { memo, useEffect, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from '@/components/ui'
import type { ProjectedTurn } from '../types'
import { useLiveTurnStart, useNow } from './LiveElapsed'
import { TranscriptChild, childActiveId, type ChildContext } from './TranscriptChild'
import type { TurnRow } from './turns'
import { revealNeedsExpand, turnStatus } from './turns'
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
        'w-full min-h-8 pointer-coarse:min-h-11 flex items-center gap-2 text-[11px] font-medium cursor-pointer hover-text-fg active:opacity-70 transition-opacity motion-reduce:transition-none',
        tone
      )}
    >
      <span className="h-px flex-1 bg-border" />
      <span className="inline-flex flex-wrap justify-center items-center gap-x-1.5 gap-y-0.5 min-w-0">
        {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        <span className="orca-tabular">{status.text}</span>
        {activity && <span className="text-muted-foreground">· {activity}</span>}
      </span>
      <span className="h-px flex-1 bg-border" />
    </button>
  ) : (
    <div className={cn('flex items-center gap-2 text-[11px] font-medium select-none', tone)}>
      <span className="h-px flex-1 bg-border" />
      <span className="orca-tabular text-center min-w-0">
        {status.text}{activity ? ` · ${activity}` : ''}
      </span>
      <span className="h-px flex-1 bg-border" />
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
  const hasBarContent = running || foldable || row.children.length > 0

  return (
    <div className="space-y-3">
      {hasBarContent && (
        <TurnBar
          turn={row.turn}
          activity={turnActivityLabel(row.children)}
          foldable={foldable}
          expanded={expanded}
          onToggle={() => setExpanded((e) => !e)}
        />
      )}
      {shown.map((child) => (
        <div key={child.key} data-row-id={child.key}>
          <TranscriptChild child={child} ctx={ctx} activeId={childActiveId(child, revealKey)} />
        </div>
      ))}
    </div>
  )
})
