import { describe, expect, it } from 'vitest'
import {
  ESTIMATED_ROW_PX,
  ROW_GAP_PX,
  VIRTUALIZE_MIN_ROWS,
  gapBefore,
  layoutRows,
  measureCompensation,
  mountedIndexes,
  pinnedIndexes,
  rowAtOffset,
  shouldVirtualize,
  sliceWindow,
  visibleRange
} from '../src/workbench/agent-chat/transcript/windowing'

const keys = (n: number) => Array.from({ length: n }, (_, i) => `r${i}`)

describe('row windowing', () => {
  it('virtualizes only past the threshold', () => {
    expect(shouldVirtualize(VIRTUALIZE_MIN_ROWS)).toBe(false)
    expect(shouldVirtualize(VIRTUALIZE_MIN_ROWS + 1)).toBe(true)
  })

  it('lays rows out from measurements, estimating the rest', () => {
    const layout = layoutRows(['a', 'b', 'c'], new Map([['b', 50]]))
    expect(layout.sizes).toEqual([ESTIMATED_ROW_PX + ROW_GAP_PX, 50 + ROW_GAP_PX, ESTIMATED_ROW_PX + ROW_GAP_PX])
    expect(layout.starts[1]).toBe(ESTIMATED_ROW_PX + ROW_GAP_PX)
    expect(layout.total).toBe(layout.starts[2] + layout.sizes[2])
  })

  it('finds the row at an offset', () => {
    const layout = layoutRows(keys(10), new Map())
    const size = ESTIMATED_ROW_PX + ROW_GAP_PX
    expect(rowAtOffset(layout, 0)).toBe(0)
    expect(rowAtOffset(layout, size - 1)).toBe(0)
    expect(rowAtOffset(layout, size)).toBe(1)
    expect(rowAtOffset(layout, layout.total + 100)).toBe(10)
  })

  it('mounts only the rows near the viewport, with overscan', () => {
    const layout = layoutRows(keys(500), new Map())
    const size = ESTIMATED_ROW_PX + ROW_GAP_PX
    const range = visibleRange(layout, 250 * size, 250 * size + 800, 6, 0)
    const mounted = range.end - range.start + 1
    expect(range.start).toBeLessThanOrEqual(250 - 6)
    expect(range.end).toBeGreaterThanOrEqual(250 + 6)
    expect(mounted).toBeLessThan(40)
  })

  it('clamps the range at both ends and handles an empty list', () => {
    const layout = layoutRows(keys(100), new Map())
    expect(visibleRange(layout, 0, 500).start).toBe(0)
    expect(visibleRange(layout, layout.total, layout.total + 500).end).toBe(99)
    expect(visibleRange(layoutRows([], new Map()), 0, 100)).toEqual({ start: 0, end: -1 })
  })

  it('keeps pinned rows mounted and fills the gaps with spacers', () => {
    const layout = layoutRows(keys(200), new Map())
    const range = visibleRange(layout, 0, 300, 2, 0)
    const pinned = pinnedIndexes(200, keys(200), ['r100'])
    const indexes = mountedIndexes(range, 200, pinned)
    expect(indexes).toContain(100)
    expect(indexes).toContain(199)
    const slice = sliceWindow(layout, indexes)
    expect(slice.topSpace).toBe(0)
    expect(slice.bottomSpace).toBe(0)
    const at = indexes.indexOf(100)
    const spacer = gapBefore(layout, indexes[at - 1], 100)
    expect(spacer).toBeGreaterThan(0)
    // Spacers plus mounted sizes always add up to the whole transcript.
    let sum = slice.topSpace + slice.bottomSpace
    indexes.forEach((i, n) => {
      sum += layout.sizes[i] + (n > 0 ? gapBefore(layout, indexes[n - 1], i) : 0)
    })
    expect(sum).toBe(layout.total)
  })

  it('ignores unknown pinned keys', () => {
    expect(pinnedIndexes(10, keys(10), ['nope', null, undefined])).toEqual([8, 9])
  })

  it('compensates scroll only for rows above the viewport while detached', () => {
    expect(measureCompensation(0, 100, 160, 500, false)).toBe(60)
    expect(measureCompensation(480, 100, 160, 500, false)).toBe(0)
    expect(measureCompensation(0, 100, 160, 500, true)).toBe(0)
  })
})
