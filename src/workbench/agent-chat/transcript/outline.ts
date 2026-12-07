/**
 * Message outline: the user prompts of a chat as jump targets. Mirrors orca-new's message rail
 * (`native-chat-message-rail-items.ts`, `native-chat-active-rail-item.ts`): each prompt is a tick,
 * the tick of the prompt the reader is in is active (the newest at the bottom), and a thread longer
 * than the tick budget is sampled while keeping both ends and the active tick.
 */
import type { TranscriptRow } from './turns'

/** The rail never draws more ticks than this (orca-new `NATIVE_CHAT_RAIL_MAX_TICKS`). */
export const OUTLINE_MAX_TICKS = 20
const PREVIEW_MAX_CHARS = 140

export interface OutlineItem {
  /** The user message's item id (also the `chat-item-` element id). */
  id: string
  /** Index of the transcript row that holds it. */
  rowIndex: number
  /** Whitespace-collapsed preview; empty when the prompt is images only. */
  text: string
  hasImages: boolean
  /** When it was sent; 0 when unknown. */
  observedAt: number
}

function preview(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > PREVIEW_MAX_CHARS ? `${flat.slice(0, PREVIEW_MAX_CHARS - 1)}…` : flat
}

/** One item per user prompt, in transcript order. Failed sends are not part of the thread. */
export function buildOutline(rows: readonly TranscriptRow[]): OutlineItem[] {
  const out: OutlineItem[] = []
  const add = (
    item: { kind: string; role?: string; itemId: string; text?: string; images?: unknown[]; observedAt: number; failed?: boolean },
    rowIndex: number
  ) => {
    if (item.kind !== 'message' || item.role !== 'user' || item.failed) return
    const hasImages = Array.isArray(item.images) && item.images.length > 0
    const text = preview(item.text ?? '')
    if (!text && !hasImages) return
    out.push({ id: item.itemId, rowIndex, text, hasImages, observedAt: item.observedAt })
  }
  rows.forEach((row, rowIndex) => {
    if (row.kind === 'turn') {
      for (const child of row.children) if (child.kind === 'item') add(child.item, rowIndex)
    } else if (row.kind === 'item') {
      add(row.item, rowIndex)
    }
  })
  return out
}

/** True when two outlines list the same prompts in the same rows (so a consumer can keep the old one). */
export function sameOutline(a: readonly OutlineItem[], b: readonly OutlineItem[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (x, i) =>
        x.id === b[i].id &&
        x.rowIndex === b[i].rowIndex &&
        x.text === b[i].text &&
        x.hasImages === b[i].hasImages &&
        x.observedAt === b[i].observedAt
    )
  )
}

/** Row index holding an item id (a message, or a call inside a tool run); -1 when absent. */
export function rowIndexOfItem(rows: readonly TranscriptRow[], itemId: string): number {
  const inChild = (c: { kind: string; key: string; calls?: { itemId: string }[] }) =>
    c.key === itemId || (c.kind === 'run' && c.calls?.some((t) => t.itemId === itemId) === true)
  return rows.findIndex((row) =>
    row.kind === 'turn' ? row.children.some(inChild) : inChild(row)
  )
}

/**
 * The tick to highlight: the last prompt at or above the first row in view; at the bottom the
 * newest prompt. Before every prompt (e.g. older history above), the first one.
 */
export function activeOutlineId(
  items: readonly OutlineItem[],
  firstVisibleRow: number,
  atBottom: boolean
): string | null {
  if (items.length === 0) return null
  if (atBottom) return items[items.length - 1].id
  let active = items[0]
  for (const item of items) {
    if (item.rowIndex <= firstVisibleRow) active = item
    else break
  }
  return active.id
}

/** Evenly sampled ticks keeping both ends, the active tick and any kept ids. */
export function sampleTicks(
  items: readonly OutlineItem[],
  keepIds: readonly (string | null)[] = [],
  maxTicks: number = OUTLINE_MAX_TICKS
): OutlineItem[] {
  if (items.length <= maxTicks) return [...items]
  const maxIndex = items.length - 1
  const chosen = new Set<number>()
  for (let slot = 0; slot < maxTicks; slot++) chosen.add(Math.round((slot * maxIndex) / (maxTicks - 1)))
  const kept = new Set<number>([0, maxIndex])
  for (const id of keepIds) {
    const at = id === null ? -1 : items.findIndex((i) => i.id === id)
    if (at >= 0) kept.add(at)
  }
  for (const keep of kept) {
    if (chosen.has(keep)) continue
    chosen.add(keep)
    // Evict the nearest unkept neighbour so the sample never implies a false thread start or end.
    let evict: number | null = null
    let best = Number.POSITIVE_INFINITY
    for (const index of chosen) {
      const distance = Math.abs(index - keep)
      if (!kept.has(index) && distance < best) {
        evict = index
        best = distance
      }
    }
    if (evict !== null) chosen.delete(evict)
  }
  return [...chosen].sort((a, b) => a - b).map((i) => items[i])
}
