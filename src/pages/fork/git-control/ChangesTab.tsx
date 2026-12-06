import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitCommitHorizontal,
  Minus,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  Modal,
  cn,
} from '@/components/ui';
import { DiffViewer } from '@/components/DiffViewer';
import { MarkdownView } from '@/components/MarkdownView';
import {
  normalizeDiffPayload,
  normalizeWorkingStatus,
  type GitDiffPayload,
  type GitStatusFile,
  type GitWorkingStatus,
  type PreCommitFinding,
} from './types';

interface SelectedChangeFile {
  path: string;
  section: 'staged' | 'unstaged' | 'untracked' | 'conflicted';
}

export interface ChangesTabProps {
  cwd: string;
  refreshTick: number;
  onMutated: () => void;
  onStatusCounts?: (counts: { total: number; conflicted: number }) => void;
  onOpenConflictsTab?: () => void;
  onError: (msg: string | null) => void;
}

export function ChangesTab({
  cwd,
  refreshTick,
  onMutated,
  onStatusCounts,
  onOpenConflictsTab,
  onError,
}: ChangesTabProps) {
  const [status, setStatus] = useState<GitWorkingStatus>({
    staged: [],
    unstaged: [],
    untracked: [],
    conflicted: [],
    truncated: false,
  });
  const [selected, setSelected] = useState<SelectedChangeFile | null>(null);
  const [diffPayload, setDiffPayload] = useState<GitDiffPayload>({ diff: '', isImage: false });
  const [loading, setLoading] = useState(false);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [busy, setBusy] = useState(false);

  const [commitMsg, setCommitMsg] = useState('');
  const [amend, setAmend] = useState(false);
  const [pushAfter, setPushAfter] = useState(false);
  const [aiBusy, setAiBusy] = useState<'message' | 'review' | 'check' | null>(null);
  const [aiReviewText, setAiReviewText] = useState<string | null>(null);
  const [preCommitFindings, setPreCommitFindings] = useState<PreCommitFinding[] | null>(null);
  const [discardTarget, setDiscardTarget] = useState<{ path: string; untracked: boolean } | null>(null);

  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const onStatusCountsRef = useRef(onStatusCounts);
  onStatusCountsRef.current = onStatusCounts;

  const loadDiff = useCallback(
    async (target: SelectedChangeFile) => {
      if (!cwd) return;
      setLoadingDiff(true);
      try {
        const res = await forkApi.gitControl.diff(
          cwd,
          target.path,
          target.section === 'staged',
          target.section === 'untracked',
        );
        setDiffPayload(normalizeDiffPayload(res));
      } catch (err) {
        setDiffPayload({ diff: '', isImage: false });
        onError(err instanceof Error ? err.message : 'Failed to load file diff');
      } finally {
        setLoadingDiff(false);
      }
    },
    [cwd, onError],
  );

  const loadStatus = useCallback(async () => {
    if (!cwd) return;
    setLoading(true);
    try {
      const res = await forkApi.gitControl.status(cwd);
      const next = normalizeWorkingStatus(res);
      setStatus(next);

      const total =
        next.staged.length + next.unstaged.length + next.untracked.length + next.conflicted.length;
      onStatusCountsRef.current?.({ total, conflicted: next.conflicted.length });

      const cur = selectedRef.current;
      const existsInNext = (sel: SelectedChangeFile | null): boolean => {
        if (!sel) return false;
        const list = next[sel.section];
        return list.some((f) => f.path === sel.path);
      };

      let target: SelectedChangeFile | null = existsInNext(cur) ? cur : null;
      if (!target) {
        if (next.staged[0]) target = { path: next.staged[0].path, section: 'staged' };
        else if (next.unstaged[0]) target = { path: next.unstaged[0].path, section: 'unstaged' };
        else if (next.untracked[0]) target = { path: next.untracked[0].path, section: 'untracked' };
        else if (next.conflicted[0]) target = { path: next.conflicted[0].path, section: 'conflicted' };
      }
      setSelected(target);
      if (target) {
        void loadDiff(target);
      } else {
        setDiffPayload({ diff: '', isImage: false });
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load working status');
    } finally {
      setLoading(false);
    }
  }, [cwd, loadDiff, onError]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus, refreshTick]);

  const handleStage = async (paths?: string[], all?: boolean) => {
    setBusy(true);
    onError(null);
    try {
      await forkApi.gitControl.stage(cwd, paths, all);
      await loadStatus();
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to stage changes');
    } finally {
      setBusy(false);
    }
  };

  const handleUnstage = async (paths?: string[], all?: boolean) => {
    setBusy(true);
    onError(null);
    try {
      await forkApi.gitControl.unstage(cwd, paths, all);
      await loadStatus();
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to unstage changes');
    } finally {
      setBusy(false);
    }
  };

  const handleDiscardConfirm = async () => {
    if (!discardTarget) return;
    setBusy(true);
    onError(null);
    try {
      await forkApi.gitControl.discard(cwd, [discardTarget.path], discardTarget.untracked);
      setDiscardTarget(null);
      await loadStatus();
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to discard changes');
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!commitMsg.trim()) return;
    setBusy(true);
    onError(null);
    try {
      await forkApi.gitControl.commit(cwd, commitMsg.trim(), {
        amend,
        pushAfter,
      });
      setCommitMsg('');
      setAmend(false);
      setPreCommitFindings(null);
      await loadStatus();
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Commit failed');
    } finally {
      setBusy(false);
    }
  };

  const handleAiCommitMessage = async () => {
    setAiBusy('message');
    onError(null);
    try {
      const res = await forkApi.gitControl.aiCommitMessage(cwd, 'claude');
      if (res && typeof res.message === 'string' && res.message.trim()) {
        setCommitMsg(res.message.trim());
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'AI commit message generation failed');
    } finally {
      setAiBusy(null);
    }
  };

  const handleAiReview = async () => {
    setAiBusy('review');
    onError(null);
    try {
      const res = await forkApi.gitControl.aiPreCommitReview(cwd, 'claude');
      setAiReviewText(
        res && typeof res.review === 'string' && res.review.trim()
          ? res.review
          : 'No review feedback returned.',
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'AI pre-commit review failed');
    } finally {
      setAiBusy(null);
    }
  };

  const handlePreCommitCheck = async () => {
    setAiBusy('check');
    onError(null);
    try {
      const res = await forkApi.gitControl.preCommitCheck(cwd);
      const rawFindings =
        res && typeof res === 'object' && Array.isArray((res as Record<string, unknown>).findings)
          ? ((res as Record<string, unknown>).findings as PreCommitFinding[])
          : [];
      setPreCommitFindings(rawFindings);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Pre-commit check failed');
    } finally {
      setAiBusy(null);
    }
  };

  const totalCount =
    status.staged.length +
    status.unstaged.length +
    status.untracked.length +
    status.conflicted.length;

  const renderSection = (
    title: string,
    section: SelectedChangeFile['section'],
    files: GitStatusFile[],
    badgeVariant: 'success' | 'warning' | 'neutral' | 'danger',
    headerAction?: React.ReactNode,
  ) => {
    if (files.length === 0) return null;
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between px-2 py-1">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            <span>{title}</span>
            <span className="orca-tabular text-[10.5px] opacity-80">({files.length})</span>
          </div>
          {headerAction}
        </div>
        {files.map((file) => {
          const active = selected?.path === file.path && selected.section === section;
          const code =
            section === 'staged'
              ? file.indexStatus.trim() || 'M'
              : section === 'untracked'
                ? '?'
                : section === 'conflicted'
                  ? 'U'
                  : file.worktreeStatus.trim() || 'M';
          return (
            <div
              key={`${section}:${file.path}`}
              onClick={() => {
                const nextSel: SelectedChangeFile = { path: file.path, section };
                setSelected(nextSel);
                void loadDiff(nextSel);
              }}
              className={cn(
                'group flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs cursor-pointer transition-colors',
                active
                  ? 'bg-surface border border-border text-foreground [box-shadow:var(--highlight-rim)]'
                  : 'border border-transparent hover-surface text-foreground/90',
              )}
            >
              <div className="min-w-0 flex-1">
                <div className="font-mono text-[11.5px] truncate" title={file.path}>
                  {file.path}
                </div>
                {file.oldPath && (
                  <div className="font-mono text-[10px] text-muted-foreground truncate">
                    ← {file.oldPath}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <Badge variant={badgeVariant} className="font-mono px-1.5">
                  {code}
                </Badge>

                {section === 'staged' ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    title="Unstage file"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleUnstage([file.path]);
                    }}
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </Button>
                ) : section === 'conflicted' ? (
                  onOpenConflictsTab && (
                    <Button
                      size="xs"
                      variant="danger"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenConflictsTab();
                      }}
                    >
                      Resolve
                    </Button>
                  )
                ) : (
                  <>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={busy}
                      title="Stage file"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleStage([file.path]);
                      }}
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={busy}
                      title="Discard changes"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDiscardTarget({
                          path: file.path,
                          untracked: section === 'untracked',
                        });
                      }}
                    >
                      <Trash2 className="w-3.5 h-3.5 text-destructive/80" />
                    </Button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[340px_1fr] divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
      {/* Left column: File Lists */}
      <div className="flex flex-col min-h-0 overflow-hidden bg-sidebar/25">
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border bg-card/50 shrink-0">
          <span className="text-xs font-semibold text-foreground orca-tabular">
            Working Tree ({totalCount})
          </span>
          <div className="flex items-center gap-1.5">
            {status.unstaged.length + status.untracked.length > 0 && (
              <Button
                size="xs"
                variant="secondary"
                disabled={busy}
                onClick={() => void handleStage(undefined, true)}
              >
                Stage All
              </Button>
            )}
            {status.staged.length > 0 && (
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => void handleUnstage(undefined, true)}
              >
                Unstage All
              </Button>
            )}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-2.5 space-y-3.5">
          {loading && totalCount === 0 ? (
            <LoadingState compact label="Checking status…" />
          ) : totalCount === 0 ? (
            <EmptyState
              compact
              icon={<CheckCircle2 className="w-5 h-5 text-success" />}
              title="Working tree clean"
              description="No modified, staged, or untracked files in this repository."
            />
          ) : (
            <>
              {renderSection('Conflicted', 'conflicted', status.conflicted, 'danger')}
              {renderSection('Staged', 'staged', status.staged, 'success')}
              {renderSection('Modified', 'unstaged', status.unstaged, 'warning')}
              {renderSection('Untracked', 'untracked', status.untracked, 'neutral')}
              {status.truncated && (
                <p className="text-[11px] text-warning px-2">
                  Status output truncated due to very large change set.
                </p>
              )}
            </>
          )}
        </div>
      </div>

      {/* Right column: Diff Viewer + Commit Composer */}
      <div className="flex flex-col min-h-0 overflow-hidden bg-background">
        {/* Diff area */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {loadingDiff ? (
            <LoadingState label="Loading diff…" />
          ) : selected ? (
            diffPayload.isImage ? (
              <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-5 space-y-4">
                <div className="text-xs font-mono text-foreground">{selected.path}</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {diffPayload.oldImageDataUrl && (
                    <div className="orca-card rounded-xl p-3 space-y-2">
                      <Badge variant="danger">Before</Badge>
                      <img
                        src={diffPayload.oldImageDataUrl}
                        alt="Before"
                        className="max-h-72 object-contain rounded-lg bg-surface"
                      />
                    </div>
                  )}
                  {diffPayload.newImageDataUrl && (
                    <div className="orca-card rounded-xl p-3 space-y-2">
                      <Badge variant="success">After</Badge>
                      <img
                        src={diffPayload.newImageDataUrl}
                        alt="After"
                        className="max-h-72 object-contain rounded-lg bg-surface"
                      />
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <DiffViewer
                diff={diffPayload.diff}
                filePath={selected.path}
                staged={selected.section === 'staged'}
                busy={busy}
                onStage={
                  selected.section === 'unstaged' || selected.section === 'untracked'
                    ? () => void handleStage([selected.path])
                    : undefined
                }
                onUnstage={
                  selected.section === 'staged'
                    ? () => void handleUnstage([selected.path])
                    : undefined
                }
              />
            )
          ) : (
            <EmptyState
              icon={<GitCommitHorizontal className="w-6 h-6" />}
              title="Select a file to inspect diff"
              description="Tap any staged, modified, or untracked file to inspect line-by-line changes."
            />
          )}
        </div>

        {/* Bottom Commit Composer */}
        <div className="border-t border-border bg-card/85 p-3.5 space-y-2.5 shrink-0">
          {preCommitFindings !== null && (
            <div
              className={cn(
                'rounded-lg border px-3 py-2 text-xs space-y-1',
                preCommitFindings.length === 0
                  ? 'bg-success/10 border-success/25 text-success'
                  : 'bg-warning/10 border-warning/25 text-warning',
              )}
            >
              {preCommitFindings.length === 0 ? (
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Pre-commit check passed — no issues found
                  </span>
                  <button
                    type="button"
                    onClick={() => setPreCommitFindings(null)}
                    className="text-[11px] underline cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="flex items-center justify-between font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      {preCommitFindings.length} pre-commit{' '}
                      {preCommitFindings.length === 1 ? 'finding' : 'findings'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreCommitFindings(null)}
                      className="text-[11px] underline cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                  <ul className="space-y-0.5 text-[11px] text-foreground/90 max-h-24 overflow-y-auto orca-scroll">
                    {preCommitFindings.slice(0, 8).map((f, idx) => (
                      <li key={idx} className="truncate">
                        {f.file ? <span className="font-mono">{f.file}: </span> : null}
                        {f.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <textarea
            rows={2}
            value={commitMsg}
            onChange={(e) => setCommitMsg(e.target.value)}
            placeholder="Commit message (e.g. feat(git): add worktree actions)…"
            className="w-full rounded-xl bg-surface border border-border px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35 resize-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={amend}
                  onChange={(e) => setAmend(e.target.checked)}
                  className="rounded accent-primary"
                />
                <span>Amend</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={pushAfter}
                  onChange={(e) => setPushAfter(e.target.checked)}
                  className="rounded accent-primary"
                />
                <span>Push after commit</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="xs"
                variant="outline"
                loading={aiBusy === 'check'}
                disabled={busy || aiBusy !== null}
                icon={<ShieldCheck className="w-3.5 h-3.5" />}
                onClick={() => void handlePreCommitCheck()}
              >
                Check
              </Button>
              <Button
                size="xs"
                variant="outline"
                loading={aiBusy === 'review'}
                disabled={busy || aiBusy !== null || status.staged.length === 0}
                icon={<Sparkles className="w-3.5 h-3.5 text-ai-action" />}
                onClick={() => void handleAiReview()}
              >
                AI Review
              </Button>
              <Button
                size="xs"
                variant="secondary"
                loading={aiBusy === 'message'}
                disabled={busy || aiBusy !== null || status.staged.length === 0}
                icon={<Sparkles className="w-3.5 h-3.5 text-ai-action" />}
                onClick={() => void handleAiCommitMessage()}
              >
                AI Commit Msg
              </Button>
              <Button
                size="sm"
                variant="primary"
                loading={busy}
                disabled={
                  busy || !commitMsg.trim() || (!amend && status.staged.length === 0)
                }
                icon={<GitCommitHorizontal className="w-3.5 h-3.5" />}
                onClick={() => void handleCommit()}
              >
                {amend ? 'Amend' : 'Commit'} ({status.staged.length})
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Discard Confirmation Modal */}
      <Modal
        open={discardTarget !== null}
        onClose={() => setDiscardTarget(null)}
        title="Discard changes?"
        subtitle={discardTarget?.path}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setDiscardTarget(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="danger" loading={busy} onClick={() => void handleDiscardConfirm()}>
              Discard File
            </Button>
          </>
        }
      >
        <p className="text-xs text-muted-foreground leading-relaxed">
          {discardTarget?.untracked
            ? 'This will permanently delete the untracked file from disk. This cannot be undone.'
            : 'This will permanently revert unstaged edits in this file back to the index.'}
        </p>
      </Modal>

      {/* AI Pre-Commit Review Modal */}
      <Modal
        open={aiReviewText !== null}
        onClose={() => setAiReviewText(null)}
        title="AI Pre-Commit Review"
        subtitle="Generated by Claude on staged changes"
        maxWidthClass="max-w-2xl"
        footer={
          <Button size="sm" variant="primary" onClick={() => setAiReviewText(null)}>
            Close
          </Button>
        }
      >
        <MarkdownView content={aiReviewText ?? ''} />
      </Modal>
    </div>
  );
}
