import { create } from 'zustand'
import {
  workspacesApi,
  type FolderWorkspaceSummary,
  type ProjectGroupSummary,
  type RepoSummary,
  type WorktreeSummary
} from '../rpc'

const COLLAPSED_STORAGE_KEY = 'orca.ipad.collapsedProjects.v1'

function loadCollapsedProjects(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(COLLAPSED_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null ? parsed : {}
  } catch {
    return {}
  }
}

function saveCollapsedProjects(map: Record<string, boolean>): void {
  try {
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(map))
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

export interface WorkspaceStoreState {
  repos: RepoSummary[]
  worktrees: WorktreeSummary[]
  projectGroups: ProjectGroupSummary[]
  folderWorkspaces: FolderWorkspaceSummary[]
  activeWorktreeId: string | null
  activeWorktreePath: string | null
  activeRepoId: string | null
  collapsedProjects: Record<string, boolean>
  loading: boolean
  error: string | null

  refresh: () => Promise<void>
  selectWorktree: (id: string) => void
  selectProject: (repoId: string) => void
  toggleProjectCollapsed: (repoId: string) => void
  setAllProjectsCollapsed: (collapsed: boolean) => void
  createWorktree: (
    repoId: string,
    branch?: string,
    baseBranch?: string
  ) => Promise<WorktreeSummary>
  removeWorktree: (id: string) => Promise<void>
}

export const useWorkspaceStore = create<WorkspaceStoreState>((set, get) => ({
  repos: [],
  worktrees: [],
  projectGroups: [],
  folderWorkspaces: [],
  activeWorktreeId: null,
  activeWorktreePath: null,
  activeRepoId: null,
  collapsedProjects: loadCollapsedProjects(),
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
      const projectGroups =
        groupsRes.status === 'fulfilled'
          ? normalizeArray<ProjectGroupSummary>(groupsRes.value, ['groups', 'projectGroups'])
          : []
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

      const repos = rawRepos
        .map(normalizeRepo)
        .filter((r) => !r.hidden)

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
        worktrees,
        projectGroups,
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
    const { worktrees, collapsedProjects } = get()
    const repoWorktrees = worktrees.filter((w) => w.repoId === repoId && !w.archived)
    const target =
      repoWorktrees.find((w) => w.isMain) ??
      repoWorktrees[0] ??
      worktrees.find((w) => w.repoId === repoId) ??
      null

    // Ensure project is expanded when selected
    const nextCollapsed = { ...collapsedProjects, [repoId]: false }
    saveCollapsedProjects(nextCollapsed)

    if (target) {
      set({
        collapsedProjects: nextCollapsed,
        activeWorktreeId: target.id,
        activeWorktreePath: target.path,
        activeRepoId: repoId
      })
      void workspacesApi.activateWorktree(target.id).catch(() => {})
    } else {
      set({ collapsedProjects: nextCollapsed, activeRepoId: repoId })
    }
  },

  toggleProjectCollapsed: (repoId: string) => {
    const next = {
      ...get().collapsedProjects,
      [repoId]: !get().collapsedProjects[repoId]
    }
    saveCollapsedProjects(next)
    set({ collapsedProjects: next })
  },

  setAllProjectsCollapsed: (collapsed: boolean) => {
    const next: Record<string, boolean> = {}
    for (const r of get().repos) {
      next[r.id] = collapsed
    }
    saveCollapsedProjects(next)
    set({ collapsedProjects: next })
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
