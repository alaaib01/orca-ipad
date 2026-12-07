import { useEffect, useRef } from 'react'
import { Reply, X } from 'lucide-react'
import { replyExcerpt, replySnippet } from './replyQuote'
import type { ReplyTarget } from './replyStore'

/** "Replying to …" above the input: names the message the next send answers. */
export function ReplyStrip({
  target,
  agentLabel,
  onCancel
}: {
  target: ReplyTarget | null
  agentLabel: string
  onCancel: () => void
}) {
  const liveRef = useRef<HTMLSpanElement>(null)
  const label =
    target?.author === 'user' ? 'Replying to your message' : `Replying to ${agentLabel}`
  const id = target?.itemId

  // The live region stays mounted so screen readers hear each change; clearing first makes a new
  // reply with the same words speak again.
  useEffect(() => {
    const live = liveRef.current
    if (!live) return
    live.textContent = ''
    if (!id) return
    const timer = setTimeout(() => {
      live.textContent = label
    }, 100)
    return () => clearTimeout(timer)
  }, [id, label])

  const snippet = target ? replySnippet(replyExcerpt(target.text)) : ''
  return (
    <>
      <span ref={liveRef} className="sr-only" role="status" aria-live="polite" />
      {target && (
        <div
          role="group"
          aria-label={label}
          className="animate-orca-fade flex min-w-0 items-center gap-1.5 rounded-lg border-l-2 border-ai-action bg-muted/70 py-1 pl-2 pr-1 text-xs text-muted-foreground pointer-coarse:min-h-11"
        >
          <Reply aria-hidden className="h-3.5 w-3.5 shrink-0" />
          <span className="max-w-[55%] shrink-0 truncate font-medium text-foreground">
            {target.author === 'user' ? 'Replying to your message' : `Replying to ${agentLabel}`}
          </span>
          <span className="min-w-0 flex-1 truncate" title={snippet}>
            {snippet}
          </span>
          <button
            type="button"
            aria-label="Cancel reply"
            title="Cancel reply (Esc)"
            onClick={onCancel}
            className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-muted active:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:w-11"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </>
  )
}
