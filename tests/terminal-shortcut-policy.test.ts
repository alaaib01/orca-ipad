import { describe, expect, it } from 'vitest'
import {
  resolveTerminalShortcut,
  type TerminalShortcutEvent
} from '../src/workbench/terminalShortcutPolicy'

const ev = (key: string, mods: Partial<TerminalShortcutEvent> = {}): TerminalShortcutEvent => ({
  key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods
})
const mac = { isMac: true }
const send = (data: string) => ({ type: 'sendInput', data })

describe('resolveTerminalShortcut', () => {
  it('maps Cmd+Backspace / Cmd+Delete to kill line start / end', () => {
    expect(resolveTerminalShortcut(ev('Backspace', { metaKey: true }), mac)).toEqual(send('\x15'))
    expect(resolveTerminalShortcut(ev('Delete', { metaKey: true }), mac)).toEqual(send('\x0b'))
  })

  it('maps Cmd+Left/Right to line start/end and Cmd+Up/Down to scrollback', () => {
    expect(resolveTerminalShortcut(ev('ArrowLeft', { metaKey: true }), mac)).toEqual(send('\x01'))
    expect(resolveTerminalShortcut(ev('ArrowRight', { metaKey: true }), mac)).toEqual(send('\x05'))
    expect(resolveTerminalShortcut(ev('ArrowUp', { metaKey: true }), mac)).toEqual({
      type: 'scrollViewport',
      position: 'top'
    })
    expect(resolveTerminalShortcut(ev('ArrowDown', { metaKey: true }), mac)).toEqual({
      type: 'scrollViewport',
      position: 'bottom'
    })
  })

  it('ignores Cmd chords off Apple keyboards', () => {
    expect(resolveTerminalShortcut(ev('Backspace', { metaKey: true }), { isMac: false })).toBeNull()
  })

  it('maps Option+Left/Right to word back/forward and Option+Backspace to delete word', () => {
    expect(resolveTerminalShortcut(ev('ArrowLeft', { altKey: true }), mac)).toEqual(send('\x1bb'))
    expect(resolveTerminalShortcut(ev('ArrowRight', { altKey: true }), mac)).toEqual(send('\x1bf'))
    expect(resolveTerminalShortcut(ev('Backspace', { altKey: true }), mac)).toEqual(send('\x1b\x7f'))
  })

  it('maps Option+Delete to ESC d on Mac, except on the numpad or in a full-screen app', () => {
    expect(resolveTerminalShortcut(ev('Delete', { altKey: true }), mac)).toEqual(send('\x1bd'))
    expect(
      resolveTerminalShortcut(ev('Delete', { altKey: true, code: 'NumpadDecimal' }), mac)
    ).toBeNull()
    expect(
      resolveTerminalShortcut(ev('Delete', { altKey: true }), { isMac: true, isFullScreenApp: true })
    ).toBeNull()
    expect(resolveTerminalShortcut(ev('Delete', { altKey: true }), { isMac: false })).toBeNull()
  })

  it('keeps Option word keys on non-Mac layouts and skips numpad arrows', () => {
    expect(resolveTerminalShortcut(ev('ArrowLeft', { altKey: true }), { isMac: false })).toEqual(
      send('\x1bb')
    )
    expect(
      resolveTerminalShortcut(ev('ArrowLeft', { altKey: true, code: 'Numpad4' }), mac)
    ).toBeNull()
  })

  it('leaves extra-modifier combinations and plain keys to xterm', () => {
    expect(resolveTerminalShortcut(ev('Backspace', { metaKey: true, shiftKey: true }), mac)).toBeNull()
    expect(resolveTerminalShortcut(ev('ArrowLeft', { metaKey: true, altKey: true }), mac)).toBeNull()
    expect(resolveTerminalShortcut(ev('ArrowLeft', { altKey: true, shiftKey: true }), mac)).toBeNull()
    expect(resolveTerminalShortcut(ev('ArrowLeft', { ctrlKey: true }), mac)).toBeNull()
    expect(resolveTerminalShortcut(ev('Backspace'), mac)).toBeNull()
    expect(resolveTerminalShortcut(ev('k', { metaKey: true }), mac)).toBeNull()
  })

  it('never fires during IME composition', () => {
    expect(
      resolveTerminalShortcut(ev('Backspace', { metaKey: true, isComposing: true }), mac)
    ).toBeNull()
    expect(resolveTerminalShortcut(ev('ArrowLeft', { altKey: true, keyCode: 229 }), mac)).toBeNull()
  })
})
