import React, { useMemo, useState } from 'react';
import {
  Bot,
  ChevronDown,
  ChevronRight,
  FolderGit2,
  GitBranch,
  Layers,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import { useUiStore, useWorkspaceStore } from '@/state';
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

export function ContextSidebar({ tier, onNavigate }: ContextSidebarProps) {
  const activeView = useUiStore((s) => s.activeView);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const forkGroupsOpen = useUiStore((s) => s.forkGroupsOpen);
  const toggleForkGroup = useUiStore((s) => s.toggleForkGroup);
  const featureFlags = useUiStore((s) => s.featureFlags);

  const repos = useWorkspaceStore((s) => s.repos);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const loading = useWorkspaceStore((s) => s.loading);
  const error = useWorkspaceStore((s) => s.error);
  const refresh = useWorkspaceStore((s) => s.refresh);
  const selectWorktree = useWorkspaceStore((s) => s.selectWorktree);
  const createWorktree = useWorkspaceStore((s) => s.createWorktree);

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedRepoId, setSelectedRepoId] = useState<string>('');
  const [branchName, setBranchName] = useState('');
  const [baseBranch, setBaseBranch] = useState('');
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);

  const groupedWorktrees = useMemo(() => {
    const repoMap = new Map<
      string,
      { id: string; name: string; path?: string; items: typeof worktrees }
    >();
    for (const repo of repos) {
      repoMap.set(repo.id, {
        id: repo.id,
        name: repo.name || repo.id,
        path: repo.path,
        items: [],
      });
    }
    const ungrouped: typeof worktrees = [];
    for (const wt of worktrees) {
      const group = wt.repoId ? repoMap.get(wt.repoId) : undefined;
      if (group) {
        group.items.push(wt);
      } else {
        ungrouped.push(wt);
      }
    }
    const result = Array.from(repoMap.values());
    if (ungrouped.length > 0) {
      result.push({ id: '__ungrouped__', name: 'Worktrees', items: ungrouped });
    }
    return result;
  }, [repos, worktrees]);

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

  const openCreateModal = () => {
    setCreateErr(null);
    setBranchName('');
    setBaseBranch('');
    setSelectedRepoId(repos[0]?.id ?? '');
    setCreateOpen(true);
  };

  const handleCreateWorktree = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRepoId) {
      setCreateErr('Select a repository first.');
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

  return (
    <aside
      aria-label="Workspace Sidebar"
      className={cn(
        'h-full bg-worktree-sidebar/95 backdrop-blur-xl border-r border-border flex flex-col select-none shrink-0',
        tier === 'large' ? 'w-[276px]' : 'w-[268px]'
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

        {/* Projects & Worktrees */}
        <section className="space-y-2">
          <div className="flex items-center justify-between px-1.5">
            <div className="flex items-center gap-1.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                Worktrees
              </span>
              {worktrees.length > 0 && (
                <span className="text-[10px] px-1.5 py-px rounded-full bg-surface border border-border text-muted-foreground orca-tabular">
                  {worktrees.length}
                </span>
              )}
            </div>
            <div className="flex items-center gap-0.5">
              <IconButton
                label="Refresh workspaces"
                size="xs"
                onClick={() => void refresh()}
              >
                <RefreshCw
                  className={cn('w-3.5 h-3.5', loading && 'animate-spin')}
                />
              </IconButton>
              <IconButton
                label="Create worktree"
                size="xs"
                disabled={repos.length === 0}
                onClick={openCreateModal}
              >
                <Plus className="w-3.5 h-3.5" />
              </IconButton>
            </div>
          </div>

          {error && (
            <div className="px-0.5">
              <ErrorBanner message={error} onRetry={() => void refresh()} />
            </div>
          )}

          {loading && worktrees.length === 0 ? (
            <LoadingState compact label="Loading workspaces…" />
          ) : groupedWorktrees.length === 0 ? (
            <EmptyState
              compact
              icon={<FolderGit2 className="w-4 h-4" />}
              title="No workspaces yet"
              description="Repositories from your remote Orca host will appear here."
            />
          ) : (
            <div className="space-y-3">
              {groupedWorktrees.map((group) => (
                <div key={group.id} className="space-y-0.5">
                  <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium text-muted-foreground">
                    <FolderGit2 className="w-3.5 h-3.5 shrink-0 opacity-75" />
                    <span className="truncate text-foreground/80">
                      {group.name}
                    </span>
                    <span className="ml-auto text-[10px] px-1.5 py-px rounded-full bg-surface text-muted-foreground orca-tabular">
                      {group.items.length}
                    </span>
                  </div>
                  {group.items.map((wt) => {
                    const isSelected =
                      activeWorktreeId === wt.id && activeView === 'workbench';
                    const agentState = wt.agentStatus;
                    const dotKind =
                      agentState === 'working'
                        ? 'working'
                        : agentState === 'question'
                          ? 'question'
                          : agentState === 'unread'
                            ? 'unread'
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
                        className={cn(
                          'relative w-full flex items-center gap-2 pl-3.5 pr-2.5 min-h-[38px] py-1.5 rounded-[9px] text-left transition-all cursor-pointer',
                          isSelected
                            ? 'bg-card text-foreground border border-border [box-shadow:var(--shadow-card),var(--highlight-rim)] font-medium'
                            : 'text-foreground/80 border border-transparent hover-surface'
                        )}
                      >
                        {isSelected && (
                          <span className="absolute left-1 top-2 bottom-2 w-[2.5px] rounded-full bg-foreground" />
                        )}
                        <GitBranch
                          className={cn(
                            'w-3.5 h-3.5 shrink-0',
                            isSelected
                              ? 'text-foreground'
                              : 'text-muted-foreground'
                          )}
                        />
                        <div className="flex-1 min-w-0">
                          <div className="text-[12px] font-mono truncate">
                            {wt.branch || wt.name || wt.id}
                          </div>
                          {wt.name && wt.branch && wt.name !== wt.branch && (
                            <div className="text-[10.5px] text-muted-foreground truncate">
                              {wt.name}
                            </div>
                          )}
                        </div>
                        {dotKind && (
                          <StatusDot
                            kind={dotKind}
                            pulse={dotKind === 'working'}
                            size="xs"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Prominent Private Fork Studio Section (All 10 Pages) */}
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
                                  ? 'bg-card text-foreground border border-ai-action/30 [box-shadow:var(--shadow-card),var(--highlight-rim)] font-medium'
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
                ? 'bg-card text-foreground border border-border [box-shadow:var(--shadow-card)]'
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
        subtitle="Creates a new git worktree on your remote Orca host."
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
              Repository
            </label>
            <select
              value={selectedRepoId}
              onChange={(e) => setSelectedRepoId(e.target.value)}
              className="w-full h-10 px-3 rounded-[10px] bg-surface border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            >
              {repos.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name || r.path || r.id}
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
