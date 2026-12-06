import React, { useMemo, useState } from 'react';
import {
  Bot,
  ChevronDown,
  ChevronRight,
  FolderGit2,
  GitBranch,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import { useUiStore, useWorkspaceStore } from '@/state';
import { nativeBridge } from '@/native/bridge';
import {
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
    const repoMap = new Map<string, { id: string; name: string; path?: string; items: typeof worktrees }>();
    for (const repo of repos) {
      repoMap.set(repo.id, { id: repo.id, name: repo.name || repo.id, path: repo.path, items: [] });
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
      setCreateErr(err instanceof Error ? err.message : 'Failed to create worktree');
    } finally {
      setCreating(false);
    }
  };

  return (
    <aside
      aria-label="Workspace Sidebar"
      className={cn(
        'h-full bg-worktree-sidebar border-r border-border flex flex-col select-none shrink-0',
        tier === 'large' ? 'w-[272px]' : 'w-[264px]'
      )}
    >
      {/* Top Search / Command Palette Trigger */}
      <div className="p-2.5 border-b border-border shrink-0">
        <button
          type="button"
          onClick={() => {
            nativeBridge.haptic('light');
            setCommandPaletteOpen(true);
          }}
          className="w-full h-9 px-2.5 rounded-lg bg-card border border-border flex items-center justify-between gap-2 text-xs text-muted-foreground hover-surface hover-text-fg cursor-pointer"
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Search or jump to…</span>
          </span>
          <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-surface border border-border shrink-0">
            ⌘K
          </kbd>
        </button>
      </div>

      {/* Scrollable sidebar body */}
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll px-2 py-2 space-y-4 pb-safe">
        {/* Compact-only Core Views quick nav (since IconRail is hidden on <=768px) */}
        {tier === 'compact' && (
          <section>
            <div className="px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
              Navigation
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
                      'flex items-center gap-2 px-2.5 h-9 rounded-lg text-xs font-medium cursor-pointer transition-colors',
                      active
                        ? 'bg-muted text-foreground'
                        : 'text-muted-foreground hover-surface hover-text-fg'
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
        <section>
          <div className="flex items-center justify-between px-2 pb-1">
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
              Projects &amp; Worktrees
            </span>
            <div className="flex items-center gap-0.5">
              <IconButton
                label="Refresh workspaces"
                size="xs"
                onClick={() => void refresh()}
              >
                <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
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
            <div className="px-1 py-1">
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
            <div className="space-y-2.5">
              {groupedWorktrees.map((group) => (
                <div key={group.id} className="space-y-0.5">
                  <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium text-muted-foreground">
                    <FolderGit2 className="w-3.5 h-3.5 shrink-0 opacity-75" />
                    <span className="truncate">{group.name}</span>
                    <span className="ml-auto text-[10px] opacity-60">{group.items.length}</span>
                  </div>
                  {group.items.map((wt) => {
                    const isSelected = activeWorktreeId === wt.id && activeView === 'workbench';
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
                          'w-full flex items-center gap-2 pl-4 pr-2.5 min-h-[36px] py-1.5 rounded-lg text-left transition-colors cursor-pointer',
                          isSelected
                            ? 'bg-muted text-foreground font-medium'
                            : 'text-foreground/80 hover-surface'
                        )}
                      >
                        <GitBranch className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                        <div className="flex-1 min-w-0">
                          <div className="text-xs truncate">{wt.branch || wt.name || wt.id}</div>
                          {wt.name && wt.branch && wt.name !== wt.branch && (
                            <div className="text-[10.5px] text-muted-foreground truncate">{wt.name}</div>
                          )}
                        </div>
                        {dotKind && (
                          <StatusDot kind={dotKind} pulse={dotKind === 'working'} size="xs" />
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Bots quick access */}
        <section>
          <button
            type="button"
            onClick={() => {
              nativeBridge.haptic('light');
              setActiveView('bots');
              onNavigate?.();
            }}
            className={cn(
              'w-full flex items-center gap-2.5 px-2.5 min-h-[36px] rounded-lg text-xs font-medium cursor-pointer transition-colors',
              activeView === 'bots'
                ? 'bg-muted text-foreground'
                : 'text-foreground/80 hover-surface'
            )}
          >
            <Bot className="w-4 h-4 text-ai-action shrink-0" />
            <span>Bots</span>
          </button>
        </section>

        {/* Private Fork Collapsible Groups */}
        <section className="space-y-2 pt-2 border-t border-border/70">
          {FORK_NAV_GROUPS.map((group) => {
            const visibleItems = group.items.filter((item) =>
              isForkFeatureEnabled(featureFlags as unknown as Record<string, boolean>, item.flagKey)
            );
            if (visibleItems.length === 0) return null;
            const isOpen = forkGroupsOpen[group.key] ?? true;

            return (
              <div key={group.key}>
                <button
                  type="button"
                  onClick={() => toggleForkGroup(group.key)}
                  className="w-full flex items-center gap-1.5 px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground hover-text-fg cursor-pointer"
                >
                  {isOpen ? (
                    <ChevronDown className="w-3 h-3 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3 h-3 shrink-0" />
                  )}
                  <span>{group.label}</span>
                </button>

                {isOpen && (
                  <div className="mt-0.5 space-y-0.5">
                    {visibleItems.map((item) => {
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
                            'w-full flex items-center gap-2.5 px-2.5 min-h-[34px] py-1 rounded-lg text-xs transition-colors cursor-pointer',
                            isActive
                              ? 'bg-muted text-foreground font-medium'
                              : 'text-foreground/80 hover-surface'
                          )}
                        >
                          <Icon className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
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
              Create
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleCreateWorktree(e)} className="space-y-3">
          {createErr && <ErrorBanner message={createErr} />}
          <div className="space-y-1">
            <label className="block text-xs font-medium text-foreground">Repository</label>
            <select
              value={selectedRepoId}
              onChange={(e) => setSelectedRepoId(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg bg-surface border border-border text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            >
              {repos.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name || r.path || r.id}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-medium text-foreground">
              Branch Name <span className="text-muted-foreground font-normal">(optional)</span>
            </label>
            <input
              type="text"
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              placeholder="feat/ipad-workstation"
              className="w-full h-9 px-2.5 rounded-lg bg-surface border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-medium text-foreground">
              Base Branch <span className="text-muted-foreground font-normal">(optional)</span>
            </label>
            <input
              type="text"
              value={baseBranch}
              onChange={(e) => setBaseBranch(e.target.value)}
              placeholder="main"
              className="w-full h-9 px-2.5 rounded-lg bg-surface border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>
        </form>
      </Modal>
    </aside>
  );
}
