import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCheck2,
  FileMinus2,
  FilePlus2,
  FileWarning,
  Globe,
  Info,
  Play,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { Badge, Button, ErrorBanner, LoadingState, Modal, cn } from '@/components/ui';
import {
  affectedGlobalLocations,
  type SkillsApply,
  type SkillsContextTarget,
  type SkillsPreview,
} from './types';

function actionBadgeVariant(action: string): 'success' | 'warning' | 'danger' | 'ai' | 'neutral' {
  const a = action.toLowerCase();
  if (a.includes('create') || a.includes('add') || a.includes('install') || a.includes('link')) {
    return 'success';
  }
  if (a.includes('remove') || a.includes('delete') || a.includes('prune') || a.includes('unlink')) {
    return 'danger';
  }
  if (a.includes('update') || a.includes('write') || a.includes('replace')) {
    return 'warning';
  }
  return 'ai';
}

function ActionIcon({ action }: { action: string }) {
  const a = action.toLowerCase();
  if (a.includes('create') || a.includes('add') || a.includes('install')) {
    return <FilePlus2 className="w-3.5 h-3.5 text-success shrink-0" />;
  }
  if (a.includes('remove') || a.includes('delete') || a.includes('prune')) {
    return <FileMinus2 className="w-3.5 h-3.5 text-destructive shrink-0" />;
  }
  return <FileCheck2 className="w-3.5 h-3.5 text-warning shrink-0" />;
}

export interface PreviewApplyModalProps {
  open: boolean;
  onClose: () => void;
  target: SkillsContextTarget | null;
  targetLabel: string;
  targetPath?: string;
  dirty: boolean;
  loading: boolean;
  preview: SkillsPreview | null;
  error: string | null;
  applyingStep: 'idle' | 'saving' | 'applying';
  applyResult: SkillsApply | null;
  applyError: string | null;
  onConfirmApply: () => Promise<void>;
  onRetryPreview: () => void;
}

export function PreviewApplyModal({
  open,
  onClose,
  target,
  targetLabel,
  targetPath,
  dirty,
  loading,
  preview,
  error,
  applyingStep,
  applyResult,
  applyError,
  onConfirmApply,
  onRetryPreview,
}: PreviewApplyModalProps) {
  const [globalConfirmed, setGlobalConfirmed] = useState(false);
  const [showSkipped, setShowSkipped] = useState(false);
  const [showLog, setShowLog] = useState(true);

  useEffect(() => {
    if (open) {
      setGlobalConfirmed(false);
      setShowSkipped(false);
      setShowLog(true);
    }
  }, [open, target]);

  const isGlobal = target?.kind === 'global';
  const busy = applyingStep !== 'idle';

  const globalDirs = useMemo(() => {
    if (!isGlobal || !preview) return [];
    return affectedGlobalLocations(preview.changes.items.map((c) => c.path));
  }, [isGlobal, preview]);

  const hasConflicts = (preview?.conflicts.total ?? 0) > 0;
  const canApply =
    !loading &&
    !busy &&
    !error &&
    preview !== null &&
    applyResult === null &&
    (!isGlobal || globalConfirmed);

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={applyResult ? `Apply Result — ${targetLabel}` : `Preview & Apply — ${targetLabel}`}
      subtitle={
        targetPath
          ? targetPath
          : isGlobal
            ? 'Host-wide agent skill directories (~/.claude, ~/.codex, …)'
            : undefined
      }
      maxWidthClass="max-w-2xl"
      footer={
        applyResult ? (
          <Button size="sm" variant="primary" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={busy}
              disabled={!canApply}
              icon={<Play className="w-3.5 h-3.5" />}
              onClick={() => void onConfirmApply()}
            >
              {applyingStep === 'saving'
                ? 'Saving Config…'
                : applyingStep === 'applying'
                  ? 'Applying…'
                  : dirty
                    ? 'Save & Apply'
                    : isGlobal
                      ? 'Apply to Global'
                      : 'Apply Changes'}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        {error && <ErrorBanner title="Preview failed" message={error} onRetry={onRetryPreview} />}
        {applyError && <ErrorBanner title="Apply failed" message={applyError} />}

        {loading ? (
          <LoadingState label="Computing file plan on host…" />
        ) : applyResult ? (
          <div className="space-y-4">
            {/* Apply outcome banner */}
            <div
              className={cn(
                'flex items-start justify-between gap-3 p-4 rounded-xl border',
                applyResult.ok && (applyResult.pendingAfter ?? 0) === 0
                  ? 'bg-success/10 border-success/30'
                  : applyResult.ok
                    ? 'bg-warning/10 border-warning/30'
                    : 'bg-destructive/10 border-destructive/30',
              )}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                {applyResult.ok && (applyResult.pendingAfter ?? 0) === 0 ? (
                  <CheckCircle2 className="w-5 h-5 text-success shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle
                    className={cn(
                      'w-5 h-5 shrink-0 mt-0.5',
                      applyResult.ok ? 'text-warning' : 'text-destructive',
                    )}
                  />
                )}
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-foreground">
                    {applyResult.ok && (applyResult.pendingAfter ?? 0) === 0
                      ? 'Applied cleanly — target is in sync'
                      : applyResult.ok
                        ? 'Apply completed with remaining changes'
                        : 'Apply reported an error'}
                  </div>
                  {applyResult.error && (
                    <p className="text-xs text-destructive mt-1 break-words">{applyResult.error}</p>
                  )}
                </div>
              </div>
              {applyResult.pendingAfter !== null && (
                <Badge
                  variant={applyResult.pendingAfter === 0 ? 'success' : 'warning'}
                  className="orca-tabular shrink-0"
                >
                  {applyResult.pendingAfter === 0
                    ? '0 Pending'
                    : `${applyResult.pendingAfter} Pending`}
                </Badge>
              )}
            </div>

            {/* Execution log */}
            {applyResult.log.items.length > 0 && (
              <div className="orca-card rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowLog((v) => !v)}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 bg-surface/60 border-b border-border text-xs font-semibold text-foreground cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Terminal className="w-3.5 h-3.5 text-muted-foreground" />
                    Execution Log
                    <Badge variant="neutral" className="orca-tabular">
                      {applyResult.log.total}
                    </Badge>
                  </span>
                  {showLog ? (
                    <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />
                  )}
                </button>
                {showLog && (
                  <div className="p-3 bg-background/70 font-mono text-[11px] leading-relaxed text-foreground/85 max-h-60 overflow-y-auto orca-scroll space-y-0.5">
                    {applyResult.log.items.map((line, i) => (
                      <div key={i} className="break-all whitespace-pre-wrap">
                        {line}
                      </div>
                    ))}
                    {applyResult.log.truncated > 0 && (
                      <div className="text-muted-foreground pt-1">
                        … {applyResult.log.truncated} more log lines omitted
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : preview ? (
          <>
            {/* Summary strip */}
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={isGlobal ? 'ai' : 'outline'}>
                {isGlobal ? (
                  <>
                    <Globe className="w-3 h-3" />
                    Global Target
                  </>
                ) : (
                  targetLabel
                )}
              </Badge>
              {preview.legacyMode && <Badge variant="warning">Legacy Mode</Badge>}
              {dirty && <Badge variant="ai">Will save draft first</Badge>}
              <Badge
                variant={
                  preview.conflicts.total > 0
                    ? 'danger'
                    : preview.pending > 0
                      ? 'warning'
                      : 'success'
                }
                className="orca-tabular"
              >
                {preview.pending === 0
                  ? 'Already in sync'
                  : `${preview.pending} pending change${preview.pending === 1 ? '' : 's'}`}
              </Badge>
              {preview.conflicts.total > 0 && (
                <Badge variant="danger" className="orca-tabular">
                  {preview.conflicts.total} conflict{preview.conflicts.total === 1 ? '' : 's'}
                </Badge>
              )}
            </div>

            {preview.error && <ErrorBanner message={preview.error} />}

            {/* Conflicts (destructive highlight) */}
            {preview.conflicts.items.length > 0 && (
              <div className="rounded-xl border border-destructive/35 bg-destructive/8 p-3.5 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-destructive">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  Conflicts ({preview.conflicts.total})
                </div>
                <div className="space-y-1.5">
                  {preview.conflicts.items.map((c, idx) => (
                    <div
                      key={`${c.path}-${idx}`}
                      className="rounded-lg bg-background/80 border border-destructive/20 px-3 py-2 text-xs"
                    >
                      <div className="font-mono text-[11px] text-foreground break-all">
                        {c.path}
                      </div>
                      <div className="text-destructive mt-0.5">{c.reason}</div>
                    </div>
                  ))}
                  {preview.conflicts.truncated > 0 && (
                    <p className="text-[11px] text-destructive/80">
                      +{preview.conflicts.truncated} more conflicts not shown
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Planned Changes */}
            <div className="orca-card rounded-xl overflow-hidden">
              <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-border bg-surface/60">
                <span className="text-xs font-semibold text-foreground">
                  Planned Changes ({preview.changes.total})
                </span>
                {preview.changes.truncated > 0 && (
                  <span className="text-[11px] text-muted-foreground">
                    +{preview.changes.truncated} omitted
                  </span>
                )}
              </div>
              {preview.changes.items.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-muted-foreground flex flex-col items-center gap-1.5">
                  <CheckCircle2 className="w-5 h-5 text-success" />
                  <span>No file changes required — installed skills match your plan.</span>
                </div>
              ) : (
                <div className="divide-y divide-border/70 max-h-60 overflow-y-auto orca-scroll">
                  {preview.changes.items.map((ch, idx) => (
                    <div key={`${ch.action}-${ch.path}-${idx}`} className="px-3.5 py-2.5 flex items-start gap-2.5">
                      <div className="mt-0.5">
                        <ActionIcon action={ch.action} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={actionBadgeVariant(ch.action)}>{ch.action}</Badge>
                          <span className="font-mono text-[11.5px] text-foreground break-all">
                            {ch.path}
                          </span>
                        </div>
                        {ch.why && (
                          <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
                            {ch.why}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Unmanaged Copies */}
            {preview.unmanagedCopies.items.length > 0 && (
              <div className="orca-card rounded-xl p-3.5 space-y-2 border-warning/30">
                <div className="flex items-center gap-2 text-xs font-semibold text-warning">
                  <FileWarning className="w-4 h-4 shrink-0" />
                  Unmanaged Skill Copies ({preview.unmanagedCopies.total})
                </div>
                <div className="space-y-1.5">
                  {preview.unmanagedCopies.items.map((u, idx) => (
                    <div
                      key={`${u.skill}-${u.path}-${idx}`}
                      className="flex items-center justify-between gap-2 text-xs bg-surface/70 rounded-lg px-2.5 py-1.5"
                    >
                      <span className="font-medium text-foreground shrink-0">{u.skill}</span>
                      <span className="font-mono text-[11px] text-muted-foreground truncate">
                        {u.path}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Discovered Duplicates */}
            {preview.discoveredDuplicates.items.length > 0 && (
              <div className="orca-card rounded-xl p-3.5 space-y-2 border-warning/30">
                <div className="flex items-center gap-2 text-xs font-semibold text-warning">
                  <Copy className="w-4 h-4 shrink-0" />
                  Discovered Duplicates ({preview.discoveredDuplicates.total})
                </div>
                <div className="space-y-2">
                  {preview.discoveredDuplicates.items.map((d, idx) => (
                    <div
                      key={`${d.skill}-${idx}`}
                      className="rounded-lg bg-surface/70 px-3 py-2 text-xs space-y-1"
                    >
                      <div className="font-medium text-foreground">{d.skill}</div>
                      <div className="font-mono text-[11px] text-muted-foreground break-all">
                        Repo: {d.repoRoot}
                      </div>
                      {d.homeRoots.length > 0 && (
                        <div className="font-mono text-[11px] text-muted-foreground break-all">
                          Home: {d.homeRoots.join(', ')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Notes */}
            {preview.notes.items.length > 0 && (
              <div className="rounded-xl bg-surface/70 border border-border p-3.5 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Info className="w-3.5 h-3.5 text-muted-foreground" />
                  Notes
                </div>
                <ul className="space-y-1 text-xs text-muted-foreground list-disc pl-4">
                  {preview.notes.items.map((note, idx) => (
                    <li key={idx} className="leading-relaxed">
                      {note}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Skipped (collapsible) */}
            {preview.skipped.items.length > 0 && (
              <div className="orca-card rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowSkipped((v) => !v)}
                  className="w-full flex items-center justify-between px-3.5 py-2 text-xs font-medium text-muted-foreground hover-surface cursor-pointer"
                >
                  <span>Skipped Items ({preview.skipped.total})</span>
                  {showSkipped ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>
                {showSkipped && (
                  <div className="divide-y divide-border/60 border-t border-border max-h-44 overflow-y-auto orca-scroll">
                    {preview.skipped.items.map((s, idx) => (
                      <div key={`${s.path}-${idx}`} className="px-3.5 py-2 text-xs">
                        <div className="flex items-center gap-1.5">
                          <Badge variant="neutral">{s.action}</Badge>
                          <span className="font-mono text-[11px] text-muted-foreground break-all">
                            {s.path}
                          </span>
                        </div>
                        {s.why && <p className="text-[11px] text-muted-foreground mt-0.5">{s.why}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Explicit Global confirmation */}
            {isGlobal && (
              <div className="rounded-xl border border-warning/35 bg-warning/8 p-3.5 space-y-2.5">
                <div className="text-xs font-semibold text-foreground flex items-center gap-2">
                  <Globe className="w-4 h-4 text-warning shrink-0" />
                  Global Host Directories Affected
                </div>
                {globalDirs.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {globalDirs.map((dir) => (
                      <span
                        key={dir}
                        className="px-2 py-0.5 rounded-md bg-background/80 border border-border font-mono text-[11px] text-foreground break-all"
                      >
                        {dir}
                      </span>
                    ))}
                  </div>
                )}
                <label className="flex items-start gap-2.5 cursor-pointer select-none pt-1">
                  <input
                    type="checkbox"
                    checked={globalConfirmed}
                    onChange={(e) => setGlobalConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-border accent-primary cursor-pointer"
                  />
                  <span className="text-xs text-foreground leading-relaxed">
                    I understand this updates global agent directories on the paired host.
                  </span>
                </label>
              </div>
            )}

            {hasConflicts && (
              <p className="text-[11px] text-muted-foreground">
                Note: Applying while conflicts exist may refuse conflicting paths on the host.
              </p>
            )}
          </>
        ) : null}
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* Generic Two-Step Host Confirmation Modal                                   */
/* -------------------------------------------------------------------------- */

export interface ConfirmMutationModalProps {
  open: boolean;
  title: string;
  message: string;
  summary?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmMutationModal({
  open,
  title,
  message,
  summary,
  busy,
  onCancel,
  onConfirm,
}: ConfirmMutationModalProps) {
  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onCancel}
      title={title}
      subtitle="Host confirmation required"
      maxWidthClass="max-w-md"
      footer={
        <>
          <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            loading={busy}
            icon={<ShieldCheck className="w-3.5 h-3.5" />}
            onClick={onConfirm}
          >
            Confirm
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        <div className="flex items-start gap-2.5 p-3 rounded-xl bg-ai-action/10 border border-ai-action/25 text-foreground">
          <ShieldCheck className="w-4 h-4 text-ai-action shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-medium leading-relaxed">{message}</p>
            {summary && <p className="text-muted-foreground leading-relaxed">{summary}</p>}
          </div>
        </div>
      </div>
    </Modal>
  );
}
