/** Device-local view state, not remote conversation state. Bounded so long workspaces stay cheap. */
export interface ReadingPosition { id: string; top: number }
export const MAX_READING_POSITIONS = 50
export function createReadingPositions(limit = MAX_READING_POSITIONS) {
  const positions = new Map<string, ReadingPosition>()
  return {
    read(key: string | null): ReadingPosition | null {
      return key ? positions.get(key) ?? null : null
    },
    remember(key: string | null, position: ReadingPosition | null) {
      if (!key) return
      positions.delete(key)
      if (!position || !position.id || !Number.isFinite(position.top)) return
      positions.set(key, position)
      while (positions.size > limit && positions.size > 0) {
        const first = positions.keys().next().value
        if (first !== undefined) positions.delete(first)
      }
    }
  }
}
export const readingPositions = createReadingPositions()
