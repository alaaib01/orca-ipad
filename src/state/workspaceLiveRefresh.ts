import { useEffect } from 'react'
import { workspacesApi } from '../rpc'
import { useConnectionStore } from './connectionStore'
import { useWorkspaceStore } from './workspaceStore'

/** Host client events that change what the projects sidebar lists. */
const WORKSPACE_EVENT_TYPES = new Set([
  'reposChanged',
  'worktreesChanged',
  'worktreeRowsChanged',
  'workspaceMetadataSet',
  'workspaceViewChanged',
  'worktreeTerminalSleepState'
])

export const WORKSPACE_REFRESH_DEBOUNCE_MS = 300
/** Used only while the host's event stream is unavailable (older host or a dropped stream). */
export const WORKSPACE_FALLBACK_POLL_MS = 20_000

export function shouldRefreshWorkspaces(event: unknown): boolean {
  if (!event || typeof event !== 'object') return false
  const type = (event as { type?: unknown }).type
  return typeof type === 'string' && WORKSPACE_EVENT_TYPES.has(type)
}

/**
 * Coalesces refresh requests: a burst becomes one `refresh()`, and a request that arrives
 * while one runs schedules exactly one more after it, so the last host change is never missed.
 */
export function createRefreshScheduler(
  refresh: () => Promise<void>,
  debounceMs = WORKSPACE_REFRESH_DEBOUNCE_MS
): { request: () => void; dispose: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null
  let running = false
  let rerun = false
  let disposed = false

  const run = async () => {
    timer = null
    if (disposed) return
    if (running) {
      rerun = true
      return
    }
    running = true
    try {
      await refresh()
    } catch {
      // The store records its own error; a background refresh must not throw.
    } finally {
      running = false
      if (rerun && !disposed) {
        rerun = false
        request()
      }
    }
  }

  const request = () => {
    if (disposed) return
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => void run(), debounceMs)
  }

  return {
    request,
    dispose: () => {
      disposed = true
      if (timer !== null) clearTimeout(timer)
      timer = null
    }
  }
}

/**
 * Keeps the projects sidebar current without the manual Refresh button: listens to the host's
 * `runtime.clientEvents.subscribe` stream, refetches when the window regains focus, and polls
 * only while that stream is unavailable.
 */
export function useWorkspaceLiveRefresh(): void {
  const connStatus = useConnectionStore((s) => s.status)

  useEffect(() => {
    if (connStatus !== 'connected') return
    const scheduler = createRefreshScheduler(() => useWorkspaceStore.getState().refresh())
    let pollTimer: ReturnType<typeof setInterval> | null = null
    let cancelled = false

    const startFallbackPoll = () => {
      if (cancelled || pollTimer !== null) return
      pollTimer = setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
          scheduler.request()
        }
      }, WORKSPACE_FALLBACK_POLL_MS)
    }
    const stopFallbackPoll = () => {
      if (pollTimer !== null) clearInterval(pollTimer)
      pollTimer = null
    }

    const sub = workspacesApi.subscribeClientEvents({
      onData: (event) => {
        if (cancelled) return
        if (event?.type === 'ready') {
          stopFallbackPoll()
          // Changes made between the last listing and the stream's start would otherwise be missed.
          scheduler.request()
          return
        }
        if (event?.type === 'end') {
          startFallbackPoll()
          return
        }
        if (shouldRefreshWorkspaces(event)) scheduler.request()
      },
      onError: () => startFallbackPoll(),
      onClose: () => startFallbackPoll()
    })

    const onFocus = () => scheduler.request()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') scheduler.request()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      cancelled = true
      sub.unsubscribe()
      stopFallbackPoll()
      scheduler.dispose()
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [connStatus])
}
