// Stop display policy, as the desktop shares it (agent-stop-display-status): "stopping" only while
// the session still works and a Stop is pressed here or the host reports it is still ending one.

/** An older host never publishes `stopping`; a pressed Stop that nothing settles clears after this. */
export const STOP_SETTLE_FALLBACK_MS = 15_000

export type StopDisplayStatus = 'stopping' | 'working' | 'not-working'

export function stopDisplayStatus(input: {
  working: boolean
  hostStopping?: boolean
  stopPressed?: boolean
}): StopDisplayStatus {
  if (!input.working) return 'not-working'
  return input.hostStopping === true || input.stopPressed === true ? 'stopping' : 'working'
}

/**
 * Whether a pressed Stop stays latched after this render: kept until the turn really ends, cleared
 * once the host's `stopping` flag drops (a settled no-op Stop), and never kept without a turn.
 */
export function nextStopPressed(input: {
  pressed: boolean
  working: boolean
  hostStoppingWas: boolean
  hostStopping: boolean
}): boolean {
  if (!input.pressed || !input.working) return false
  return !(input.hostStoppingWas && !input.hostStopping)
}
