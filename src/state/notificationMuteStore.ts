import { create } from 'zustand'
import { workspacesApi } from '../rpc'
import { isHostUnsupported, UPDATE_HOST_MESSAGE } from '../rpc/hostSupport'

/**
 * Per-workspace notification mute kept on the host (`ui.setWorkspaceNotificationMuted`); the same switch
 * the desktop sidebar uses, so a mute set here also silences the host's pushes for that workspace.
 */
export interface NotificationMuteState {
  muted: Record<string, true>
  /** Re-reads the host's mute map; a failure keeps the last known map. */
  refresh: () => Promise<void>
  /** Optimistic toggle; rolls back on failure. Resolves to an error message, or `null` on success. */
  setMuted: (worktreeId: string, muted: boolean) => Promise<string | null>
}

export const useNotificationMuteStore = create<NotificationMuteState>((set, get) => ({
  muted: {},
  refresh: async () => {
    try {
      set({ muted: await workspacesApi.getMutedWorkspaces() })
    } catch {
      // Older host or a dropped link: keep what we have.
    }
  },
  setMuted: async (worktreeId, muted) => {
    const before = get().muted
    const next = { ...before }
    if (muted) next[worktreeId] = true
    else delete next[worktreeId]
    set({ muted: next })
    try {
      await workspacesApi.setWorkspaceNotificationMuted(worktreeId, muted)
      return null
    } catch (err) {
      set({ muted: before })
      return isHostUnsupported(err)
        ? UPDATE_HOST_MESSAGE
        : err instanceof Error
          ? err.message
          : 'Could not change notifications'
    }
  }
}))
