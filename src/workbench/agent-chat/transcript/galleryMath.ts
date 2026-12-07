/** Pure gesture maths of the image viewer: zoom limits, panning bounds, swipe classification. */

export const MIN_SCALE = 1
export const MAX_SCALE = 5
export const DOUBLE_TAP_SCALE = 2.5
/** Pixels a drag must travel before it counts as a swipe. */
export const SWIPE_DISTANCE_PX = 60
/** A drag mostly vertical beyond this ratio of its horizontal travel closes the viewer. */
export const SWIPE_AXIS_RATIO = 1.4
/** Movement under this is a tap, not a drag. */
export const TAP_SLOP_PX = 8

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return MIN_SCALE
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))
}

export function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/** The scale after a pinch: the start scale times how much the fingers spread. */
export function pinchScale(startScale: number, startDistance: number, currentDistance: number): number {
  if (startDistance <= 0) return clampScale(startScale)
  return clampScale(startScale * (currentDistance / startDistance))
}

/** How far the image may be dragged from centre at a scale (it never leaves a gap on a side). */
export function maxPan(content: number, viewport: number, scale: number): number {
  return Math.max(0, (content * scale - viewport) / 2)
}

export function clampPan(
  pan: { x: number; y: number },
  content: { w: number; h: number },
  viewport: { w: number; h: number },
  scale: number
): { x: number; y: number } {
  const mx = maxPan(content.w, viewport.w, scale)
  const my = maxPan(content.h, viewport.h, scale)
  // `+ 0` turns a negative zero (a clamp against a zero bound) into a plain zero.
  return {
    x: Math.min(mx, Math.max(-mx, pan.x)) + 0,
    y: Math.min(my, Math.max(-my, pan.y)) + 0
  }
}

export type SwipeAction = 'prev' | 'next' | 'close' | 'none'

/**
 * What a one-finger drag at rest scale means: down closes, left goes to the next image, right to
 * the previous. A zoomed image pans instead, so it never swipes.
 */
export function classifySwipe(dx: number, dy: number, scale: number): SwipeAction {
  if (scale > MIN_SCALE + 0.01) return 'none'
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  if (dy > SWIPE_DISTANCE_PX && ay > ax * SWIPE_AXIS_RATIO) return 'close'
  if (ax > SWIPE_DISTANCE_PX && ax > ay * SWIPE_AXIS_RATIO) return dx < 0 ? 'next' : 'prev'
  return 'none'
}

/** Next index for a step, or the same index at either end (no wrap: the ends are meaningful). */
export function stepIndex(index: number, count: number, step: 1 | -1): number {
  return Math.min(count - 1, Math.max(0, index + step))
}

/**
 * Which of `count` focusable controls Tab (or Shift+Tab) should land on so focus cycles inside the
 * viewer. `current` is the index of the focused control, or -1 when focus is outside the list
 * (the dialog itself): forward goes to the first, backward to the last.
 */
export function trapTabIndex(count: number, current: number, backwards: boolean): number {
  if (count <= 0) return -1
  if (current < 0) return backwards ? count - 1 : 0
  return (current + (backwards ? -1 : 1) + count) % count
}

/** Keyboard keys the viewer handles → what they do. */
export function galleryKeyAction(
  key: string,
  mods?: { metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }
): 'prev' | 'next' | 'close' | 'zoom-in' | 'zoom-out' | null {
  // Cmd/Ctrl +/- is the browser's page zoom and Alt+arrows navigate history: never ours.
  if (mods?.metaKey || mods?.ctrlKey || mods?.altKey) return null
  switch (key) {
    case 'ArrowLeft':
      return 'prev'
    case 'ArrowRight':
      return 'next'
    case 'Escape':
      return 'close'
    case '+':
    case '=':
      return 'zoom-in'
    case '-':
      return 'zoom-out'
    default:
      return null
  }
}
