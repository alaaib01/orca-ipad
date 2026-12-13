/**
 * Open/closed rules for the transcript's collapsible bubbles (tool runs, reasoning). The default is a
 * pure function of the user's toggle and a search reveal, never of streaming state: deriving it from
 * "running" / "failed" made every appended call or streamed thought collapse and re-expand the bubble.
 */

/** A tool run is open only when the user opened it or a search match inside it must be visible. */
export function toolRunOpen(userOpen: boolean | null, hasReveal: boolean): boolean {
  return userOpen ?? hasReveal
}

/** A reasoning block is open only when the user opened it; its live preview shows on the closed header. */
export function reasoningOpen(userOpen: boolean | null): boolean {
  return userOpen ?? false
}

const PREVIEW_CHARS = 90

/** One-line preview of a thought: the start once settled, the latest words while it streams. */
export function reasoningPreview(text: string, running: boolean): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= PREVIEW_CHARS) return flat
  if (!running) return `${flat.slice(0, PREVIEW_CHARS).trimEnd()}…`
  return `…${flat.slice(-PREVIEW_CHARS)}`
}
