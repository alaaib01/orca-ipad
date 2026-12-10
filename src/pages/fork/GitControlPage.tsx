import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  CloudDownload,
  FolderGit2,
  GitBranch,
  Upload,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { useConnectionStore, useWorkspaceStore } from '@/state';
import {
  Badge,
  Button,
  EmptyState,
  SegmentedControl,
} from '@/components/ui';
import { PageFrame } from '../PageShell';
import { BranchesTab } from './git-control/BranchesTab';
import { ChangesTab } from './git-control/ChangesTab';
import { ConflictsTab } from './git-control/ConflictsTab';
import { GraphTab } from './git-control/GraphTab';
import { PipelinesTab } from './git-control/PipelinesTab';
import { ReflogTab } from './git-control/ReflogTab';
import { ReviewsTab } from './git-control/ReviewsTab';
import { StashesTab } from './git-control/StashesTab';
import { WorktreesTab } from './git-control/WorktreesTab';
import {
  normalizePath,
  normalizeRepoState,
  pathBasename,
  type GitControlTabId,
  type GitRepoState,
} from './git-control/types';

export function GitControlPage() {
  const connStatus = useConnectionStore((s) => s.status);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const repos = useWorkspaceStore((s) => s.repos);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);

  const [overrideCwd, setOverrideCwd] = useState<string>('');
  const [tab, setTab] = useState<GitControlTabId>('changes');
  const [repoState, setRepoState] = useState<GitRepoState | null>(null);
  const [loadingState, setLoadingState] = useState(false);
  const [netBusy, setNetBusy] = useState<'fetch' | 'pull' | 'push' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Live badge counts populated by active tabs & initial state probe
  const [changesCount, setChangesCount] = useState<number | null>(null);
  const [branchCount, setBranchCount] = useState<number | null>(null);
  const [worktreeCount, setWorktreeCount] = useState<number | null>(null);
  const [conflictCount, setConflictCount] = useState<number>(0);

  // Build deduplicated repo/worktree options for the header picker
  const cwdOptions = useMemo(() => {
    const seen = new Set<string>();
    const items: Array<{ path: string; label: string }> = [];

    const addOption = (rawPath: string | null | undefined, label: string) => {
      if (!rawPath) return;
      const norm = normalizePath(rawPath);
      if (!norm || seen.has(norm)) return;
      seen.add(norm);
      items.push({ path: norm, label });
    };

    if (overrideCwd) {
      addOption(overrideCwd, `${pathBasename(overrideCwd)} (inspected)`);
    }
    const repoNameById = new Map(repos.map((r) => [r.id, r.displayName || r.name]));
    const wtLabel = (wt: (typeof worktrees)[number]) => {
      const repoName = repoNameById.get(wt.repoId);
      const name = wt.displayName || wt.name;
      const branch = (wt.branch || '').replace(/^refs\/heads\//, '');
      const tail = branch && branch !== name ? `${name} · ${branch}` : name;
      return repoName && repoName !== name ? `${repoName} / ${tail}` : tail;
    };
    if (activeWorktreePath) {
      const matched = worktrees.find(
        (w) => normalizePath(w.path) === normalizePath(activeWorktreePath),
      );
      addOption(activeWorktreePath, matched ? wtLabel(matched) : pathBasename(activeWorktreePath));
    }
    for (const wt of worktrees) {
      if (wt.workspaceKind === 'folder-workspace' || wt.isArchived) continue;
      addOption(wt.path, wtLabel(wt));
    }
    for (const r of repos) {
      if (r.kind === 'folder') continue;
      addOption(r.path, r.displayName || r.name);
    }
    return items;
  }, [overrideCwd, activeWorktreePath, worktrees, repos]);

  // Keep effective cwd synchronized with active workspace unless user explicitly chose another
  const effectiveCwd = useMemo(() => {
    if (overrideCwd) return overrideCwd;
    if (activeWorktreePath) return normalizePath(activeWorktreePath);
    return cwdOptions[0]?.path ?? '';
  }, [overrideCwd, activeWorktreePath, cwdOptions]);

  // Reset override if workspace switches explicitly via sidebar
  useEffect(() => {
    setOverrideCwd('');
  }, [activeWorktreePath]);

  const loadRepoState = useCallback(async () => {
    if (connStatus !== 'connected' || !effectiveCwd) {
      setRepoState(null);
      return;
    }
    setLoadingState(true);
    try {
      const res = await forkApi.gitControl.repoState(effectiveCwd);
      const parsed = normalizeRepoState(res);
      setRepoState(parsed);
      if (parsed && !parsed.hasConflicts) {
        setConflictCount(0);
      }
    } catch (err) {
      setRepoState(null);
      setError(err instanceof Error ? err.message : 'Failed to inspect Git repository state');
    } finally {
      setLoadingState(false);
    }
  }, [connStatus, effectiveCwd]);

  useEffect(() => {
    setError(null);
    setChangesCount(null);
    setBranchCount(null);
    setWorktreeCount(null);
    setConflictCount(0);
    void loadRepoState();
  }, [loadRepoState]);

  const triggerRefreshAll = useCallback(() => {
    setError(null);
    void loadRepoState();
    setRefreshTick((t) => t + 1);
  }, [loadRepoState]);

  const handleNetOp = async (kind: 'fetch' | 'pull' | 'push') => {
    if (!effectiveCwd) return;
    setNetBusy(kind);
    setError(null);
    try {
      if (kind === 'fetch') {
        await forkApi.gitControl.fetch(effectiveCwd, { all: true, prune: true });
      } else if (kind === 'pull') {
        await forkApi.gitControl.pull(effectiveCwd);
      } else {
        await forkApi.gitControl.push(effectiveCwd);
      }
      triggerRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Git ${kind} failed`);
    } finally {
      setNetBusy(null);
    }
  };

  const handleInspectCwd = useCallback((nextCwd: string) => {
    setOverrideCwd(normalizePath(nextCwd));
    setTab('changes');
  }, []);

  const handleStatusCounts = useCallback(
    (counts: { total: number; conflicted: number }) => {
      setChangesCount(counts.total);
      setConflictCount(counts.conflicted);
    },
    [],
  );

  const branchLabel = repoState
    ? repoState.detached
      ? `HEAD@${repoState.headHash?.slice(0, 7) ?? 'detached'}`
      : repoState.branch ?? 'HEAD'
    : null;

  return (
    <PageFrame
      title="Git Control"
      subtitle={effectiveCwd || 'Select a repository or worktree to inspect'}
      icon={<GitBranch className="w-4 h-4" />}
      loading={loadingState || netBusy !== null}
      error={error}
      onRefresh={triggerRefreshAll}
      onClearError={() => setError(null)}
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Repository / Worktree Switcher */}
          {cwdOptions.length > 0 && (
            <select
              aria-label="Select repository or worktree"
              value={effectiveCwd}
              onChange={(e) => setOverrideCwd(e.target.value)}
              className="h-7 max-w-[200px] sm:max-w-[240px] px-2 rounded-[7px] bg-surface border border-border text-[11.5px] font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring/35 truncate"
            >
              {cwdOptions.map((opt) => (
                <option key={opt.path} value={opt.path}>
                  {opt.label}
                </option>
              ))}
            </select>
          )}

          {branchLabel && (
            <Badge variant="outline" className="font-mono max-w-[160px] truncate hidden md:inline-flex">
              <GitBranch className="w-3 h-3 shrink-0" />
              <span className="truncate">{branchLabel}</span>
            </Badge>
          )}

          {repoState && (repoState.ahead > 0 || repoState.behind > 0) && (
            <Badge variant="unread" className="font-mono orca-tabular">
              ↑{repoState.ahead} ↓{repoState.behind}
            </Badge>
          )}

          {repoState && repoState.sequencer !== 'none' && (
            <Badge variant="warning" className="uppercase">
              <AlertTriangle className="w-3 h-3" />
              {repoState.sequencer}
            </Badge>
          )}

          <Button
            size="xs"
            variant="outline"
            loading={netBusy === 'fetch'}
            disabled={!effectiveCwd || netBusy !== null}
            icon={<CloudDownload className="w-3.5 h-3.5" />}
            onClick={() => void handleNetOp('fetch')}
          >
            Fetch
          </Button>
          <Button
            size="xs"
            variant="outline"
            loading={netBusy === 'pull'}
            disabled={!effectiveCwd || netBusy !== null}
            icon={<ArrowDownToLine className="w-3.5 h-3.5" />}
            onClick={() => void handleNetOp('pull')}
          >
            Pull
          </Button>
          <Button
            size="xs"
            variant="secondary"
            loading={netBusy === 'push'}
            disabled={!effectiveCwd || netBusy !== null}
            icon={<Upload className="w-3.5 h-3.5" />}
            onClick={() => void handleNetOp('push')}
          >
            Push
          </Button>
        </div>
      }
      toolbar={
        <SegmentedControl<GitControlTabId>
          size="sm"
          value={tab}
          onChange={(nextTab) => {
            setError(null);
            setTab(nextTab);
          }}
          options={[
            {
              value: 'changes',
              label: 'Changes',
              badge: changesCount !== null ? changesCount : undefined,
            },
            { value: 'graph', label: 'Graph' },
            {
              value: 'branches',
              label: 'Branches',
              badge: branchCount !== null ? branchCount : undefined,
            },
            {
              value: 'worktrees',
              label: 'Worktrees',
              badge: worktreeCount !== null ? worktreeCount : undefined,
            },
            { value: 'stashes', label: 'Stashes' },
            { value: 'reflog', label: 'Reflog' },
            {
              value: 'conflicts',
              label: 'Conflicts',
              badge:
                conflictCount > 0 || repoState?.hasConflicts
                  ? Math.max(conflictCount, 1)
                  : undefined,
            },
            { value: 'reviews', label: 'Reviews' },
            { value: 'pipelines', label: 'Pipelines' },
          ]}
        />
      }
    >
      {!effectiveCwd ? (
        <EmptyState
          icon={<FolderGit2 className="w-7 h-7" />}
          title="No active Git repository"
          description="Select a worktree from the sidebar or pair with a Nexora host that has Git repositories configured."
        />
      ) : tab === 'changes' ? (
        <ChangesTab
          cwd={effectiveCwd}
          refreshTick={refreshTick}
          onMutated={triggerRefreshAll}
          onStatusCounts={handleStatusCounts}
          onOpenConflictsTab={() => setTab('conflicts')}
          onError={setError}
        />
      ) : tab === 'graph' ? (
        <GraphTab
          cwd={effectiveCwd}
          refreshTick={refreshTick}
          onMutated={triggerRefreshAll}
          onError={setError}
        />
      ) : tab === 'branches' ? (
        <BranchesTab
          cwd={effectiveCwd}
          refreshTick={refreshTick}
          onMutated={triggerRefreshAll}
          onBranchCount={setBranchCount}
          onError={setError}
        />
      ) : tab === 'worktrees' ? (
        <WorktreesTab
          cwd={effectiveCwd}
          refreshTick={refreshTick}
          onInspectCwd={handleInspectCwd}
          onWorktreeCount={setWorktreeCount}
          onMutated={triggerRefreshAll}
          onError={setError}
        />
      ) : tab === 'stashes' ? (
        <StashesTab
          cwd={effectiveCwd}
          refreshTick={refreshTick}
          onMutated={triggerRefreshAll}
          onError={setError}
        />
      ) : tab === 'reflog' ? (
        <ReflogTab
          cwd={effectiveCwd}
          sequencer={repoState?.sequencer ?? 'none'}
          refreshTick={refreshTick}
          onMutated={triggerRefreshAll}
          onError={setError}
        />
      ) : tab === 'conflicts' ? (
        <ConflictsTab
          cwd={effectiveCwd}
          sequencer={repoState?.sequencer ?? 'none'}
          refreshTick={refreshTick}
          onMutated={triggerRefreshAll}
          onConflictCount={setConflictCount}
          onError={setError}
        />
      ) : tab === 'reviews' ? (
        <ReviewsTab
          cwd={effectiveCwd}
          currentBranch={repoState?.branch ?? null}
          refreshTick={refreshTick}
          onMutated={triggerRefreshAll}
          onError={setError}
        />
      ) : (
        <PipelinesTab
          cwd={effectiveCwd}
          refreshTick={refreshTick}
          onError={setError}
        />
      )}
    </PageFrame>
  );
}
