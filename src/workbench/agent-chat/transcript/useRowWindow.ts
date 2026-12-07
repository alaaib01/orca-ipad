import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  batchCompensation,
  layoutRows,
  mountedIndexesForWindows,
  pinnedIndexes,
  pruneMeasured,
  rowKeyOfNode,
  sameViewWindows,
  sliceWindow,
  viewWindows,
  type RowLayout,
  type ViewWindow,
  type WindowSlice
} from './windowing'

interface Options {
  /** Keys of the transcript rows, in order. */
  keys: readonly string[]
  /** Windowing only runs when true; otherwise every row is rendered and nothing is measured. */
  enabled: boolean
  scrollRef: React.RefObject<HTMLDivElement | null>
  /** The element that holds the mounted rows (its offset inside the scroller is the base). */
  stackRef: React.RefObject<HTMLDivElement | null>
  stickToBottomRef: React.RefObject<boolean>
  /** Rows to keep mounted whatever the scroll position (reveal target, scroll anchor). */
  pinnedKeys: readonly (string | null | undefined)[]
  /** Identifies the chat: a different one starts with fresh measurements. */
  resetKey: string | null
}

export interface RowWindow {
  slice: WindowSlice | null
  layout: RowLayout
  /** Callback ref for a row's wrapper element (stable per key). */
  measureRef: (key: string) => (el: HTMLElement | null) => void
  /** Re-reads the scroll position now (after a programmatic scroll) instead of on the next event. */
  syncView: () => void
  /** Scrolls so the row's top sits at the top of the scroller. */
  scrollToIndex: (index: number, offset?: number) => void
}

/** Windowed rows for long transcripts: estimated heights refined by measuring the mounted rows. */
export function useRowWindow({
  keys,
  enabled,
  scrollRef,
  stackRef,
  stickToBottomRef,
  pinnedKeys,
  resetKey
}: Options): RowWindow {
  const measured = useRef(new Map<string, number>())
  const [version, setVersion] = useState(0)
  const [view, setView] = useState<ViewWindow[]>([{ top: 0, bottom: 0 }])
  /** The row holding keyboard focus stays mounted: an unmounted row would drop focus and typed input. */
  const [focusKey, setFocusKey] = useState<string | null>(null)

  // A different chat starts with no remembered heights.
  const lastReset = useRef(resetKey)
  if (lastReset.current !== resetKey) {
    lastReset.current = resetKey
    measured.current = new Map()
  }

  const layout = useMemo(
    () => {
      // Heights of rows that left the transcript would otherwise pile up.
      pruneMeasured(measured.current, keys)
      return layoutRows(keys, measured.current)
    },
    // `version` stands for the measurements, which live in a ref.
    [keys, version]
  )
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const keysRef = useRef(keys)
  keysRef.current = keys

  /** Offset of the row stack inside the scroller's content. */
  const baseOffset = useCallback((): number => {
    const el = scrollRef.current
    const stack = stackRef.current
    if (!el || !stack) return 0
    return stack.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
  }, [scrollRef, stackRef])

  const syncView = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const next = viewWindows({
      scrollTop: el.scrollTop,
      base: baseOffset(),
      clientHeight: el.clientHeight,
      total: layoutRef.current.total,
      stuckToBottom: stickToBottomRef.current === true
    })
    setView((prev) => (sameViewWindows(prev, next) ? prev : next))
  }, [scrollRef, stickToBottomRef, baseOffset])

  useEffect(() => {
    const el = scrollRef.current
    if (!enabled || !el) return
    let frame = 0
    const onScroll = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        syncView()
      })
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    syncView()
    return () => {
      el.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [enabled, scrollRef, syncView])

  // Focus inside a row pins it (a row that unmounts under focus loses the caret and any typed text).
  useEffect(() => {
    const el = scrollRef.current
    if (!enabled || !el) {
      setFocusKey(null)
      return
    }
    const onFocusIn = (e: FocusEvent) => setFocusKey(rowKeyOfNode(e.target as Element | null))
    const onFocusOut = (e: FocusEvent) => setFocusKey(rowKeyOfNode(e.relatedTarget as Element | null))
    el.addEventListener('focusin', onFocusIn)
    el.addEventListener('focusout', onFocusOut)
    setFocusKey(rowKeyOfNode(document.activeElement))
    return () => {
      el.removeEventListener('focusin', onFocusIn)
      el.removeEventListener('focusout', onFocusOut)
    }
  }, [enabled, scrollRef])

  // Rows changed (older history, new rows): the window depends on the new offsets.
  useLayoutEffect(() => {
    if (enabled) syncView()
  }, [enabled, keys, version, syncView])

  const observer = useRef<ResizeObserver | null>(null)
  const refs = useRef(new Map<string, (el: HTMLElement | null) => void>())

  useEffect(() => {
    if (!enabled || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const scroller = scrollRef.current
      const updates = new Map<string, number>()
      for (const entry of entries) {
        const key = (entry.target as HTMLElement).dataset.rowId
        if (!key) continue
        const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height
        if (height <= 0) continue
        const old = measured.current.get(key)
        if (old !== undefined && Math.abs(old - height) < 0.5) continue
        updates.set(key, height)
      }
      if (updates.size === 0) return
      // Judged against the measurement map as it is now, not a layout from an earlier render.
      const delta = batchCompensation(
        keysRef.current,
        measured.current,
        updates,
        (scroller?.scrollTop ?? 0) - baseOffset(),
        stickToBottomRef.current === true
      )
      for (const [key, height] of updates) measured.current.set(key, height)
      if (scroller && delta !== 0) scroller.scrollTop += delta
      setVersion((v) => v + 1)
    })
    observer.current = ro
    return () => {
      ro.disconnect()
      observer.current = null
    }
  }, [enabled, scrollRef, baseOffset, stickToBottomRef])

  const elements = useRef(new Map<string, HTMLElement>())
  useEffect(() => {
    if (!enabled) return
    for (const el of elements.current.values()) observer.current?.observe(el)
  }, [enabled])

  const measureRef = useCallback((key: string) => {
    let cb = refs.current.get(key)
    if (!cb) {
      cb = (el: HTMLElement | null) => {
        const previous = elements.current.get(key)
        if (previous && previous !== el) observer.current?.unobserve(previous)
        if (el) {
          elements.current.set(key, el)
          observer.current?.observe(el)
        } else {
          elements.current.delete(key)
        }
      }
      refs.current.set(key, cb)
    }
    return cb
  }, [])

  // Drop cached callbacks of rows that no longer exist.
  useEffect(() => {
    const live = new Set(keys)
    for (const key of refs.current.keys()) if (!live.has(key)) refs.current.delete(key)
  }, [keys])

  const slice = useMemo<WindowSlice | null>(() => {
    if (!enabled) return null
    const pinned = pinnedIndexes(keys.length, keys, [...pinnedKeys, focusKey])
    return sliceWindow(layout, mountedIndexesForWindows(layout, view, keys.length, pinned))
    // pinnedKeys is a fresh array each render; its contents decide the memo.
  }, [enabled, layout, view, keys, focusKey, pinnedKeys.join('\u0000')])

  const scrollToIndex = useCallback(
    (index: number, offset = 0) => {
      const el = scrollRef.current
      if (!el) return
      const target = baseOffset() + (layoutRef.current.starts[index] ?? 0) + offset
      el.scrollTop = Math.max(0, target)
      syncView()
    },
    [scrollRef, baseOffset, syncView]
  )

  return { slice, layout, measureRef, syncView, scrollToIndex }
}
