/**
 * A reply send spends two things the moment it starts: the typed words (replaced by the quoted
 * text on the wire) and the reply target. When the host refuses the send, the box must get back
 * what the user TYPED, not the quoted body (a new Reply would wrap the quote again), and the reply
 * they chose. The session calls `onRefused` on refusal; it does not refill the box itself for these
 * sends (`restoreInput: false`).
 */
import type { ReplyTarget } from './replyStore'

/**
 * The draft to show after a refusal. Neither side is dropped: the refused words come back first and
 * anything typed meanwhile follows them; words already in the box are not added twice.
 */
export function mergeRefusedText(current: string, refused: string): string {
  const back = refused.trim()
  if (!back) return current
  if (!current.trim()) return refused
  if (current.includes(back)) return current
  return `${refused.replace(/\s+$/, '')}\n\n${current.replace(/^\s+/, '')}`
}

/** The draft to show after a refused reply send (see `mergeRefusedText`). */
export function draftAfterRefusal(current: string, typed: string): string {
  return mergeRefusedText(current, typed)
}

export function makeRefusedRestorer(args: {
  /** What the user had typed, before it was quoted. */
  typed: string
  target: ReplyTarget
  setInput: (update: (current: string) => string) => void
  /** Puts the reply back unless the pane picked another one meanwhile. */
  restoreTarget: (target: ReplyTarget) => void
  /** False once the composer is gone: nothing to restore into. */
  isMounted: () => boolean
  /**
   * The pane moved to another session before the refusal: the box now belongs to that session, so
   * the typed words are kept for the session they were typed in instead of written into it.
   */
  stash?: (typed: string) => void
}): (stale?: boolean) => void {
  let done = false
  return (stale) => {
    if (done) return
    if (stale) {
      done = true
      args.stash?.(args.typed)
      if (args.isMounted()) args.restoreTarget(args.target)
      return
    }
    if (!args.isMounted()) return
    done = true
    args.setInput((current) => draftAfterRefusal(current, args.typed))
    args.restoreTarget(args.target)
  }
}
