import { agentApi } from '@/rpc'
import {
  EMPTY_CURRENT_REQUESTS,
  applyComplete,
  createCurrentRequestsReader,
  currentRequestsAfterFrame,
  overlayCurrentRequests,
  type CurrentRequestsMarker,
  type CurrentRequestsState
} from './currentRequests'

export interface CurrentRequestsController {
  /** Folds one stream frame (`opens`: the first frame of a stream). */
  onFrame: (frame: Record<string, unknown>, opens: boolean) => void
  /** Re-puts the held pending set after the journal map was replaced by a snapshot. */
  reapply: () => void
  /** Stops in-flight reads and retry timers but keeps the held prompts (the stream closed; it may reopen). */
  suspend: () => void
  dispose: () => void
}

/**
 * Keeps the host's complete pending approval/question set in the journal map.
 * The host (with `agent-session.current-requests.v1`) leaves pending prompts out of frames and
 * publishes a marker instead; each new marker version is read in cursor pages and overlaid so the
 * prompts beyond any history page still show and stay answerable.
 */
export function createCurrentRequestsController(args: {
  sessionId: string
  map: Map<string, unknown>
  /** Called after the map changed so the projection recomputes. */
  onChange: () => void
  onError?: (error: unknown) => void
}): CurrentRequestsController {
  let state: CurrentRequestsState = EMPTY_CURRENT_REQUESTS
  let owned = new Set<string>()
  let disposed = false

  const apply = (items: readonly Record<string, unknown>[]) => {
    const res = overlayCurrentRequests(args.map, owned, items)
    owned = res.owned
    if (res.changed) args.onChange()
  }

  const reader = createCurrentRequestsReader({
    read: (req) => agentApi.currentRequests(req.sessionId, req.version, req.cursor),
    complete: (marker: CurrentRequestsMarker, items) => {
      if (disposed) return
      const next = applyComplete(state, marker, items)
      if (next === state) return
      state = next
      apply(items)
    },
    replaceMarker: (marker) => {
      if (!disposed) state = { ...state, marker }
    },
    error: (error) => args.onError?.(error)
  })

  return {
    onFrame(frame, opens) {
      if (disposed) return
      const prevItems = state.items
      state = currentRequestsAfterFrame(state, frame, opens)
      if (state.items !== prevItems && (state.items?.length ?? 0) === 0) apply([])
      reader.observe(state.marker)
    },
    reapply() {
      // A snapshot replaced the whole map: put the held pending set back.
      if (disposed || !state.items || state.items.length === 0) return
      owned = new Set()
      apply(state.items)
    },
    suspend() {
      if (!disposed) reader.invalidate()
    },
    dispose() {
      disposed = true
      reader.invalidate()
      // Overlaid prompts leave with the stream; the next stream reads them again.
      for (const id of owned) args.map.delete(id)
      if (owned.size > 0) args.onChange()
      owned = new Set()
    }
  }
}
