import { useEffect, useState, type RefObject } from 'react'

/** Long enough that Cmd+C, Cmd+V and other quick chords never flash the button (orca-new: 150 ms). */
export const CHORD_HOLD_MS = 150

/** True while Cmd/Ctrl is held alone inside `root`, so Send can preview what Cmd/Ctrl+Enter would do. */
export function useChordPreview(root: RefObject<HTMLElement | null>, enabled: boolean): boolean {
  const [state, setState] = useState<'up' | 'down' | 'held'>('up')

  useEffect(() => {
    const el = root.current
    if (!el || !enabled) return
    const release = () => setState('up')
    const isChordKey = (key: string) => key === 'Meta' || key === 'Control'
    const onDown = (e: KeyboardEvent) => {
      if (!isChordKey(e.key) || e.isComposing || e.shiftKey || e.altKey) {
        release()
      } else if (!e.repeat) {
        setState((cur) => (cur === 'up' ? 'down' : cur))
      }
    }
    const onUp = (e: KeyboardEvent) => {
      if (isChordKey(e.key)) release()
    }
    el.addEventListener('keydown', onDown)
    el.addEventListener('keyup', onUp)
    el.addEventListener('focusout', release)
    return () => {
      el.removeEventListener('keydown', onDown)
      el.removeEventListener('keyup', onUp)
      el.removeEventListener('focusout', release)
      release()
    }
  }, [root, enabled])

  useEffect(() => {
    if (state !== 'down') return
    const timer = setTimeout(() => setState(document.hasFocus() ? 'held' : 'up'), CHORD_HOLD_MS)
    return () => clearTimeout(timer)
  }, [state])

  useEffect(() => {
    if (state !== 'held') return
    const release = () => setState('up')
    window.addEventListener('blur', release)
    return () => window.removeEventListener('blur', release)
  }, [state])

  return state === 'held'
}
