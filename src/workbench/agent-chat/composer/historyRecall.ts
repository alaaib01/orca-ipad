/** Pure prompt-history recall for the composer (ArrowUp/ArrowDown on an empty draft). */
import { replyQuoteOf } from './replyQuote'

export interface HistorySourceItem {
  kind: string
  role?: string
  text?: string
}

/**
 * User prompts oldest→newest; blank ones dropped, back-to-back duplicates collapsed. A reply's
 * `> Replying to …` quote is left out: resending the recalled words must not nest the quote.
 */
export function collectUserHistory(items: readonly HistorySourceItem[]): string[] {
  const out: string[] = []
  for (const it of items) {
    if (it.kind !== 'message' || it.role !== 'user') continue
    const raw = it.text ?? ''
    const text = (replyQuoteOf(raw)?.rest ?? raw).trim()
    if (!text) continue
    if (out[out.length - 1] === text) continue
    out.push(text)
  }
  return out
}

export interface HistoryStep {
  /** 0 = newest; -1 = not recalling. */
  index: number
  text: string
}

/**
 * Move through `history` (oldest→newest). `index` is the current recall position (-1 = none).
 * Up goes older and stays on the oldest; down goes newer and past the newest clears (index -1,
 * text ''). Returns null when there is nothing to do.
 */
export function stepHistory(
  history: readonly string[],
  index: number,
  direction: 'up' | 'down'
): HistoryStep | null {
  if (direction === 'up') {
    if (history.length === 0) return null
    const next = Math.min(index + 1, history.length - 1)
    return { index: next, text: history[history.length - 1 - next]! }
  }
  if (index < 0) return null
  if (index === 0) return { index: -1, text: '' }
  const next = index - 1
  return { index: next, text: history[history.length - 1 - next]! }
}
