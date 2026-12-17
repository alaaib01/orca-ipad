import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  Bot,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  Folder,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitFork,
  Layers,
  MessageSquare,
  Moon,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  resolveWorktreeSelector,
  useNotificationMuteStore,
  useUiStore,
  useWorkbenchStore,
  useWorkspaceStore,
} from '@/state';
import { gitApi, workspacesApi, type ProjectGroupSummary, type WorktreeSummary } from '@/rpc';
import { syncProjectScopes } from '@/pages/core/agent-setup/syncScopes';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  IconButton,
  LoadingState,
  Modal,
  SegmentedControl,
  StatusDot,
  cn,
} from '@/components/ui';
import { DynamicIcon } from '@/components/IconPicker';
import {
  CORE_NAV_ITEMS,
  FORK_NAV_GROUPS,
  isForkFeatureEnabled,
} from './navigation';
import type { ViewportTier } from './useViewportTier';
import { WorktreeSessionsList } from './WorktreeSessionsList';
import {
  isWorktreeExpanded,
  readWorktreeExpansion,
  writeWorktreeExpansion,
  type WorktreeExpansion,
} from './worktreeExpansion';
import type { SyncedHostTabInput } from '@/state';
import {
  SidebarAddProjectModal,
  SidebarEditWorktreeModal,
  SidebarGroupModal,
} from './SidebarModals';

export interface ContextSidebarProps {
  tier: ViewportTier;
  onNavigate?: () => void;
}

type SidebarFilterMode = 'all' | 'active' | 'pinned' | 'unread';
type SidebarSortMode = 'smart' | 'recent' | 'name';

interface ProjectNode {
  id: string;
  name: string;
  path?: string;
  kind: 'git' | 'folder';
  badgeColor?: string;
  repoIcon?: unknown;
  projectGroupId?: string | null;
  projectGroupName?: string | null;
  activeItems: WorktreeSummary[];
  archivedItems: WorktreeSummary[];
  canCreateWorktree: boolean;
}

function agentRank(wt: WorktreeSummary): number {
  if (wt.agentStatus === 'question') return 0;
  if (wt.agentStatus === 'working') return 1;
  if (wt.agentStatus === 'unread' || wt.isUnread) return 2;
  return 3;
}

function sortWorktrees(items: WorktreeSummary[], sortMode: SidebarSortMode): WorktreeSummary[] {
  return [...items].sort((a, b) => {
    if (Boolean(a.isPinned) !== Boolean(b.isPinned)) return a.isPinned ? -1 : 1;
    if (sortMode === 'smart') {
      const ra = agentRank(a);
      const rb = agentRank(b);
      if (ra !== rb) return ra - rb;
    }
    if (sortMode === 'name') {
      const labelA = (a.branch || a.displayName || a.name || a.id).toLowerCase();
      const labelB = (b.branch || b.displayName || b.name || b.id).toLowerCase();
      return labelA.localeCompare(labelB);
    }
    if (Boolean(a.isMain) !== Boolean(b.isMain)) return a.isMain ? -1 : 1;
    const actA = a.lastActivityAt ?? 0;
    const actB = b.lastActivityAt ?? 0;
    if (actA !== actB) return actB - actA;
    const labelA = (a.branch || a.displayName || a.name || a.id).toLowerCase();
    const labelB = (b.branch || b.displayName || b.name || b.id).toLowerCase();
    return labelA.localeCompare(labelB);
  });
}

function orderWithChildren(
  items: WorktreeSummary[],
  sortMode: SidebarSortMode
): Array<{ wt: WorktreeSummary; depth: number }> {
  const sorted = sortWorktrees(items, sortMode);
  const byId = new Set(sorted.map((w) => w.id));
  const childrenByParent = new Map<string, WorktreeSummary[]>();
  const roots: WorktreeSummary[] = [];

  for (const wt of sorted) {
    if (wt.parentWorktreeId && byId.has(wt.parentWorktreeId) && wt.parentWorktreeId !== wt.id) {
      const list = childrenByParent.get(wt.parentWorktreeId) ?? [];
      list.push(wt);
      childrenByParent.set(wt.parentWorktreeId, list);
    } else {
      roots.push(wt);
    }
  }

  const out: Array<{ wt: WorktreeSummary; depth: number }> = [];
  const visited = new Set<string>();
  const visit = (wt: WorktreeSummary, depth: number) => {
    if (visited.has(wt.id)) return;
    visited.add(wt.id);
    out.push({ wt, depth });
    const kids = childrenByParent.get(wt.id);
    if (kids) {
      for (const kid of kids) visit(kid, Math.min(depth + 1, 2));
    }
  };
  for (const r of roots) visit(r, 0);
  for (const wt of sorted) {
    if (!visited.has(wt.id)) out.push({ wt, depth: 0 });
  }
  return out;
}

function rollupAgentDot(
  items: WorktreeSummary[]
): 'working' | 'question' | 'unread' | null {
  if (items.some((w) => w.agentStatus === 'question')) return 'question';
  if (items.some((w) => w.agentStatus === 'working')) return 'working';
  if (items.some((w) => w.agentStatus === 'unread' || w.isUnread)) return 'unread';
  return null;
}

/**
 * Row popover that opens below its row and flips above it when it would run past the scroll
 * container's bottom edge (which would otherwise grow a scrollbar), as long as there is room above.
 */
function FlipMenu({ className, children }: { className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    let bottomLimit = window.innerHeight;
    let topLimit = 0;
    for (let p = el.parentElement; p; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if (oy === 'auto' || oy === 'scroll' || oy === 'hidden') {
        const pr = p.getBoundingClientRect();
        bottomLimit = Math.min(bottomLimit, pr.bottom);
        topLimit = Math.max(topLimit, pr.top);
        break;
      }
    }
    const rowTop = el.parentElement?.getBoundingClientRect().top ?? rect.top;
    const fitsAbove = rowTop - 4 - rect.height >= topLimit;
    setUp(rect.bottom > bottomLimit && fitsAbove);
  }, []);
  return (
    <div
      ref={ref}
      className={cn(
        'absolute right-1 rounded-[12px] orca-popover p-1.5 z-50 animate-orca-in space-y-0.5 text-xs',
        up ? 'bottom-full mb-1' : 'top-full mt-1',
        className
      )}
    >
      {children}
    </div>
  );
}

type OpenMenuState =
  | { kind: 'add' }
  | { kind: 'options' }
  | { kind: 'group'; groupId: string }
  | { kind: 'project'; repoId: string }
  | { kind: 'worktree'; worktreeId: string }
  | null;

export function ContextSidebar({ tier, onNavigate }: ContextSidebarProps) {
  const activeView = useUiStore((s) => s.activeView);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const forkGroupsOpen = useUiStore((s) => s.forkGroupsOpen);
  const toggleForkGroup = useUiStore((s) => s.toggleForkGroup);
  const featureFlags = useUiStore((s) => s.featureFlags);
  const defaultAgent = useUiStore((s) => s.defaultAgent);
  const groupIcons = useUiStore((s) => s.groupIcons);
  const setGroupIcon = useUiStore((s) => s.setGroupIcon);

  const hostSessionCountsByWorktree = useWorkbenchStore((s) => s.hostSessionCountsByWorktree);
  const openTab = useWorkbenchStore((s) => s.openTab);

  const repos = useWorkspaceStore((s) => s.repos);
  const hiddenRepos = useWorkspaceStore((s) => s.hiddenRepos);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const projectGroups = useWorkspaceStore((s) => s.projectGroups);
  const projectGroupsError = useWorkspaceStore((s) => s.projectGroupsError);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeRepoId = useWorkspaceStore((s) => s.activeRepoId);
  const expandedProjects = useWorkspaceStore((s) => s.expandedProjects);
  const collapsedProjectGroups = useWorkspaceStore((s) => s.collapsedProjectGroups);
  const loading = useWorkspaceStore((s) => s.loading);
  const error = useWorkspaceStore((s) => s.error);
  const refresh = useWorkspaceStore((s) => s.refresh);
  const selectWorktree = useWorkspaceStore((s) => s.selectWorktree);
  const toggleProjectExpanded = useWorkspaceStore((s) => s.toggleProjectExpanded);
  const setAllProjectsExpanded = useWorkspaceStore((s) => s.setAllProjectsExpanded);
  const toggleProjectGroupCollapsed = useWorkspaceStore((s) => s.toggleProjectGroupCollapsed);
  const createProjectGroup = useWorkspaceStore((s) => s.createProjectGroup);
  const updateProjectGroup = useWorkspaceStore((s) => s.updateProjectGroup);
  const deleteProjectGroup = useWorkspaceStore((s) => s.deleteProjectGroup);
  const moveProjectToGroup = useWorkspaceStore((s) => s.moveProjectToGroup);
  const setRepoHidden = useWorkspaceStore((s) => s.setRepoHidden);
  const createWorktree = useWorkspaceStore((s) => s.createWorktree);
  const setWorktreeMeta = useWorkspaceStore((s) => s.setWorktreeMeta);
  const sleepWorktree = useWorkspaceStore((s) => s.sleepWorktree);
  const archiveWorktree = useWorkspaceStore((s) => s.archiveWorktree);
  const restoreWorktree = useWorkspaceStore((s) => s.restoreWorktree);
  const removeWorktree = useWorkspaceStore((s) => s.removeWorktree);

  // Local sidebar view & filter state
  const [projectFilter, setProjectFilter] = useState('');
  const [filterMode, setFilterMode] = useState<SidebarFilterMode>('all');
  const [sortMode, setSortMode] = useState<SidebarSortMode>('smart');
  const [compactCards, setCompactCards] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(true);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const [showArchivedByProject, setShowArchivedByProject] = useState<Record<string, boolean>>({});
  const [expandedWorktrees, setExpandedWorktrees] = useState<WorktreeExpansion>(readWorktreeExpansion);
  const [openMenu, setOpenMenu] = useState<OpenMenuState>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedRepoId, setSelectedRepoId] = useState<string>('');
  const [childParentWorktreeId, setChildParentWorktreeId] = useState<string | null>(null);
  const [branchName, setBranchName] = useState('');
  const [baseBranch, setBaseBranch] = useState('');
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);

  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<ProjectGroupSummary | null>(null);
  const [groupInitialRepoId, setGroupInitialRepoId] = useState<string | null>(null);

  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [addProjectMode, setAddProjectMode] = useState<'existing' | 'clone'>('existing');

  const [editingWorktree, setEditingWorktree] = useState<WorktreeSummary | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<
    | { kind: 'worktree'; id: string; label: string }
    | { kind: 'repo'; id: string; label: string }
    | { kind: 'group'; id: string; label: string; memberCount: number }
    | null
  >(null);
  const [deleteGroupRemoveRepos, setDeleteGroupRemoveRepos] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const sidebarRef = useRef<HTMLElement | null>(null);

  const flashToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 2200);
  };

  // Host-side per-workspace notification mute: re-read whenever a worktree menu opens so the label is current.
  const mutedWorkspaces = useNotificationMuteStore((s) => s.muted);
  const refreshMuted = useNotificationMuteStore((s) => s.refresh);
  const setWorkspaceMuted = useNotificationMuteStore((s) => s.setMuted);
  const worktreeMenuOpen = openMenu?.kind === 'worktree';
  useEffect(() => {
    if (worktreeMenuOpen) void refreshMuted();
  }, [worktreeMenuOpen, refreshMuted]);

  // Dismiss any open popover menu on outside click or Escape
  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-sidebar-menu-root="true"]')) return;
      setOpenMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  // Build project nodes from repos + folder workspaces
  const projectNodes = useMemo<ProjectNode[]>(() => {
    const groupNameById = new Map(projectGroups.map((g) => [g.id, g.name]));
    const map = new Map<string, ProjectNode>();

    for (const repo of repos) {
      map.set(repo.id, {
        id: repo.id,
        name: repo.displayName || repo.name || repo.id,
        path: repo.path,
        kind: repo.kind === 'folder' ? 'folder' : 'git',
        badgeColor: repo.badgeColor,
        repoIcon: (repo as Record<string, unknown>).repoIcon ?? undefined,
        projectGroupId: repo.projectGroupId ?? null,
        projectGroupName: repo.projectGroupId
          ? (groupNameById.get(repo.projectGroupId) ?? null)
          : null,
        activeItems: [],
        archivedItems: [],
        canCreateWorktree: repo.kind !== 'folder',
      });
    }

    for (const wt of worktrees) {
      const key = wt.repoId || '__other__';
      let node = map.get(key);
      if (!node) {
        const isGroupFolder = key.startsWith('group:');
        const groupId = isGroupFolder ? key.slice('group:'.length) : null;
        node = {
          id: key,
          name: isGroupFolder
            ? (groupNameById.get(groupId ?? '') ?? 'Folder Workspaces')
            : key === '__folders__'
              ? 'Folder Workspaces'
              : 'Other Workspaces',
          kind: wt.workspaceKind === 'folder-workspace' ? 'folder' : 'git',
          projectGroupId: groupId,
          projectGroupName: groupId ? (groupNameById.get(groupId) ?? null) : null,
          activeItems: [],
          archivedItems: [],
          canCreateWorktree: false,
        };
        map.set(key, node);
      }
      if (wt.archived || wt.isArchived) {
        node.archivedItems.push(wt);
      } else {
        node.activeItems.push(wt);
      }
    }

    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [repos, worktrees, projectGroups]);

  // Live active agent summary across all worktrees
  const liveAgentStats = useMemo(() => {
    let waiting = 0;
    let working = 0;
    let unread = 0;
    for (const wt of worktrees) {
      if (wt.archived || wt.isArchived) continue;
      if (wt.agentStatus === 'question') waiting += 1;
      else if (wt.agentStatus === 'working') working += 1;
      else if (wt.agentStatus === 'unread' || wt.isUnread) unread += 1;
    }
    return { waiting, working, unread };
  }, [worktrees]);

  // Pinned worktrees across all projects
  const pinnedWorktrees = useMemo(() => {
    const q = projectFilter.trim().toLowerCase();
    return sortWorktrees(
      worktrees.filter((w) => {
        if (w.archived || w.isArchived || !w.isPinned) return false;
        if (!q) return true;
        return `${w.branch ?? ''} ${w.displayName ?? ''} ${w.name ?? ''} ${w.path ?? ''}`
          .toLowerCase()
          .includes(q);
      }),
      sortMode
    );
  }, [worktrees, projectFilter, sortMode]);

  // Apply search + status filter to projects
  const filteredProjects = useMemo(() => {
    const q = projectFilter.trim().toLowerCase();
    const matchesStatusFilter = (w: WorktreeSummary) => {
      if (filterMode === 'all') return true;
      if (filterMode === 'active') return w.agentStatus === 'question' || w.agentStatus === 'working';
      if (filterMode === 'pinned') return Boolean(w.isPinned);
      if (filterMode === 'unread') return Boolean(w.isUnread || w.agentStatus === 'unread');
      return true;
    };

    return projectNodes
      .map((project) => {
        const projectNameMatches =
          !q ||
          project.name.toLowerCase().includes(q) ||
          (project.projectGroupName?.toLowerCase().includes(q) ?? false);

        const activeItems = project.activeItems.filter((w) => {
          if (!matchesStatusFilter(w)) return false;
          if (!q || projectNameMatches) return true;
          return (
            (w.branch ?? '').toLowerCase().includes(q) ||
            (w.displayName ?? w.name ?? '').toLowerCase().includes(q)
          );
        });
        const archivedItems = project.archivedItems.filter((w) => {
          if (!matchesStatusFilter(w)) return false;
          if (!q || projectNameMatches) return true;
          return (
            (w.branch ?? '').toLowerCase().includes(q) ||
            (w.displayName ?? w.name ?? '').toLowerCase().includes(q)
          );
        });

        if (filterMode !== 'all' && activeItems.length === 0 && archivedItems.length === 0) {
          return null;
        }
        if (q && !projectNameMatches && activeItems.length === 0 && archivedItems.length === 0) {
          return null;
        }
        return { ...project, activeItems, archivedItems };
      })
      .filter((p): p is ProjectNode => p !== null);
  }, [projectNodes, projectFilter, filterMode]);

  // Organize projects into ALL Project Groups (including empty groups!) + Ungrouped
  const { groupedSections, ungroupedProjects } = useMemo(() => {
    const q = projectFilter.trim().toLowerCase();
    const byGroup = new Map<string, ProjectNode[]>();
    const ungrouped: ProjectNode[] = [];
    const validGroupIds = new Set(projectGroups.map((g) => g.id));

    for (const proj of filteredProjects) {
      if (proj.projectGroupId && validGroupIds.has(proj.projectGroupId)) {
        const arr = byGroup.get(proj.projectGroupId) ?? [];
        arr.push(proj);
        byGroup.set(proj.projectGroupId, arr);
      } else {
        ungrouped.push(proj);
      }
    }

    const sections = projectGroups
      .map((group) => ({
        group,
        projects: byGroup.get(group.id) ?? [],
      }))
      .filter(({ group, projects }) => {
        // Show all groups (even empty ones!) unless actively filtering by search/status
        if (filterMode !== 'all') return projects.length > 0;
        if (q) return projects.length > 0 || group.name.toLowerCase().includes(q);
        return true;
      });

    return { groupedSections: sections, ungroupedProjects: ungrouped };
  }, [projectGroups, filteredProjects, projectFilter, filterMode]);

  const anyProjectExpanded = useMemo(
    () => repos.some((r) => Boolean(expandedProjects[r.id])),
    [repos, expandedProjects]
  );

  const visibleForkGroups = useMemo(
    () =>
      FORK_NAV_GROUPS.map((g) => ({
        ...g,
        items: g.items.filter((it) =>
          isForkFeatureEnabled(featureFlags as unknown as Record<string, boolean>, it.flagKey)
        ),
      })).filter((g) => g.items.length > 0),
    [featureFlags]
  );
  const totalForkPages = visibleForkGroups.reduce((acc, g) => acc + g.items.length, 0);

  const openCreateWorktreeModal = (repoId?: string, parentWtId?: string | null) => {
    setSelectedRepoId(repoId || activeRepoId || repos[0]?.id || '');
    setChildParentWorktreeId(parentWtId ?? null);
    setBranchName('');
    setBaseBranch('');
    setCreateErr(null);
    setCreateOpen(true);
  };

  const handleCreateWorktree = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRepoId) return;
    setCreating(true);
    setCreateErr(null);
    try {
      await createWorktree(
        selectedRepoId,
        branchName.trim() || undefined,
        baseBranch.trim() || undefined,
        childParentWorktreeId ? `id:${childParentWorktreeId}` : undefined
      );
      setCreateOpen(false);
      setActiveView('workbench');
      nativeBridge.haptic('success');
      onNavigate?.();
    } catch (err) {
      setCreateErr(err instanceof Error ? err.message : 'Failed to create worktree');
    } finally {
      setCreating(false);
    }
  };

  const handleQuickLaunchInWorktree = (wt: WorktreeSummary, kind: 'agent-session' | 'terminal') => {
    nativeBridge.haptic('medium');
    selectWorktree(wt.id);
    openTab(
      kind === 'agent-session'
        ? {
            kind: 'agent-session',
            title: `${defaultAgent || 'claude'} · ${wt.branch || wt.name}`,
            agentId: defaultAgent || 'claude',
            worktreeId: wt.id,
            cwd: wt.path,
          }
        : {
            kind: 'terminal',
            title: wt.branch || wt.name || 'Terminal',
            worktreeId: wt.id,
            cwd: wt.path,
          }
    );
    setActiveView('workbench');
    setOpenMenu(null);
    onNavigate?.();
  };

  // Quick navigate from an expanded worktree row to one of its live sessions
  const handleOpenWorktreeSession = (wt: WorktreeSummary, tab: SyncedHostTabInput) => {
    nativeBridge.haptic('light');
    selectWorktree(wt.id);
    openTab({
      kind: tab.kind,
      title: tab.title,
      worktreeId: wt.id,
      cwd: tab.cwd ?? wt.path,
      hostTabId: tab.hostTabId,
      hostLeafId: tab.hostLeafId,
      terminalId: tab.terminalId,
      sessionId: tab.sessionId,
      agentId: tab.agentId,
    });
    setActiveView('workbench');
    onNavigate?.();
  };

  const handleCopyText = async (text: string, label: string) => {
    if (!text) return;
    await nativeBridge.copyText(text);
    nativeBridge.haptic('success');
    flashToast(`Copied ${label}`);
    setOpenMenu(null);
  };

  const handleScrollToActive = () => {
    if (!activeWorktreeId) return;
    const wt = worktrees.find((w) => w.id === activeWorktreeId);
    if (wt?.repoId && !expandedProjects[wt.repoId]) {
      toggleProjectExpanded(wt.repoId);
    }
    window.setTimeout(() => {
      const el = sidebarRef.current?.querySelector(
        `[data-worktree-id="${CSS.escape(activeWorktreeId)}"]`
      );
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 50);
  };

  const handleScanGroupNested = async (group: ProjectGroupSummary) => {
    if (!group.parentPath) return;
    setOpenMenu(null);
    try {
      const scan = await workspacesApi.scanNestedProjectGroup(group.parentPath);
      const paths = (scan?.repos ?? []).map((r) => r.path);
      if (paths.length === 0) {
        flashToast('No nested git repos found');
        return;
      }
      await workspacesApi.importNestedProjectGroup({
        parentPath: group.parentPath,
        groupName: group.name,
        projectPaths: paths,
        mode: 'group',
      });
      await refresh();
      flashToast(`Synced ${paths.length} nested repo${paths.length === 1 ? '' : 's'}`);
    } catch (err) {
      flashToast(err instanceof Error ? err.message : 'Nested scan failed');
    }
  };

  const [wtDeleteStatus, setWtDeleteStatus] = useState<{
    loading: boolean;
    status: Awaited<ReturnType<typeof gitApi.status>> | null;
    error: string | null;
  }>({ loading: false, status: null, error: null });

  useEffect(() => {
    if (!confirmDelete || confirmDelete.kind !== 'worktree') {
      setWtDeleteStatus({ loading: false, status: null, error: null });
      return;
    }
    let cancelled = false;
    setWtDeleteStatus({ loading: true, status: null, error: null });
    const selector = resolveWorktreeSelector({ worktreeId: confirmDelete.id }) ?? confirmDelete.id;
    gitApi
      .status(selector)
      .then((status) => {
        if (!cancelled) setWtDeleteStatus({ loading: false, status, error: null });
      })
      .catch((err) => {
        if (!cancelled) {
          setWtDeleteStatus({
            loading: false,
            status: null,
            error: err instanceof Error ? err.message : 'Unable to check git status',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [confirmDelete]);

  const wtHasDirtyOrUnmerged = Boolean(
    confirmDelete?.kind === 'worktree' &&
      wtDeleteStatus.status &&
      (wtDeleteStatus.status.entries.length > 0 || wtDeleteStatus.status.ahead > 0)
  );

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    setDeleteBusy(true);
    try {
      if (confirmDelete.kind === 'worktree') {
        await removeWorktree(confirmDelete.id, true);
        flashToast(`Deleted worktree "${confirmDelete.label}"`);
      } else if (confirmDelete.kind === 'repo') {
        await workspacesApi.removeRepo(confirmDelete.id);
        await refresh();
        flashToast(`Removed project "${confirmDelete.label}"`);
      } else if (confirmDelete.kind === 'group') {
        await deleteProjectGroup(confirmDelete.id, deleteGroupRemoveRepos);
        flashToast(`Deleted group "${confirmDelete.label}"`);
      }
      setConfirmDelete(null);
      setDeleteGroupRemoveRepos(false);
    } catch (err) {
      flashToast(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleteBusy(false);
    }
  };

  const renderWorktreeRow = (
    wt: WorktreeSummary,
    depth: number,
    isArchivedRow = false,
    keyPrefix = ''
  ) => {
    const isSelected = activeWorktreeId === wt.id;
    const isMenuOpen = openMenu?.kind === 'worktree' && openMenu.worktreeId === wt.id;
    const primaryLabel =
      wt.workspaceKind === 'folder-workspace'
        ? wt.displayName || wt.name || wt.id
        : wt.branch || wt.displayName || wt.name || wt.id;
    const secondaryName =
      wt.workspaceKind !== 'folder-workspace' &&
      wt.displayName &&
      wt.displayName !== wt.branch
        ? wt.displayName
        : null;
    const dotKind =
      wt.agentStatus === 'question'
        ? 'question'
        : wt.agentStatus === 'working'
          ? 'working'
          : wt.agentStatus === 'unread' || wt.isUnread
            ? 'unread'
            : null;
    const sessionCount = hostSessionCountsByWorktree[wt.id] ?? wt.liveTerminalCount ?? 0;
    const canDelete = !wt.isMain && !wt.isMainWorktree;
    const isExpanded = isWorktreeExpanded(expandedWorktrees, wt.id, sessionCount);

    return (
      <div key={`${keyPrefix}${wt.id}`}>
      <div
        data-worktree-id={wt.id}
        data-sidebar-menu-root="true"
        onContextMenu={(e) => {
          e.preventDefault();
          setOpenMenu({ kind: 'worktree', worktreeId: wt.id });
        }}
        className={cn(
          'group/wt relative flex items-center gap-1 rounded-[9px] transition-all',
          isSelected
            ? 'bg-card text-foreground border border-border/90 [box-shadow:var(--shadow-card),var(--highlight-rim)] font-medium'
            : 'text-foreground/82 border border-transparent hover-surface',
          isArchivedRow && 'opacity-70'
        )}
        style={{
          paddingLeft: `${10 + depth * 12}px`,
          paddingRight: '4px',
        }}
      >
        {isSelected && (
          <span className="absolute left-0.5 top-1.5 bottom-1.5 w-[2.5px] rounded-full bg-foreground" />
        )}

        <button
          type="button"
          aria-expanded={isExpanded}
          aria-label={`${isExpanded ? 'Hide' : 'Show'} sessions in ${primaryLabel}`}
          onClick={(e) => {
            e.stopPropagation();
            nativeBridge.haptic('selection');
            const next = { ...expandedWorktrees, [wt.id]: !isExpanded };
            setExpandedWorktrees(next);
            writeWorktreeExpansion(next);
          }}
          className="w-6 h-7 -ml-1.5 flex items-center justify-center rounded-[5px] text-foreground/70 hover-text-fg hover-surface cursor-pointer shrink-0"
        >
          {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          onClick={() => {
            nativeBridge.haptic('selection');
            selectWorktree(wt.id);
            setActiveView('workbench');
            onNavigate?.();
          }}
          className={cn(
            'flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer',
            compactCards ? 'py-1 min-h-[28px]' : 'py-1.5 min-h-[34px]'
          )}
        >
          {wt.workspaceKind === 'folder-workspace' ? (
            <Folder
              className={cn(
                'w-3.5 h-3.5 shrink-0',
                isSelected ? 'text-foreground' : 'text-muted-foreground'
              )}
            />
          ) : (
            <GitBranch
              className={cn(
                'w-3.5 h-3.5 shrink-0',
                isSelected ? 'text-foreground' : 'text-muted-foreground'
              )}
            />
          )}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[12px] font-mono truncate leading-tight">
                {primaryLabel}
              </span>
              {wt.isMain && (
                <span className="text-[9px] font-medium uppercase tracking-wide px-1 py-px rounded bg-surface border border-border/80 text-muted-foreground shrink-0">
                  main
                </span>
              )}
              {wt.isPinned && <Pin className="w-2.5 h-2.5 text-ai-action shrink-0" />}
            </div>
            {!compactCards && (secondaryName || wt.linkedPRNumber || wt.linkedLinearIssue) && (
              <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground truncate mt-0.5">
                {secondaryName && <span className="truncate">{secondaryName}</span>}
                {wt.linkedPRNumber && (
                  <span className="font-mono text-[9.5px] text-ai-action shrink-0">
                    PR #{wt.linkedPRNumber}
                  </span>
                )}
                {wt.linkedLinearIssue && (
                  <span className="font-mono text-[9.5px] text-muted-foreground shrink-0">
                    {wt.linkedLinearIssue}
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {sessionCount > 0 && (
              <span
                className="inline-flex items-center gap-0.5 px-1.5 py-px rounded-full bg-surface border border-border/80 text-[9.5px] font-mono text-muted-foreground orca-tabular"
                title={`${sessionCount} live host session${sessionCount === 1 ? '' : 's'}`}
              >
                <Terminal className="w-2.5 h-2.5" />
                {sessionCount}
              </span>
            )}
            {dotKind && <StatusDot kind={dotKind} pulse={dotKind === 'working'} size="xs" />}
          </div>
        </button>

        {/* Worktree ⋯ Context Actions */}
        <button
          type="button"
          aria-label={`Actions for ${primaryLabel}`}
          onClick={(e) => {
            e.stopPropagation();
            nativeBridge.haptic('light');
            setOpenMenu(isMenuOpen ? null : { kind: 'worktree', worktreeId: wt.id });
          }}
          className={cn(
            'w-6 h-6 rounded-[6px] flex items-center justify-center text-muted-foreground hover-text-fg hover-surface cursor-pointer shrink-0 transition-opacity',
            isMenuOpen ? 'opacity-100 bg-surface text-foreground' : 'opacity-65 sm:opacity-0 sm:group-hover/wt:opacity-100'
          )}
        >
          <MoreHorizontal className="w-3.5 h-3.5" />
        </button>

        {isMenuOpen && (
          <FlipMenu className="w-52">
            <button
              type="button"
              onClick={() => handleQuickLaunchInWorktree(wt, 'agent-session')}
              className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5 text-ai-action" />
              <span>New Agent Chat here</span>
            </button>
            <button
              type="button"
              onClick={() => handleQuickLaunchInWorktree(wt, 'terminal')}
              className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5 text-muted-foreground" />
              <span>New Terminal here</span>
            </button>
            <div className="border-t border-border/70 my-1" />
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                void setWorktreeMeta(wt.id, { isPinned: !wt.isPinned });
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
            >
              {wt.isPinned ? (
                <>
                  <PinOff className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>Unpin Worktree</span>
                </>
              ) : (
                <>
                  <Pin className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>Pin to Top</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                setEditingWorktree(wt);
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5 text-muted-foreground" />
              <span>Rename / Edit Notes…</span>
            </button>
            {wt.repoId && wt.workspaceKind !== 'folder-workspace' && (
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  openCreateWorktreeModal(wt.repoId, wt.id);
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
              >
                <GitFork className="w-3.5 h-3.5 text-muted-foreground" />
                <span>New Child Worktree…</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                const nextUnread = !(wt.isUnread || wt.agentStatus === 'unread');
                void setWorktreeMeta(wt.id, {
                  isUnread: nextUnread,
                  ...(nextUnread ? {} : { acknowledgeAttention: true }),
                });
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5 text-muted-foreground" />
              <span>{wt.isUnread || wt.agentStatus === 'unread' ? 'Mark Read' : 'Mark Unread'}</span>
            </button>
            {wt.workspaceKind !== 'folder-workspace' && (
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  const mute = !mutedWorkspaces[wt.id];
                  void setWorkspaceMuted(wt.id, mute).then((failure) =>
                    flashToast(
                      failure ??
                        (mute ? 'Notifications muted for this workspace' : 'Notifications on again')
                    )
                  );
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
              >
                {mutedWorkspaces[wt.id] ? (
                  <Bell className="w-3.5 h-3.5 text-muted-foreground" />
                ) : (
                  <BellOff className="w-3.5 h-3.5 text-muted-foreground" />
                )}
                <span>{mutedWorkspaces[wt.id] ? 'Unmute Notifications' : 'Mute Notifications'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                void sleepWorktree(wt.id).then(() => flashToast('Workspace put to sleep'));
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
            >
              <Moon className="w-3.5 h-3.5 text-muted-foreground" />
              <span>Sleep Workspace</span>
            </button>
            <div className="border-t border-border/70 my-1" />
            {wt.branch && (
              <button
                type="button"
                onClick={() => void handleCopyText(wt.branch, 'branch name')}
                className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-muted-foreground" />
                <span>Copy Branch Name</span>
              </button>
            )}
            {wt.path && (
              <button
                type="button"
                onClick={() => void handleCopyText(wt.path, 'worktree path')}
                className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-muted-foreground" />
                <span>Copy Path</span>
              </button>
            )}
            <div className="border-t border-border/70 my-1" />
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                void (isArchivedRow ? restoreWorktree(wt.id) : archiveWorktree(wt.id)).then(() =>
                  flashToast(isArchivedRow ? 'Restored worktree' : 'Archived worktree')
                );
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
            >
              {isArchivedRow ? (
                <>
                  <ArchiveRestore className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>Restore Worktree</span>
                </>
              ) : (
                <>
                  <Archive className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>Archive Worktree</span>
                </>
              )}
            </button>
            {canDelete && (
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  setConfirmDelete({ kind: 'worktree', id: wt.id, label: primaryLabel });
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover:bg-destructive/12 flex items-center gap-2 text-destructive cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Worktree…</span>
              </button>
            )}
          </FlipMenu>
        )}
      </div>
      {isExpanded && (
        <WorktreeSessionsList
          worktree={wt}
          depth={depth}
          onOpen={(tab) => handleOpenWorktreeSession(wt, tab)}
        />
      )}
      </div>
    );
  };

  const renderProjectCard = (project: ProjectNode) => {
    const isFiltering = projectFilter.trim().length > 0 || filterMode !== 'all';
    const isCollapsed = !isFiltering && !expandedProjects[project.id];
    const isMenuOpen = openMenu?.kind === 'project' && openMenu.repoId === project.id;
    const hasActiveWorktree =
      activeRepoId === project.id ||
      project.activeItems.some((w) => w.id === activeWorktreeId) ||
      project.archivedItems.some((w) => w.id === activeWorktreeId);
    const collapsedDot = isCollapsed ? rollupAgentDot(project.activeItems) : null;
    const orderedActive = orderWithChildren(project.activeItems, sortMode);
    const showArchived = Boolean(showArchivedByProject[project.id]);
    const defaultWt = project.activeItems.find((w) => w.isMain) ?? project.activeItems[0];
    const isRealRepo = repos.some((r) => r.id === project.id);

    return (
      <div key={project.id} className="space-y-0.5">
        {/* Project Row */}
        <div
          data-sidebar-menu-root="true"
          className={cn(
            'group/proj relative flex items-center gap-1 pr-1 rounded-[9px] transition-colors',
            hasActiveWorktree ? 'bg-surface/75' : 'hover-surface'
          )}
        >
          <button
            type="button"
            onClick={() => {
              nativeBridge.haptic('light');
              toggleProjectExpanded(project.id);
            }}
            className="flex-1 min-w-0 flex items-center gap-1.5 px-1.5 py-1.5 text-left cursor-pointer"
            aria-expanded={!isCollapsed}
          >
            {isCollapsed ? (
              <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            )}
            {project.repoIcon ? (
              <DynamicIcon
                name={project.repoIcon}
                className="w-3.5 h-3.5 shrink-0"
                style={project.badgeColor ? { color: project.badgeColor } : undefined}
                fallback={project.kind === 'folder' ? Folder : FolderGit2}
              />
            ) : project.badgeColor ? (
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: project.badgeColor }}
              />
            ) : project.kind === 'folder' ? (
              <Folder className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            ) : (
              <FolderGit2 className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            )}
            <span
              className={cn(
                'text-[12px] font-semibold truncate',
                hasActiveWorktree ? 'text-foreground' : 'text-foreground/88'
              )}
            >
              {project.name}
            </span>
            {collapsedDot && (
              <StatusDot
                kind={collapsedDot}
                pulse={collapsedDot === 'working'}
                size="xs"
                className="shrink-0"
              />
            )}
          </button>

          <span className="text-[10px] font-mono text-muted-foreground/75 px-1 orca-tabular">
            {project.activeItems.length}
          </span>

          {project.canCreateWorktree && (
            <button
              type="button"
              aria-label={`New worktree in ${project.name}`}
              onClick={() => openCreateWorktreeModal(project.id)}
              className="w-6 h-6 rounded-[6px] flex items-center justify-center text-muted-foreground hover-text-fg hover-surface cursor-pointer shrink-0 opacity-70 sm:opacity-0 sm:group-hover/proj:opacity-100 transition-opacity"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}

          {isRealRepo && (
            <button
              type="button"
              aria-label={`Project actions for ${project.name}`}
              onClick={() => {
                nativeBridge.haptic('light');
                setOpenMenu(isMenuOpen ? null : { kind: 'project', repoId: project.id });
              }}
              className={cn(
                'w-6 h-6 rounded-[6px] flex items-center justify-center text-muted-foreground hover-text-fg hover-surface cursor-pointer shrink-0 transition-opacity',
                isMenuOpen
                  ? 'opacity-100 bg-surface text-foreground'
                  : 'opacity-70 sm:opacity-0 sm:group-hover/proj:opacity-100'
              )}
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Project ⋯ Popover Menu */}
          {isMenuOpen && (
            <FlipMenu className="w-56">
              {project.canCreateWorktree && (
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    openCreateWorktreeModal(project.id);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>New Worktree…</span>
                </button>
              )}
              {defaultWt && (
                <>
                  <button
                    type="button"
                    onClick={() => handleQuickLaunchInWorktree(defaultWt, 'agent-session')}
                    className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-ai-action" />
                    <span>New Agent Chat</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickLaunchInWorktree(defaultWt, 'terminal')}
                    className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
                  >
                    <Terminal className="w-3.5 h-3.5 text-muted-foreground" />
                    <span>New Terminal</span>
                  </button>
                </>
              )}
              <div className="border-t border-border/70 my-1" />

              {/* Group Assignment */}
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Project Group
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  setEditingGroup(null);
                  setGroupInitialRepoId(project.id);
                  setGroupModalOpen(true);
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-ai-action cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>New Group from Project…</span>
              </button>
              {projectGroups.map((g) => {
                const inGroup = project.projectGroupId === g.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      void moveProjectToGroup(project.id, inGroup ? null : g.id).then(() =>
                        flashToast(inGroup ? `Removed from "${g.name}"` : `Moved to "${g.name}"`)
                      );
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center justify-between gap-2 text-foreground cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2 min-w-0 truncate">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: g.color || '#71717a' }}
                      />
                      <span className="truncate">{g.name}</span>
                    </span>
                    {inGroup && <Check className="w-3 h-3 text-success shrink-0" />}
                  </button>
                );
              })}
              {project.projectGroupId && (
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    void moveProjectToGroup(project.id, null).then(() =>
                      flashToast('Removed from group')
                    );
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-muted-foreground cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Ungroup Project</span>
                </button>
              )}

              <div className="border-t border-border/70 my-1" />
              {project.path && (
                <button
                  type="button"
                  onClick={() => void handleCopyText(project.path!, 'project path')}
                  className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>Copy Project Path</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  setActiveView('settings');
                  onNavigate?.();
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5 text-muted-foreground" />
                <span>Project Settings…</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  void setRepoHidden(project.id, true).then(() =>
                    flashToast(`Hidden "${project.name}"`)
                  );
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-muted-foreground cursor-pointer"
              >
                <EyeOff className="w-3.5 h-3.5" />
                <span>Hide from Sidebar</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  setConfirmDelete({ kind: 'repo', id: project.id, label: project.name });
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover:bg-destructive/12 flex items-center gap-2 text-destructive cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove Project…</span>
              </button>
            </FlipMenu>
          )}
        </div>

        {/* Expanded Worktrees */}
        {!isCollapsed && (
          <div className="space-y-0.5 pl-1.5">
            {orderedActive.length === 0 ? (
              <div className="px-4 py-1 text-[11px] text-muted-foreground/75">
                No active worktrees
              </div>
            ) : (
              orderedActive.map(({ wt, depth }) => renderWorktreeRow(wt, depth))
            )}

            {project.archivedItems.length > 0 && (
              <div className="pt-0.5">
                <button
                  type="button"
                  onClick={() =>
                    setShowArchivedByProject((prev) => ({
                      ...prev,
                      [project.id]: !prev[project.id],
                    }))
                  }
                  className="w-full flex items-center gap-1.5 px-3 py-1 text-[10.5px] text-muted-foreground hover-text-fg cursor-pointer"
                >
                  <Archive className="w-3 h-3 shrink-0" />
                  <span>
                    {showArchived ? 'Hide' : 'Show'} archived ({project.archivedItems.length})
                  </span>
                </button>
                {showArchived && (
                  <div className="space-y-0.5">
                    {project.archivedItems.map((wt) => renderWorktreeRow(wt, 0, true))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      ref={sidebarRef}
      aria-label="Workspace Sidebar"
      className={cn(
        'orca-context-sidebar h-full bg-worktree-sidebar/95 backdrop-blur-xl border-r border-border flex flex-col select-none shrink-0',
        tier === 'large' ? 'w-[288px]' : 'w-[274px]'
      )}
    >
      {/* Top Spotlight Command Palette Pill */}
      <div className="p-2.5 border-b border-border shrink-0 space-y-2">
        <button
          type="button"
          onClick={() => {
            nativeBridge.haptic('light');
            setCommandPaletteOpen(true);
          }}
          className="w-full h-9 px-3 rounded-[10px] bg-card border border-border [box-shadow:var(--shadow-button),var(--highlight-rim)] flex items-center justify-between gap-2 text-xs text-muted-foreground hover:bg-surface hover-text-fg active:scale-[0.985] transition-all cursor-pointer"
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="w-3.5 h-3.5 shrink-0 opacity-80" />
            <span className="truncate">Search or jump to…</span>
          </span>
          <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded-md bg-surface border border-border text-muted-foreground shrink-0">
            ⌘K
          </kbd>
        </button>

        {/* Live Active Agents Summary Chip (1-click filter!) */}
        {(liveAgentStats.waiting > 0 || liveAgentStats.working > 0) && (
          <button
            type="button"
            onClick={() => setFilterMode((m) => (m === 'active' ? 'all' : 'active'))}
            className={cn(
              'w-full px-2.5 py-1.5 rounded-[8px] border text-[11px] font-medium flex items-center justify-between gap-2 cursor-pointer transition-colors',
              filterMode === 'active'
                ? 'bg-ai-action/15 border-ai-action/40 text-ai-action'
                : 'bg-surface/70 border-border/80 text-foreground hover:bg-surface'
            )}
          >
            <span className="inline-flex items-center gap-1.5 truncate">
              <StatusDot
                kind={liveAgentStats.waiting > 0 ? 'question' : 'working'}
                pulse
                size="xs"
              />
              <span className="truncate">
                {liveAgentStats.waiting > 0 && `${liveAgentStats.waiting} needs input`}
                {liveAgentStats.waiting > 0 && liveAgentStats.working > 0 && ' · '}
                {liveAgentStats.working > 0 && `${liveAgentStats.working} running`}
              </span>
            </span>
            <span className="text-[10px] text-muted-foreground shrink-0">
              {filterMode === 'active' ? 'Clear' : 'Filter'}
            </span>
          </button>
        )}

        {toastMsg && (
          <div className="px-2.5 py-1 rounded-[7px] bg-success/12 border border-success/30 text-[11px] text-success font-medium truncate">
            {toastMsg}
          </div>
        )}
      </div>

      {/* Sidebar body: not scrollable itself; only the project list inside scrolls */}
      <div className="flex-1 min-h-0 flex flex-col gap-4 px-2.5 pt-3 overflow-hidden">
        {/* Compact-only Core Views quick nav */}
        {tier === 'compact' && (
          <section className="space-y-1.5 shrink-0">
            <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Core Views
            </div>
            <div className="grid grid-cols-2 gap-1">
              {CORE_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      nativeBridge.haptic('light');
                      setActiveView(item.id);
                      onNavigate?.();
                    }}
                    className={cn(
                      'flex items-center gap-2 px-2.5 h-9 rounded-[9px] text-xs font-medium cursor-pointer transition-colors',
                      active
                        ? 'bg-card text-foreground border border-border [box-shadow:var(--shadow-card)]'
                        : 'text-muted-foreground border border-transparent hover-surface hover-text-fg'
                    )}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Pinned Worktrees Quick-Access Section */}
        {pinnedWorktrees.length > 0 && (
          <section className="space-y-1 shrink-0 max-h-[30%] overflow-y-auto orca-scroll overscroll-contain">
            <button
              type="button"
              onClick={() => setPinnedOpen((v) => !v)}
              className="w-full flex items-center justify-between px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground hover-text-fg cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                {pinnedOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                <Pin className="w-3 h-3 text-ai-action" />
                <span>Pinned</span>
              </span>
              <span className="text-[10px] font-mono orca-tabular">{pinnedWorktrees.length}</span>
            </button>
            {pinnedOpen && (
              <div className="space-y-0.5">
                {pinnedWorktrees.map((wt) => renderWorktreeRow(wt, 0, false, 'pin-'))}
              </div>
            )}
          </section>
        )}

        {/* Projects & Project Groups */}
        <section className="flex-1 min-h-0 flex flex-col gap-2">
          {/* Header Bar with Add Menu (+), Options, Collapse/Expand All, Scroll-to-Active & Refresh */}
          <div className="flex items-center justify-between px-1 relative" data-sidebar-menu-root="true">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                Projects
              </span>
              {projectNodes.length > 0 && (
                <span className="text-[10px] px-1.5 py-px rounded-full bg-surface border border-border text-muted-foreground orca-tabular">
                  {projectNodes.length}
                </span>
              )}
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              {activeWorktreeId && (
                <IconButton
                  label="Scroll to active worktree"
                  size="xs"
                  onClick={handleScrollToActive}
                >
                  <Crosshair className="w-3.5 h-3.5" />
                </IconButton>
              )}
              <IconButton
                label={anyProjectExpanded ? 'Collapse all projects' : 'Expand all projects'}
                size="xs"
                onClick={() => {
                  nativeBridge.haptic('light');
                  setAllProjectsExpanded(!anyProjectExpanded);
                }}
              >
                {anyProjectExpanded ? (
                  <ChevronsDownUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronsUpDown className="w-3.5 h-3.5" />
                )}
              </IconButton>
              <IconButton
                label="Filter & sort options"
                size="xs"
                active={openMenu?.kind === 'options' || filterMode !== 'all' || sortMode !== 'smart'}
                onClick={() =>
                  setOpenMenu(openMenu?.kind === 'options' ? null : { kind: 'options' })
                }
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </IconButton>
              <IconButton
                label="Refresh projects & groups"
                size="xs"
                onClick={() => void refresh()}
              >
                <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
              </IconButton>
              <IconButton
                label="Add project, group, or worktree"
                size="xs"
                active={openMenu?.kind === 'add'}
                onClick={() => setOpenMenu(openMenu?.kind === 'add' ? null : { kind: 'add' })}
              >
                <Plus className="w-3.5 h-3.5" />
              </IconButton>
            </div>

            {/* + Add Menu Popover */}
            {openMenu?.kind === 'add' && (
              <div className="absolute right-0 top-full mt-1 w-52 rounded-[12px] orca-popover p-1.5 z-50 animate-orca-in space-y-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    setEditingGroup(null);
                    setGroupInitialRepoId(null);
                    setGroupModalOpen(true);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[8px] hover-surface flex items-center gap-2 text-foreground cursor-pointer font-medium"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-ai-action" />
                  <span>New Project Group…</span>
                </button>
                <button
                  type="button"
                  disabled={repos.length === 0}
                  onClick={() => {
                    setOpenMenu(null);
                    openCreateWorktreeModal();
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[8px] hover-surface flex items-center gap-2 text-foreground cursor-pointer disabled:opacity-40"
                >
                  <GitBranch className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>New Worktree…</span>
                </button>
                <div className="border-t border-border/70 my-1" />
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    setAddProjectMode('existing');
                    setAddProjectOpen(true);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[8px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
                >
                  <FolderGit2 className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>Add Existing Project…</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    setAddProjectMode('clone');
                    setAddProjectOpen(true);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[8px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>Clone Git Repository…</span>
                </button>
              </div>
            )}

            {/* Options / Filter / Sort Popover */}
            {openMenu?.kind === 'options' && (
              <div className="absolute right-0 top-full mt-1 w-60 rounded-[12px] orca-popover p-3 z-50 animate-orca-in space-y-3 text-xs">
                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Filter Workspaces
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'active', label: 'Active Agents' },
                        { id: 'pinned', label: 'Pinned' },
                        { id: 'unread', label: 'Unread' },
                      ] as Array<{ id: SidebarFilterMode; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setFilterMode(opt.id)}
                        className={cn(
                          'px-2 py-1.5 rounded-[7px] text-[11px] font-medium border cursor-pointer transition-colors text-left',
                          filterMode === opt.id
                            ? 'bg-card border-foreground/45 text-foreground'
                            : 'bg-surface/50 border-border text-muted-foreground hover-text-fg'
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Sort Worktrees
                  </div>
                  <SegmentedControl<SidebarSortMode>
                    size="sm"
                    value={sortMode}
                    onChange={setSortMode}
                    options={[
                      { value: 'smart', label: 'Activity' },
                      { value: 'recent', label: 'Recent' },
                      { value: 'name', label: 'Name' },
                    ]}
                  />
                </div>

                <div className="flex items-center justify-between pt-1 border-t border-border/70">
                  <span className="text-[11px] text-foreground">Compact Rows</span>
                  <input
                    type="checkbox"
                    checked={compactCards}
                    onChange={(e) => setCompactCards(e.target.checked)}
                    className="accent-foreground cursor-pointer"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Inline Filter Input + Quick Filter Pills */}
          {(projectNodes.length > 0 || projectGroups.length > 0) && (
            <div className="space-y-1.5 px-0.5">
              <div className="relative">
                <Search className="w-3 h-3 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={projectFilter}
                  onChange={(e) => setProjectFilter(e.target.value)}
                  placeholder="Filter groups, projects, branches…"
                  className="w-full h-7 pl-7 pr-6 rounded-[8px] bg-card/70 border border-border/80 text-[11px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
                />
                {projectFilter && (
                  <button
                    type="button"
                    aria-label="Clear filter"
                    onClick={() => setProjectFilter('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              {filterMode !== 'all' && (
                <div className="flex items-center justify-between px-1 text-[10.5px] text-ai-action">
                  <span>Filter: {filterMode}</span>
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className="underline cursor-pointer"
                  >
                    Show all
                  </button>
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="px-0.5">
              <ErrorBanner message={error} onRetry={() => void refresh()} />
            </div>
          )}

          {projectGroupsError && (
            <div className="px-0.5">
              <ErrorBanner
                message={`Groups: ${projectGroupsError}`}
                onRetry={() => void refresh()}
              />
            </div>
          )}

          {/* Only the project list scrolls; header, filter and errors stay pinned */}
          <div className="flex-1 min-h-0 overflow-y-auto orca-scroll overscroll-contain pb-safe">
          {loading && projectNodes.length === 0 && projectGroups.length === 0 ? (
            <LoadingState compact label="Loading projects…" />
          ) : groupedSections.length === 0 && ungroupedProjects.length === 0 ? (
            <EmptyState
              compact
              icon={<FolderGit2 className="w-4 h-4" />}
              title={
                projectFilter || filterMode !== 'all'
                  ? 'No matching workspaces'
                  : 'No projects yet'
              }
              description={
                projectFilter || filterMode !== 'all'
                  ? 'Try clearing your filter or search.'
                  : 'Add a project or create a group from the + button above.'
              }
              action={
                !projectFilter && filterMode === 'all' ? (
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="secondary"
                      icon={<FolderPlus className="w-3 h-3" />}
                      onClick={() => {
                        setEditingGroup(null);
                        setGroupInitialRepoId(null);
                        setGroupModalOpen(true);
                      }}
                    >
                      New Group
                    </Button>
                    <Button
                      size="xs"
                      variant="primary"
                      icon={<Plus className="w-3 h-3" />}
                      onClick={() => {
                        setAddProjectMode('existing');
                        setAddProjectOpen(true);
                      }}
                    >
                      Add Project
                    </Button>
                  </div>
                ) : undefined
              }
            />
          ) : (
            <div className="space-y-2.5">
              {/* First-Class Collapsible Project Groups (including empty groups!) */}
              {groupedSections.map(({ group, projects }) => {
                const isFiltering = projectFilter.trim().length > 0 || filterMode !== 'all';
                const isGroupCollapsed =
                  !isFiltering &&
                  (collapsedProjectGroups[group.id] !== undefined
                    ? collapsedProjectGroups[group.id]
                    : Boolean(group.isCollapsed));
                const isGroupMenuOpen =
                  openMenu?.kind === 'group' && openMenu.groupId === group.id;
                const allGroupWorktrees = projects.flatMap((p) => p.activeItems);
                const groupDot = isGroupCollapsed ? rollupAgentDot(allGroupWorktrees) : null;
                const availableReposToAdd = repos.filter((r) => r.projectGroupId !== group.id);

                return (
                  <div key={group.id} className="space-y-1">
                    <div
                      data-sidebar-menu-root="true"
                      className="group/grp relative flex items-center gap-1 pr-1 rounded-[8px] hover-surface transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          nativeBridge.haptic('light');
                          toggleProjectGroupCollapsed(group.id);
                        }}
                        aria-expanded={!isGroupCollapsed}
                        className="flex-1 min-w-0 flex items-center gap-1.5 px-1.5 py-1 text-left cursor-pointer"
                      >
                        {isGroupCollapsed ? (
                          <ChevronRight className="w-3 h-3 text-muted-foreground shrink-0" />
                        ) : (
                          <ChevronDown className="w-3 h-3 text-muted-foreground shrink-0" />
                        )}
                        {groupIcons[group.id] ? (
                          <DynamicIcon
                            name={groupIcons[group.id]}
                            className="w-3.5 h-3.5 shrink-0"
                            style={group.color ? { color: group.color } : undefined}
                            fallback={FolderOpen}
                          />
                        ) : group.color ? (
                          <span
                            className="w-2.5 h-2.5 rounded-[4px] shrink-0"
                            style={{ backgroundColor: group.color }}
                          />
                        ) : (
                          <FolderOpen className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                        )}
                        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-foreground/80 truncate">
                          {group.name}
                        </span>
                        {groupDot && (
                          <StatusDot
                            kind={groupDot}
                            pulse={groupDot === 'working'}
                            size="xs"
                            className="shrink-0"
                          />
                        )}
                      </button>

                      <span className="text-[9.5px] font-mono text-muted-foreground/70 px-1 orca-tabular">
                        {projects.length}
                      </span>

                      <button
                        type="button"
                        aria-label={`Group actions for ${group.name}`}
                        onClick={() => {
                          nativeBridge.haptic('light');
                          setOpenMenu(
                            isGroupMenuOpen ? null : { kind: 'group', groupId: group.id }
                          );
                        }}
                        className={cn(
                          'w-6 h-6 rounded-[6px] flex items-center justify-center text-muted-foreground hover-text-fg hover-surface cursor-pointer shrink-0 transition-opacity',
                          isGroupMenuOpen
                            ? 'opacity-100 bg-surface text-foreground'
                            : 'opacity-70 sm:opacity-0 sm:group-hover/grp:opacity-100'
                        )}
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                      </button>

                      {isGroupMenuOpen && (
                        <div className="absolute right-1 top-full mt-1 w-56 rounded-[12px] orca-popover p-1.5 z-50 animate-orca-in space-y-0.5 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenu(null);
                              setEditingGroup(group);
                              setGroupInitialRepoId(null);
                              setGroupModalOpen(true);
                            }}
                            className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5 text-muted-foreground" />
                            <span>Rename / Color Group…</span>
                          </button>

                          {group.parentPath && (
                            <button
                              type="button"
                              onClick={() => void handleScanGroupNested(group)}
                              className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5 text-muted-foreground" />
                              <span>Scan Nested Repos</span>
                            </button>
                          )}

                          {availableReposToAdd.length > 0 && (
                            <>
                              <div className="border-t border-border/70 my-1" />
                              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                Move Project Into Group
                              </div>
                              <div className="max-h-36 overflow-y-auto orca-scroll space-y-0.5">
                                {availableReposToAdd.map((r) => (
                                  <button
                                    key={r.id}
                                    type="button"
                                    onClick={() => {
                                      setOpenMenu(null);
                                      void moveProjectToGroup(r.id, group.id).then(() =>
                                        flashToast(`Added ${r.displayName || r.name} to ${group.name}`)
                                      );
                                    }}
                                    className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover-surface flex items-center gap-2 text-foreground cursor-pointer truncate"
                                  >
                                    <Plus className="w-3 h-3 text-muted-foreground shrink-0" />
                                    <span className="truncate">{r.displayName || r.name}</span>
                                  </button>
                                ))}
                              </div>
                            </>
                          )}

                          <div className="border-t border-border/70 my-1" />
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenu(null);
                              setDeleteGroupRemoveRepos(false);
                              setConfirmDelete({
                                kind: 'group',
                                id: group.id,
                                label: group.name,
                                memberCount: projects.length,
                              });
                            }}
                            className="w-full text-left px-2.5 py-1.5 rounded-[7px] hover:bg-destructive/12 flex items-center gap-2 text-destructive cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete Group…</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {!isGroupCollapsed && (
                      <div className="space-y-1 pl-2 border-l border-border/60 ml-2.5">
                        {projects.length === 0 ? (
                          <button
                            type="button"
                            onClick={() => setOpenMenu({ kind: 'group', groupId: group.id })}
                            className="w-full text-left px-2.5 py-1.5 rounded-[8px] border border-dashed border-border/80 text-[11px] text-muted-foreground hover:text-foreground hover:border-border cursor-pointer transition-colors"
                          >
                            Empty group — click to add projects…
                          </button>
                        ) : (
                          projects.map((p) => renderProjectCard(p))
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Ungrouped Projects */}
              {ungroupedProjects.length > 0 && (
                <div className="space-y-1">
                  {groupedSections.length > 0 && (
                    <div className="px-2 pt-1 text-[9.5px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                      Ungrouped
                    </div>
                  )}
                  {ungroupedProjects.map((p) => renderProjectCard(p))}
                </div>
              )}
            </div>
          )}

          {/* Collapsible Hidden Projects Section */}
          {hiddenRepos.length > 0 && (
            <div className="pt-2 border-t border-border/60 space-y-1">
              <button
                type="button"
                onClick={() => setHiddenOpen((v) => !v)}
                className="w-full flex items-center justify-between px-1.5 py-1 text-[10.5px] font-medium text-muted-foreground hover-text-fg cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  {hiddenOpen ? (
                    <ChevronDown className="w-3 h-3" />
                  ) : (
                    <ChevronRight className="w-3 h-3" />
                  )}
                  <EyeOff className="w-3 h-3" />
                  <span>Hidden Projects</span>
                </span>
                <span className="text-[10px] font-mono orca-tabular">{hiddenRepos.length}</span>
              </button>
              {hiddenOpen && (
                <div className="space-y-0.5 pl-2">
                  {hiddenRepos.map((repo) => (
                    <div
                      key={repo.id}
                      className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-[8px] bg-surface/40 text-xs"
                    >
                      <span className="text-muted-foreground truncate">
                        {repo.displayName || repo.name}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void setRepoHidden(repo.id, false).then(() =>
                            flashToast(`Restored "${repo.displayName || repo.name}"`)
                          )
                        }
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-card border border-border text-[10.5px] text-foreground hover:bg-surface cursor-pointer shrink-0"
                      >
                        <Eye className="w-3 h-3" />
                        <span>Show</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          </div>
        </section>
      </div>

      {/* Create Worktree (or Child Worktree) Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={childParentWorktreeId ? 'Create Child Worktree' : 'Create Worktree'}
        subtitle={
          childParentWorktreeId
            ? 'Creates a linked child worktree under the selected parent branch.'
            : 'Creates a new git worktree inside the selected project on your remote Nexora host.'
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={creating}
              onClick={(e) => void handleCreateWorktree(e)}
            >
              Create Worktree
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleCreateWorktree(e)} className="space-y-3.5">
          {createErr && <ErrorBanner message={createErr} />}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-foreground">Project</label>
            <select
              value={selectedRepoId}
              onChange={(e) => setSelectedRepoId(e.target.value)}
              disabled={Boolean(childParentWorktreeId)}
              className="w-full h-10 px-3 rounded-[10px] bg-surface border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            >
              {repos.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.displayName || r.name || r.path || r.id}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-foreground">
              Branch Name <span className="text-muted-foreground font-normal">(optional)</span>
            </label>
            <input
              type="text"
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              placeholder="feat/new-branch"
              className="w-full h-10 px-3 rounded-[10px] bg-surface border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-foreground">
              Base Branch <span className="text-muted-foreground font-normal">(optional)</span>
            </label>
            <input
              type="text"
              value={baseBranch}
              onChange={(e) => setBaseBranch(e.target.value)}
              placeholder="main"
              className="w-full h-10 px-3 rounded-[10px] bg-surface border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            />
          </div>
        </form>
      </Modal>

      {/* Create / Edit Project Group Modal */}
      <SidebarGroupModal
        open={groupModalOpen}
        editingGroup={editingGroup}
        initialIcon={editingGroup ? (groupIcons[editingGroup.id] ?? '') : ''}
        initialRepoId={groupInitialRepoId}
        repos={repos}
        onClose={() => {
          setGroupModalOpen(false);
          setEditingGroup(null);
          setGroupInitialRepoId(null);
        }}
        onSave={async ({ groupId, name, color, icon, parentPath, initialRepoId }) => {
          if (groupId) {
            await updateProjectGroup(groupId, { name, color });
            setGroupIcon(groupId, icon);
            flashToast(`Updated group "${name}"`);
          } else {
            const created = await createProjectGroup({ name, color, parentPath, initialRepoId });
            if (created?.id && icon) setGroupIcon(created.id, icon);
            flashToast(`Created group "${name}"`);
          }
        }}
      />

      {/* Add / Clone Project Modal */}
      <SidebarAddProjectModal
        open={addProjectOpen}
        initialMode={addProjectMode}
        onClose={() => setAddProjectOpen(false)}
        onAddExisting={async (path, kind, displayName) => {
          await workspacesApi.addRepo(path, kind, displayName);
          void syncProjectScopes();
          await refresh();
          flashToast(`Added ${displayName || path}`);
        }}
        onClone={async (url, destination, folderName) => {
          await workspacesApi.cloneRepo({ url, destination, folderName });
          void syncProjectScopes();
          await refresh();
          flashToast(`Cloned ${url}`);
        }}
      />

      {/* Rename / Edit Worktree Details Modal */}
      <SidebarEditWorktreeModal
        worktree={editingWorktree}
        onClose={() => setEditingWorktree(null)}
        onSave={async (worktreeId, displayName, comment) => {
          await setWorktreeMeta(worktreeId, { displayName, comment });
          flashToast('Updated worktree details');
        }}
      />

      {/* Confirm Delete Modal (Worktree / Project / Group) */}
      <Modal
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title={
          confirmDelete?.kind === 'group'
            ? `Delete Group "${confirmDelete.label}"?`
            : confirmDelete?.kind === 'repo'
              ? `Remove Project "${confirmDelete.label}"?`
              : `Delete Worktree "${confirmDelete?.label ?? ''}"?`
        }
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              loading={deleteBusy}
              disabled={confirmDelete?.kind === 'worktree' && wtDeleteStatus.loading}
              onClick={() => void handleConfirmDelete()}
            >
              {confirmDelete?.kind === 'repo'
                ? 'Remove'
                : wtHasDirtyOrUnmerged
                  ? 'Force Delete'
                  : 'Delete'}
            </Button>
          </>
        }
      >
        {confirmDelete?.kind === 'group' && (
          <div className="space-y-3 text-xs text-muted-foreground">
            <p>
              Deleting this group ungroups its contained projects without deleting files on disk.
            </p>
            {confirmDelete.memberCount > 0 && (
              <label className="flex items-center gap-2 text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={deleteGroupRemoveRepos}
                  onChange={(e) => setDeleteGroupRemoveRepos(e.target.checked)}
                  className="accent-foreground"
                />
                <span>
                  Also remove {confirmDelete.memberCount} contained project
                  {confirmDelete.memberCount === 1 ? '' : 's'} from Nexora
                </span>
              </label>
            )}
          </div>
        )}
        {confirmDelete?.kind === 'repo' && (
          <p className="text-xs text-muted-foreground">
            Removes this repository from Nexora&apos;s workspace list. Files on your remote host are
            not deleted.
          </p>
        )}
        {confirmDelete?.kind === 'worktree' && (
          <div className="space-y-3 text-xs text-muted-foreground">
            <p>
              Deletes this git worktree and stops any remote terminals running inside it.
            </p>
            {wtDeleteStatus.loading && (
              <div className="rounded-[10px] border border-border bg-surface/60 px-3 py-2 text-[11.5px] text-muted-foreground">
                Checking for uncommitted or unmerged changes…
              </div>
            )}
            {wtHasDirtyOrUnmerged && wtDeleteStatus.status && (
              <div className="rounded-[10px] border border-warning/40 bg-warning/10 px-3 py-2.5 space-y-1.5 text-warning-text">
                <div className="font-semibold text-[12px]">
                  Unmerged or uncommitted changes detected
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-[11.5px]">
                  {wtDeleteStatus.status.entries.length > 0 && (
                    <li>
                      {wtDeleteStatus.status.entries.length} uncommitted file
                      {wtDeleteStatus.status.entries.length === 1 ? '' : 's'}
                    </li>
                  )}
                  {wtDeleteStatus.status.ahead > 0 && (
                    <li>
                      {wtDeleteStatus.status.ahead} unmerged/unpushed commit
                      {wtDeleteStatus.status.ahead === 1 ? '' : 's'} ahead of baseline
                    </li>
                  )}
                </ul>
                {wtDeleteStatus.status.entries.length > 0 && (
                  <div className="font-mono text-[10.5px] opacity-85 pt-1 space-y-0.5 truncate">
                    {wtDeleteStatus.status.entries.slice(0, 5).map((e) => (
                      <div key={e.path} className="truncate">
                        {e.path}
                      </div>
                    ))}
                    {wtDeleteStatus.status.entries.length > 5 && (
                      <div>+{wtDeleteStatus.status.entries.length - 5} more…</div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>
    </aside>
  );
}
