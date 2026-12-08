import { useCallback, useMemo, useState } from 'react'
import { browserDraftStorage, type DraftStorage } from '../composer/draftStorage'

const PREFIX = 'orca-ipad:chat-bookmarks:v1:'
export const MAX_BOOKMARKS = 100

export function readBookmarks(storage: DraftStorage | null, sessionId: string | null): string[] {
  if (!sessionId || !storage) return []
  try {
    const parsed: unknown = JSON.parse(storage.getItem(PREFIX + sessionId) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return [...new Set(parsed.filter((id): id is string => typeof id === 'string' && id.length > 0))].slice(0, MAX_BOOKMARKS)
  } catch {
    return []
  }
}

export function toggleBookmark(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((value) => value !== id) : [id, ...ids].slice(0, MAX_BOOKMARKS)
}

/** Local to this device; never modifies the remote session or stores its message content. */
export function useSessionBookmarks(sessionId: string | null) {
  const initial = useMemo(() => readBookmarks(browserDraftStorage(), sessionId), [sessionId])
  const [state, setState] = useState<{ sessionId: string | null; ids: string[] }>({ sessionId, ids: initial })
  const ids = state.sessionId === sessionId ? state.ids : initial
  const toggle = useCallback((id: string) => {
    if (!sessionId) return
    const next = toggleBookmark(ids, id)
    setState({ sessionId, ids: next })
    try {
      browserDraftStorage()?.setItem(PREFIX + sessionId, JSON.stringify(next))
    } catch {
      // Storage unavailable: keep bookmarks in memory for this pane.
    }
  }, [ids, sessionId])
  const idSet = useMemo(() => new Set(ids), [ids])
  return { ids, idSet, toggle }
}
