import { useEffect, useReducer, useRef } from 'react'
import {
  REVEAL_STEP_MS,
  advance,
  initialPacedReveal,
  isRevealing,
  receive,
  rememberReveal,
  type PacedReveal
} from './pacedText'

/**
 * One shared clock steps every revealing reply, as orca-new's reveal scheduler does: rows that are
 * not revealing subscribe to nothing, so a streaming reply re-renders only its own row.
 */
const subscribers = new Set<(now: number) => void>()
let timer: ReturnType<typeof setInterval> | null = null

function subscribe(step: (now: number) => void): () => void {
  subscribers.add(step)
  if (timer === null) {
    timer = setInterval(() => {
      const now = performance.now()
      for (const s of [...subscribers]) s(now)
    }, REVEAL_STEP_MS)
  }
  return () => {
    subscribers.delete(step)
    if (subscribers.size === 0 && timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }
}

/** Where each streaming reply was, so a row that scrolls out of the window and back resumes there. */
const remembered = new Map<string, PacedReveal>()

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * The part of `text` to show. History and settled text show whole; a reply streaming while the
 * reader watches is revealed word by word; reduced motion and the turn's end show everything.
 * `rowKey` is `pacedMemoryKey(sessionId, itemId)`.
 */
export function usePacedText(rowKey: string, text: string, streaming: boolean, live: boolean): string {
  const reveal = useRef<PacedReveal | null>(null)
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  reveal.current =
    reveal.current === null
      ? initialPacedReveal(
          remembered.get(rowKey),
          text,
          streaming,
          live,
          prefersReducedMotion(),
          performance.now()
        )
      : receive(reveal.current, text, streaming, prefersReducedMotion(), performance.now())
  rememberReveal(remembered, rowKey, reveal.current, streaming)
  const behind = isRevealing(reveal.current)

  useEffect(() => {
    if (!behind) return
    return subscribe((now) => {
      const base = reveal.current
      if (!base) return
      const next = advance(base, now)
      reveal.current = next
      // A tick only runs while the reply is behind, i.e. still streaming.
      rememberReveal(remembered, rowKey, next, true)
      // A tick that holds a partial word shows nothing new: skip the render.
      if (next.shown !== base.shown || !isRevealing(next)) redraw()
    })
  }, [behind, rowKey])

  return text.slice(0, Math.min(reveal.current.shown, text.length))
}
