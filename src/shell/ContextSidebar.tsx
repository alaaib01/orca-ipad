import React, { useMemo, useState } from 'react';
import {
  Archive,
  Bot,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderGit2,
  GitBranch,
  Layers,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Terminal,
  X,
} from 'lucide-react';
import { useUiStore, useWorkbenchStore, useWorkspaceStore } from '@/state';
import type { WorktreeSummary } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  IconButton,
  LoadingState,
  Modal,
  StatusDot,
  cn,
} from '@/components/ui';
import {
  CORE_NAV_ITEMS,
  FORK_NAV_GROUPS,
  isForkFeatureEnabled,
} from './navigation';
import type { ViewportTier } from './useViewportTier';

export interface ContextSidebarProps {
  tier: ViewportTier;
  onNavigate?: () => void;
}

interface ProjectNode {
  id: string;
  name: string;
  path?: string;
  kind: 'git' | 'folder';
  badgeColor?: string;
  projectGroupId?: string | null;
  projectGroupName?: string | null;
  activeItems: WorktreeSummary[];
  archivedItems: WorktreeSummary[];
  canCreateWorktree: boolean;
}

function sortWorktrees(items: WorktreeSummary[]): WorktreeSummary[] {
  return [...items].sort((a, b) => {
    if (Boolean(a.isPinned) !== Boolean(b.isPinned)) return a.isPinned ? -1 : 1;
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
  items: WorktreeSummary[]
): Array<{ wt: WorktreeSummary; depth: number }> {
  const sorted = sortWorktrees(items);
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

export function ContextSidebar({ tier, onNavigate }: ContextSidebarProps) {
  const activeView = useUiStore((s) => s.activeView);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const forkGroupsOpen = useUiStore((s) => s.forkGroupsOpen);
  const toggleForkGroup = useUiStore((s) => s.toggleForkGroup);
  const featureFlags = useUiStore((s) => s.featureFlags);
  const hostSessionCountsByWorktree = useWorkbenchStore((s) => s.hostSessionCountsByWorktree);

  const repos = useWorkspaceStore((s) => s.repos);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const projectGroups = useWorkspaceStore((s) => s.projectGroups);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeRepoId = useWorkspaceStore((s) => s.activeRepoId);
  const expandedProjects = useWorkspaceStore((s) => s.expandedProjects);
  const loading = useWorkspaceStore((s) => s.loading);
  const error = useWorkspaceStore((s) => s.error);
  const refresh = useWorkspaceStore((s) => s.refresh);
  const selectWorktree = useWorkspaceStore((s) => s.selectWorktree);
  const toggleProjectExpanded = useWorkspaceStore((s) => s.toggleProjectExpanded);
  const createWorktree = useWorkspaceStore((s) => s.createWorktree);

  const [projectFilter, setProjectFilter] = useState('');
  const [showArchivedByProject, setShowArchivedByProject] = useState<
    Record<string, boolean>
  >({});
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedRepoId, setSelectedRepoId] = useState<string>('');
  const [branchName, setBranchName] = useState('');
  const [baseBranch, setBaseBranch] = useState('');
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);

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
        projectGroupId: repo.projectGroupId ?? null,
        projectGroupName: repo.projectGroupId
          ? (groupNameById.get(repo.projectGroupId) ?? null)
          : null,
        activeItems: [],
        archivedItems: [],
        canCreateWorktree: repo.kind !== 'folder',
      });
    }

    const orphanWorktrees: WorktreeSummary[] = [];
    const folderWorktrees = new Map<string, WorktreeSummary[]>();

    for (const wt of worktrees) {
      const node = wt.repoId ? map.get(wt.repoId) : undefined;
      if (node) {
        if (wt.archived || wt.isArchived) {
          node.archivedItems.push(wt);
        } else {
          node.activeItems.push(wt);
        }
      } else if (wt.workspaceKind === 'folder-workspace') {
        const key = wt.repoId || '__folders__';
        const list = folderWorktrees.get(key) ?? [];
        list.push(wt);
        folderWorktrees.set(key, list);
      } else {
        orphanWorktrees.push(wt);
      }
    }

    const list = Array.from(map.values());

    // Append standalone folder workspaces if present
    for (const [key, items] of folderWorktrees.entries()) {
      const groupId = key.startsWith('group:') ? key.slice(6) : null;
      list.push({
        id: key,
        name: (groupId && groupNameById.get(groupId)) || 'Folders',
        kind: 'folder',
        projectGroupId: groupId,
        projectGroupName: groupId ? (groupNameById.get(groupId) ?? null) : null,
        activeItems: items.filter((w) => !w.archived && !w.isArchived),
        archivedItems: items.filter((w) => w.archived || w.isArchived),
        canCreateWorktree: false,
      });
    }

    if (orphanWorktrees.length > 0) {
      list.push({
        id: '__ungrouped__',
        name: 'Other Worktrees',
        kind: 'git',
        activeItems: orphanWorktrees.filter((w) => !w.archived && !w.isArchived),
        archivedItems: orphanWorktrees.filter((w) => w.archived || w.isArchived),
        canCreateWorktree: false,
      });
    }

    // Sort projects: grouped projects together, then alphabetical
    list.sort((a, b) => {
      const ga = a.projectGroupName ?? '\uffff';
      const gb = b.projectGroupName ?? '\uffff';
      if (ga !== gb) return ga.localeCompare(gb);
      return a.name.localeCompare(b.name);
    });

    return list;
  }, [repos, worktrees, projectGroups]);

  const filteredProjects = useMemo(() => {
    const q = projectFilter.trim().toLowerCase();
    if (!q) return projectNodes;
    return projectNodes
      .map((project) => {
        const projectMatch =
          project.name.toLowerCase().includes(q) ||
          (project.projectGroupName?.toLowerCase().includes(q) ?? false);
        if (projectMatch) return project;
        const matchedActive = project.activeItems.filter((w) =>
          `${w.branch} ${w.displayName ?? ''} ${w.name} ${w.path}`
            .toLowerCase()
            .includes(q)
        );
        const matchedArchived = project.archivedItems.filter((w) =>
          `${w.branch} ${w.displayName ?? ''} ${w.name} ${w.path}`
            .toLowerCase()
            .includes(q)
        );
        if (matchedActive.length === 0 && matchedArchived.length === 0) {
          return null;
        }
        return {
          ...project,
          activeItems: matchedActive,
          archivedItems: matchedArchived,
        };
      })
      .filter((p): p is ProjectNode => p !== null);
  }, [projectNodes, projectFilter]);

  const visibleForkGroups = useMemo(
    () =>
      FORK_NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter((item) =>
          isForkFeatureEnabled(
            featureFlags as unknown as Record<string, boolean>,
            item.flagKey
          )
        ),
      })).filter((g) => g.items.length > 0),
    [featureFlags]
  );

  const totalForkPages = useMemo(
    () => visibleForkGroups.reduce((acc, g) => acc + g.items.length, 0),
    [visibleForkGroups]
  );

  const openCreateModal = (repoId?: string) => {
    setCreateErr(null);
    setBranchName('');
    setBaseBranch('');
    setSelectedRepoId(repoId || activeRepoId || repos[0]?.id || '');
    setCreateOpen(true);
  };

  const handleCreateWorktree = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRepoId) {
      setCreateErr('Select a project first.');
      return;
    }
    setCreating(true);
    setCreateErr(null);
    try {
      const created = await createWorktree(
        selectedRepoId,
        branchName.trim() || undefined,
        baseBranch.trim() || undefined
      );
      selectWorktree(created.id);
      setActiveView('workbench');
      setCreateOpen(false);
      onNavigate?.();
    } catch (err) {
      setCreateErr(
        err instanceof Error ? err.message : 'Failed to create worktree'
      );
    } finally {
      setCreating(false);
    }
  };

  const showFilterBar = projectNodes.length >= 4 || worktrees.length >= 8;

  const renderWorktreeRow = (wt: WorktreeSummary, depth: number) => {
    const isSelected = activeWorktreeId === wt.id && activeView === 'workbench';
    const agentState = wt.agentStatus;
    const dotKind =
      agentState === 'working'
        ? 'working'
        : agentState === 'question'
          ? 'question'
          : agentState === 'unread' || wt.isUnread
            ? 'unread'
            : null;

    const primaryLabel = wt.branch || wt.displayName || wt.name || wt.id;
    const secondaryName =
      wt.displayName &&
      wt.branch &&
      wt.displayName.toLowerCase() !== wt.branch.toLowerCase()
        ? wt.displayName
        : null;

    return (
      <button
        key={wt.id}
        type="button"
        onClick={() => {
          nativeBridge.haptic('light');
          selectWorktree(wt.id);
          setActiveView('workbench');
          onNavigate?.();
        }}
        style={depth > 0 ? { paddingLeft: `${10 + depth * 12}px` } : undefined}
        className={cn(
          'relative w-full flex items-center gap-2 pl-2.5 pr-2 min-h-[34px] py-1.5 rounded-[8px] text-left transition-all cursor-pointer group',
          isSelected
            ? 'bg-card text-foreground border border-border [box-shadow:var(--shadow-card),var(--highlight-rim)] font-medium'
            : 'text-foreground/82 border border-transparent hover-surface',
          (wt.archived || wt.isArchived) && 'opacity-65'
        )}
      >
        {isSelected && (
          <span className="absolute left-0.5 top-1.5 bottom-1.5 w-[2.5px] rounded-full bg-foreground" />
        )}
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
            {wt.isPinned && (
              <Pin className="w-2.5 h-2.5 text-muted-foreground shrink-0" />
            )}
          </div>
          {(secondaryName || wt.linkedPRNumber || wt.linkedLinearIssue) && (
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
          {(() => {
            const count = Math.max(
              wt.liveTerminalCount ?? 0,
              hostSessionCountsByWorktree[wt.id] ?? 0
            );
            return count > 0 ? (
              <span
                title={`${count} open session${count === 1 ? '' : 's'} on host`}
                className="inline-flex items-center gap-0.5 text-[10px] font-mono text-muted-foreground px-1 py-px rounded bg-surface/90 border border-border/70 orca-tabular"
              >
                <Terminal className="w-2.5 h-2.5" />
                {count}
              </span>
            ) : null;
          })()}
          {dotKind && (
            <StatusDot
              kind={dotKind}
              pulse={dotKind === 'working'}
              size="xs"
            />
          )}
        </div>
      </button>
    );
  };

  return (
    <aside
      aria-label="Workspace Sidebar"
      className={cn(
        'orca-context-sidebar h-full bg-worktree-sidebar/95 backdrop-blur-xl border-r border-border flex flex-col select-none shrink-0',
        tier === 'large' ? 'w-[280px]' : 'w-[268px]'
      )}
    >
      {/* Top Spotlight Command Palette Pill */}
      <div className="p-2.5 border-b border-border shrink-0">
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
      </div>

      {/* Scrollable Sidebar Body */}
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll overscroll-contain px-2.5 py-3 space-y-5 pb-safe">
        {/* Compact-only Core Views quick nav (IconRail is hidden on <=768px) */}
        {tier === 'compact' && (
          <section className="space-y-1.5">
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

        {/* Projects & Nested Worktrees */}
        <section className="space-y-2">
          <div className="flex items-center justify-between px-1.5">
            <div className="flex items-center gap-1.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                Projects
              </span>
              {projectNodes.length > 0 && (
                <span className="text-[10px] px-1.5 py-px rounded-full bg-surface border border-border text-muted-foreground orca-tabular">
                  {projectNodes.length}
                </span>
              )}
            </div>
            <div className="flex items-center gap-0.5">
              <IconButton
                label="Refresh projects"
                size="xs"
                onClick={() => void refresh()}
              >
                <RefreshCw
                  className={cn('w-3.5 h-3.5', loading && 'animate-spin')}
                />
              </IconButton>
              <IconButton
                label="New worktree"
                size="xs"
                disabled={repos.length === 0}
                onClick={() => openCreateModal()}
              >
                <Plus className="w-3.5 h-3.5" />
              </IconButton>
            </div>
          </div>

          {showFilterBar && (
            <div className="relative px-0.5">
              <Search className="w-3 h-3 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={projectFilter}
                onChange={(e) => setProjectFilter(e.target.value)}
                placeholder="Filter projects or branches…"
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
          )}

          {error && (
            <div className="px-0.5">
              <ErrorBanner message={error} onRetry={() => void refresh()} />
            </div>
          )}

          {loading && projectNodes.length === 0 ? (
            <LoadingState compact label="Loading projects…" />
          ) : filteredProjects.length === 0 ? (
            <EmptyState
              compact
              icon={<FolderGit2 className="w-4 h-4" />}
              title={projectFilter ? 'No matching projects' : 'No projects yet'}
              description={
                projectFilter
                  ? 'Try a different project or branch name.'
                  : 'Projects from your remote Orca host will appear here.'
              }
            />
          ) : (
            <div className="space-y-2">
              {filteredProjects.map((project, idx) => {
                const prevGroup =
                  idx > 0 ? filteredProjects[idx - 1]?.projectGroupName : null;
                const showGroupHeader =
                  project.projectGroupName &&
                  project.projectGroupName !== prevGroup;

                const isFiltering = projectFilter.trim().length > 0;
                const isCollapsed =
                  !isFiltering && !expandedProjects[project.id];
                const hasActiveWorktree =
                  activeRepoId === project.id ||
                  project.activeItems.some((w) => w.id === activeWorktreeId) ||
                  project.archivedItems.some((w) => w.id === activeWorktreeId);
                const collapsedDot = isCollapsed
                  ? rollupAgentDot(project.activeItems)
                  : null;
                const orderedActive = orderWithChildren(project.activeItems);
                const showArchived = Boolean(showArchivedByProject[project.id]);

                return (
                  <React.Fragment key={project.id}>
                    {showGroupHeader && (
                      <div className="px-2 pt-1.5 text-[9.5px] font-semibold uppercase tracking-wider text-muted-foreground/75">
                        {project.projectGroupName}
                      </div>
                    )}
                    <div className="space-y-0.5">
                      {/* Project Row */}
                      <div
                        className={cn(
                          'flex items-center gap-1 pr-1 rounded-[9px] transition-colors',
                          hasActiveWorktree
                            ? 'bg-surface/75'
                            : 'hover-surface'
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
                          {project.badgeColor ? (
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
                              hasActiveWorktree
                                ? 'text-foreground'
                                : 'text-foreground/88'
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
                          <span className="ml-auto text-[10px] px-1.5 py-px rounded-full bg-card/80 border border-border/60 text-muted-foreground orca-tabular shrink-0">
                            {project.activeItems.length}
                          </span>
                        </button>

                        {project.canCreateWorktree && (
                          <button
                            type="button"
                            title={`New worktree in ${project.name}`}
                            aria-label={`New worktree in ${project.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              nativeBridge.haptic('light');
                              openCreateModal(project.id);
                            }}
                            className="w-6 h-6 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-card transition-colors cursor-pointer shrink-0"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {/* Nested Worktrees under this Project */}
                      {!isCollapsed && (
                        <div className="ml-3 pl-2 border-l border-border/75 space-y-0.5 py-0.5">
                          {orderedActive.length === 0 ? (
                            <div className="flex items-center justify-between px-2 py-1 text-[11px] text-muted-foreground">
                              <span>No active worktrees</span>
                              {project.canCreateWorktree && (
                                <button
                                  type="button"
                                  onClick={() => openCreateModal(project.id)}
                                  className="text-[11px] font-medium text-foreground/80 hover:text-foreground cursor-pointer"
                                >
                                  + New
                                </button>
                              )}
                            </div>
                          ) : (
                            orderedActive.map(({ wt, depth }) =>
                              renderWorktreeRow(wt, depth)
                            )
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
                                className="w-full flex items-center gap-1.5 px-2 py-1 rounded-md text-[10.5px] text-muted-foreground hover:text-foreground hover-surface cursor-pointer transition-colors"
                              >
                                <Archive className="w-3 h-3 shrink-0" />
                                <span>
                                  {showArchived ? 'Hide' : 'Show'}{' '}
                                  {project.archivedItems.length} archived
                                </span>
                              </button>
                              {showArchived && (
                                <div className="space-y-0.5 mt-0.5">
                                  {sortWorktrees(project.archivedItems).map((wt) =>
                                    renderWorktreeRow(wt, 0)
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </section>

        {/* Private Fork Studio Section */}
        {visibleForkGroups.length > 0 && (
          <section className="space-y-2.5 pt-3 border-t border-border">
            <div className="flex items-center justify-between px-1.5">
              <div className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-ai-action shrink-0" />
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-foreground/90">
                  Fork Studio
                </span>
              </div>
              <Badge variant="ai" className="text-[9.5px] px-1.5 py-0 orca-tabular">
                {totalForkPages}
              </Badge>
            </div>

            <div className="space-y-2.5">
              {visibleForkGroups.map((group) => {
                const isOpen = forkGroupsOpen[group.key] ?? true;
                return (
                  <div key={group.key} className="space-y-1">
                    <button
                      type="button"
                      onClick={() => toggleForkGroup(group.key)}
                      className="w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded-md hover-surface cursor-pointer transition-colors"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        {isOpen ? (
                          <ChevronDown className="w-3 h-3 text-muted-foreground shrink-0" />
                        ) : (
                          <ChevronRight className="w-3 h-3 text-muted-foreground shrink-0" />
                        )}
                        <span className="text-[10.5px] font-semibold tracking-tight text-foreground/75 px-1.5 py-0.5 rounded-md bg-surface/80 border border-border/70">
                          {group.label}
                        </span>
                      </span>
                      <span className="text-[10px] text-muted-foreground/70 orca-tabular">
                        {group.items.length}
                      </span>
                    </button>

                    {isOpen && (
                      <div className="space-y-0.5 pl-0.5">
                        {group.items.map((item) => {
                          const Icon = item.icon;
                          const isActive = activeView === item.id;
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
                                'relative w-full flex items-center gap-2.5 px-2.5 min-h-[36px] py-1.5 rounded-[9px] text-xs transition-all cursor-pointer',
                                isActive
                                  ? 'bg-card text-foreground border border-ai-action/35 [box-shadow:var(--highlight-rim)] font-medium'
                                  : 'text-foreground/85 border border-transparent hover-surface'
                              )}
                            >
                              {isActive && (
                                <span className="absolute left-1 top-2 bottom-2 w-[2.5px] rounded-full bg-ai-action" />
                              )}
                              <span
                                className={cn(
                                  'w-6 h-6 rounded-[6px] flex items-center justify-center shrink-0',
                                  isActive
                                    ? 'bg-ai-action/15 text-ai-action'
                                    : 'text-muted-foreground'
                                )}
                              >
                                <Icon className="w-3.5 h-3.5" />
                              </span>
                              <span className="truncate">{item.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Bots Quick Access */}
        <section className="pt-2 border-t border-border/70">
          <button
            type="button"
            onClick={() => {
              nativeBridge.haptic('light');
              setActiveView('bots');
              onNavigate?.();
            }}
            className={cn(
              'w-full flex items-center gap-2.5 px-2.5 min-h-[36px] rounded-[9px] text-xs font-medium cursor-pointer transition-all',
              activeView === 'bots'
                ? 'bg-card text-foreground border border-transparent [box-shadow:var(--shadow-card),var(--highlight-rim)]'
                : 'text-foreground/80 border border-transparent hover-surface'
            )}
          >
            <Bot className="w-4 h-4 text-ai-action shrink-0" />
            <span>Bots &amp; Bridges</span>
          </button>
        </section>
      </div>

      {/* Create Worktree Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Worktree"
        subtitle="Creates a new git worktree inside the selected project on your remote Orca host."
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
        <form
          onSubmit={(e) => void handleCreateWorktree(e)}
          className="space-y-3.5"
        >
          {createErr && <ErrorBanner message={createErr} />}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-foreground">
              Project
            </label>
            <select
              value={selectedRepoId}
              onChange={(e) => setSelectedRepoId(e.target.value)}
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
              Branch Name{' '}
              <span className="text-muted-foreground font-normal">
                (optional)
              </span>
            </label>
            <input
              type="text"
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              placeholder="feat/ipad-workstation"
              className="w-full h-10 px-3 rounded-[10px] bg-surface border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-foreground">
              Base Branch{' '}
              <span className="text-muted-foreground font-normal">
                (optional)
              </span>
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
    </aside>
  );
}
