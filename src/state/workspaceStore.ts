import { create } from 'zustand'
import {
  workspacesApi,
  type FolderWorkspaceSummary,
  type ProjectGroupSummary,
  type RepoSummary,
  type WorktreeSummary
} from '../rpc'

const EXPANDED_STORAGE_KEY = 'orca.ipad.expandedProjects.v1'

function loadExpandedProjects(): Record<string, boolean> {
  // Projects open collapsed by default for a clean, uncluttered iPad sidebar.
  return {}
}

function saveExpandedProjects(map: Record<string, boolean>): void {
  try {
    window.localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // Ignore storage quota errors
  }
}

function pathBasename(p?: string | null): string {
  if (!p) return ''
  const trimmed = p.replace(/[\\/]+$/, '')
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed
}

function cleanBranchName(branch?: string | null): string {
  if (!branch) return ''
  return branch.replace(/^refs\/heads\//, '').trim()
}

function normalizeArray<T>(value: unknown, nestedKeys: string[] = []): T[] {
  if (Array.isArray(value)) {
    return value as T[]
  }
  if (typeof value === 'object' && value !== null) {
    const obj = value as Record<string, unknown>
    for (const key of nestedKeys) {
      if (Array.isArray(obj[key])) {
        return obj[key] as T[]
      }
    }
  }
  return []
}

function mapPsAgentStatus(
  ps: Record<string, unknown>
): WorktreeSummary['agentStatus'] | undefined {
  const status = typeof ps.status === 'string' ? ps.status : undefined
  if (status === 'permission') return 'question'
  if (status === 'working') return 'working'
  if (ps.unread === true) return 'unread'
  const agents = Array.isArray(ps.agents) ? (ps.agents as Array<Record<string, unknown>>) : []
  for (const a of agents) {
    if (a.state === 'permission' || a.state === 'question') return 'question'
  }
  for (const a of agents) {
    if (a.state === 'working' || a.state === 'running') return 'working'
  }
  return undefined
}

function normalizeRepo(raw: Record<string, unknown>): RepoSummary {
  const id = String(raw.id ?? '')
  const path = typeof raw.path === 'string' ? raw.path : ''
  const displayName =
    (typeof raw.displayName === 'string' && raw.displayName.trim()) ||
    (typeof raw.name === 'string' && raw.name.trim()) ||
    pathBasename(path) ||
    id
  return {
    ...raw,
    id,
    name: displayName,
    displayName,
    path,
    badgeColor: typeof raw.badgeColor === 'string' ? raw.badgeColor : undefined,
    baseRef:
      typeof raw.worktreeBaseRef === 'string'
        ? raw.worktreeBaseRef
        : typeof raw.baseRef === 'string'
          ? raw.baseRef
          : undefined,
    hidden: Boolean(raw.hidden || typeof raw.hiddenAt === 'number'),
    hiddenAt: typeof raw.hiddenAt === 'number' ? raw.hiddenAt : undefined,
    kind: raw.kind === 'folder' ? 'folder' : 'git',
    projectGroupId: typeof raw.projectGroupId === 'string' ? raw.projectGroupId : null,
    projectGroupOrder: typeof raw.projectGroupOrder === 'number' ? raw.projectGroupOrder : undefined
  }
}

function normalizeWorktree(
  raw: Record<string, unknown>,
  psById: Map<string, Record<string, unknown>>
): WorktreeSummary {
  const id = String(raw.id ?? '')
  const gitObj =
    typeof raw.git === 'object' && raw.git !== null
      ? (raw.git as Record<string, unknown>)
      : null
  const ps = psById.get(id)

  const path =
    (typeof raw.path === 'string' && raw.path) ||
    (typeof gitObj?.path === 'string' && gitObj.path) ||
    (typeof ps?.path === 'string' && ps.path) ||
    ''

  const branch = cleanBranchName(
    (typeof raw.branch === 'string' && raw.branch) ||
      (typeof gitObj?.branch === 'string' && gitObj.branch) ||
      (typeof ps?.branch === 'string' && ps.branch) ||
      ''
  )

  const displayName =
    (typeof raw.displayName === 'string' && raw.displayName.trim()) ||
    (typeof raw.name === 'string' && raw.name.trim()) ||
    (typeof ps?.displayName === 'string' && ps.displayName.trim()) ||
    branch ||
    pathBasename(path) ||
    id

  const isMain = Boolean(
    raw.isMainWorktree ?? gitObj?.isMainWorktree ?? raw.isMain ?? ps?.isMainWorktree
  )
  const isArchived = Boolean(raw.isArchived ?? raw.archived ?? ps?.isArchived)
  const isPinned = Boolean(raw.isPinned ?? ps?.isPinned)
  const isUnread = Boolean(raw.isUnread ?? ps?.unread)
  const linkedPR =
    typeof raw.linkedPR === 'number'
      ? raw.linkedPR
      : typeof ps?.linkedPR === 'object' && ps.linkedPR !== null
        ? typeof (ps.linkedPR as Record<string, unknown>).number === 'number'
          ? ((ps.linkedPR as Record<string, unknown>).number as number)
          : null
        : null
  const linkedLinearIssue =
    typeof raw.linkedLinearIssue === 'string'
      ? raw.linkedLinearIssue
      : typeof ps?.linkedLinearIssue === 'string'
        ? ps.linkedLinearIssue
        : null

  const agentStatus =
    (ps ? mapPsAgentStatus(ps) : undefined) ??
    (typeof raw.agentStatus === 'string'
      ? (raw.agentStatus as WorktreeSummary['agentStatus'])
      : isUnread
        ? 'unread'
        : undefined)

  return {
    ...raw,
    id,
    repoId: String(raw.repoId ?? ps?.repoId ?? ''),
    name: displayName,
    displayName,
    branch,
    path,
    isMain,
    isMainWorktree: isMain,
    archived: isArchived,
    isArchived,
    isPinned,
    isUnread,
    parentWorktreeId:
      typeof raw.parentWorktreeId === 'string'
        ? raw.parentWorktreeId
        : typeof ps?.parentWorktreeId === 'string'
          ? ps.parentWorktreeId
          : null,
    childWorktreeIds: Array.isArray(raw.childWorktreeIds)
      ? (raw.childWorktreeIds as string[])
      : [],
    workspaceKind: ps?.workspaceKind === 'folder-workspace' ? 'folder-workspace' : 'git',
    agentStatus,
    liveTerminalCount:
      typeof ps?.liveTerminalCount === 'number' ? ps.liveTerminalCount : undefined,
    linkedPRNumber: linkedPR,
    linkedLinearIssue,
    lastActivityAt:
      typeof raw.lastActivityAt === 'number'
        ? raw.lastActivityAt
        : typeof ps?.lastActivityAt === 'number'
          ? ps.lastActivityAt
          : undefined
  }
}

function normalizeProjectGroup(raw: Record<string, unknown>): ProjectGroupSummary | null {
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : ''
  if (!id) return null
  const name =
    (typeof raw.name === 'string' && raw.name.trim()) ||
    pathBasename(typeof raw.parentPath === 'string' ? raw.parentPath : '') ||
    id
  return {
    ...raw,
    id,
    name,
    parentPath: typeof raw.parentPath === 'string' ? raw.parentPath : null,
    parentGroupId: typeof raw.parentGroupId === 'string' ? raw.parentGroupId : null,
    color: typeof raw.color === 'string' ? raw.color : null,
    isCollapsed: raw.isCollapsed === true,
    tabOrder: typeof raw.tabOrder === 'number' ? raw.tabOrder : undefined
  }
}

export interface WorkspaceStoreState {
  repos: RepoSummary[]
  hiddenRepos: RepoSummary[]
  worktrees: WorktreeSummary[]
  projectGroups: ProjectGroupSummary[]
  projectGroupsError: string | null
  folderWorkspaces: FolderWorkspaceSummary[]
  activeWorktreeId: string | null
  activeWorktreePath: string | null
  activeRepoId: string | null
  expandedProjects: Record<string, boolean>
  collapsedProjectGroups: Record<string, boolean>
  loading: boolean
  error: string | null

  refresh: () => Promise<void>
  selectWorktree: (id: string) => void
  selectProject: (repoId: string) => void
  toggleProjectExpanded: (repoId: string) => void
  setAllProjectsExpanded: (expanded: boolean) => void
  toggleProjectGroupCollapsed: (groupId: string) => void
  createProjectGroup: (params: {
    name: string
    color?: string | null
    parentPath?: string
    initialRepoId?: string
  }) => Promise<ProjectGroupSummary | null>
  updateProjectGroup: (
    groupId: string,
    updates: { name?: string; color?: string | null; isCollapsed?: boolean }
  ) => Promise<void>
  deleteProjectGroup: (groupId: string, removeRepos?: boolean) => Promise<void>
  moveProjectToGroup: (repoId: string, groupId: string | null) => Promise<void>
  setRepoHidden: (repoId: string, hidden: boolean) => Promise<void>
  createWorktree: (
    repoId: string,
    branch?: string,
    baseBranch?: string,
    parentWorktree?: string
  ) => Promise<WorktreeSummary>
  setWorktreeMeta: (
    worktreeId: string,
    updates: {
      displayName?: string
      comment?: string
      isPinned?: boolean
      isUnread?: boolean
      acknowledgeAttention?: boolean
    }
  ) => Promise<void>
  sleepWorktree: (worktreeId: string) => Promise<void>
  archiveWorktree: (worktreeId: string) => Promise<void>
  restoreWorktree: (worktreeId: string) => Promise<void>
  removeWorktree: (id: string, force?: boolean) => Promise<void>
}

export const useWorkspaceStore = create<WorkspaceStoreState>((set, get) => ({
  repos: [],
  hiddenRepos: [],
  worktrees: [],
  projectGroups: [],
  projectGroupsError: null,
  folderWorkspaces: [],
  activeWorktreeId: null,
  activeWorktreePath: null,
  activeRepoId: null,
  expandedProjects: loadExpandedProjects(),
  collapsedProjectGroups: {},
  loading: false,
  error: null,

  refresh: async () => {
    set({ loading: true, error: null })
    try {
      const [reposRes, worktreesRes, groupsRes, foldersRes, psRes] = await Promise.allSettled([
        workspacesApi.listRepos(),
        workspacesApi.listWorktrees(),
        workspacesApi.listProjectGroups(),
        workspacesApi.listFolderWorkspaces(),
        workspacesApi.ps()
      ])

      if (reposRes.status === 'rejected' && worktreesRes.status === 'rejected') {
        throw reposRes.reason
      }

      const rawRepos =
        reposRes.status === 'fulfilled'
          ? normalizeArray<Record<string, unknown>>(reposRes.value, ['repos'])
          : []
      const rawWorktrees =
        worktreesRes.status === 'fulfilled'
          ? normalizeArray<Record<string, unknown>>(worktreesRes.value, ['worktrees'])
          : []
      const rawGroups =
        groupsRes.status === 'fulfilled'
          ? normalizeArray<Record<string, unknown>>(groupsRes.value, ['groups', 'projectGroups'])
          : []
      const projectGroups = rawGroups
        .map(normalizeProjectGroup)
        .filter((g): g is ProjectGroupSummary => g !== null)
        .sort((a, b) => {
          const oa = typeof a.tabOrder === 'number' ? a.tabOrder : Number.MAX_SAFE_INTEGER
          const ob = typeof b.tabOrder === 'number' ? b.tabOrder : Number.MAX_SAFE_INTEGER
          if (oa !== ob) return oa - ob
          return a.name.localeCompare(b.name)
        })
      const projectGroupsError =
        groupsRes.status === 'rejected'
          ? groupsRes.reason instanceof Error
            ? groupsRes.reason.message
            : String(groupsRes.reason)
          : null
      const folderWorkspaces =
        foldersRes.status === 'fulfilled'
          ? normalizeArray<FolderWorkspaceSummary>(foldersRes.value, ['folderWorkspaces', 'folders'])
          : []
      const rawPs =
        psRes.status === 'fulfilled'
          ? normalizeArray<Record<string, unknown>>(psRes.value, ['worktrees'])
          : []

      const psById = new Map<string, Record<string, unknown>>()
      for (const row of rawPs) {
        const key = String(row.worktreeId ?? row.id ?? '')
        if (key) psById.set(key, row)
      }

      const normalizedAllRepos = rawRepos.map(normalizeRepo)
      const repos = normalizedAllRepos.filter((r) => !r.hidden)
      const hiddenRepos = normalizedAllRepos.filter((r) => r.hidden)

      const worktrees = rawWorktrees.map((wt) => normalizeWorktree(wt, psById))

      // Merge any standalone folder workspaces that aren't already in worktrees
      const existingWtIds = new Set(worktrees.map((w) => w.id))
      for (const fw of folderWorkspaces) {
        if (!fw?.id || existingWtIds.has(fw.id)) continue
        const ps = psById.get(fw.id)
        worktrees.push({
          id: fw.id,
          repoId: fw.projectGroupId ? `group:${fw.projectGroupId}` : '__folders__',
          name: fw.name || pathBasename(fw.folderPath) || fw.id,
          displayName: fw.name || pathBasename(fw.folderPath) || fw.id,
          branch: '',
          path: fw.folderPath,
          isMain: true,
          isMainWorktree: true,
          archived: Boolean(fw.isArchived),
          isArchived: Boolean(fw.isArchived),
          isPinned: Boolean(fw.isPinned),
          isUnread: Boolean(fw.isUnread),
          workspaceKind: 'folder-workspace',
          agentStatus: ps ? mapPsAgentStatus(ps) : fw.isUnread ? 'unread' : undefined,
          liveTerminalCount:
            typeof ps?.liveTerminalCount === 'number' ? ps.liveTerminalCount : undefined,
          lastActivityAt: fw.lastActivityAt
        })
      }

      const currentId = get().activeWorktreeId
      const existing = currentId ? worktrees.find((w) => w.id === currentId) : undefined
      const fallback =
        existing ??
        worktrees.find((w) => !w.archived) ??
        worktrees[0] ??
        null

      set({
        repos,
        hiddenRepos,
        worktrees,
        projectGroups,
        projectGroupsError,
        folderWorkspaces,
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

  selectProject: (repoId: string) => {
    const { worktrees, expandedProjects } = get()
    const repoWorktrees = worktrees.filter((w) => w.repoId === repoId && !w.archived)
    const target =
      repoWorktrees.find((w) => w.isMain) ??
      repoWorktrees[0] ??
      worktrees.find((w) => w.repoId === repoId) ??
      null

    const nextExpanded = { ...expandedProjects, [repoId]: true }
    saveExpandedProjects(nextExpanded)

    if (target) {
      set({
        expandedProjects: nextExpanded,
        activeWorktreeId: target.id,
        activeWorktreePath: target.path,
        activeRepoId: repoId
      })
      void workspacesApi.activateWorktree(target.id).catch(() => {})
    } else {
      set({ expandedProjects: nextExpanded, activeRepoId: repoId })
    }
  },

  toggleProjectExpanded: (repoId: string) => {
    const next = {
      ...get().expandedProjects,
      [repoId]: !get().expandedProjects[repoId]
    }
    saveExpandedProjects(next)
    set({ expandedProjects: next })
  },

  setAllProjectsExpanded: (expanded: boolean) => {
    const next: Record<string, boolean> = {}
    const nextGroups: Record<string, boolean> = {}
    if (expanded) {
      for (const r of get().repos) {
        next[r.id] = true
      }
      for (const g of get().projectGroups) {
        nextGroups[g.id] = false
      }
    } else {
      for (const g of get().projectGroups) {
        nextGroups[g.id] = true
      }
    }
    saveExpandedProjects(next)
    set({ expandedProjects: next, collapsedProjectGroups: nextGroups })
  },

  toggleProjectGroupCollapsed: (groupId: string) => {
    const prev = get().collapsedProjectGroups
    const group = get().projectGroups.find((g) => g.id === groupId)
    const currentlyCollapsed =
      prev[groupId] !== undefined ? prev[groupId] : Boolean(group?.isCollapsed)
    const nextCollapsed = !currentlyCollapsed
    set({
      collapsedProjectGroups: { ...prev, [groupId]: nextCollapsed },
      projectGroups: get().projectGroups.map((g) =>
        g.id === groupId ? { ...g, isCollapsed: nextCollapsed } : g
      )
    })
    void workspacesApi.updateProjectGroup(groupId, { isCollapsed: nextCollapsed }).catch(() => {})
  },

  createProjectGroup: async (params) => {
    const res = (await workspacesApi.createProjectGroup({
      name: params.name,
      parentPath: params.parentPath,
      createdFrom: 'manual'
    })) as { group?: Record<string, unknown> } | Record<string, unknown>
    const rawGroup =
      res && typeof res === 'object' && 'group' in res && res.group
        ? (res.group as Record<string, unknown>)
        : (res as Record<string, unknown>)
    const created = rawGroup ? normalizeProjectGroup(rawGroup) : null
    if (created && params.color) {
      await workspacesApi.updateProjectGroup(created.id, { color: params.color }).catch(() => {})
    }
    if (created && params.initialRepoId) {
      await workspacesApi.moveProjectToGroup(params.initialRepoId, created.id).catch(() => {})
    }
    await get().refresh()
    return created
  },

  updateProjectGroup: async (groupId, updates) => {
    await workspacesApi.updateProjectGroup(groupId, updates)
    await get().refresh()
  },

  deleteProjectGroup: async (groupId, removeRepos = false) => {
    if (removeRepos) {
      const contained = [...get().repos, ...get().hiddenRepos].filter(
        (r) => r.projectGroupId === groupId
      )
      for (const repo of contained) {
        await workspacesApi.removeRepo(repo.id).catch(() => {})
      }
    }
    await workspacesApi.deleteProjectGroup(groupId)
    await get().refresh()
  },

  moveProjectToGroup: async (repoId, groupId) => {
    await workspacesApi.moveProjectToGroup(repoId, groupId)
    await get().refresh()
  },

  setRepoHidden: async (repoId, hidden) => {
    await workspacesApi.setRepoHidden(repoId, hidden)
    await get().refresh()
  },

  createWorktree: async (
    repoId: string,
    branch?: string,
    baseBranch?: string,
    parentWorktree?: string
  ) => {
    const created = await workspacesApi.createWorktree({
      repoId,
      branch,
      baseBranch,
      parentWorktree
    })
    await get().refresh()
    if (created?.id) {
      get().selectWorktree(created.id)
    }
    return created
  },

  setWorktreeMeta: async (worktreeId, updates) => {
    const selector = resolveWorktreeSelector({ worktreeId }) ?? worktreeId
    // Optimistic update for crisp UI response
    set({
      worktrees: get().worktrees.map((w) =>
        w.id === worktreeId
          ? {
              ...w,
              ...(updates.displayName !== undefined
                ? { displayName: updates.displayName, name: updates.displayName || w.branch || w.name }
                : {}),
              ...(updates.isPinned !== undefined ? { isPinned: updates.isPinned } : {}),
              ...(updates.isUnread !== undefined
                ? {
                    isUnread: updates.isUnread,
                    agentStatus: updates.isUnread
                      ? w.agentStatus ?? 'unread'
                      : w.agentStatus === 'unread'
                        ? undefined
                        : w.agentStatus
                  }
                : {})
            }
          : w
      )
    })
    await workspacesApi.setWorktree(selector, updates)
    await get().refresh()
  },

  sleepWorktree: async (worktreeId) => {
    const selector = resolveWorktreeSelector({ worktreeId }) ?? worktreeId
    await workspacesApi.sleepWorktree(selector)
    await get().refresh()
  },

  archiveWorktree: async (worktreeId) => {
    const selector = resolveWorktreeSelector({ worktreeId }) ?? worktreeId
    await workspacesApi.archiveWorktree(selector)
    await get().refresh()
  },

  restoreWorktree: async (worktreeId) => {
    const selector = resolveWorktreeSelector({ worktreeId }) ?? worktreeId
    await workspacesApi.restoreWorktree(selector)
    await get().refresh()
  },

  removeWorktree: async (id: string, force?: boolean) => {
    const selector = resolveWorktreeSelector({ worktreeId: id }) ?? id
    await workspacesApi.removeWorktree(selector, force)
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
    await get().refresh().catch(() => {})
  }
}))

/**
 * Formats a worktree / folder-workspace selector for `orca-new` RPCs (`terminal.createAgentSession`,
 * `agent.launch`, `agentSession.create`, `terminal.create`, etc.).
 *
 * Folder workspaces require `id:folder:<rawId>` (or `folder:<rawId>`), whereas git worktrees
 * use `id:<worktreeId>`. Falls back to `cwd` or `'__floating__'` when requested.
 */
export function resolveWorktreeSelector(opts: {
  worktreeId?: string | null
  cwd?: string | null
  fallbackToFloating?: boolean
}): string | undefined {
  const rawId = opts.worktreeId?.trim()
  if (rawId) {
    if (rawId === '__floating__' || rawId.startsWith('id:') || rawId.startsWith('folder:')) {
      return rawId
    }
    const { worktrees, folderWorkspaces } = useWorkspaceStore.getState()
    const wt = worktrees.find((w) => w.id === rawId)
    const isFolder =
      wt?.workspaceKind === 'folder-workspace' ||
      folderWorkspaces.some((fw) => fw.id === rawId)
    return isFolder ? `id:folder:${rawId}` : `id:${rawId}`
  }
  const cwd = opts.cwd?.trim()
  if (cwd) return cwd
  return opts.fallbackToFloating ? '__floating__' : undefined
}
