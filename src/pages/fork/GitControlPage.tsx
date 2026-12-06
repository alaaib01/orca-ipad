import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  GitBranch,
  Minus,
  Plus,
  Sparkles,
} from 'lucide-react';
import { useWorkspaceStore } from '@/state';
import { forkApi, gitApi, type GitStatus } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { DiffViewer } from '@/components/DiffViewer';
import { GitGraphPane } from '@/workbench/GitGraphPane';
import {
  Badge,
  Button,
  EmptyState,
  IconButton,
  LoadingState,
  SegmentedControl,
  cn,
} from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

type GitTab =
  | 'graph'
  | 'commit'
  | 'branches'
  | 'worktrees'
  | 'stash'
  | 'reflog'
  | 'conflicts'
  | 'pr'
  | 'pipelines';

export function GitControlPage() {
  const cwd = useWorkspaceStore((s) => s.activeWorktreePath);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);

  const [tab, setTab] = useState<GitTab>('graph');
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [branches, setBranches] = useState<string[]>([]);
  const [selectedFile, setSelectedFile] = useState<{ path: string; staged: boolean } | null>(null);
  const [diffText, setDiffText] = useState('');
  const [commitMsg, setCommitMsg] = useState('');
  const [extraRows, setExtraRows] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTab = useCallback(async () => {
    if (!cwd) return;
    setLoading(true);
    setError(null);
    try {
      if (tab === 'commit') {
        const st = await gitApi.status(cwd);
        setStatus(st);
      } else if (tab === 'branches') {
        const br = await gitApi.localBranches(cwd);
        setBranches(Array.isArray(br) ? br : []);
      } else if (tab === 'stash' || tab === 'reflog' || tab === 'conflicts' || tab === 'pr' || tab === 'pipelines') {
        const res = await forkApi.gitControl.call({ op: tab, cwd });
        setExtraRows(extractList<Record<string, unknown>>(res, ['items', tab, 'entries', 'list']));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to load ${tab}`);
    } finally {
      setLoading(false);
    }
  }, [cwd, tab]);

  useEffect(() => {
    void loadTab();
  }, [loadTab]);

  useEffect(() => {
    if (!cwd || !selectedFile || tab !== 'commit') {
      setDiffText('');
      return;
    }
    void gitApi
      .diff({ cwd, path: selectedFile.path, staged: selectedFile.staged })
      .then((res) => {
        if (typeof res === 'string') setDiffText(res);
        else if (Array.isArray(res)) setDiffText(res.map((f) => f.patch).join('\n'));
        else setDiffText(res?.patch ?? '');
      })
      .catch(() => setDiffText(''));
  }, [cwd, selectedFile, tab]);

  const handleCommit = async () => {
    if (!cwd || !commitMsg.trim()) return;
    setBusy(true);
    try {
      await gitApi.commit({ cwd, message: commitMsg.trim() });
      setCommitMsg('');
      nativeBridge.haptic('success');
      await loadTab();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Commit failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageFrame
      title="Git Control"
      subtitle={cwd ? `${cwd}` : 'Select a worktree to inspect repository state'}
      icon={<GitBranch className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void loadTab()}
      onClearError={() => setError(null)}
      toolbar={
        <SegmentedControl
          value={tab}
          onChange={setTab}
          options={[
            { value: 'graph', label: 'Graph' },
            { value: 'commit', label: 'Commit' },
            { value: 'branches', label: 'Branches' },
            { value: 'worktrees', label: 'Worktrees' },
            { value: 'stash', label: 'Stash' },
            { value: 'reflog', label: 'Reflog' },
            { value: 'conflicts', label: 'Conflicts' },
            { value: 'pr', label: 'PR / MR' },
            { value: 'pipelines', label: 'Pipelines' },
          ]}
        />
      }
    >
      {!cwd ? (
        <EmptyState
          icon={<GitBranch className="w-5 h-5" />}
          title="No active worktree"
          description="Select a worktree from the sidebar to open Git Control."
        />
      ) : tab === 'graph' ? (
        <GitGraphPane
          paneId="git-control-graph"
          tab={{
            id: 'git-control-graph',
            kind: 'git-graph',
            title: 'Git Graph',
            cwd,
            worktreeId: activeWorktreeId ?? undefined,
          }}
        />
      ) : tab === 'commit' ? (
        <div className="h-full flex flex-col md:flex-row overflow-hidden">
          <div className="w-full md:w-[320px] border-b md:border-b-0 md:border-r border-border flex flex-col shrink-0 overflow-hidden">
            <div className="p-2.5 border-b border-border space-y-2">
              <textarea
                rows={2}
                value={commitMsg}
                onChange={(e) => setCommitMsg(e.target.value)}
                placeholder="Commit message…"
                className="w-full p-2 rounded-lg bg-surface border border-border text-xs text-foreground resize-none"
              />
              <div className="flex items-center gap-1.5">
                <Button
                  size="xs"
                  variant="primary"
                  className="flex-1"
                  loading={busy}
                  disabled={!commitMsg.trim()}
                  icon={<Check className="w-3.5 h-3.5" />}
                  onClick={() => void handleCommit()}
                >
                  Commit
                </Button>
                <IconButton
                  label="Generate commit message"
                  size="xs"
                  onClick={() =>
                    void gitApi.generateCommitMessage(cwd).then((r) => {
                      if (r?.message) setCommitMsg(r.message);
                    })
                  }
                >
                  <Sparkles className="w-3.5 h-3.5 text-ai-action" />
                </IconButton>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto orca-scroll p-2 space-y-1">
              {(status?.entries ?? []).length === 0 ? (
                <EmptyState compact title="Working tree clean" />
              ) : (
                (status?.entries ?? []).map((e) => (
                  <div
                    key={`${e.staged ? 's' : 'u'}:${e.path}`}
                    className={cn(
                      'flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-xs',
                      selectedFile?.path === e.path && selectedFile.staged === e.staged
                        ? 'bg-muted'
                        : 'hover-surface'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedFile({ path: e.path, staged: e.staged })}
                      className="flex-1 min-w-0 text-left flex items-center gap-1.5 cursor-pointer"
                    >
                      <span className={cn('font-mono text-[10.5px] font-semibold w-4', e.staged ? 'text-success' : 'text-warning')}>
                        {e.status}
                      </span>
                      <span className="font-mono truncate">{e.path}</span>
                    </button>
                    <IconButton
                      label={e.staged ? 'Unstage' : 'Stage'}
                      size="xs"
                      onClick={() =>
                        void (e.staged ? gitApi.unstage(cwd, e.path) : gitApi.stage(cwd, e.path)).then(() => loadTab())
                      }
                    >
                      {e.staged ? <Minus className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    </IconButton>
                  </div>
                ))
              )}
            </div>
          </div>
          <div className="flex-1 min-w-0 overflow-hidden">
            <DiffViewer
              diff={diffText}
              filePath={selectedFile?.path}
              staged={selectedFile?.staged}
            />
          </div>
        </div>
      ) : tab === 'branches' ? (
        <div className="h-full overflow-y-auto orca-scroll p-4 max-w-2xl space-y-1.5">
          {branches.length === 0 ? (
            <EmptyState compact title="No local branches" />
          ) : (
            branches.map((b) => (
              <div
                key={b}
                className="flex items-center justify-between px-3 py-2 rounded-xl border border-border bg-card text-xs"
              >
                <span className="font-mono text-foreground">{b}</span>
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={() => void gitApi.switchBranch(cwd, b).then(() => loadTab())}
                >
                  Checkout
                </Button>
              </div>
            ))
          )}
        </div>
      ) : tab === 'worktrees' ? (
        <div className="h-full overflow-y-auto orca-scroll p-4 max-w-2xl space-y-1.5">
          {worktrees.map((w) => (
            <div
              key={w.id}
              className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border border-border bg-card text-xs"
            >
              <div className="min-w-0">
                <div className="font-mono font-medium text-foreground truncate">{w.branch || w.name}</div>
                <div className="font-mono text-[10.5px] text-muted-foreground truncate">{w.path}</div>
              </div>
              {w.id === activeWorktreeId && <Badge variant="success">Active</Badge>}
            </div>
          ))}
        </div>
      ) : (
        <div className="h-full overflow-y-auto orca-scroll p-4 max-w-3xl space-y-2">
          {loading ? (
            <LoadingState compact label={`Loading ${tab}…`} />
          ) : extraRows.length === 0 ? (
            <EmptyState compact title={`No ${tab} entries`} description="Clean state on your remote host." />
          ) : (
            extraRows.map((row, idx) => (
              <div key={String(row.id ?? row.hash ?? idx)} className="rounded-xl border border-border bg-card p-3 text-xs space-y-1">
                <div className="font-medium text-foreground">
                  {String(row.title ?? row.message ?? row.name ?? row.path ?? JSON.stringify(row).slice(0, 80))}
                </div>
                {Boolean(row.status || row.ref || row.date) && (
                  <div className="font-mono text-[10.5px] text-muted-foreground">
                    {[row.ref, row.status, row.date].filter(Boolean).map(String).join(' · ')}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </PageFrame>
  );
}
