import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FolderSync,
  History,
  Save,
  Sparkles,
  Zap,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { Badge, Button, EmptyState, ErrorBanner, SegmentedControl, cn } from '@/components/ui';
import { ProposalReviewPanel } from './ProposalReviewPanel';
import {
  SCHEDULED_TRIGGERS,
  defaultTriggerSettings,
  formatActionLabel,
  formatRefusalReason,
  formatTimestamp,
  formatTokens,
  parseMemoryPreview,
  parseTriggerView,
  type ActivitySubTab,
  type MaintenanceAgent,
  type MaintenanceRun,
  type MemoryPreview,
  type RunStats,
  type ScheduledTrigger,
  type TriggerSettings,
  type TriggerView,
} from './types';

export interface ActivitySectionProps {
  subTab: ActivitySubTab;
  onSubTabChange: (tab: ActivitySubTab) => void;
  runs: MaintenanceRun[];
  stats: RunStats | null;
  scopePaths: string[];
  triggerView: TriggerView | null;
  allowedModelsByAgent: Record<MaintenanceAgent, string[]>;
  onTriggerViewUpdated: (view: TriggerView) => void;
  onDataMutated: () => void;
}

function ToggleSwitch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        checked ? 'bg-ai-action border-ai-action' : 'bg-surface border-border',
      )}
    >
      <span
        className={cn(
          'inline-block h-4.5 w-4.5 rounded-full bg-white shadow-sm transition-transform',
          checked ? 'translate-x-[22px]' : 'translate-x-[3px]',
        )}
      />
    </button>
  );
}

function runStatusVariant(
  status: MaintenanceRun['status'],
): 'success' | 'danger' | 'warning' | 'ai' {
  switch (status) {
    case 'completed':
      return 'success';
    case 'failed':
      return 'danger';
    case 'interrupted':
      return 'warning';
    case 'running':
      return 'ai';
  }
}

const SCHEDULE_LABELS: Record<ScheduledTrigger, { title: string; subtitle: string }> = {
  cleanup: {
    title: 'Session Cleanup',
    subtitle: 'Classify idle, completed, and duplicate sessions',
  },
  consolidation: {
    title: 'Memory Consolidation',
    subtitle: 'Scan recent transcripts and propose memory updates',
  },
  validation: {
    title: 'Memory Validation',
    subtitle: 'Check stored memories against current repository files',
  },
  audit: {
    title: 'Rules Audit',
    subtitle: 'Audit instruction files for contradictions and stale claims',
  },
};

export function ActivitySection({
  subTab,
  onSubTabChange,
  runs,
  stats,
  scopePaths,
  triggerView,
  allowedModelsByAgent,
  onTriggerViewUpdated,
  onDataMutated,
}: ActivitySectionProps) {
  // Run History state
  const [statusFilter, setStatusFilter] = useState<'all' | 'failed' | 'completed'>('all');
  const [expandedRun, setExpandedRun] = useState<Record<string, boolean>>({});
  const [reopeningId, setReopeningId] = useState<string | null>(null);
  const [reopened, setReopened] = useState<{ runId: string; preview: MemoryPreview } | null>(null);
  const [reopenError, setReopenError] = useState<string | null>(null);

  // Triggers draft state
  const [draft, setDraft] = useState<TriggerSettings>(() =>
    triggerView?.settings ?? defaultTriggerSettings(),
  );
  const [savingTriggers, setSavingTriggers] = useState(false);
  const [triggerError, setTriggerError] = useState<string | null>(null);
  const [triggerSaved, setTriggerSaved] = useState<string | null>(null);

  useEffect(() => {
    if (triggerView?.settings) {
      setDraft(triggerView.settings);
    }
  }, [triggerView]);

  const filteredRuns = useMemo(() => {
    if (statusFilter === 'all') return runs;
    if (statusFilter === 'failed') {
      return runs.filter((r) => r.status === 'failed' || r.status === 'interrupted');
    }
    return runs.filter((r) => r.status === 'completed');
  }, [runs, statusFilter]);

  const triggerDirty = useMemo(() => {
    if (!triggerView) return false;
    return JSON.stringify(triggerView.settings) !== JSON.stringify(draft);
  }, [triggerView, draft]);

  const triggerModels = allowedModelsByAgent[draft.agent] ?? [];

  const handleReopen = async (run: MaintenanceRun) => {
    setReopeningId(run.runId);
    setReopenError(null);
    try {
      const raw = (await forkApi.memoryMaintenance.memory('reopen', {
        runId: run.runId,
        scopePaths: run.scope.paths.length > 0 ? run.scope.paths : scopePaths,
      })) as Record<string, unknown>;

      if (raw?.status === 'refused') {
        setReopenError(formatRefusalReason(String(raw.reason ?? 'unknown')));
        return;
      }
      setReopened({
        runId: run.runId,
        preview: parseMemoryPreview(raw?.preview ?? raw),
      });
    } catch (err) {
      setReopenError(err instanceof Error ? err.message : 'Failed to reopen proposals');
    } finally {
      setReopeningId(null);
    }
  };

  const handleSaveTriggers = async () => {
    setSavingTriggers(true);
    setTriggerError(null);
    setTriggerSaved(null);
    try {
      const raw = await forkApi.memoryMaintenance.triggers({
        op: 'save',
        hostId: 'local',
        settings: draft,
      });
      const updated = parseTriggerView(raw);
      onTriggerViewUpdated(updated);
      setTriggerSaved('Automated trigger settings saved to host.');
    } catch (err) {
      setTriggerError(err instanceof Error ? err.message : 'Failed to save trigger settings');
    } finally {
      setSavingTriggers(false);
    }
  };

  const occupancySummary = useMemo(() => {
    const occ = stats?.occupancy;
    if (!occ || occ.meanBefore === null || occ.meanAfter === null) return '—';
    return `${Math.round(occ.meanBefore * 100)}% → ${Math.round(occ.meanAfter * 100)}%`;
  }, [stats]);

  const failedCount = useMemo(
    () => runs.filter((r) => r.status === 'failed' || r.status === 'interrupted').length,
    [runs],
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Sub-tab Strip */}
      <div className="px-4 sm:px-5 py-2.5 border-b border-border bg-sidebar/30 shrink-0">
        <SegmentedControl<ActivitySubTab>
          size="sm"
          value={subTab}
          onChange={onSubTabChange}
          options={[
            {
              value: 'history',
              label: 'Run History',
              icon: <History className="w-3.5 h-3.5" />,
              badge: runs.length || undefined,
            },
            {
              value: 'triggers',
              label: 'Automated Triggers',
              icon: <CalendarClock className="w-3.5 h-3.5" />,
              badge: triggerView?.settings.enabled ? 'On' : 'Off',
            },
          ]}
        />
      </div>

      {/* Sub-tab Content */}
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 sm:p-5">
        <div className="max-w-5xl space-y-5">
          {subTab === 'history' ? (
            <>
              {/* 4-Column Statistics KPI Grid */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="orca-card rounded-2xl p-4">
                  <div className="text-[11px] font-medium text-muted-foreground">Total Runs</div>
                  <div className="text-2xl font-semibold text-foreground orca-tabular mt-1">
                    {stats?.total ?? runs.length}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5 orca-tabular">
                    {stats ? `${stats.longSessions} long sessions tracked` : 'Host history'}
                  </div>
                </div>

                <div className="orca-card rounded-2xl p-4">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    Completed / Failed
                  </div>
                  <div className="flex items-baseline gap-2 mt-1 orca-tabular">
                    <span className="text-2xl font-semibold text-success">
                      {stats?.byStatus.completed ??
                        runs.filter((r) => r.status === 'completed').length}
                    </span>
                    <span className="text-muted-foreground">/</span>
                    <span
                      className={cn(
                        'text-2xl font-semibold',
                        failedCount > 0 ? 'text-destructive' : 'text-foreground',
                      )}
                    >
                      {(stats?.byStatus.failed ?? 0) + (stats?.byStatus.interrupted ?? 0) ||
                        failedCount}
                    </span>
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5 orca-tabular">
                    {stats?.byStatus.running ? `${stats.byStatus.running} running now` : 'No active runs'}
                  </div>
                </div>

                <div className="orca-card rounded-2xl p-4">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    Occupancy Before → After
                  </div>
                  <div className="text-xl font-semibold text-foreground orca-tabular mt-1.5">
                    {occupancySummary}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5 orca-tabular">
                    {stats?.occupancy.comparable
                      ? `${stats.occupancy.comparable} comparable`
                      : 'No comparable handoffs yet'}
                  </div>
                </div>

                <div className="orca-card rounded-2xl p-4">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    Tokens / Memory Recall
                  </div>
                  <div className="text-lg font-semibold text-foreground orca-tabular mt-1.5">
                    {stats?.tokens
                      ? `${formatTokens(stats.tokens.input + stats.tokens.output)}`
                      : stats?.memoryUse && stats.memoryUse.delivered > 0
                        ? `${Math.round((stats.memoryUse.used / stats.memoryUse.delivered) * 100)}% recalled`
                        : '—'}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5 orca-tabular">
                    {stats?.memoryUse
                      ? `${stats.memoryUse.used} used / ${stats.memoryUse.delivered} delivered`
                      : 'Recall log unavailable'}
                  </div>
                </div>
              </div>

              {/* Filter Row */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <SegmentedControl<'all' | 'failed' | 'completed'>
                  size="sm"
                  value={statusFilter}
                  onChange={setStatusFilter}
                  options={[
                    { value: 'all', label: 'All', badge: runs.length },
                    { value: 'failed', label: 'Failed', badge: failedCount || undefined },
                    {
                      value: 'completed',
                      label: 'Completed',
                      badge: runs.filter((r) => r.status === 'completed').length,
                    },
                  ]}
                />
              </div>

              {reopenError && (
                <ErrorBanner message={reopenError} onDismiss={() => setReopenError(null)} />
              )}

              {/* Inline Reopened Proposals */}
              {reopened && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-ai-action">
                      Reopened Run: {reopened.runId}
                    </span>
                    <Button size="xs" variant="ghost" onClick={() => setReopened(null)}>
                      Close Review
                    </Button>
                  </div>
                  <ProposalReviewPanel
                    preview={reopened.preview}
                    onPreviewChange={(next) =>
                      setReopened(next ? { runId: reopened.runId, preview: next } : null)
                    }
                    onApplied={onDataMutated}
                    title={`Proposals from ${reopened.runId}`}
                  />
                </div>
              )}

              {/* Run Cards */}
              {filteredRuns.length === 0 ? (
                <EmptyState
                  icon={<History className="w-6 h-6" />}
                  title={runs.length === 0 ? 'No maintenance runs recorded yet' : 'No runs match filter'}
                />
              ) : (
                <div className="space-y-2.5">
                  {filteredRuns.map((run) => {
                    const hasDetails = run.skips.length > 0 || run.errors.length > 0;
                    const isExpanded = Boolean(expandedRun[run.runId]);
                    const modelUsed = run.actual?.model ?? run.requested.model;
                    const canReopen =
                      run.reviewAvailable === true ||
                      (run.disposition === 'preview' &&
                        (run.action === 'memoryConsolidation' || run.action === 'rulesAudit'));

                    return (
                      <div key={run.runId} className="orca-card rounded-2xl overflow-hidden">
                        <div className="p-4 space-y-2.5">
                          <div className="flex flex-wrap items-start justify-between gap-2.5">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-sm font-semibold text-foreground">
                                  {formatActionLabel(run.action, run.purpose)}
                                </span>
                                <Badge variant={runStatusVariant(run.status)} className="capitalize">
                                  {run.status}
                                </Badge>
                                <Badge variant="outline" className="capitalize">
                                  {run.trigger}
                                </Badge>
                                <Badge variant="neutral" className="capitalize">
                                  {run.actual?.agent ?? run.requested.agent}
                                </Badge>
                                {modelUsed && (
                                  <Badge variant="neutral" className="font-mono">
                                    {modelUsed}
                                  </Badge>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground orca-tabular">
                                <span>{formatTimestamp(run.startedAt)}</span>
                                <span>
                                  {run.counts.targets} target{run.counts.targets === 1 ? '' : 's'} ·{' '}
                                  {run.counts.changed} changed · {run.counts.skipped} skipped
                                </span>
                                {run.tokens && (
                                  <span>
                                    {formatTokens(run.tokens.input)} in /{' '}
                                    {formatTokens(run.tokens.output)} out
                                  </span>
                                )}
                                {run.cleanup && (
                                  <span>
                                    {run.cleanup.deleted} deleted, {run.cleanup.summarized} summarized
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {canReopen && (
                                <Button
                                  size="xs"
                                  variant="primary"
                                  loading={reopeningId === run.runId}
                                  icon={<Sparkles className="w-3 h-3" />}
                                  onClick={() => void handleReopen(run)}
                                >
                                  Review Proposals
                                </Button>
                              )}
                              {hasDetails && (
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() =>
                                    setExpandedRun((prev) => ({
                                      ...prev,
                                      [run.runId]: !prev[run.runId],
                                    }))
                                  }
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  )}
                                  Details ({run.errors.length + run.skips.length})
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>

                        {isExpanded && hasDetails && (
                          <div className="px-4 py-3 border-t border-border/80 bg-surface/40 space-y-2.5 text-xs">
                            {run.errors.length > 0 && (
                              <div className="space-y-1">
                                <div className="text-[11px] font-semibold text-destructive">
                                  Errors ({run.errors.length})
                                </div>
                                <ul className="list-disc pl-4 text-destructive/90 space-y-0.5">
                                  {run.errors.map((err, i) => (
                                    <li key={i} className="break-words">
                                      {err}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {run.skips.length > 0 && (
                              <div className="space-y-1">
                                <div className="text-[11px] font-semibold text-muted-foreground">
                                  Skipped Targets ({run.skips.length})
                                </div>
                                <div className="space-y-1">
                                  {run.skips.map((sk, i) => (
                                    <div
                                      key={i}
                                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-card border border-border px-2.5 py-1.5"
                                    >
                                      <span className="font-mono text-[11px] text-foreground break-all">
                                        {sk.target}
                                      </span>
                                      <span className="text-[11px] text-muted-foreground">
                                        {sk.reason}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            /* -------------------- Automated Triggers -------------------- */
            <div className="space-y-4">
              {triggerError && (
                <ErrorBanner message={triggerError} onDismiss={() => setTriggerError(null)} />
              )}
              {triggerSaved && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-success/10 border border-success/30 px-4 py-2.5 text-xs text-foreground">
                  <span className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
                    {triggerSaved}
                  </span>
                  <button
                    type="button"
                    onClick={() => setTriggerSaved(null)}
                    className="text-muted-foreground hover-text-fg cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {/* Master Switch + Agent/Model/Scope Card */}
              <div className="orca-card rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-semibold text-foreground">
                        Run triggers on this host
                      </h3>
                      <Badge variant={draft.enabled ? 'success' : 'neutral'}>
                        {draft.enabled ? 'Enabled' : 'Paused'}
                      </Badge>
                      {triggerView?.nextDueAt && (
                        <Badge variant="outline" className="orca-tabular">
                          <Clock className="w-3 h-3" />
                          Next due: {formatTimestamp(triggerView.nextDueAt)}
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      Master switch for scheduled and event-driven memory maintenance on the paired
                      host.
                    </p>
                  </div>
                  <ToggleSwitch
                    label="Run triggers on this host"
                    checked={draft.enabled}
                    onChange={(enabled) => setDraft((prev) => ({ ...prev, enabled }))}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-3 border-t border-border/75">
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-foreground block">Trigger Agent</span>
                    <SegmentedControl<MaintenanceAgent>
                      size="sm"
                      fullWidth
                      value={draft.agent}
                      onChange={(agent) =>
                        setDraft((prev) => ({
                          ...prev,
                          agent,
                          model: allowedModelsByAgent[agent]?.[0] ?? null,
                        }))
                      }
                      options={[
                        { value: 'claude', label: 'Claude' },
                        { value: 'codex', label: 'Codex' },
                      ]}
                    />
                  </div>

                  <label className="space-y-1.5 block">
                    <span className="text-xs font-medium text-foreground block">Model</span>
                    <select
                      value={draft.model ?? ''}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, model: e.target.value || null }))
                      }
                      className="w-full h-9 px-3 rounded-xl bg-surface border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 cursor-pointer"
                    >
                      <option value="">None (preview-only triggers)</option>
                      {triggerModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {/* Trigger Scope Paths */}
                <div className="pt-3 border-t border-border/75 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-xs font-medium text-foreground">
                        Trigger Scope Paths ({draft.scopePaths.length})
                      </span>
                      <p className="text-[11px] text-muted-foreground">
                        Folders covered when automated runs execute.
                      </p>
                    </div>
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={scopePaths.length === 0}
                      icon={<FolderSync className="w-3.5 h-3.5" />}
                      onClick={() =>
                        setDraft((prev) => ({ ...prev, scopePaths: [...scopePaths] }))
                      }
                    >
                      Use Current Scope
                    </Button>
                  </div>

                  {draft.scopePaths.length === 0 ? (
                    <p className="text-xs text-muted-foreground italic">
                      No scope paths saved yet — tap Use Current Scope to bind this project.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {draft.scopePaths.map((p) => (
                        <span
                          key={p}
                          className="px-2.5 py-1 rounded-lg bg-surface border border-border font-mono text-[11px] text-foreground break-all"
                        >
                          {p}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Event Triggers */}
              <div className="orca-card rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <Zap className="w-3.5 h-3.5 text-ai-action" />
                  Event Triggers
                </div>

                <div className="space-y-3.5 divide-y divide-border/70">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-semibold text-foreground">
                          Context Occupancy Threshold
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          Prompt handoff review when a session passes this percentage of its window.
                        </div>
                      </div>
                      <ToggleSwitch
                        label="Context occupancy trigger"
                        checked={draft.triggers.contextOccupancy}
                        onChange={(contextOccupancy) =>
                          setDraft((prev) => ({
                            ...prev,
                            triggers: { ...prev.triggers, contextOccupancy },
                          }))
                        }
                      />
                    </div>

                    <div className="flex items-center gap-3 pl-1">
                      <input
                        type="range"
                        min={10}
                        max={100}
                        step={5}
                        value={Math.round(draft.occupancyThreshold * 100)}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            occupancyThreshold: Number(e.target.value) / 100,
                          }))
                        }
                        className="flex-1 accent-primary cursor-pointer"
                      />
                      <Badge variant="ai" className="orca-tabular min-w-[52px] justify-center">
                        {Math.round(draft.occupancyThreshold * 100)}%
                      </Badge>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-3.5">
                    <div>
                      <div className="text-xs font-semibold text-foreground">Task Completion</div>
                      <div className="text-[11px] text-muted-foreground">
                        Trigger maintenance checks when a task or agent session completes.
                      </div>
                    </div>
                    <ToggleSwitch
                      label="Task completion trigger"
                      checked={draft.triggers.taskCompletion}
                      onChange={(taskCompletion) =>
                        setDraft((prev) => ({
                          ...prev,
                          triggers: { ...prev.triggers, taskCompletion },
                        }))
                      }
                    />
                  </div>
                </div>
              </div>

              {/* Auto-Apply Switches */}
              <div className="orca-card rounded-2xl p-4 sm:p-5 space-y-3.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Auto-Apply Behavior
                </div>
                <div className="divide-y divide-border/70">
                  <div className="flex items-center justify-between gap-3 pb-3">
                    <div>
                      <div className="text-xs font-semibold text-foreground">
                        Archive inactive sessions
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Automatically archive eligible finished sessions (restorable; never deletes).
                      </div>
                    </div>
                    <ToggleSwitch
                      label="Auto-apply archive inactive sessions"
                      checked={draft.autoApply.sessionCleanup}
                      onChange={(sessionCleanup) =>
                        setDraft((prev) => ({
                          ...prev,
                          autoApply: { ...prev.autoApply, sessionCleanup },
                        }))
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3 pt-3">
                    <div>
                      <div className="text-xs font-semibold text-foreground">
                        Apply memory proposals
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Off means triggered runs stop at a reviewable preview in Run History.
                      </div>
                    </div>
                    <ToggleSwitch
                      label="Auto-apply memory proposals"
                      checked={draft.autoApply.memoryConsolidation}
                      onChange={(memoryConsolidation) =>
                        setDraft((prev) => ({
                          ...prev,
                          autoApply: { ...prev.autoApply, memoryConsolidation },
                        }))
                      }
                    />
                  </div>
                </div>
              </div>

              {/* Scheduled Intervals */}
              <div className="orca-card rounded-2xl p-4 sm:p-5 space-y-3.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Scheduled Intervals
                </div>
                <div className="divide-y divide-border/70">
                  {SCHEDULED_TRIGGERS.map((key) => {
                    const meta = SCHEDULE_LABELS[key];
                    return (
                      <div
                        key={key}
                        className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-foreground">{meta.title}</div>
                          <div className="text-[11px] text-muted-foreground">{meta.subtitle}</div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <span>Every</span>
                            <input
                              type="number"
                              min={1}
                              max={365}
                              value={draft.intervalDays[key]}
                              onChange={(e) => {
                                const val = Math.max(
                                  1,
                                  Math.min(365, Math.floor(Number(e.target.value) || 1)),
                                );
                                setDraft((prev) => ({
                                  ...prev,
                                  intervalDays: { ...prev.intervalDays, [key]: val },
                                }));
                              }}
                              className="w-16 h-8 px-2 rounded-lg bg-surface border border-border text-xs text-foreground text-center orca-tabular focus:outline-none focus:ring-2 focus:ring-ring/40"
                            />
                            <span>days</span>
                          </label>
                          <ToggleSwitch
                            label={`${meta.title} schedule`}
                            checked={draft.triggers[key]}
                            onChange={(val) =>
                              setDraft((prev) => ({
                                ...prev,
                                triggers: { ...prev.triggers, [key]: val },
                              }))
                            }
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Save Footer */}
              <div className="flex items-center justify-between gap-3 pt-1">
                <div className="text-xs text-muted-foreground">
                  {triggerDirty ? 'You have unsaved trigger changes.' : 'All trigger settings saved.'}
                </div>
                <Button
                  size="md"
                  variant="primary"
                  loading={savingTriggers}
                  disabled={!triggerDirty}
                  icon={<Save className="w-4 h-4" />}
                  onClick={() => void handleSaveTriggers()}
                >
                  Save Triggers
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
