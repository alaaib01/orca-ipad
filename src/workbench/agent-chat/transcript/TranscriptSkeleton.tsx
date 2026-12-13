import { cn } from '@/components/ui'

/** Placeholder bubbles in the transcript's own proportions: a user prompt, then an agent reply. */
const ROWS: ReadonlyArray<{ user: boolean; lines: readonly string[] }> = [
  { user: true, lines: ['w-48'] },
  { user: false, lines: ['w-full', 'w-11/12', 'w-2/3'] },
  { user: true, lines: ['w-36'] },
  { user: false, lines: ['w-full', 'w-3/4'] }
]

/**
 * Shown while the opening history loads, so the transcript does not jump when messages arrive.
 * One status for assistive tech; the shapes themselves are decorative.
 */
export function TranscriptSkeleton({ label = 'Loading conversation…' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="orca-chat-reading-column space-y-3.5 py-1">
      <span className="sr-only">{label}</span>
      <div aria-hidden className="space-y-3.5">
        {ROWS.map((row, i) => (
          <div key={i} className={cn('flex', row.user ? 'justify-end' : 'justify-start')}>
            <div
              className={cn(
                'rounded-[14px] px-3.5 py-3 space-y-2',
                row.user
                  ? 'max-w-[85%] rounded-br-[4px] bg-muted/60'
                  : 'w-full max-w-[92%] sm:max-w-[85%] rounded-bl-[4px] border border-border bg-card'
              )}
            >
              {row.lines.map((w, j) => (
                <div key={j} className={cn('orca-skeleton h-3 max-w-full', w)} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
