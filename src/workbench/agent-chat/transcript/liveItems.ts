/**
 * Which transcript items arrived live, i.e. after the opening history load. Screen readers should
 * announce only those (failure notices etc.); history that was already there stays silent.
 * Membership is decided once, when an id is first seen, so it never flips and memoized rows stay valid.
 */
export interface LiveTracker {
  known: Set<string>
  live: Set<string>
  /** True once the opening history (possibly empty) has been absorbed. */
  ready: boolean
  /** A history load was observed in flight (the empty first render before it starts is not "loaded"). */
  sawLoading: boolean
  /** Newest journal sequence seen so far (optimistic rows excluded). */
  maxSequence: number
  maxSequenceIndex: number
  /** Oldest journal position seen so far; an unseen item older than this is history. */
  minSequence: number
  minSequenceIndex: number
}

export function createLiveTracker(): LiveTracker {
  return {
    known: new Set(),
    live: new Set(),
    ready: false,
    sawLoading: false,
    maxSequence: -Infinity,
    maxSequenceIndex: 0,
    minSequence: Infinity,
    minSequenceIndex: 0
  }
}

/** Optimistic and pending rows sort last with a near-max sequence; they say nothing about journal order. */
const PENDING_SEQUENCE_FLOOR = Number.MAX_SAFE_INTEGER - 1

/**
 * Feeds the current item ids. Until the opening history has landed (items present, or a history load
 * that finished empty) everything seen is historical; afterwards a first-seen id is live.
 *
 * With `sequences` (parallel to `ids`), a first-seen id is live only when its sequence is newer than
 * everything seen before this call, so older pages ("Load earlier messages") and history that
 * reappears after a reconnect or reload stay silent.
 */
export function trackLiveItems(
  t: LiveTracker,
  ids: readonly string[],
  loading: boolean,
  sequences?: readonly (number | undefined)[],
  sequenceIndexes?: readonly (number | undefined)[]
): void {
  if (loading) t.sawLoading = true
  // An item's order is (sequence, sequenceIndex). `undefined`, non-finite and optimistic
  // sequences carry no host order (e.g. the projection's positional fallback) and are ignored.
  const keyAt = (i: number): [number, number] | null => {
    const s = sequences?.[i]
    if (s === undefined || !Number.isFinite(s) || s >= PENDING_SEQUENCE_FLOOR) return null
    return [s, sequenceIndexes?.[i] ?? 0]
  }
  const before = (a: [number, number], b: [number, number]): boolean =>
    a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])
  // Snapshot before this call: items are judged against what was held before it.
  const min: [number, number] = [t.minSequence, t.minSequenceIndex]
  const keys = ids.map((_, i) => keyAt(i))
  for (const k of keys) {
    if (!k) continue
    if (before([t.maxSequence, t.maxSequenceIndex], k)) {
      t.maxSequence = k[0]
      t.maxSequenceIndex = k[1]
    }
    if (before(k, [t.minSequence, t.minSequenceIndex])) {
      t.minSequence = k[0]
      t.minSequenceIndex = k[1]
    }
  }
  if (!t.ready && (ids.length > 0 || (t.sawLoading && !loading))) {
    for (const id of ids) t.known.add(id)
    t.ready = true
    return
  }
  if (!t.ready) return
  ids.forEach((id, i) => {
    if (t.known.has(id)) return
    t.known.add(id)
    const k = keys[i]
    // Silent only when older than everything held before (an earlier page / replayed history).
    // An item inside the known range that was not seen yet is a late live arrival.
    if (k && before(k, min)) return
    t.live.add(id)
  })
}
