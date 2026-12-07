/**
 * Pure row windowing for very long transcripts. orca-new virtualizes every transcript with
 * @tanstack/react-virtual (overscan of 6 rows, estimated sizes refined by measurement); that
 * package is not an iPad dependency, so this keeps the same model: estimated heights until a row is
 * measured, an overscan of rows around the viewport, and always-mounted pinned rows (the reveal
 * target, the scroll anchor, the live tail). Short chats render every row, as before.
 */

/** Rows above which the transcript windows; shorter chats mount everything. */
export const VIRTUALIZE_MIN_ROWS = 60
/** Rows kept mounted beyond each edge of the viewport (orca-new `NATIVE_CHAT_WINDOW_OVERSCAN`). */
export const WINDOW_OVERSCAN_ROWS = 6
/** Extra pixels of lead around the viewport so momentum scrolling meets mounted rows. */
export const WINDOW_OVERSCAN_PX = 600
/** Height assumed for a row before it is measured. */
export const ESTIMATED_ROW_PX = 120
/** The gap below each row (matches the `space-y-3.5` of the unwindowed stack). */
export const ROW_GAP_PX = 14
/** The newest rows stay mounted so the live tail never blanks. */
export const TAIL_PINNED_ROWS = 2

export function shouldVirtualize(rowCount: number): boolean {
  return rowCount > VIRTUALIZE_MIN_ROWS
}

export interface RowLayout {
  /** Start offset of each row from the top of the row stack. */
  starts: number[]
  /** Height of each row including its gap. */
  sizes: number[]
  total: number
}

/** Offsets from measured heights (key → px, gap excluded) with estimates for unmeasured rows. */
export function layoutRows(
  keys: readonly string[],
  measured: ReadonlyMap<string, number>,
  estimate: number = ESTIMATED_ROW_PX,
  gap: number = ROW_GAP_PX
): RowLayout {
  const starts = new Array<number>(keys.length)
  const sizes = new Array<number>(keys.length)
  let offset = 0
  for (let i = 0; i < keys.length; i++) {
    const size = (measured.get(keys[i]) ?? estimate) + gap
    starts[i] = offset
    sizes[i] = size
    offset += size
  }
  return { starts, sizes, total: offset }
}

/** First row whose end is past `offset` (binary search); `count` when none is. */
export function rowAtOffset(layout: RowLayout, offset: number): number {
  let lo = 0
  let hi = layout.starts.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (layout.starts[mid] + layout.sizes[mid] <= offset) lo = mid + 1
    else hi = mid
  }
  return lo
}

export interface VisibleRange {
  start: number
  /** Inclusive; -1 for an empty list. */
  end: number
}

/** Rows touching [top, bottom] widened by the pixel lead and the row overscan. */
export function visibleRange(
  layout: RowLayout,
  top: number,
  bottom: number,
  overscanRows: number = WINDOW_OVERSCAN_ROWS,
  overscanPx: number = WINDOW_OVERSCAN_PX
): VisibleRange {
  const count = layout.starts.length
  if (count === 0) return { start: 0, end: -1 }
  const first = Math.min(count - 1, rowAtOffset(layout, Math.max(0, top - overscanPx)))
  const last = Math.min(count - 1, rowAtOffset(layout, Math.max(0, bottom + overscanPx)))
  return {
    start: Math.max(0, first - overscanRows),
    end: Math.min(count - 1, last + overscanRows)
  }
}

/** Mounted indexes in order: the range plus pinned rows (clamped, de-duplicated). */
export function mountedIndexes(
  range: VisibleRange,
  count: number,
  pinned: Iterable<number>
): number[] {
  const set = new Set<number>()
  for (let i = range.start; i <= range.end; i++) set.add(i)
  for (const p of pinned) if (p >= 0 && p < count) set.add(p)
  return [...set].sort((a, b) => a - b)
}

export interface WindowSlice {
  indexes: number[]
  /** Pixels of unmounted rows above the first mounted one. */
  topSpace: number
  /** Pixels of unmounted rows below the last mounted one. */
  bottomSpace: number
}

/** The mounted rows plus the spacer heights that stand in for the rest. Gaps between mounted but
 *  non-adjacent pinned rows are absorbed by an in-between spacer through `gapBefore`. */
export function sliceWindow(layout: RowLayout, indexes: readonly number[]): WindowSlice {
  if (indexes.length === 0) return { indexes: [], topSpace: 0, bottomSpace: layout.total }
  const first = indexes[0]
  const last = indexes[indexes.length - 1]
  return {
    indexes: [...indexes],
    topSpace: layout.starts[first],
    bottomSpace: layout.total - (layout.starts[last] + layout.sizes[last])
  }
}

/** Pixels of unmounted rows between two mounted indexes (0 when adjacent). */
export function gapBefore(layout: RowLayout, previous: number, next: number): number {
  if (next <= previous + 1) return 0
  return layout.starts[next] - (layout.starts[previous] + layout.sizes[previous])
}

/** Pinned row indexes: the tail, plus any named rows (anchor, reveal target). */
export function pinnedIndexes(
  count: number,
  keys: readonly string[],
  pinnedKeys: readonly (string | null | undefined)[]
): number[] {
  const out: number[] = []
  for (let i = Math.max(0, count - TAIL_PINNED_ROWS); i < count; i++) out.push(i)
  for (const key of pinnedKeys) {
    if (!key) continue
    const at = keys.indexOf(key)
    if (at >= 0) out.push(at)
  }
  return out
}

/** A band of the row stack (px from its top) that must have mounted rows. */
export interface ViewWindow {
  top: number
  bottom: number
}

/** Scroll offsets are bucketed so a scroll re-renders only when the mounted rows can have changed. */
export const VIEW_BUCKET_PX = 120

/**
 * The bands of the row stack that need mounted rows: always the one under the scroller's current
 * position, plus the bottom while pinned to the live tail. Both, because a smooth "jump to latest"
 * scroll starts far above the bottom: windowing only the bottom would leave the viewport on an
 * empty spacer for the whole travel.
 */
export function viewWindows(input: {
  /** Scroller scrollTop. */
  scrollTop: number
  /** Offset of the row stack inside the scroller's content. */
  base: number
  clientHeight: number
  total: number
  stuckToBottom: boolean
  bucket?: number
}): ViewWindow[] {
  const bucket = input.bucket ?? VIEW_BUCKET_PX
  const q = (n: number) => Math.floor(n / bucket) * bucket
  const top = input.scrollTop - input.base
  const current = { top: q(top), bottom: q(top + input.clientHeight) + bucket }
  if (!input.stuckToBottom) return [current]
  const tailTop = Math.max(0, input.total - input.clientHeight)
  const tail = { top: q(tailTop), bottom: q(input.total) + bucket }
  return tail.top === current.top && tail.bottom === current.bottom ? [current] : [current, tail]
}

export function sameViewWindows(a: readonly ViewWindow[], b: readonly ViewWindow[]): boolean {
  return a.length === b.length && a.every((w, i) => w.top === b[i].top && w.bottom === b[i].bottom)
}

/** Mounted indexes for several bands plus pinned rows, in order and de-duplicated. */
export function mountedIndexesForWindows(
  layout: RowLayout,
  windows: readonly ViewWindow[],
  count: number,
  pinned: Iterable<number>
): number[] {
  const set = new Set<number>()
  for (const w of windows) {
    for (const i of mountedIndexes(visibleRange(layout, w.top, w.bottom), count, [])) set.add(i)
  }
  for (const p of pinned) if (p >= 0 && p < count) set.add(p)
  return [...set].sort((a, b) => a - b)
}

/** The row key of an element inside a row wrapper (`data-row-id`), or null for none. */
export function rowKeyOfNode(
  node: { closest?: (selector: string) => { dataset?: { rowId?: string } } | null } | null | undefined
): string | null {
  return node?.closest?.('[data-row-id]')?.dataset?.rowId ?? null
}

/**
 * Scroll correction for a batch of row measurements, from the live measurement map (not a layout
 * computed before earlier entries of the batch or earlier batches landed). Every updated row is
 * judged in the frame of the layout as it was before the batch, so the corrections add up.
 */
export function batchCompensation(
  keys: readonly string[],
  measured: ReadonlyMap<string, number>,
  updates: ReadonlyMap<string, number>,
  viewportTop: number,
  stuckToBottom: boolean,
  estimate: number = ESTIMATED_ROW_PX,
  gap: number = ROW_GAP_PX
): number {
  if (stuckToBottom || updates.size === 0) return 0
  const before = layoutRows(keys, measured, estimate, gap)
  const index = new Map<string, number>()
  keys.forEach((k, i) => index.set(k, i))
  let delta = 0
  for (const [key, height] of updates) {
    const at = index.get(key)
    if (at === undefined) continue
    delta += measureCompensation(before.starts[at], before.sizes[at], height + gap, viewportTop, false)
  }
  return delta
}

/** Forgets measurements of rows that no longer exist; true when any was dropped. */
export function pruneMeasured(measured: Map<string, number>, keys: readonly string[]): boolean {
  if (measured.size === 0) return false
  const live = new Set(keys)
  let dropped = false
  for (const key of [...measured.keys()]) {
    if (!live.has(key)) {
      measured.delete(key)
      dropped = true
    }
  }
  return dropped
}

/**
 * Scroll correction when a measured row above the reader's viewport changes height, so what they
 * read stays put. Zero while pinned to the bottom (the stream owns the position) or when the row
 * ends below the viewport top.
 */
export function measureCompensation(
  rowStart: number,
  oldSize: number,
  newSize: number,
  viewportTop: number,
  stuckToBottom: boolean
): number {
  if (stuckToBottom) return 0
  return rowStart + oldSize <= viewportTop ? newSize - oldSize : 0
}
