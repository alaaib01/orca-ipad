/**
 * Module-level stack of open modals. Window-level key handlers (Escape, Tab) consult it so that
 * only the topmost modal reacts; a modal opened later sits above the ones before it.
 */
const stack: symbol[] = []

/** Pushes a modal on top; returns its remover (idempotent). */
export function pushModal(id: symbol): () => void {
  stack.push(id)
  return () => {
    const i = stack.lastIndexOf(id)
    if (i >= 0) stack.splice(i, 1)
  }
}

export function isTopModal(id: symbol): boolean {
  return stack.length > 0 && stack[stack.length - 1] === id
}

export function modalStackSize(): number {
  return stack.length
}

const PENDING_FOCUS_TTL_MS = 1000
let pendingReturnFocus: { el: HTMLElement; at: number } | null = null

/**
 * Names the element the next modal to open should return focus to on close. For a menu item that
 * opens a modal: the menu (and its focused item) unmounts, so "the element focused at open" is the
 * page body, not the menu's trigger.
 */
export function setPendingReturnFocus(el: HTMLElement | null, now: number = Date.now()): void {
  pendingReturnFocus = el ? { el, at: now } : null
}

/** The pending return-focus element, if still fresh; consumed so it applies to one modal only. */
export function takePendingReturnFocus(now: number = Date.now()): HTMLElement | null {
  const p = pendingReturnFocus
  pendingReturnFocus = null
  return p && now - p.at <= PENDING_FOCUS_TTL_MS ? p.el : null
}

/**
 * True when a backdrop interaction should close the modal: the press started on the backdrop
 * itself and the click ended there. A text-selection drag from an input to the backdrop has its
 * click targeted at the common ancestor but its pointerdown elsewhere, so it must not close.
 */
export function shouldCloseOnBackdrop(input: {
  /**
   * Where the pointerdown since the last click landed. `null`: none happened (assistive taps such
   * as VoiceOver double-tap or Switch Control deliver a bare click), which still counts.
   */
  downOnBackdrop: boolean | null
  clickTarget: unknown
  backdrop: unknown
}): boolean {
  return input.downOnBackdrop !== false && input.clickTarget === input.backdrop
}

/** What a window keydown means to one modal: only the top modal reacts, and a blocked one ignores Escape. */
export function modalKeyAction(input: {
  isTop: boolean
  key: string
  blockClose: boolean
}): 'close' | 'trap-tab' | 'ignore' {
  if (!input.isTop) return 'ignore'
  if (input.key === 'Escape') return input.blockClose ? 'ignore' : 'close'
  return input.key === 'Tab' ? 'trap-tab' : 'ignore'
}
