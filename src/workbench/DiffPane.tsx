import React, { useCallback, useEffect, useState } from 'react';
import { Check, RefreshCw, RotateCcw } from 'lucide-react';
import type { PaneTab } from '@/state';
import { gitApi, type GitDiffFile } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { DiffViewer } from '@/components/DiffViewer';
import {
  Button,
  EmptyState,
  ErrorBanner,
  IconButton,
  LoadingState,
  SegmentedControl,
} from '@/components/ui';

function extractPatch(res: GitDiffFile | GitDiffFile[] | string): string {
  if (typeof res === 'string') return res;
  if (Array.isArray(res)) {
    return res.map((f) => f.patch || '').filter(Boolean).join('\n');
  }
  return res?.patch ?? '';
}

export interface DiffPaneProps {
  paneId: string;
  tab: PaneTab;
}

export function DiffPane({ tab }: DiffPaneProps) {
  const cwd = tab.cwd;
  const filePath = tab.filePath;

  const [stagedView, setStagedView] = useState<'unstaged' | 'staged'>(
    tab.staged ? 'staged' : 'unstaged'
  );
  const [diffText, setDiffText] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [commitMsg, setCommitMsg] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const loadDiff = useCallback(async () => {
    if (!cwd) return;
    setLoading(true);
    setError(null);
    try {
      const res = await gitApi.diff({
        cwd,
        path: filePath,
        staged: stagedView === 'staged',
      });
      setDiffText(extractPatch(res));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load diff');
    } finally {
      setLoading(false);
    }
  }, [cwd, filePath, stagedView]);

  useEffect(() => {
    void loadDiff();
  }, [loadDiff]);

  const handleStage = async () => {
    if (!cwd || !filePath) return;
    setBusy(true);
    setError(null);
    try {
      await gitApi.stage(cwd, filePath);
      nativeBridge.haptic('light');
      setStagedView('staged');
      await loadDiff();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Stage failed');
    } finally {
      setBusy(false);
    }
  };

  const handleUnstage = async () => {
    if (!cwd || !filePath) return;
    setBusy(true);
    setError(null);
    try {
      await gitApi.unstage(cwd, filePath);
      nativeBridge.haptic('light');
      setStagedView('unstaged');
      await loadDiff();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unstage failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDiscard = async () => {
    if (!cwd || !filePath) return;
    setBusy(true);
    setError(null);
    try {
      await gitApi.discard(cwd, filePath);
      setConfirmDiscard(false);
      nativeBridge.haptic('warning');
      await loadDiff();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Discard failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cwd || !commitMsg.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await gitApi.commit({ cwd, message: commitMsg.trim() });
      setCommitMsg('');
      nativeBridge.haptic('success');
      await loadDiff();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Commit failed');
    } finally {
      setBusy(false);
    }
  };

  if (!cwd) {
    return (
      <div className="h-full flex items-center justify-center bg-editor-surface">
        <EmptyState
          title="No worktree context"
          description="Select a worktree to inspect git diffs."
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full min-h-0 bg-editor-surface overflow-hidden">
      {/* Sub-toolbar: Unstaged/Staged switch + Discard + Refresh */}
      <div className="flex items-center justify-between gap-2 px-2.5 h-9 border-b border-border/70 bg-sidebar/60 shrink-0">
        <SegmentedControl
          value={stagedView}
          onChange={setStagedView}
          size="sm"
          options={[
            { value: 'unstaged', label: 'Unstaged' },
            { value: 'staged', label: 'Staged' },
          ]}
        />

        <div className="flex items-center gap-1.5">
          {filePath && stagedView === 'unstaged' && (
            confirmDiscard ? (
              <div className="flex items-center gap-1">
                <Button size="xs" variant="danger" loading={busy} onClick={() => void handleDiscard()}>
                  Confirm Discard
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setConfirmDiscard(false)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                size="xs"
                variant="ghost"
                icon={<RotateCcw className="w-3.5 h-3.5" />}
                onClick={() => setConfirmDiscard(true)}
              >
                Discard
              </Button>
            )
          )}
          <IconButton label="Refresh diff" size="xs" onClick={() => void loadDiff()}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </IconButton>
        </div>
      </div>

      {error && (
        <div className="p-2 shrink-0">
          <ErrorBanner message={error} onRetry={() => void loadDiff()} onDismiss={() => setError(null)} />
        </div>
      )}

      {/* Diff Body */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {loading && !diffText ? (
          <LoadingState label="Loading git diff…" />
        ) : (
          <DiffViewer
            diff={diffText}
            filePath={filePath || cwd.split('/').pop()}
            staged={filePath ? stagedView === 'staged' : undefined}
            onStage={filePath ? () => void handleStage() : undefined}
            onUnstage={filePath ? () => void handleUnstage() : undefined}
            busy={busy}
          />
        )}
      </div>

      {/* Inline Quick Commit Bar */}
      <form
        onSubmit={(e) => void handleCommit(e)}
        className="flex items-center gap-2 px-2.5 py-2 border-t border-border bg-sidebar shrink-0"
      >
        <input
          type="text"
          value={commitMsg}
          onChange={(e) => setCommitMsg(e.target.value)}
          placeholder="Quick commit staged changes…"
          className="flex-1 h-8 px-2.5 rounded-lg bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        />
        <Button
          size="xs"
          variant="primary"
          type="submit"
          loading={busy}
          disabled={!commitMsg.trim()}
          icon={<Check className="w-3.5 h-3.5" />}
        >
          Commit
        </Button>
      </form>
    </div>
  );
}
