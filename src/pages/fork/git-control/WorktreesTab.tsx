import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  FolderGit2,
  GitBranch,
  Lock,
  Plus,
  Scissors,
  Terminal,
  Trash2,
  Unlock,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { useUiStore, useWorkspaceStore } from '@/state';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  Modal,
  SegmentedControl,
  StatusDot,
  cn,
} from '@/components/ui';
import {
  normalizePath,
  normalizeRefs,
  normalizeWorktrees,
  pathBasename,
  type GitRefEntry,
  type GitWorktreeEntry,
} from './types';

export interface WorktreesTabProps {
  cwd: string;
  refreshTick: number;
  onInspectCwd: (nextCwd: string) => void;
  onWorktreeCount?: (count: number) => void;
  onMutated: () => void;
  onError: (msg: string | null) => void;
}

export function WorktreesTab({
  cwd,
  refreshTick,
  onInspectCwd,
  onWorktreeCount,
  onMutated,
  onError,
}: WorktreesTabProps) {
  const storeWorktrees = useWorkspaceStore((s) => s.worktrees);
  const selectWorktree = useWorkspaceStore((s) => s.selectWorktree);
  const refreshWorkspaces = useWorkspaceStore((s) => s.refresh);
  const setActiveView = useUiStore((s) => s.setActiveView);

  const [worktrees, setWorktrees] = useState<GitWorktreeEntry[]>([]);
  const [refs, setRefs] = useState<GitRefEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  // Add Worktree Modal
  const [addOpen, setAddOpen] = useState(false);
  const [branchMode, setBranchMode] = useState<'new' | 'existing'>('new');
  const [wtPath, setWtPath] = useState('');
  const [newBranch, setNewBranch] = useState('');
  const [existingBranch, setExistingBranch] = useState('');
  const [baseRef, setBaseRef] = useState('');

  // Remove Worktree Modal
  const [removeTarget, setRemoveTarget] = useState<GitWorktreeEntry | null>(null);
  const [forceRemove, setForceRemove] = useState(false);

  const loadWorktrees = useCallback(async () => {
    if (!cwd) return;
    setLoading(true);
    try {
      const [wtRes, refsRes] = await Promise.all([
        forkApi.gitControl.worktreesList(cwd),
        forkApi.gitControl.refs(cwd).catch(() => ({ refs: [] })),
      ]);
      const list = normalizeWorktrees(wtRes);
      setWorktrees(list);
      setRefs(normalizeRefs(refsRes));
      onWorktreeCount?.(list.length);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to list Git worktrees');
    } finally {
      setLoading(false);
    }
  }, [cwd, onWorktreeCount, onError]);

  useEffect(() => {
    void loadWorktrees();
  }, [loadWorktrees, refreshTick]);

  // Correlate with workspaceStore by normalized path
  const workspaceByPath = useMemo(() => {
    const map = new Map<string, (typeof storeWorktrees)[number]>();
    for (const wt of storeWorktrees) {
      if (wt.path) map.set(normalizePath(wt.path), wt);
    }
    return map;
  }, [storeWorktrees]);

  const normalizedCwd = normalizePath(cwd);
  const localBranches = useMemo(
    () => refs.filter((r) => r.kind === 'local'),
    [refs],
  );

  // Suggest sibling path when opening Add modal
  const openAddModal = () => {
    const clean = normalizePath(cwd);
    const parent = clean.slice(0, Math.max(0, clean.lastIndexOf('/')));
    const baseName = pathBasename(clean) || 'repo';
    setWtPath(parent ? `${parent}/${baseName}-wt` : `${clean}-wt`);
    setNewBranch('');
    setExistingBranch(localBranches[0]?.name ?? '');
    setBaseRef('');
    setBranchMode('new');
    setAddOpen(true);
  };

  const handleAdd = async () => {
    if (!wtPath.trim()) return;
    setBusyKey('add');
    onError(null);
    try {
      await forkApi.gitControl.worktreeAdd(cwd, {
        path: wtPath.trim(),
        ...(branchMode === 'new' && newBranch.trim()
          ? { newBranch: newBranch.trim(), base: baseRef.trim() || undefined }
          : branchMode === 'existing' && existingBranch.trim()
            ? { branch: existingBranch.trim() }
            : {}),
      });
      setAddOpen(false);
      await Promise.allSettled([loadWorktrees(), refreshWorkspaces()]);
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to add worktree');
    } finally {
      setBusyKey(null);
    }
  };

  const handlePrune = async () => {
    setBusyKey('prune');
    onError(null);
    try {
      await forkApi.gitControl.worktreePrune(cwd);
      await Promise.allSettled([loadWorktrees(), refreshWorkspaces()]);
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to prune worktrees');
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleLock = async (wt: GitWorktreeEntry) => {
    const key = `lock:${wt.path}`;
    setBusyKey(key);
    onError(null);
    try {
      await forkApi.gitControl.worktreeLock(cwd, wt.path, !wt.locked);
      await loadWorktrees();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update worktree lock');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveConfirm = async () => {
    if (!removeTarget) return;
    const key = `remove:${removeTarget.path}`;
    setBusyKey(key);
    onError(null);
    try {
      await forkApi.gitControl.worktreeRemove(cwd, removeTarget.path, forceRemove);
      setRemoveTarget(null);
      setForceRemove(false);
      await Promise.allSettled([loadWorktrees(), refreshWorkspaces()]);
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to remove worktree');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCopyPath = async (p: string) => {
    const ok = await nativeBridge.copyText(p);
    if (ok) {
      nativeBridge.haptic('light');
      setCopiedPath(p);
      window.setTimeout(() => {
        setCopiedPath((prev) => (prev === p ? null : prev));
      }, 1600);
    }
  };

  const handleOpenInWorkbench = (wt: GitWorktreeEntry) => {
    const matched = workspaceByPath.get(normalizePath(wt.path));
    if (matched) {
      selectWorktree(matched.id);
    } else {
      onInspectCwd(wt.path);
    }
    setActiveView('workbench');
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Header Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-border bg-card/55 shrink-0">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <FolderGit2 className="w-4 h-4 text-ai-action" />
          <span className="font-medium text-foreground orca-tabular">
            {worktrees.length} {worktrees.length === 1 ? 'Worktree' : 'Worktrees'}
          </span>
          <span className="hidden sm:inline">· Linked git worktrees for this repository</span>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            loading={busyKey === 'prune'}
            disabled={busyKey !== null}
            icon={<Scissors className="w-3.5 h-3.5" />}
            onClick={() => void handlePrune()}
          >
            Prune
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<Plus className="w-3.5 h-3.5" />}
            onClick={openAddModal}
          >
            Add Worktree
          </Button>
        </div>
      </div>

      {/* Worktree Cards Grid */}
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 md:p-5">
        {loading && worktrees.length === 0 ? (
          <LoadingState label="Loading worktrees…" />
        ) : worktrees.length === 0 ? (
          <EmptyState
            icon={<FolderGit2 className="w-6 h-6" />}
            title="No git worktrees found"
            description="Add a linked worktree to work on multiple branches in parallel without switching checkouts."
            action={
              <Button size="sm" variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={openAddModal}>
                Add Worktree
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
            {worktrees.map((wt) => {
              const norm = normalizePath(wt.path);
              const isCurrent = norm === normalizedCwd;
              const matchedWs = workspaceByPath.get(norm);
              const shortHead = wt.head ? wt.head.slice(0, 8) : '';
              const agentDot =
                matchedWs?.agentStatus === 'question'
                  ? 'question'
                  : matchedWs?.agentStatus === 'working'
                    ? 'working'
                    : matchedWs?.agentStatus === 'unread'
                      ? 'unread'
                      : null;

              return (
                <div
                  key={wt.path}
                  className={cn(
                    'orca-card rounded-xl p-4 flex flex-col gap-3 transition-colors',
                    isCurrent && 'border-success/40 bg-success/[0.03]',
                  )}
                >
                  {/* Top Row: Branch & Status Badges */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={wt.branch ? 'ai' : 'warning'} className="font-mono">
                          <GitBranch className="w-3 h-3" />
                          {wt.branch ?? 'Detached HEAD'}
                        </Badge>
                        {shortHead && (
                          <span className="font-mono text-[11px] text-muted-foreground orca-tabular">
                            {shortHead}
                          </span>
                        )}
                      </div>

                      <div className="text-xs font-semibold text-foreground truncate">
                        {matchedWs?.displayName ?? pathBasename(wt.path)}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-1 shrink-0">
                      {isCurrent && <Badge variant="success">Current</Badge>}
                      {wt.bare && <Badge variant="neutral">Bare</Badge>}
                      {wt.locked && (
                        <Badge variant="warning">
                          <Lock className="w-2.5 h-2.5" />
                          Locked
                        </Badge>
                      )}
                      {wt.prunable && <Badge variant="danger">Prunable</Badge>}
                    </div>
                  </div>

                  {/* Full Path + Live Orca Workspace Telemetry */}
                  <div className="space-y-1.5">
                    <div
                      className="font-mono text-[11px] text-muted-foreground bg-surface/65 border border-border/70 rounded-lg px-2.5 py-1.5 break-all"
                      title={wt.path}
                    >
                      {wt.path}
                    </div>

                    {matchedWs && (
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        {agentDot && (
                          <span className="inline-flex items-center gap-1.5 text-foreground font-medium">
                            <StatusDot kind={agentDot} pulse={agentDot === 'working'} size="xs" />
                            {matchedWs.agentStatus === 'question'
                              ? 'Needs input'
                              : matchedWs.agentStatus === 'working'
                                ? 'Agent running'
                                : 'Unread'}
                          </span>
                        )}
                        {typeof matchedWs.liveTerminalCount === 'number' &&
                          matchedWs.liveTerminalCount > 0 && (
                            <Badge variant="neutral" className="orca-tabular">
                              <Terminal className="w-2.5 h-2.5" />
                              {matchedWs.liveTerminalCount} live
                            </Badge>
                          )}
                        {matchedWs.linkedPRNumber && (
                          <Badge variant="unread">PR #{matchedWs.linkedPRNumber}</Badge>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Action Bar */}
                  <div className="pt-2 border-t border-border/60 flex flex-wrap items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="primary"
                      icon={<Terminal className="w-3 h-3" />}
                      onClick={() => handleOpenInWorkbench(wt)}
                    >
                      Open in Workbench
                    </Button>

                    {!isCurrent && (
                      <Button
                        size="xs"
                        variant="secondary"
                        icon={<Eye className="w-3 h-3" />}
                        onClick={() => onInspectCwd(wt.path)}
                      >
                        Inspect Here
                      </Button>
                    )}

                    <Button
                      size="xs"
                      variant="outline"
                      loading={busyKey === `lock:${wt.path}`}
                      disabled={busyKey !== null || wt.bare}
                      icon={wt.locked ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                      onClick={() => void handleToggleLock(wt)}
                    >
                      {wt.locked ? 'Unlock' : 'Lock'}
                    </Button>

                    <Button
                      size="xs"
                      variant="outline"
                      icon={
                        copiedPath === wt.path ? (
                          <Check className="w-3 h-3 text-success" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )
                      }
                      onClick={() => void handleCopyPath(wt.path)}
                    >
                      {copiedPath === wt.path ? 'Copied' : 'Copy Path'}
                    </Button>

                    <Button
                      size="xs"
                      variant="danger"
                      className="ml-auto"
                      disabled={isCurrent || wt.bare || busyKey !== null}
                      title={
                        isCurrent
                          ? 'Cannot remove the currently inspected worktree'
                          : 'Remove worktree'
                      }
                      icon={<Trash2 className="w-3 h-3" />}
                      onClick={() => {
                        setRemoveTarget(wt);
                        setForceRemove(false);
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add Worktree Modal */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Git Worktree"
        subtitle="Create a new linked working directory for this repository"
        maxWidthClass="max-w-lg"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={busyKey === 'add'}
              disabled={
                !wtPath.trim() ||
                (branchMode === 'new' ? !newBranch.trim() : !existingBranch.trim())
              }
              onClick={() => void handleAdd()}
            >
              Add Worktree
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="space-y-1">
            <label className="text-xs font-medium text-foreground">Worktree Directory Path</label>
            <input
              value={wtPath}
              onChange={(e) => setWtPath(e.target.value)}
              placeholder="/path/to/new-worktree"
              className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
            />
          </div>

          <SegmentedControl<'new' | 'existing'>
            value={branchMode}
            onChange={setBranchMode}
            fullWidth
            options={[
              { value: 'new', label: 'Create New Branch' },
              { value: 'existing', label: 'Existing Branch' },
            ]}
          />

          {branchMode === 'new' ? (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">New Branch Name</label>
                <input
                  value={newBranch}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewBranch(val);
                  }}
                  placeholder="feat/parallel-task"
                  className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Base Ref (optional)</label>
                <input
                  value={baseRef}
                  onChange={(e) => setBaseRef(e.target.value)}
                  placeholder="HEAD, main, or commit hash"
                  className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-1">
              <label className="text-xs font-medium text-foreground">Existing Branch</label>
              {localBranches.length > 0 ? (
                <select
                  value={existingBranch}
                  onChange={(e) => setExistingBranch(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs font-mono text-foreground focus:outline-none"
                >
                  {localBranches.map((b) => (
                    <option key={b.fullName} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={existingBranch}
                  onChange={(e) => setExistingBranch(e.target.value)}
                  placeholder="branch-name"
                  className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none"
                />
              )}
            </div>
          )}
        </div>
      </Modal>

      {/* Remove Worktree Confirmation Modal */}
      <Modal
        open={removeTarget !== null}
        onClose={() => setRemoveTarget(null)}
        title="Remove Worktree?"
        subtitle={removeTarget?.branch ?? removeTarget?.path}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setRemoveTarget(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              loading={busyKey === `remove:${removeTarget?.path}`}
              onClick={() => void handleRemoveConfirm()}
            >
              Remove Worktree
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground leading-relaxed">
            Remove linked worktree at:
          </p>
          <div className="font-mono text-[11px] bg-surface rounded-lg px-2.5 py-2 border border-border break-all text-foreground">
            {removeTarget?.path}
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={forceRemove}
              onChange={(e) => setForceRemove(e.target.checked)}
              className="rounded accent-primary"
            />
            <span>Force remove (even with uncommitted or untracked files)</span>
          </label>
        </div>
      </Modal>
    </div>
  );
}
