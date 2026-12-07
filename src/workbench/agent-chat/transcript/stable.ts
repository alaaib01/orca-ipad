import type { TranscriptRow, TurnChild, TurnRow } from './turns'

/** Structural equality for projected plain data (primitives, arrays, plain objects, Sets). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (a instanceof Set || b instanceof Set) {
    if (!(a instanceof Set) || !(b instanceof Set) || a.size !== b.size) return false
    for (const v of a) if (!b.has(v)) return false
    return true
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((v, i) => deepEqual(v, b[i]))
  }
  const ao = a as Record<string, unknown>
  const bo = b as Record<string, unknown>
  const keys = new Set([...Object.keys(ao), ...Object.keys(bo)])
  for (const k of keys) {
    if (!deepEqual(ao[k], bo[k])) return false
  }
  return true
}

function childrenOf(rows: readonly TranscriptRow[]): Map<string, TurnChild> {
  const map = new Map<string, TurnChild>()
  for (const row of rows) {
    if (row.kind === 'turn') {
      for (const c of row.children) map.set(c.key, c)
    } else {
      map.set(row.key, row)
    }
  }
  return map
}

/**
 * Reuses the previous row/child objects whose content did not change, so memoized row components
 * skip re-rendering when a streamed batch or timer touched only other rows. Projection rebuilds
 * every object each time, so identity alone never matches.
 */
export function stabilizeRows(
  prev: readonly TranscriptRow[],
  next: readonly TranscriptRow[]
): TranscriptRow[] {
  const prevChildren = childrenOf(prev)
  const prevRows = new Map(prev.map((r) => [r.key, r]))
  const stableChild = (c: TurnChild): TurnChild => {
    const old = prevChildren.get(c.key)
    return old && old.kind === c.kind && deepEqual(old, c) ? old : c
  }
  return next.map((row): TranscriptRow => {
    if (row.kind !== 'turn') return stableChild(row)
    const children = row.children.map(stableChild)
    const old = prevRows.get(row.key)
    if (
      old &&
      old.kind === 'turn' &&
      deepEqual(old.turn, row.turn) &&
      old.children.length === children.length &&
      old.children.every((c, i) => c === children[i]) &&
      deepEqual(old.foldedKeys, row.foldedKeys)
    ) {
      return old
    }
    const out: TurnRow = { ...row, children }
    return out
  })
}
