/**
 * Paced reveal of streamed assistant text. Ported from orca-new's
 * `shared/native-chat/transcript/row-content/native-chat-text-reveal.ts` (without its whole-reply
 * redraw mode, which only the desktop's slow markdown renderer needs): each batch of arriving text
 * is spread over `REVEAL_DELAY_MS` and revealed word by word. Every arrival has its own deadline and
 * a later arrival can only bring earlier text forward, so a reader far behind catches up on its own,
 * and the reveal never lags the stream by more than the delay. When the turn ends, or with reduced
 * motion, the whole text is shown at once.
 */

export const REVEAL_DELAY_MS = 350
/** Text arrives every ~60 ms; stepping faster would only re-parse markdown between arrivals. */
export const REVEAL_STEP_MS = 60

interface Arrival {
  from: number
  to: number
  at: number
}

export interface PacedReveal {
  source: string
  shown: number
  arrivals: Arrival[]
}

/** Whitespace-free scripts (CJK) reveal per character, since they have no word breaks. */
const SPACELESS = /[⺀-퟿豈-￯]/u

function endsWord(char: string): boolean {
  return /\s/.test(char) || SPACELESS.test(char)
}

/** End of the word at `position`; a partial word at the very end of text still arriving is held. */
export function pacedTextEnd(text: string, position: number, holdPartialWord: boolean): number {
  const from = Math.floor(position)
  if (from >= text.length) return text.length
  let end = from
  while (end < text.length && !endsWord(text[end])) end += 1
  if (end < text.length || !holdPartialWord) return end
  let start = from
  while (start > 0 && !endsWord(text[start - 1])) start -= 1
  return start
}

/** A reveal showing `text` in full (history, a finished turn, reduced motion). */
export function revealAll(text: string): PacedReveal {
  return { source: text, shown: text.length, arrivals: [] }
}

/** A reveal that starts empty and takes `text` as its first arrival (a reply first seen live). */
export function revealFromStart(text: string, now: number): PacedReveal {
  return arrive({ source: '', shown: 0, arrivals: [] }, text, now)
}

export function arrive(previous: PacedReveal, source: string, at: number): PacedReveal {
  if (source === previous.source) return previous
  // Text that was replaced rather than appended is shown whole: there is nothing to pace.
  if (!source.startsWith(previous.source)) return revealAll(source)
  return {
    ...previous,
    source,
    arrivals: [...previous.arrivals, { from: previous.source.length, to: source.length, at }]
  }
}

export function advance(
  previous: PacedReveal,
  now: number,
  revealMs: number = REVEAL_DELAY_MS
): PacedReveal {
  let position = previous.arrivals[0]?.from ?? previous.shown
  let due = previous.shown
  for (const arrival of previous.arrivals) {
    const fraction = Math.min(1, Math.max(0, (now - arrival.at) / revealMs))
    position += (arrival.to - arrival.from) * fraction
    if (fraction === 1) due = Math.max(due, arrival.to)
  }
  const shown = Math.max(due, pacedTextEnd(previous.source, position, due < previous.source.length))
  return {
    ...previous,
    shown: Math.max(previous.shown, shown),
    arrivals: previous.arrivals.filter((a) => a.at + revealMs > now)
  }
}

/** The reveal once the row's text or streaming state changes. */
export function receive(
  previous: PacedReveal,
  text: string,
  streaming: boolean,
  reducedMotion: boolean,
  now: number
): PacedReveal {
  const appended = text.startsWith(previous.source) && text.length > previous.source.length
  const immediate =
    reducedMotion || (!streaming && !appended && previous.shown === previous.source.length)
  // A turn that ends while text is still behind shows the rest at once, never types on after it.
  if (immediate || (!streaming && previous.shown < previous.source.length)) return revealAll(text)
  return advance(arrive(previous, text, now), now)
}

export function isRevealing(reveal: PacedReveal): boolean {
  return reveal.shown < reveal.source.length
}

/** Where a streaming reply's memory lives: per chat and item, so two chats never share one. */
export function pacedMemoryKey(sessionId: string | null | undefined, itemId: string): string {
  return `${sessionId ?? ''}\u0000${itemId}`
}

export const MAX_REMEMBERED_REVEALS = 64

/**
 * Keeps a streaming reply's reveal so a row that scrolls out of the window and back resumes there.
 * A caught-up reply is kept too (otherwise it would retype from empty on remount); the entry goes
 * once the reply stops streaming. Oldest entries leave first past the cap.
 */
export function rememberReveal(
  memory: Map<string, PacedReveal>,
  key: string,
  reveal: PacedReveal,
  streaming: boolean,
  max: number = MAX_REMEMBERED_REVEALS
): void {
  memory.delete(key)
  if (!streaming) return
  memory.set(key, reveal)
  while (memory.size > max) {
    const oldest = memory.keys().next().value
    if (oldest === undefined) break
    memory.delete(oldest)
  }
}

/**
 * The reveal a row mounts with. A remembered reveal of the same text resumes where it was (caught
 * up stays caught up); only a reply first seen while the reader watched is typed out from empty.
 */
export function initialPacedReveal(
  prior: PacedReveal | undefined,
  text: string,
  streaming: boolean,
  live: boolean,
  reducedMotion: boolean,
  now: number
): PacedReveal {
  if (reducedMotion || !streaming) return revealAll(text)
  if (prior && text.startsWith(prior.source)) return receive(prior, text, streaming, false, now)
  return live ? revealFromStart(text, now) : revealAll(text)
}
