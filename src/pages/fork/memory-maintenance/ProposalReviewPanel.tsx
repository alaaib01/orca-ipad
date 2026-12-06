import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FileCode2,
  GitCompare,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { Badge, Button, EmptyState, ErrorBanner, cn } from '@/components/ui';
import {
  formatRefusalReason,
  parseMemoryPreview,
  type MemoryAction,
  type MemoryApplyOutcome,
  type MemoryPreview,
  type MemoryProposal,
} from './types';

function actionVariant(action: MemoryAction): 'success' | 'ai' | 'warning' | 'danger' {
  switch (action) {
    case 'add':
      return 'success';
    case 'merge':
      return 'ai';
    case 'correct':
      return 'warning';
    case 'archive':
      return 'danger';
  }
}

export interface ProposalReviewPanelProps {
  preview: MemoryPreview;
  onPreviewChange: (next: MemoryPreview | null) => void;
  onApplied?: () => void;
  title?: string;
}

export function ProposalReviewPanel({
  preview,
  onPreviewChange,
  onApplied,
  title = 'Memory Proposals',
}: ProposalReviewPanelProps) {
  const [approved, setApproved] = useState<Record<string, boolean>>({});
  const [skipped, setSkipped] = useState<Record<string, boolean>>({});
  const [showSkipped, setShowSkipped] = useState(false);
  const [expandedDiff, setExpandedDiff] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<MemoryApplyOutcome | null>(null);

  // Sync approval selections whenever preview hash changes
  useEffect(() => {
    const validIds = new Set(preview.proposals.map((p) => p.id));
    setApproved((prev) => {
      const next: Record<string, boolean> = {};
      for (const p of preview.proposals) {
        next[p.id] = prev[p.id] ?? true;
      }
      return next;
    });
    setSkipped((prev) => {
      const next: Record<string, boolean> = {};
      for (const id of Object.keys(prev)) {
        if (validIds.has(id) && prev[id]) next[id] = true;
      }
      return next;
    });
  }, [preview.hash, preview.proposals]);

  const skippedCount = useMemo(
    () => preview.proposals.filter((p) => skipped[p.id]).length,
    [preview.proposals, skipped],
  );

  const visibleProposals = useMemo(
    () => preview.proposals.filter((p) => showSkipped || !skipped[p.id]),
    [preview.proposals, showSkipped, skipped],
  );

  const approvedIds = useMemo(
    () => preview.proposals.filter((p) => approved[p.id] && !skipped[p.id]).map((p) => p.id),
    [preview.proposals, approved, skipped],
  );

  const handleApply = async () => {
    if (approvedIds.length === 0) return;
    setBusy(true);
    setError(null);
    setOutcome(null);
    try {
      const raw = (await forkApi.memoryMaintenance.memory('apply', {
        runId: preview.runId,
        previewHash: preview.hash,
        approvedIds,
      })) as Record<string, unknown>;

      if (raw?.status === 'refused') {
        setError(formatRefusalReason(String(raw.reason ?? 'unknown')));
        return;
      }

      const nextPreview = parseMemoryPreview(raw?.preview);
      const resOutcome: MemoryApplyOutcome = {
        appliedIds: Array.isArray(raw?.appliedIds) ? (raw.appliedIds as string[]) : [],
        conflictIds: Array.isArray(raw?.conflictIds) ? (raw.conflictIds as string[]) : [],
        failed: Array.isArray(raw?.failed)
          ? (raw.failed as Array<{ id: string; reason: string; existingId?: string }>)
          : [],
        preview: nextPreview,
      };
      setOutcome(resOutcome);
      onPreviewChange(nextPreview);
      onApplied?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply proposals');
    } finally {
      setBusy(false);
    }
  };

  const handleDiscard = async () => {
    setBusy(true);
    setError(null);
    try {
      await forkApi.memoryMaintenance.memory('discard', { runId: preview.runId });
      onPreviewChange(null);
      onApplied?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to discard preview');
    } finally {
      setBusy(false);
    }
  };

  const toggleApprove = (id: string) => {
    setApproved((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleSkip = (id: string) => {
    setSkipped((prev) => {
      const nextVal = !prev[id];
      return { ...prev, [id]: nextVal };
    });
  };

  return (
    <div className="space-y-3.5">
      {/* Toolbar Header */}
      <div className="orca-card rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-semibold text-foreground">{title}</span>
          <Badge variant="ai" className="orca-tabular">
            {preview.proposals.length} open
          </Badge>
          {preview.recordsRead > 0 && (
            <Badge variant="neutral" className="orca-tabular">
              {preview.recordsRead} records read
            </Badge>
          )}
          {preview.rejected.length > 0 && (
            <Badge variant="warning" className="orca-tabular">
              {preview.rejected.length} filtered
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {skippedCount > 0 && (
            <Button
              size="xs"
              variant="ghost"
              icon={showSkipped ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              onClick={() => setShowSkipped((v) => !v)}
            >
              {showSkipped ? 'Hide' : 'Show'} skipped ({skippedCount})
            </Button>
          )}
          {preview.proposals.length > 0 && (
            <>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  const allSelected = approvedIds.length === visibleProposals.length;
                  const next: Record<string, boolean> = {};
                  for (const p of preview.proposals) next[p.id] = !allSelected;
                  setApproved(next);
                }}
              >
                {approvedIds.length === visibleProposals.length && visibleProposals.length > 0
                  ? 'Clear'
                  : 'Select All'}
              </Button>
              <Button
                size="xs"
                variant="danger"
                disabled={busy}
                icon={<Trash2 className="w-3.5 h-3.5" />}
                onClick={() => void handleDiscard()}
              >
                Discard Preview
              </Button>
              <Button
                size="xs"
                variant="primary"
                loading={busy}
                disabled={approvedIds.length === 0}
                icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                onClick={() => void handleApply()}
              >
                Apply {approvedIds.length} Approved
              </Button>
            </>
          )}
        </div>
      </div>

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      {outcome && (
        <div className="rounded-xl border border-success/30 bg-success/10 px-4 py-3 text-xs space-y-1">
          <div className="font-semibold text-foreground flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
            Applied {outcome.appliedIds.length} proposal{outcome.appliedIds.length === 1 ? '' : 's'}
            {outcome.conflictIds.length > 0 && ` · ${outcome.conflictIds.length} conflicted`}
            {outcome.failed.length > 0 && ` · ${outcome.failed.length} failed`}
          </div>
          {outcome.failed.length > 0 && (
            <ul className="list-disc pl-5 text-destructive space-y-0.5">
              {outcome.failed.map((f) => (
                <li key={f.id}>
                  {f.id}: {f.reason}
                  {f.existingId ? ` (duplicates ${f.existingId})` : ''}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Proposal Cards */}
      {visibleProposals.length === 0 ? (
        <EmptyState
          compact
          icon={<Sparkles className="w-5 h-5" />}
          title={
            preview.proposals.length === 0
              ? 'No open memory proposals'
              : 'All remaining proposals are skipped'
          }
          description={
            preview.proposals.length === 0
              ? 'Your memory store is up to date with these sessions.'
              : 'Toggle Show skipped above to review skipped items.'
          }
        />
      ) : (
        <div className="space-y-2.5">
          {visibleProposals.map((proposal: MemoryProposal) => {
            const isChecked = Boolean(approved[proposal.id]) && !skipped[proposal.id];
            const isSkipped = Boolean(skipped[proposal.id]);
            const diffExpanded = Boolean(expandedDiff[proposal.id]);
            const heading =
              proposal.content?.title ||
              proposal.targets[0]?.title ||
              `${proposal.action} memory`;

            return (
              <div
                key={proposal.id}
                className={cn(
                  'orca-card rounded-2xl overflow-hidden transition-opacity',
                  isSkipped && 'opacity-65',
                )}
              >
                <div className="p-4 space-y-2.5">
                  <div className="flex items-start gap-3">
                    {/* Approve checkbox */}
                    <button
                      type="button"
                      disabled={isSkipped}
                      onClick={() => toggleApprove(proposal.id)}
                      aria-label={`Approve ${heading}`}
                      className={cn(
                        'mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-40',
                        isChecked
                          ? 'bg-ai-action border-ai-action text-white'
                          : 'bg-surface border-border',
                      )}
                    >
                      {isChecked && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                    </button>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={actionVariant(proposal.action)} className="uppercase">
                          {proposal.action}
                        </Badge>
                        {proposal.type && <Badge variant="outline">{proposal.type}</Badge>}
                        <Badge variant="neutral">
                          {proposal.origin === 'providerFile' ? 'Provider File' : 'Transcript'}
                        </Badge>
                        {isSkipped && <Badge variant="warning">Skipped</Badge>}
                      </div>

                      <h4 className="text-sm font-semibold text-foreground leading-snug">
                        {heading}
                      </h4>

                      {proposal.reason && (
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          {proposal.reason}
                        </p>
                      )}

                      {proposal.content?.summary && (
                        <p className="text-xs text-foreground/90 bg-surface/65 border border-border/70 rounded-lg px-3 py-2 leading-relaxed">
                          {proposal.content.summary}
                        </p>
                      )}

                      {/* Keywords, Sources, Refs */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {proposal.content?.keywords.map((kw) => (
                          <span
                            key={kw}
                            className="px-2 py-0.5 rounded-full bg-surface border border-border text-[10.5px] text-muted-foreground"
                          >
                            #{kw}
                          </span>
                        ))}
                        {proposal.refs.map((ref, idx) => (
                          <span
                            key={`${ref.path}-${idx}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surface/80 border border-border font-mono text-[10.5px] text-muted-foreground"
                          >
                            <FileCode2 className="w-3 h-3 shrink-0" />
                            {ref.path}
                            {ref.symbol ? `:${ref.symbol}` : ''}
                          </span>
                        ))}
                        {proposal.sources.map((src, idx) => (
                          <span
                            key={`${src.kind}-${src.id}-${idx}`}
                            className="px-2 py-0.5 rounded-md bg-muted/60 text-[10.5px] text-muted-foreground font-mono"
                          >
                            {src.kind}:{src.id.slice(0, 12)}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => toggleSkip(proposal.id)}
                      >
                        {isSkipped ? 'Unskip' : 'Skip for now'}
                      </Button>
                    </div>
                  </div>

                  {/* Diff Toggle */}
                  {proposal.diff.length > 0 && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedDiff((prev) => ({
                            ...prev,
                            [proposal.id]: !prev[proposal.id],
                          }))
                        }
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-ai-action hover:underline cursor-pointer"
                      >
                        {diffExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                        <GitCompare className="w-3.5 h-3.5" />
                        {diffExpanded ? 'Hide' : 'Inspect'} field diff ({proposal.diff.length})
                      </button>
                    </div>
                  )}
                </div>

                {/* Expandable Field Diff */}
                {diffExpanded && proposal.diff.length > 0 && (
                  <div className="border-t border-border/80 bg-surface/40 p-3.5 space-y-2.5">
                    {proposal.diff.map((d, idx) => (
                      <div
                        key={`${d.field}-${idx}`}
                        className="rounded-xl border border-border bg-card overflow-hidden text-xs"
                      >
                        <div className="px-3 py-1.5 bg-surface/65 border-b border-border flex items-center justify-between">
                          <span className="font-semibold capitalize text-foreground">
                            {d.field}
                          </span>
                          {d.target && (
                            <span className="font-mono text-[10.5px] text-muted-foreground">
                              {d.target}
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-border">
                          <div className="p-3 bg-destructive/6 space-y-1">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-destructive">
                              Before
                            </div>
                            <div className="text-foreground/85 whitespace-pre-wrap break-words leading-relaxed">
                              {d.before ?? <span className="italic text-muted-foreground">(none)</span>}
                            </div>
                          </div>
                          <div className="p-3 bg-success/6 space-y-1">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-success">
                              After
                            </div>
                            <div className="text-foreground whitespace-pre-wrap break-words leading-relaxed">
                              {d.after ?? <span className="italic text-muted-foreground">(removed)</span>}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
