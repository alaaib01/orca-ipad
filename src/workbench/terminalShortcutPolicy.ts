// Terminal editing shortcuts that xterm.js does not encode for a shell. Ported from Orca desktop's
// terminal-shortcut-policy.ts (macOS branch plus Option word/delete keys); the Windows/ConPTY and
// kitty-keyboard branches are omitted because xterm 5.5 here never negotiates the kitty protocol.

export type TerminalShortcutEvent = {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
};

export type TerminalShortcutResult =
  | { type: 'sendInput'; data: string }
  | { type: 'scrollViewport'; position: 'top' | 'bottom' };

export type TerminalShortcutOptions = {
  /** Apple keyboard layout: the macOS app and iPad hardware keyboards. */
  isMac: boolean;
  /** An active full-screen non-agent app (vim/nano) keeps xterm's native Option+Delete. */
  isFullScreenApp?: boolean;
};

/**
 * Resolve a keydown to the bytes a native macOS terminal would send, or null to let xterm encode it.
 * Cmd+Backspace kills to line start, Cmd+Left/Right jump to line start/end, Option+Left/Right move by
 * word, Option+Backspace/Delete remove a word, Cmd+Up/Down scroll the scrollback.
 */
export function resolveTerminalShortcut(
  ev: TerminalShortcutEvent,
  { isMac, isFullScreenApp = false }: TerminalShortcutOptions
): TerminalShortcutResult | null {
  // IME composition owns the key (229 is the legacy composing keyCode).
  if (ev.isComposing || ev.keyCode === 229) return null;

  const isNumpad = ev.code?.startsWith('Numpad') === true;

  if (isMac && ev.metaKey && !ev.ctrlKey && !ev.altKey && !ev.shiftKey) {
    switch (ev.key) {
      case 'Backspace':
        return { type: 'sendInput', data: '\x15' };
      case 'Delete':
        return { type: 'sendInput', data: '\x0b' };
      // xterm has no Cmd+Arrow mapping: readline Ctrl+A / Ctrl+E (line start / end).
      case 'ArrowLeft':
        return { type: 'sendInput', data: '\x01' };
      case 'ArrowRight':
        return { type: 'sendInput', data: '\x05' };
      case 'ArrowUp':
        return { type: 'scrollViewport', position: 'top' };
      case 'ArrowDown':
        return { type: 'scrollViewport', position: 'bottom' };
      default:
        return null;
    }
  }

  if (!ev.metaKey && !ev.ctrlKey && ev.altKey && !ev.shiftKey) {
    if (ev.key === 'Backspace') return { type: 'sendInput', data: '\x1b\x7f' };
    // Option+Delete mirrors iTerm2's Natural Text Editing (ESC d); only on Mac, never on the numpad.
    if (ev.key === 'Delete' && isMac && !isNumpad && !isFullScreenApp) {
      return { type: 'sendInput', data: '\x1bd' };
    }
    // readline does not bind xterm's CSI 1;3D/C, so send ESC b / ESC f for word navigation.
    if (!isNumpad && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
      return { type: 'sendInput', data: ev.key === 'ArrowLeft' ? '\x1bb' : '\x1bf' };
    }
  }

  return null;
}
