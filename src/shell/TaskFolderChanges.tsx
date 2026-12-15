import React, { useCallback, useEffect, useState } from 'react';
import { FolderGit2, GitBranch, RefreshCw } from 'lucide-react';
import { gitApi } from '@/rpc';
import type { TaskFolderFileChange, TaskFolderRepoStatus, TaskFolderStatus } from '@/rpc';
import { isHostUnsupported, UPDATE_HOST_MESSAGE } from '@/rpc/hostSupport';
import { DiffViewer } from '@/components/DiffViewer';
import {
  Badge,
  EmptyState,
  ErrorBanner,
  IconButton,
  LoadingState,
  Modal,
  cn,
} from '@/components/ui';

/** Short status letter for a change: index status first, else the working-tree one. */
function changeLetter(c: TaskFolderFileChange): string {
  if (c.untracked) return 'U';
  if (c.unmerged) return '!';
  const idx = c.indexStatus.trim();
  const wt = c.worktreeStatus.trim();
  return (c.staged ? idx : wt || idx).charAt(0) || 'M';
}

/**
 * Read-only Source Control for a Task Folder workspace: every member repository with its branch and
 * changed files (`git.taskFolderStatus`), and a tap-to-view diff (`git.taskFolderMemberDiff`).
 * Staging and commits stay on the computer.
 */
export function TaskFolderChanges({ worktree }: { worktree: string }) {
  const [status, setStatus] = useState<TaskFolderStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<{
    repo: TaskFolderRepoStatus;
    change: TaskFolderFileChange;
  } | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setStatus(await gitApi.taskFolderStatus(worktree));
    } catch (err) {
      setError(
        isHostUnsupported(err)
          ? UPDATE_HOST_MESSAGE
          : err instanceof Error
            ? err.message
            : 'Failed to load Task Folder status'
      );
    } finally {
      setLoading(false);
    }
  }, [worktree]);

  useEffect(() => {
    setStatus(null);
    void load();
  }, [load]);

  useEffect(() => {
    if (!view) return;
    let cancelled = false;
    setDiff(null);
    setDiffError(null);
    void gitApi
      .taskFolderMemberDiff(worktree, view.repo, {
        path: view.change.path,
        oldPath: view.change.oldPath,
        untracked: view.change.untracked,
      })
      .then((text) => {
        if (!cancelled) setDiff(text);
      })
      .catch((err) => {
        if (!cancelled) setDiffError(err instanceof Error ? err.message : 'Failed to load diff');
      });
    return () => {
      cancelled = true;
    };
  }, [view, worktree]);

  const repos = status?.repositories ?? [];

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border/70">
        <div className="flex items-center gap-1.5 min-w-0">
          <FolderGit2 className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          <span className="text-xs font-medium truncate">Task Folder</span>
          {status && (
            <Badge variant="outline" className="font-mono text-[10px] orca-tabular">
              {status.totalChangedFiles} changed
            </Badge>
          )}
        </div>
        <IconButton label="Refresh Task Folder status" size="xs" onClick={() => void load()}>
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
        </IconButton>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll overscroll-contain p-1.5 space-y-3">
        {error && <ErrorBanner message={error} onRetry={() => void load()} />}
        {loading && !status ? (
          <LoadingState compact label="Checking repositories…" />
        ) : !error && repos.length === 0 ? (
          <EmptyState
            compact
            title="No repositories"
            description="This Task Folder has no git repositories."
          />
        ) : (
          repos.map((repo) => (
            <div key={repo.rootPath || repo.relativePath} className="space-y-0.5">
              <div className="flex items-center gap-1.5 px-2 py-0.5 min-w-0">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground truncate">
                  {repo.displayName}
                </span>
                {repo.branch && (
                  <span className="flex items-center gap-1 font-mono text-[10.5px] text-muted-foreground min-w-0">
                    <GitBranch className="w-3 h-3 shrink-0" />
                    <span className="truncate">{repo.branch}</span>
                  </span>
                )}
                {(repo.ahead > 0 || repo.behind > 0) && (
                  <Badge variant="outline" className="font-mono text-[10px] orca-tabular">
                    ↑{repo.ahead} ↓{repo.behind}
                  </Badge>
                )}
              </div>
              {repo.error ? (
                <div className="px-2 text-[11px] text-destructive">{repo.error}</div>
              ) : repo.changes.length === 0 ? (
                <div className="px-2 text-[11px] text-muted-foreground">Clean</div>
              ) : (
                repo.changes.map((change) => (
                  <button
                    key={`${repo.rootPath}:${change.path}`}
                    type="button"
                    onClick={() => setView({ repo, change })}
                    className="w-full flex items-center gap-1.5 px-2 min-h-[34px] rounded-[8px] hover-surface text-left cursor-pointer"
                  >
                    <span
                      className={cn(
                        'font-mono text-[10.5px] font-semibold w-3.5 shrink-0',
                        change.staged ? 'text-success' : 'text-warning'
                      )}
                    >
                      {changeLetter(change)}
                    </span>
                    <span className="font-mono text-xs text-foreground truncate">{change.path}</span>
                  </button>
                ))
              )}
            </div>
          ))
        )}
      </div>

      <Modal
        open={view !== null}
        onClose={() => setView(null)}
        title={view?.change.path ?? 'Diff'}
        subtitle={view?.repo.displayName}
        maxWidthClass="max-w-3xl"
      >
        <div className="h-[60vh] min-h-0">
          {diffError ? (
            <ErrorBanner message={diffError} />
          ) : diff === null ? (
            <LoadingState compact label="Loading diff…" />
          ) : diff.trim() === '' ? (
            <EmptyState compact title="No textual changes" description="Binary or empty change." />
          ) : (
            <DiffViewer diff={diff} filePath={view?.change.path} />
          )}
        </div>
      </Modal>
    </div>
  );
}
