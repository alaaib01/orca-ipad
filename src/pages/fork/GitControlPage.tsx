import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  History,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react';
import { forkApi, gitApi, type GitStatus } from '@/rpc';
import { useConnectionStore, useWorkspaceStore } from '@/state';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  SegmentedControl,
  cn,
} from '@/components/ui';
import { DiffViewer } from '@/components/DiffViewer';
import { GitGraphPane } from '@/workbench/GitGraphPane';
import { PageFrame } from '../PageShell';

type GitControlTab =
  | 'changes'
  | 'graph'
  | 'branches'
  | 'stashes'
  | 'reflog'
  | 'conflicts'
  | 'reviews'
  | 'pipelines'
  | 'worktrees';

function extractList<T = Record<string, unknown>>(res: unknown, ...keys: string[]): T[] {
  if (Array.isArray(res)) return res as T[];
  if (res && typeof res === 'object') {
    const obj = res as Record<string, unknown>;
    for (const k of keys) {
      if (Array.isArray(obj[k])) return obj[k] as T[];
    }
  }
  return [];
}

export function GitControlPage() {
  const connStatus = useConnectionStore((s) => s.status);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);

  const worktreeSelector = useMemo(
    () => (activeWorktreeId ? `id:${activeWorktreeId}` : activeWorktreePath ?? ''),
    [activeWorktreeId, activeWorktreePath],
  );
  const repoPath = activeWorktreePath ?? '';

  const [tab, setTab] = useState<GitControlTab>('changes');
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [branches, setBranches] = useState<string[]>([]);
  const [currentBranch, setCurrentBranch] = useState<string | null>(null);
  const [stashes, setStashes] = useState<Record<string, unknown>[]>([]);
  const [reflog, setReflog] = useState<Record<string, unknown>[]>([]);
  const [conflicts, setConflicts] = useState<Record<string, unknown>[]>([]);
  const [reviews, setReviews] = useState<Record<string, unknown>[]>([]);
  const [pipelines, setPipelines] = useState<Record<string, unknown>[]>([]);

  const [selectedFile, setSelectedFile] = useState<{ path: string; staged: boolean } | null>(null);
  const [diffText, setDiffText] = useState('');
  const [commitMessage, setCommitMessage] = useState('');
  const [newBranchName, setNewBranchName] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedFileRef = useRef(selectedFile);
  selectedFileRef.current = selectedFile;

  const loadDiff = useCallback(
    async (filePath: string, staged: boolean) => {
      if (!worktreeSelector) return;
      try {
        const res = await gitApi.diff(worktreeSelector, filePath, staged);
        setDiffText(res.patch ?? '');
      } catch (err) {
        setDiffText('');
        setError(err instanceof Error ? err.message : 'Failed to load diff');
      }
    },
    [worktreeSelector],
  );

  const load = useCallback(async () => {
    if (connStatus !== 'connected' || !worktreeSelector) return;
    setLoading(true);
    setError(null);
    try {
      const [statusRes, branchRes] = await Promise.all([
        gitApi.status(worktreeSelector),
        gitApi.localBranches(worktreeSelector).catch(() => ({ current: null, branches: [] })),
      ]);
      setStatus(statusRes);
      setBranches(branchRes.branches);
      setCurrentBranch(branchRes.current ?? statusRes.branch ?? null);

      if (tab === 'changes' && statusRes.entries.length > 0) {
        const current = selectedFileRef.current;
        const stillExists =
          current && statusRes.entries.some((e) => e.path === current.path && e.staged === current.staged);
        const target = stillExists
          ? current
          : { path: statusRes.entries[0]!.path, staged: statusRes.entries[0]!.staged };
        setSelectedFile(target);
        void loadDiff(target.path, target.staged);
      } else if (tab === 'changes') {
        setSelectedFile(null);
        setDiffText('');
      }

      if (repoPath) {
        if (tab === 'stashes') {
          const res = await forkApi.gitControl.stashList(repoPath);
          setStashes(extractList(res, 'stashes', 'items'));
        } else if (tab === 'reflog') {
          const res = await forkApi.gitControl.reflogList(repoPath, 60);
          setReflog(extractList(res, 'entries', 'items', 'reflog'));
        } else if (tab === 'conflicts') {
          const res = await forkApi.gitControl.conflictsList(repoPath);
          setConflicts(extractList(res, 'conflicts', 'files', 'items'));
        } else if (tab === 'reviews') {
          const res = await forkApi.gitControl.forgeListReviews(repoPath);
          setReviews(extractList(res, 'reviews', 'pullRequests', 'items'));
        } else if (tab === 'pipelines') {
          const res = await forkApi.gitControl.pipelinesList(repoPath);
          setPipelines(extractList(res, 'pipelines', 'runs', 'items'));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Git Control data');
    } finally {
      setLoading(false);
    }
  }, [connStatus, worktreeSelector, repoPath, tab, loadDiff]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleStageToggle = async (path: string, staged: boolean) => {
    if (!worktreeSelector) return;
    setBusy(true);
    try {
      if (staged) {
        await gitApi.unstage(worktreeSelector, path);
      } else {
        await gitApi.stage(worktreeSelector, path);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update staging');
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!worktreeSelector || !commitMessage.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await gitApi.commit(worktreeSelector, commitMessage.trim());
      setCommitMessage('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Commit failed');
    } finally {
      setBusy(false);
    }
  };

  const handleAiCommitMessage = async () => {
    if (!worktreeSelector) return;
    setBusy(true);
    try {
      const res = await gitApi.generateCommitMessage(worktreeSelector);
      if (res?.message) setCommitMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate commit message');
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchBranch = async (branch: string) => {
    if (!worktreeSelector) return;
    setBusy(true);
    try {
      await gitApi.switchBranch(worktreeSelector, branch, 'local');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to switch to ${branch}`);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBranch = async () => {
    if (!worktreeSelector || !newBranchName.trim()) return;
    setBusy(true);
    try {
      await gitApi.createBranch(worktreeSelector, newBranchName.trim());
      setNewBranchName('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create branch');
    } finally {
      setBusy(false);
    }
  };

  const handlePush = async () => {
    if (!worktreeSelector) return;
    setBusy(true);
    try {
      await gitApi.push(worktreeSelector);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Push failed');
    } finally {
      setBusy(false);
    }
  };

  const stagedEntries = useMemo(
    () => (status?.entries ?? []).filter((e) => e.staged),
    [status],
  );
  const unstagedEntries = useMemo(
    () => (status?.entries ?? []).filter((e) => !e.staged),
    [status],
  );

  const graphTab = useMemo(
    () => ({
      id: 'fork-git-graph',
      kind: 'git-graph' as const,
      title: 'Git Graph',
      worktreeId: activeWorktreeId ?? undefined,
      cwd: repoPath || undefined,
    }),
    [activeWorktreeId, repoPath],
  );

  return (
    <PageFrame
      title="Git Control"
      subtitle={repoPath || 'Select a workspace to inspect repository state'}
      icon={<GitBranch className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      actions={
        <div className="flex items-center gap-2">
          {currentBranch && (
            <Badge variant="outline" className="font-mono tabular-nums">
              <GitBranch className="w-3 h-3 mr-1" />
              {currentBranch}
            </Badge>
          )}
          {status && (status.ahead > 0 || status.behind > 0) && (
            <Badge variant="neutral" className="font-mono tabular-nums">
              ↑{status.ahead} ↓{status.behind}
            </Badge>
          )}
          <Button size="xs" variant="secondary" disabled={busy || !worktreeSelector} onClick={() => void handlePush()}>
            <Upload className="w-3.5 h-3.5" />
            Push
          </Button>
        </div>
      }
      toolbar={
        <SegmentedControl<GitControlTab>
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'changes', label: `Changes (${status?.entries.length ?? 0})` },
            { value: 'graph', label: 'Graph' },
            { value: 'branches', label: `Branches (${branches.length})` },
            { value: 'stashes', label: 'Stashes' },
            { value: 'reflog', label: 'Reflog' },
            { value: 'conflicts', label: 'Conflicts' },
            { value: 'reviews', label: 'Reviews' },
            { value: 'pipelines', label: 'Pipelines' },
            { value: 'worktrees', label: `Worktrees (${worktrees.length})` },
          ]}
        />
      }
    >
      {!worktreeSelector ? (
        <EmptyState
          icon={<FolderGit2 className="w-7 h-7" />}
          title="No active workspace"
          description="Select a worktree from the sidebar to manage changes, branches, stashes, and reviews."
        />
      ) : tab === 'graph' ? (
        <div className="flex-1 min-h-0 h-full">
          <GitGraphPane paneId="fork-git-control" tab={graphTab} />
        </div>
      ) : tab === 'changes' ? (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[340px_1fr] divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
          {/* Left: Commit composer + staged/unstaged lists */}
          <div className="flex flex-col min-h-0 overflow-hidden bg-sidebar/20">
            <div className="p-4 border-b border-border space-y-2.5 bg-card/60">
              <textarea
                rows={3}
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                placeholder="Commit message…"
                className="w-full rounded-xl bg-input border border-border px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring resize-none"
              />
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  className="flex-1"
                  disabled={busy || !commitMessage.trim() || stagedEntries.length === 0}
                  onClick={() => void handleCommit()}
                >
                  <GitCommitHorizontal className="w-3.5 h-3.5" />
                  Commit ({stagedEntries.length})
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void handleAiCommitMessage()}
                  title="Generate AI commit message"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-3 space-y-4">
              {status && status.entries.length === 0 ? (
                <EmptyState
                  compact
                  icon={<CheckCircle2 className="w-5 h-5 text-success" />}
                  title="Working tree clean"
                  description="No modified or untracked files in this worktree."
                />
              ) : (
                <>
                  {stagedEntries.length > 0 && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        <span>Staged</span>
                        <span className="tabular-nums">{stagedEntries.length}</span>
                      </div>
                      {stagedEntries.map((entry) => {
                        const active = selectedFile?.path === entry.path && selectedFile.staged;
                        return (
                          <div
                            key={`staged:${entry.path}`}
                            onClick={() => {
                              setSelectedFile({ path: entry.path, staged: true });
                              void loadDiff(entry.path, true);
                            }}
                            className={cn(
                              'flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs cursor-pointer transition-colors',
                              active ? 'bg-accent text-foreground' : 'hover:bg-accent/50 text-foreground/90',
                            )}
                          >
                            <span className="truncate font-mono">{entry.path}</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <Badge variant="success" className="font-mono">{entry.status}</Badge>
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleStageToggle(entry.path, true);
                                }}
                              >
                                −
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {unstagedEntries.length > 0 && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        <span>Changes</span>
                        <span className="tabular-nums">{unstagedEntries.length}</span>
                      </div>
                      {unstagedEntries.map((entry) => {
                        const active = selectedFile?.path === entry.path && !selectedFile.staged;
                        return (
                          <div
                            key={`unstaged:${entry.path}`}
                            onClick={() => {
                              setSelectedFile({ path: entry.path, staged: false });
                              void loadDiff(entry.path, false);
                            }}
                            className={cn(
                              'flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs cursor-pointer transition-colors',
                              active ? 'bg-accent text-foreground' : 'hover:bg-accent/50 text-foreground/90',
                            )}
                          >
                            <span className="truncate font-mono">{entry.path}</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <Badge variant="warning" className="font-mono">{entry.status}</Badge>
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleStageToggle(entry.path, false);
                                }}
                              >
                                +
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Right: Live unified/split DiffViewer */}
          <div className="flex flex-col min-h-0 overflow-hidden bg-background">
            {selectedFile ? (
              <DiffViewer
                diff={diffText}
                filePath={selectedFile.path}
                staged={selectedFile.staged}
                busy={busy}
                onStage={() => void handleStageToggle(selectedFile.path, false)}
                onUnstage={() => void handleStageToggle(selectedFile.path, true)}
              />
            ) : (
              <EmptyState
                icon={<GitCommitHorizontal className="w-6 h-6" />}
                title="Select a file to inspect diff"
                description="Choose a staged or modified file on the left to review line-by-line changes."
              />
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-5">
          {loading ? (
            <LoadingState label={`Loading ${tab}…`} />
          ) : tab === 'branches' ? (
            <div className="max-w-3xl space-y-4">
              <div className="flex items-center gap-2 bg-card border border-border rounded-xl p-3">
                <input
                  value={newBranchName}
                  onChange={(e) => setNewBranchName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleCreateBranch()}
                  placeholder="New branch name (e.g. feat/ipad-polish)…"
                  className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none px-1"
                />
                <Button size="sm" variant="primary" disabled={busy || !newBranchName.trim()} onClick={() => void handleCreateBranch()}>
                  <Plus className="w-3.5 h-3.5" />
                  Create Branch
                </Button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {branches.map((branch) => {
                  const isCurrent = branch === currentBranch;
                  return (
                    <div
                      key={branch}
                      className="flex items-center justify-between gap-2 bg-card border border-border rounded-xl px-4 py-3"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <GitBranch className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                        <span className="text-xs font-mono truncate">{branch}</span>
                      </div>
                      {isCurrent ? (
                        <Badge variant="success">Active</Badge>
                      ) : (
                        <Button size="xs" variant="secondary" disabled={busy} onClick={() => void handleSwitchBranch(branch)}>
                          Switch
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : tab === 'stashes' ? (
            stashes.length === 0 ? (
              <EmptyState icon={<Archive className="w-6 h-6" />} title="No stashes" description="Your stash stack is empty." />
            ) : (
              <div className="max-w-3xl space-y-2.5">
                {stashes.map((s, idx) => (
                  <div key={idx} className="bg-card border border-border rounded-xl px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-mono font-medium text-foreground truncate">
                        {String(s.ref ?? s.id ?? `stash@{${idx}}`)}
                      </div>
                      <div className="text-xs text-muted-foreground truncate mt-0.5">
                        {String(s.message ?? s.subject ?? '')}
                      </div>
                    </div>
                    <Badge variant="neutral" className="tabular-nums shrink-0">{String(s.date ?? '')}</Badge>
                  </div>
                ))}
              </div>
            )
          ) : tab === 'reflog' ? (
            reflog.length === 0 ? (
              <EmptyState icon={<History className="w-6 h-6" />} title="No reflog entries" />
            ) : (
              <div className="max-w-4xl space-y-2">
                {reflog.map((r, idx) => (
                  <div key={idx} className="bg-card border border-border rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Badge variant="outline" className="font-mono tabular-nums shrink-0">
                        {String(r.shortHash ?? r.hash ?? '').slice(0, 8)}
                      </Badge>
                      <span className="font-mono text-muted-foreground shrink-0">{String(r.selector ?? '')}</span>
                      <span className="truncate text-foreground">{String(r.message ?? r.action ?? '')}</span>
                    </div>
                    <RotateCcw className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  </div>
                ))}
              </div>
            )
          ) : tab === 'conflicts' ? (
            conflicts.length === 0 ? (
              <EmptyState icon={<CheckCircle2 className="w-6 h-6 text-success" />} title="No merge conflicts" description="All files are cleanly resolved." />
            ) : (
              <div className="max-w-3xl space-y-2">
                {conflicts.map((c, idx) => (
                  <div key={idx} className="bg-card border border-danger/30 rounded-xl px-4 py-3 flex items-center gap-3 text-xs">
                    <AlertTriangle className="w-4 h-4 text-danger shrink-0" />
                    <span className="font-mono truncate">{String(c.file ?? c.path ?? c)}</span>
                  </div>
                ))}
              </div>
            )
          ) : tab === 'reviews' ? (
            reviews.length === 0 ? (
              <EmptyState icon={<GitPullRequest className="w-6 h-6" />} title="No open pull requests" description="No forge reviews were returned for this repository." />
            ) : (
              <div className="max-w-4xl space-y-2.5">
                {reviews.map((pr, idx) => (
                  <div key={idx} className="bg-card border border-border rounded-xl px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-foreground truncate">
                        #{String(pr.number ?? idx + 1)} {String(pr.title ?? '')}
                      </div>
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        {String(pr.author ?? '')} · {String(pr.branch ?? pr.headRefName ?? '')}
                      </div>
                    </div>
                    <Badge variant="neutral">{String(pr.state ?? 'open')}</Badge>
                  </div>
                ))}
              </div>
            )
          ) : tab === 'pipelines' ? (
            pipelines.length === 0 ? (
              <EmptyState icon={<Play className="w-6 h-6" />} title="No recent CI pipelines" />
            ) : (
              <div className="max-w-4xl space-y-2.5">
                {pipelines.map((run, idx) => (
                  <div key={idx} className="bg-card border border-border rounded-xl px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-foreground truncate">{String(run.name ?? run.workflow ?? 'Pipeline')}</div>
                      <div className="text-[11px] text-muted-foreground truncate mt-0.5">{String(run.branch ?? '')}</div>
                    </div>
                    <Badge variant={run.conclusion === 'success' ? 'success' : run.conclusion === 'failure' ? 'danger' : 'warning'}>
                      {String(run.conclusion ?? run.status ?? 'unknown')}
                    </Badge>
                  </div>
                ))}
              </div>
            )
          ) : (
            <div className="max-w-4xl grid grid-cols-1 md:grid-cols-2 gap-3">
              {worktrees.map((wt) => (
                <div key={wt.id} className="bg-card border border-border rounded-xl p-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground truncate">{wt.name}</span>
                    {wt.id === activeWorktreeId && <Badge variant="success">Active</Badge>}
                  </div>
                  <div className="text-[11px] font-mono text-muted-foreground truncate">{wt.branch}</div>
                  <div className="text-[11px] font-mono text-muted-foreground/70 truncate">{wt.path}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </PageFrame>
  );
}
