import { create } from 'zustand'
import { workspacesApi, type RepoSummary, type WorktreeSummary } from '../rpc'

export interface WorkspaceStoreState {
  repos: RepoSummary[]
  worktrees: WorktreeSummary[]
  activeWorktreeId: string | null
  activeWorktreePath: string | null
  activeRepoId: string | null
  loading: boolean
  error: string | null

  refresh: () => Promise<void>
  selectWorktree: (id: string) => void
  createWorktree: (
    repoId: string,
    branch?: string,
    baseBranch?: string
  ) => Promise<WorktreeSummary>
  removeWorktree: (id: string) => Promise<void>
}

function normalizeArray<T>(value: unknown, nestedKey?: string): T[] {
  if (Array.isArray(value)) {
    return value as T[]
  }
  if (
    nestedKey &&
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as Record<string, unknown>)[nestedKey])
  ) {
    return (value as Record<string, unknown>)[nestedKey] as T[]
  }
  return []
}

export const useWorkspaceStore = create<WorkspaceStoreState>((set, get) => ({
  repos: [],
  worktrees: [],
  activeWorktreeId: null,
  activeWorktreePath: null,
  activeRepoId: null,
  loading: false,
  error: null,

  refresh: async () => {
    set({ loading: true, error: null })
    try {
      const [reposRaw, worktreesRaw] = await Promise.all([
        workspacesApi.listRepos(),
        workspacesApi.listWorktrees()
      ])
      const repos = normalizeArray<RepoSummary>(reposRaw, 'repos')
      const worktrees = normalizeArray<WorktreeSummary>(worktreesRaw, 'worktrees')

      const currentId = get().activeWorktreeId
      const existing = currentId ? worktrees.find((w) => w.id === currentId) : undefined
      const fallback = existing ?? worktrees[0] ?? null

      set({
        repos,
        worktrees,
        activeWorktreeId: fallback?.id ?? null,
        activeWorktreePath: fallback?.path ?? null,
        activeRepoId: fallback?.repoId ?? repos[0]?.id ?? null,
        loading: false,
        error: null
      })
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : String(err)
      })
    }
  },

  selectWorktree: (id: string) => {
    const found = get().worktrees.find((w) => w.id === id)
    if (!found) return
    set({
      activeWorktreeId: found.id,
      activeWorktreePath: found.path,
      activeRepoId: found.repoId ?? null
    })
    void workspacesApi.activateWorktree(found.id).catch(() => {
      // Best-effort remote activation
    })
  },

  createWorktree: async (repoId: string, branch?: string, baseBranch?: string) => {
    const created = await workspacesApi.createWorktree({ repoId, branch, baseBranch })
    await get().refresh()
    if (created?.id) {
      get().selectWorktree(created.id)
    }
    return created
  },

  removeWorktree: async (id: string) => {
    await workspacesApi.removeWorktree(id)
    const remaining = get().worktrees.filter((w) => w.id !== id)
    const wasActive = get().activeWorktreeId === id
    const nextActive = wasActive ? (remaining[0] ?? null) : null
    set({
      worktrees: remaining,
      ...(wasActive
        ? {
            activeWorktreeId: nextActive?.id ?? null,
            activeWorktreePath: nextActive?.path ?? null,
            activeRepoId: nextActive?.repoId ?? get().repos[0]?.id ?? null
          }
        : {})
    })
  }
}))
