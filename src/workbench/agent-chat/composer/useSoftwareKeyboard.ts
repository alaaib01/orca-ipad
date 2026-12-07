import { useEffect, useState } from 'react'
import { nativeBridge, type NativeKeyboardState } from '../../../native/bridge'
import { decideSoftwareKeyboard, keyboardOverlapsComposer } from './enterKey'

function readViewport() {
  const vv = typeof window === 'undefined' ? null : window.visualViewport
  if (!vv) return undefined
  return { layoutHeight: window.innerHeight, visualHeight: vv.height, visualScale: vv.scale }
}

function read(native: NativeKeyboardState | null): boolean {
  return decideSoftwareKeyboard({ platform: nativeBridge.platform, native, viewport: readViewport() })
}

function readOverlap(native: NativeKeyboardState | null): boolean {
  return keyboardOverlapsComposer({ native, nativeApp: nativeBridge.isNativeApp, viewport: readViewport() })
}

/**
 * True while Return should insert a newline (software keyboard). Inside the native shell it follows
 * the shell's keyboard state; the visual-viewport heuristic only runs without a shell (dev browser).
 */
export function useSoftwareKeyboard(): boolean {
  return useKeyboardSignal(read)
}

/** True while a docked keyboard covers the bottom of the window (see `keyboardOverlapsComposer`). */
export function useKeyboardOverlap(): boolean {
  return useKeyboardSignal(readOverlap)
}

function useKeyboardSignal(read: (native: NativeKeyboardState | null) => boolean): boolean {
  const [showing, setShowing] = useState(() => read(nativeBridge.keyboardState))
  useEffect(() => {
    if (nativeBridge.isNativeApp) {
      const update = () => setShowing(read(nativeBridge.keyboardState))
      const off = nativeBridge.onKeyboardState(update)
      let cancelled = false
      void nativeBridge.requestKeyboardState().then(() => {
        if (!cancelled) update()
      })
      update()
      return () => {
        cancelled = true
        off()
      }
    }
    const vv = window.visualViewport
    if (!vv) return
    const update = () => setShowing(read(null))
    update()
    vv.addEventListener('resize', update)
    window.addEventListener('resize', update)
    return () => {
      vv.removeEventListener('resize', update)
      window.removeEventListener('resize', update)
    }
  }, [read])
  return showing
}
