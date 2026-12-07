/** Pure scroll rules for the transcript: near-bottom threshold, stick/detach and prepend anchoring. */

export const NEAR_BOTTOM_PX = 48

export function distanceFromBottom(el: {
  scrollHeight: number
  scrollTop: number
  clientHeight: number
}): number {
  return el.scrollHeight - el.scrollTop - el.clientHeight
}

export function isNearBottom(distance: number): boolean {
  return distance <= NEAR_BOTTOM_PX
}

/**
 * Next stick-to-bottom state after a scroll event. Reaching the bottom always re-attaches; leaving
 * it detaches only when the reader caused it (wheel, touch drag, PageUp/Home), never because
 * content grew or a programmatic scroll landed short.
 */
export function nextStick(prev: boolean, distance: number, readerGesture: boolean): boolean {
  if (isNearBottom(distance)) return true
  return readerGesture ? false : prev
}

/** Jump-to-latest shows only when detached with content below the viewport. */
export function shouldShowJumpToLatest(
  stick: boolean,
  distance: number,
  hasContent: boolean
): boolean {
  return hasContent && !stick && !isNearBottom(distance)
}

/** True when `after` is `before` with older rows prepended (same later rows, new first row). */
export function wasPrepended(before: readonly string[], after: readonly string[]): boolean {
  if (before.length === 0 || after.length <= before.length) return false
  const first = before[0]
  const at = after.indexOf(first)
  return at > 0 && before.every((id, i) => after[at + i] === id)
}

/** How far to adjust scrollTop so the anchor row stays where the reader saw it. */
export function anchorScrollDelta(anchorTopBefore: number, anchorTopAfter: number): number {
  return anchorTopAfter - anchorTopBefore
}
