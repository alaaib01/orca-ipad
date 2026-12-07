/** What the Return key does in the composer, by keyboard kind and modifiers. */
import type { NativeKeyboardState } from '../../../native/bridge'

/** The software keyboard shrinks the visual viewport by at least this much (px). */
export const SOFTWARE_KEYBOARD_MIN_PX = 140

/**
 * Whether the on-screen keyboard is up. The hardware-keyboard shortcut bar also shrinks the visual
 * viewport, but only by a few dozen px, so it stays below the threshold. `visualScale` normalises a
 * pinch-zoomed viewport so zooming alone never reads as a keyboard.
 */
export function isSoftwareKeyboardShowing(input: {
  layoutHeight: number
  visualHeight: number
  visualScale?: number
}): boolean {
  const { layoutHeight, visualHeight, visualScale = 1 } = input
  if (!(layoutHeight > 0) || !(visualHeight > 0)) return false
  return layoutHeight - visualHeight * visualScale >= SOFTWARE_KEYBOARD_MIN_PX
}

export type { NativeKeyboardState }

/**
 * The WKWebView is pinned to the keyboard layout guide, so the viewport shrinks together with
 * the keyboard and the viewport heuristic can never fire inside the shell: the shell decides.
 * - macOS shell: no software keyboard, Enter sends.
 * - iPadOS shell: software mode when no hardware keyboard is connected (this includes a floating
 *   keyboard, which overlaps nothing), or when a docked keyboard is taller than the shortcut bar.
 *   Before the first native state arrives this assumes software (Return never sends by accident).
 * - No shell (desktop browser in dev): the visual-viewport heuristic.
 */
export function decideSoftwareKeyboard(input: {
  platform: 'ipados' | 'macos' | 'web'
  native: NativeKeyboardState | null
  viewport?: { layoutHeight: number; visualHeight: number; visualScale?: number }
}): boolean {
  if (input.platform === 'macos') return false
  if (input.platform === 'ipados') {
    if (!input.native) return true
    return !input.native.hardwareKeyboard || input.native.dockedOverlap > SOFTWARE_KEYBOARD_MIN_PX
  }
  return input.viewport ? isSoftwareKeyboardShowing(input.viewport) : false
}

/**
 * Whether a keyboard actually covers the bottom of the window, so the home-indicator inset below
 * the composer would be dead space. Inside the shell that is a docked keyboard with overlap above 0
 * (a hidden or floating one overlaps nothing, even though it is a "software keyboard"); without a
 * shell it is the viewport heuristic.
 */
export function keyboardOverlapsComposer(input: {
  native: NativeKeyboardState | null
  nativeApp: boolean
  viewport?: { layoutHeight: number; visualHeight: number; visualScale?: number }
}): boolean {
  if (input.nativeApp) return (input.native?.dockedOverlap ?? 0) > 0
  return input.viewport ? isSoftwareKeyboardShowing(input.viewport) : false
}

/** The composer's bottom padding: the safe-area inset unless a docked keyboard overlaps. */
export function composerBottomPadClass(overlapped: boolean): string {
  return overlapped ? 'pb-2.5' : 'pb-[max(0.625rem,env(safe-area-inset-bottom,0px))]'
}

export type EnterDecision =
  /** Not an Enter press, or nothing for the composer to do. */
  | 'ignore'
  | 'send'
  /** Leave the key to the textarea so it inserts a line break. */
  | 'newline'

/**
 * Cmd/Ctrl+Enter always sends. With the software keyboard, Return inserts a newline (the Send
 * button sends). With a hardware keyboard, Enter sends and Shift+Enter inserts a newline.
 */
export function decideEnter(input: {
  key: string
  shiftKey: boolean
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  softwareKeyboard: boolean
}): EnterDecision {
  if (input.key !== 'Enter') return 'ignore'
  if (input.metaKey || input.ctrlKey) return 'send'
  if (input.softwareKeyboard) return 'newline'
  if (input.shiftKey) return 'newline'
  return 'send'
}

/** The `enterkeyhint` that labels the Return key to match `decideEnter`. */
export function enterKeyHintFor(softwareKeyboard: boolean): 'enter' | 'send' {
  return softwareKeyboard ? 'enter' : 'send'
}
