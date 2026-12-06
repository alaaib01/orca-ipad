import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  GitBranch,
  GitMerge,
  GitPullRequest,
  MessageSquare,
  Plus,
  Send,
  Sparkles,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  Modal,
  SegmentedControl,
  cn,
} from '@/components/ui';
import { DiffViewer } from '@/components/DiffViewer';
import { MarkdownView } from '@/components/MarkdownView';
import {
  formatRelativeIso,
  normalizeReviewDetail,
  normalizeReviewSummary,
  openExternalUrl,
  type ForgeReviewDetail,
  type ForgeReviewSummary,
} from './types';

type ReviewScope = 'forMe' | 'mine' | 'all';
type ReviewStateFilter = 'open' | 'all';

export interface ReviewsTabProps {
  cwd: string;
  currentBranch: string | null;
  refreshTick: number;
  onMutated: () => void;
  onError: (msg: string | null) => void;
}

export function ReviewsTab({
  cwd,
  currentBranch,
  refreshTick,
  onMutated,
  onError,
}: ReviewsTabProps) {
  const [scope, setScope] = useState<ReviewScope>('all');
  const [stateFilter, setStateFilter] = useState<ReviewStateFilter>('open');
  const [provider, setProvider] = useState<string>('unknown');
  const [reviews, setReviews] = useState<ForgeReviewSummary[]>([]);
  const [selectedNumber, setSelectedNumber] = useState<number | null>(null);
  const [detail, setDetail] = useState<ForgeReviewDetail | null>(null);
  const [showDiff, setShowDiff] = useState(false);

  const [loading, setLoading] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Comment composer
  const [commentBody, setCommentBody] = useState('');

  // Create PR modal
  const [createOpen, setCreateOpen] = useState(false);
  const [prTitle, setPrTitle] = useState('');
  const [prBody, setPrBody] = useState('');
  const [prTarget, setPrTarget] = useState('main');
  const [prDraft, setPrDraft] = useState(false);

  // Merge modal
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeSquash, setMergeSquash] = useState(true);
  const [mergeDeleteSource, setMergeDeleteSource] = useState(true);
  const [mergeWhenCiPasses, setMergeWhenCiPasses] = useState(false);

  // AI Pre-Review Branch modal
  const [aiPreReviewTarget, setAiPreReviewTarget] = useState('main');
  const [aiPreReviewResult, setAiPreReviewResult] = useState<string | null>(null);

  const selectedNumRef = useRef(selectedNumber);
  selectedNumRef.current = selectedNumber;

  const loadDetail = useCallback(
    async (num: number) => {
      if (!cwd) return;
      setLoadingDetail(true);
      setShowDiff(false);
      try {
        const res = await forkApi.gitControl.forgeReviewDetail(cwd, num);
        setDetail(normalizeReviewDetail(res));
      } catch (err) {
        setDetail(null);
        onError(err instanceof Error ? err.message : `Failed to load review #${num}`);
      } finally {
        setLoadingDetail(false);
      }
    },
    [cwd, onError],
  );

  const loadList = useCallback(async () => {
    if (!cwd) return;
    setLoading(true);
    try {
      const res = await forkApi.gitControl.forgeListReviews(cwd, {
        scope,
        state: stateFilter,
      });
      if (res && typeof res.provider === 'string') {
        setProvider(res.provider);
      }
      const list =
        res && Array.isArray(res.reviews)
          ? res.reviews
              .map(normalizeReviewSummary)
              .filter((r): r is ForgeReviewSummary => r !== null)
          : [];
      setReviews(list);

      const cur = selectedNumRef.current;
      const stillThere = cur !== null && list.some((r) => r.number === cur);
      const target = stillThere ? cur : list[0]?.number ?? null;
      setSelectedNumber(target);
      if (target !== null) {
        void loadDetail(target);
      } else {
        setDetail(null);
      }
    } catch (err) {
      setReviews([]);
      setDetail(null);
      onError(err instanceof Error ? err.message : 'Failed to load PR / MR reviews');
    } finally {
      setLoading(false);
    }
  }, [cwd, scope, stateFilter, loadDetail, onError]);

  useEffect(() => {
    void loadList();
  }, [loadList, refreshTick]);

  const handleCreateReview = async () => {
    if (!prTitle.trim()) return;
    setBusyKey('create');
    onError(null);
    try {
      await forkApi.gitControl.forgeCreateReview(cwd, {
        title: prTitle.trim(),
        body: prBody,
        targetBranch: prTarget.trim() || undefined,
        draft: prDraft,
      });
      setCreateOpen(false);
      setPrTitle('');
      setPrBody('');
      await loadList();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to create PR / MR');
    } finally {
      setBusyKey(null);
    }
  };

  const handleApprove = async (num: number) => {
    setBusyKey('approve');
    onError(null);
    try {
      await forkApi.gitControl.forgeApproveReview(cwd, num);
      await loadDetail(num);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to approve review');
    } finally {
      setBusyKey(null);
    }
  };

  const handleComment = async (num: number) => {
    if (!commentBody.trim()) return;
    setBusyKey('comment');
    onError(null);
    try {
      await forkApi.gitControl.forgeCommentReview(cwd, num, commentBody.trim());
      setCommentBody('');
      await loadDetail(num);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to post review comment');
    } finally {
      setBusyKey(null);
    }
  };

  const handleMergeConfirm = async () => {
    if (!detail) return;
    setBusyKey('merge');
    onError(null);
    try {
      await forkApi.gitControl.forgeMergeReview(cwd, detail.number, {
        squash: mergeSquash,
        deleteSource: mergeDeleteSource,
        whenCiPasses: mergeWhenCiPasses,
      });
      setMergeOpen(false);
      await loadList();
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to merge review');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCheckoutSource = async (branch: string) => {
    if (!branch) return;
    setBusyKey('checkout');
    onError(null);
    try {
      await forkApi.gitControl.checkout(cwd, branch);
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : `Failed to checkout ${branch}`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleAiPreReview = async () => {
    setBusyKey('ai-prereview');
    onError(null);
    try {
      const res = await forkApi.gitControl.aiPreReviewBranch(
        cwd,
        aiPreReviewTarget.trim() || 'main',
        'claude',
      );
      setAiPreReviewResult(
        res && typeof res.review === 'string' && res.review.trim()
          ? res.review
          : 'No pre-review feedback returned.',
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'AI Pre-Review Branch failed');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Top Filters & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-border bg-card/55 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl<ReviewScope>
            size="sm"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'forMe', label: 'For me' },
              { value: 'mine', label: 'Mine' },
              { value: 'all', label: 'All' },
            ]}
          />
          <SegmentedControl<ReviewStateFilter>
            size="sm"
            value={stateFilter}
            onChange={setStateFilter}
            options={[
              { value: 'open', label: 'Open' },
              { value: 'all', label: 'All' },
            ]}
          />
          {provider !== 'unknown' && (
            <Badge variant="neutral" className="uppercase">
              {provider}
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            loading={busyKey === 'ai-prereview'}
            disabled={busyKey !== null}
            icon={<Sparkles className="w-3.5 h-3.5 text-ai-action" />}
            onClick={() => void handleAiPreReview()}
          >
            AI Pre-Review Branch
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<Plus className="w-3.5 h-3.5" />}
            onClick={() => {
              setPrTitle(currentBranch ? currentBranch.replace(/[-_/]+/g, ' ') : '');
              setCreateOpen(true);
            }}
          >
            Create PR/MR
          </Button>
        </div>
      </div>

      {/* Master-Detail Split */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[360px_1fr] divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
        {/* Left List */}
        <div className="flex flex-col min-h-0 overflow-hidden bg-sidebar/25">
          <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-2.5 space-y-1.5">
            {loading && reviews.length === 0 ? (
              <LoadingState compact label="Loading reviews…" />
            ) : reviews.length === 0 ? (
              <EmptyState
                compact
                icon={<GitPullRequest className="w-5 h-5" />}
                title="No reviews found"
                description="No pull/merge requests matched these filters (requires gh or glab CLI authenticated on host)."
              />
            ) : (
              reviews.map((pr) => {
                const active = pr.number === selectedNumber;
                const stateVariant =
                  pr.state === 'merged'
                    ? 'ai'
                    : pr.state === 'closed'
                      ? 'danger'
                      : 'success';
                return (
                  <button
                    key={`${pr.id}-${pr.number}`}
                    type="button"
                    onClick={() => {
                      setSelectedNumber(pr.number);
                      void loadDetail(pr.number);
                    }}
                    className={cn(
                      'w-full text-left rounded-xl px-3 py-2.5 space-y-1.5 transition-colors cursor-pointer',
                      active
                        ? 'bg-surface border border-border [box-shadow:var(--highlight-rim)]'
                        : 'border border-transparent hover-surface',
                    )}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono text-xs font-semibold text-foreground orca-tabular">
                          #{pr.number}
                        </span>
                        <Badge variant={stateVariant}>{pr.state}</Badge>
                        {pr.draft && <Badge variant="neutral">Draft</Badge>}
                      </div>
                      <span className="text-[10.5px] text-muted-foreground orca-tabular shrink-0">
                        {formatRelativeIso(pr.updatedAt)}
                      </span>
                    </div>

                    <div className="text-xs font-medium text-foreground line-clamp-2">
                      {pr.title}
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <span className="truncate font-mono">
                        {pr.sourceBranch} → {pr.targetBranch}
                      </span>
                      <span className="shrink-0">@{pr.author}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Detail */}
        <div className="flex flex-col min-h-0 overflow-hidden bg-background">
          {loadingDetail ? (
            <LoadingState label="Loading review detail…" />
          ) : !detail ? (
            <EmptyState
              icon={<GitPullRequest className="w-6 h-6" />}
              title="Select a pull / merge request"
              description="Inspect description, comments, diff, approve, comment, or merge directly from iPad."
            />
          ) : (
            <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 md:p-5 space-y-5">
              {/* Review Header */}
              <div className="orca-card rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline" className="font-mono">
                        #{detail.number}
                      </Badge>
                      <Badge variant="neutral" className="uppercase">
                        {detail.provider}
                      </Badge>
                      <Badge
                        variant={
                          detail.state === 'merged'
                            ? 'ai'
                            : detail.state === 'closed'
                              ? 'danger'
                              : 'success'
                        }
                      >
                        {detail.state}
                      </Badge>
                      {detail.draft && <Badge variant="neutral">Draft</Badge>}
                    </div>
                    <h3 className="text-base font-semibold tracking-tight text-foreground">
                      {detail.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span>by @{detail.author}</span>
                      <span className="font-mono text-foreground/90">
                        {detail.sourceBranch} → {detail.targetBranch}
                      </span>
                      <span>{formatRelativeIso(detail.updatedAt)}</span>
                    </div>
                  </div>
                </div>

                {/* Action Row */}
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-border/60">
                  {detail.state === 'open' && (
                    <>
                      <Button
                        size="xs"
                        variant="secondary"
                        loading={busyKey === 'approve'}
                        disabled={busyKey !== null}
                        icon={<CheckCircle2 className="w-3.5 h-3.5 text-success" />}
                        onClick={() => void handleApprove(detail.number)}
                      >
                        Approve
                      </Button>
                      <Button
                        size="xs"
                        variant="primary"
                        disabled={busyKey !== null}
                        icon={<GitMerge className="w-3.5 h-3.5" />}
                        onClick={() => setMergeOpen(true)}
                      >
                        Merge
                      </Button>
                    </>
                  )}
                  {detail.sourceBranch && (
                    <Button
                      size="xs"
                      variant="outline"
                      loading={busyKey === 'checkout'}
                      disabled={busyKey !== null}
                      icon={<GitBranch className="w-3.5 h-3.5" />}
                      onClick={() => void handleCheckoutSource(detail.sourceBranch)}
                    >
                      Checkout Branch
                    </Button>
                  )}
                  {detail.url && (
                    <Button
                      size="xs"
                      variant="outline"
                      icon={<ExternalLink className="w-3.5 h-3.5" />}
                      onClick={() => openExternalUrl(detail.url)}
                    >
                      Open URL
                    </Button>
                  )}
                </div>
              </div>

              {/* Markdown Body */}
              {detail.body && (
                <div className="orca-card rounded-xl p-4">
                  <MarkdownView content={detail.body} />
                </div>
              )}

              {/* Collapsible Diff */}
              {detail.diff && (
                <div className="orca-card rounded-xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowDiff((v) => !v)}
                    className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-semibold text-foreground hover-surface cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {showDiff ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      Review Diff
                    </span>
                    <span className="text-[11px] font-normal text-muted-foreground">
                      {showDiff ? 'Hide diff' : 'Expand diff'}
                    </span>
                  </button>
                  {showDiff && (
                    <div className="h-[420px] border-t border-border">
                      <DiffViewer diff={detail.diff} filePath={`PR #${detail.number}`} />
                    </div>
                  )}
                </div>
              )}

              {/* Comments Thread */}
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <MessageSquare className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>Comments ({detail.comments.length})</span>
                </div>

                {detail.comments.map((c) => (
                  <div key={c.id} className="orca-card rounded-xl p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <span className="font-semibold text-foreground">@{c.author}</span>
                      <span>{formatRelativeIso(c.createdAt)}</span>
                    </div>
                    <MarkdownView content={c.body} className="text-xs" />
                  </div>
                ))}

                {/* New Comment Form */}
                <div className="orca-card rounded-xl p-3.5 space-y-2.5">
                  <textarea
                    rows={3}
                    value={commentBody}
                    onChange={(e) => setCommentBody(e.target.value)}
                    placeholder="Add a review comment (Markdown supported)…"
                    className="w-full rounded-lg bg-surface border border-border px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35 resize-none"
                  />
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      variant="primary"
                      loading={busyKey === 'comment'}
                      disabled={!commentBody.trim() || busyKey !== null}
                      icon={<Send className="w-3.5 h-3.5" />}
                      onClick={() => void handleComment(detail.number)}
                    >
                      Post Comment
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Create PR / MR Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Pull / Merge Request"
        subtitle={currentBranch ? `From branch ${currentBranch}` : undefined}
        maxWidthClass="max-w-lg"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={busyKey === 'create'}
              disabled={!prTitle.trim()}
              onClick={() => void handleCreateReview()}
            >
              Create PR/MR
            </Button>
          </>
        }
      >
        <div className="space-y-3.5">
          <div className="space-y-1">
            <label className="text-xs font-medium text-foreground">Title</label>
            <input
              value={prTitle}
              onChange={(e) => setPrTitle(e.target.value)}
              placeholder="feat: summary of changes"
              className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-foreground">Target Branch</label>
            <input
              value={prTarget}
              onChange={(e) => setPrTarget(e.target.value)}
              placeholder="main"
              className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs font-mono text-foreground focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-foreground">Description (Markdown)</label>
            <textarea
              rows={5}
              value={prBody}
              onChange={(e) => setPrBody(e.target.value)}
              placeholder="Describe what changed and how it was verified…"
              className="w-full rounded-lg bg-surface border border-border px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/35 resize-none"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={prDraft}
              onChange={(e) => setPrDraft(e.target.checked)}
              className="rounded accent-primary"
            />
            <span>Create as Draft</span>
          </label>
        </div>
      </Modal>

      {/* Merge PR Modal */}
      <Modal
        open={mergeOpen}
        onClose={() => setMergeOpen(false)}
        title={`Merge #${detail?.number ?? ''}?`}
        subtitle={detail?.title}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setMergeOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={busyKey === 'merge'}
              onClick={() => void handleMergeConfirm()}
            >
              Merge Now
            </Button>
          </>
        }
      >
        <div className="space-y-2.5 text-xs text-foreground">
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={mergeSquash}
              onChange={(e) => setMergeSquash(e.target.checked)}
              className="rounded accent-primary"
            />
            <span>Squash commits on merge</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={mergeDeleteSource}
              onChange={(e) => setMergeDeleteSource(e.target.checked)}
              className="rounded accent-primary"
            />
            <span>Delete source branch after merge</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={mergeWhenCiPasses}
              onChange={(e) => setMergeWhenCiPasses(e.target.checked)}
              className="rounded accent-primary"
            />
            <span>Auto-merge when CI passes</span>
          </label>
        </div>
      </Modal>

      {/* AI Pre-Review Branch Result Modal */}
      <Modal
        open={aiPreReviewResult !== null}
        onClose={() => setAiPreReviewResult(null)}
        title="AI Pre-Review Branch"
        subtitle={`Claude diff review against ${aiPreReviewTarget}`}
        maxWidthClass="max-w-2xl"
        footer={
          <div className="flex items-center justify-between w-full gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">Target:</span>
              <input
                value={aiPreReviewTarget}
                onChange={(e) => setAiPreReviewTarget(e.target.value)}
                className="h-7 w-28 px-2 rounded-md bg-surface border border-border font-mono text-xs text-foreground"
              />
              <Button
                size="xs"
                variant="secondary"
                loading={busyKey === 'ai-prereview'}
                onClick={() => void handleAiPreReview()}
              >
                Re-run
              </Button>
            </div>
            <Button size="sm" variant="primary" onClick={() => setAiPreReviewResult(null)}>
              Close
            </Button>
          </div>
        }
      >
        <MarkdownView content={aiPreReviewResult ?? ''} />
      </Modal>
    </div>
  );
}
