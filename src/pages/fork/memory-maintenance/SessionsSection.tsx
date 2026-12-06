import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  CheckCircle2,
  FileText,
  Gauge,
  Lock,
  MessageSquare,
  RefreshCw,
  Rocket,
  RotateCcw,
  Search,
  Sparkles,
  Terminal,
  Trash2,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { useUiStore, useWorkbenchStore, useWorkspaceStore } from '@/state';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  LoadingState,
  Modal,
  SegmentedControl,
  cn,
} from '@/components/ui';
import {
  HANDOFF_FIELDS,
  HANDOFF_FIELD_LABELS,
  formatAgeMs,
  formatRefusalReason,
  formatTimestamp,
  formatTokens,
  makeRunId,
  renderHandoffContinuation,
  type CleanupClass,
  type CleanupDeleteResult,
  type CleanupEvidence,
  type CleanupPreview,
  type CleanupSession,
  type HandoffField,
  type HandoffSummary,
  type MaintenanceAgent,
  type OccupancyMeasurement,
  type SessionsSubTab,
} from './types';

export interface SessionsSectionProps {
  subTab: SessionsSubTab;
  onSubTabChange: (tab: SessionsSubTab) => void;
  agent: MaintenanceAgent;
  scopePaths: string[];
  sessions: CleanupSession[];
  loadingSessions: boolean;
  occupancy: Record<string, OccupancyMeasurement | null>;
  cleanupPreview: CleanupPreview | null;
  loadingCleanup: boolean;
  allowedModels: string[];
  catalogModelIds: string[];
  selectedModel: string;
  onSelectModel: (model: string) => void;
  onReclassify: () => Promise<void>;
  onDataMutated: () => void;
}

function classBadgeVariant(cls: CleanupClass): 'success' | 'warning' | 'danger' | 'ai' | 'neutral' {
  switch (cls) {
    case 'active':
      return 'success';
    case 'completed':
      return 'ai';
    case 'abandoned':
      return 'warning';
    case 'duplicate':
      return 'danger';
    case 'unknown':
      return 'neutral';
  }
}

function formatEvidence(ev: CleanupEvidence): string {
  switch (ev.kind) {
    case 'livePane':
      return 'Live pane';
    case 'recentActivity':
      return `Active ${formatAgeMs(ev.ageMs)} ago`;
    case 'turnDone':
      return `Turn done ${formatAgeMs(ev.ageMs)} ago`;
    case 'idleFor':
      return `Idle ${formatAgeMs(ev.ageMs)}`;
    case 'duplicateOf':
      return `Duplicate of ${ev.sessionId.slice(0, 10)}`;
    case 'noActivityTime':
      return 'No timestamp';
    case 'noDoneSignal':
      return 'No completion signal';
    case 'workspace':
      return ev.workspace === 'git'
        ? 'Git workspace'
        : ev.workspace === 'folder'
          ? 'Folder workspace'
          : 'Unmatched workspace';
  }
}

function OccupancyBar({ measurement }: { measurement: OccupancyMeasurement | null | undefined }) {
  if (!measurement) {
    return (
      <div className="text-[11px] text-muted-foreground">Context occupancy: not measured</div>
    );
  }
  const pct = Math.round(Math.min(1, Math.max(0, measurement.share)) * 100);
  const barColor =
    pct >= 65 ? 'bg-destructive' : pct >= 45 ? 'bg-warning' : 'bg-success';

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] orca-tabular">
        <span className="text-muted-foreground">
          {formatTokens(measurement.usedTokens)} / {formatTokens(measurement.windowTokens)} tokens
          {measurement.window === 'assumed' ? ' (est. window)' : ''}
        </span>
        <span
          className={cn(
            'font-semibold',
            pct >= 65 ? 'text-destructive' : pct >= 45 ? 'text-warning' : 'text-success',
          )}
        >
          {pct}%
        </span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-surface overflow-hidden border border-border/60">
        <div
          className={cn('h-full rounded-full transition-all', barColor)}
          style={{ width: `${Math.max(pct, 2)}%` }}
        />
      </div>
    </div>
  );
}

interface ActiveHandoffDraft {
  runId: string;
  session: CleanupSession;
  model: string;
  fields: Record<HandoffField, string>;
}

function summaryToTextFields(summary: HandoffSummary): Record<HandoffField, string> {
  return {
    objective: summary.objective.join('\n'),
    progress: summary.progress.join('\n'),
    decisions: summary.decisions.join('\n'),
    constraints: summary.constraints.join('\n'),
    openItems: summary.openItems.join('\n'),
    references: summary.references.join('\n'),
  };
}

function textFieldsToSummary(fields: Record<HandoffField, string>): HandoffSummary {
  const splitLines = (text: string) =>
    text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
  return {
    objective: splitLines(fields.objective),
    progress: splitLines(fields.progress),
    decisions: splitLines(fields.decisions),
    constraints: splitLines(fields.constraints),
    openItems: splitLines(fields.openItems),
    references: splitLines(fields.references),
  };
}

export function SessionsSection({
  subTab,
  onSubTabChange,
  agent,
  scopePaths,
  sessions,
  loadingSessions,
  occupancy,
  cleanupPreview,
  loadingCleanup,
  allowedModels,
  catalogModelIds,
  selectedModel,
  onSelectModel,
  onReclassify,
  onDataMutated,
}: SessionsSectionProps) {
  const openTab = useWorkbenchStore((s) => s.openTab);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);

  // Session List filters
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState<'all' | CleanupClass>('all');

  // Handoff state
  const [summarizingId, setSummarizingId] = useState<string | null>(null);
  const [handoffDraft, setHandoffDraft] = useState<ActiveHandoffDraft | null>(null);
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const [handoffFinishing, setHandoffFinishing] = useState(false);

  // Cleanup state
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const [cleanupError, setCleanupError] = useState<string | null>(null);
  const [cleanupBanner, setCleanupBanner] = useState<string | null>(null);
  const [deleteResult, setDeleteResult] = useState<CleanupDeleteResult | null>(null);
  const [deleteModal, setDeleteModal] = useState<'delete' | 'summarizeDelete' | null>(null);

  const classBySessionId = useMemo(() => {
    const map: Record<string, CleanupClass> = {};
    for (const t of cleanupPreview?.targets ?? []) {
      map[t.sessionId] = t.classification;
    }
    return map;
  }, [cleanupPreview]);

  // Clear invalid cleanup selections when preview changes
  useEffect(() => {
    const eligibleSet = new Set(
      (cleanupPreview?.targets ?? []).filter((t) => t.eligible).map((t) => t.sessionId),
    );
    setSelectedIds((prev) => {
      const next: Record<string, boolean> = {};
      for (const [id, v] of Object.entries(prev)) {
        if (v && eligibleSet.has(id)) next[id] = true;
      }
      return next;
    });
  }, [cleanupPreview]);

  const filteredSessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sessions.filter((s) => {
      const cls = classBySessionId[s.sessionId] ?? 'unknown';
      if (classFilter !== 'all' && cls !== classFilter) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.sessionId.toLowerCase().includes(q) ||
        (s.cwd ?? '').toLowerCase().includes(q)
      );
    });
  }, [sessions, search, classFilter, classBySessionId]);

  const handoffSessions = useMemo(() => {
    return [...sessions].sort((a, b) => {
      const shareA = occupancy[a.sessionId]?.share ?? -1;
      const shareB = occupancy[b.sessionId]?.share ?? -1;
      if (shareA !== shareB) return shareB - shareA;
      return b.messageCount - a.messageCount;
    });
  }, [sessions, occupancy]);

  const cleanupTargets = cleanupPreview?.targets ?? [];
  const archivableTargets = useMemo(
    () =>
      cleanupTargets.filter(
        (t) =>
          t.eligible &&
          (t.classification === 'completed' ||
            t.classification === 'abandoned' ||
            t.classification === 'duplicate'),
      ),
    [cleanupTargets],
  );
  const selectedCleanupIds = useMemo(
    () => cleanupTargets.filter((t) => t.eligible && selectedIds[t.sessionId]).map((t) => t.sessionId),
    [cleanupTargets, selectedIds],
  );

  /* -------------------------- Handoff Handlers --------------------------- */

  const handleWriteSummary = async (session: CleanupSession) => {
    if (!selectedModel) {
      setHandoffError('Select a model from the catalog before writing a handoff summary.');
      return;
    }
    if (scopePaths.length === 0) {
      setHandoffError('Select a project or workspace first.');
      return;
    }
    const runId = makeRunId('handoff');
    setSummarizingId(session.sessionId);
    setHandoffError(null);
    try {
      const raw = (await forkApi.memoryMaintenance.handoff('summarize', {
        runId,
        agent,
        model: selectedModel,
        catalogModelIds: catalogModelIds.length > 0 ? catalogModelIds : [selectedModel],
        scopePaths,
        session: {
          sessionId: session.sessionId,
          filePath: session.filePath,
          title: session.title,
          cwd: session.cwd,
          messageCount: session.messageCount,
        },
      })) as Record<string, unknown>;

      if (raw?.status === 'refused') {
        setHandoffError(
          formatRefusalReason(String(raw.reason ?? 'unknown'), raw.detail ? String(raw.detail) : undefined),
        );
        return;
      }

      const rawSummary = (raw?.summary ?? {}) as Record<string, unknown>;
      const toArr = (v: unknown) =>
        Array.isArray(v) ? v.map((x) => String(x)).filter(Boolean) : [];
      const summary: HandoffSummary = {
        objective: toArr(rawSummary.objective),
        progress: toArr(rawSummary.progress),
        decisions: toArr(rawSummary.decisions),
        constraints: toArr(rawSummary.constraints),
        openItems: toArr(rawSummary.openItems),
        references: toArr(rawSummary.references),
      };

      setHandoffDraft({
        runId,
        session,
        model: typeof raw?.model === 'string' ? raw.model : selectedModel,
        fields: summaryToTextFields(summary),
      });
      onDataMutated();
    } catch (err) {
      setHandoffError(err instanceof Error ? err.message : 'Failed to summarize session');
    } finally {
      setSummarizingId(null);
    }
  };

  const handleDiscardHandoff = async () => {
    if (!handoffDraft) return;
    setHandoffFinishing(true);
    try {
      await forkApi.memoryMaintenance.handoff('finish', {
        runId: handoffDraft.runId,
        outcome: 'discarded',
      });
      setHandoffDraft(null);
      onDataMutated();
    } catch (err) {
      setHandoffError(err instanceof Error ? err.message : 'Failed to record discard');
    } finally {
      setHandoffFinishing(false);
    }
  };

  const handleLaunchFreshSession = async () => {
    if (!handoffDraft) return;
    setHandoffFinishing(true);
    setHandoffError(null);
    try {
      const summary = textFieldsToSummary(handoffDraft.fields);
      const continuationPrompt = renderHandoffContinuation(summary);
      const targetCwd = handoffDraft.session.cwd || scopePaths[0];
      const matchedWt = worktrees.find((w) => w.path === targetCwd);

      openTab({
        kind: 'agent-session',
        title: `Handoff: ${handoffDraft.session.title.slice(0, 32)}`,
        worktreeId: matchedWt?.id ?? activeWorktreeId ?? undefined,
        cwd: targetCwd,
        agentId: agent,
        metadata: { initialPrompt: continuationPrompt },
      });

      await forkApi.memoryMaintenance
        .handoff('finish', {
          runId: handoffDraft.runId,
          outcome: 'launched',
        })
        .catch(() => {
          // Best-effort run finish acknowledgement
        });

      setHandoffDraft(null);
      onDataMutated();
      setActiveView('workbench');
    } catch (err) {
      setHandoffError(err instanceof Error ? err.message : 'Failed to start fresh session');
    } finally {
      setHandoffFinishing(false);
    }
  };

  /* -------------------------- Cleanup Handlers --------------------------- */

  const handleArchiveSelected = async () => {
    if (!cleanupPreview || selectedCleanupIds.length === 0) return;
    setCleanupBusy(true);
    setCleanupError(null);
    setCleanupBanner(null);
    setDeleteResult(null);
    try {
      const raw = (await forkApi.memoryMaintenance.cleanup('archive', {
        runId: makeRunId('archive'),
        previewHash: cleanupPreview.hash,
        sessionIds: selectedCleanupIds,
        agent,
        scopePaths,
        sessions,
        live: [],
      })) as Record<string, unknown>;

      if (raw?.status === 'refused') {
        setCleanupError(formatRefusalReason(String(raw.reason ?? 'unknown')));
        return;
      }
      const changed = typeof raw?.changed === 'number' ? raw.changed : selectedCleanupIds.length;
      const skipped = typeof raw?.skipped === 'number' ? raw.skipped : 0;
      setCleanupBanner(
        `Archived ${changed} session${changed === 1 ? '' : 's'}${skipped > 0 ? ` (${skipped} skipped)` : ''}.`,
      );
      setSelectedIds({});
      await onReclassify();
      onDataMutated();
    } catch (err) {
      setCleanupError(err instanceof Error ? err.message : 'Archive failed');
    } finally {
      setCleanupBusy(false);
    }
  };

  const handleConfirmedDelete = async (mode: 'delete' | 'summarizeDelete') => {
    if (!cleanupPreview || selectedCleanupIds.length === 0) return;
    setCleanupBusy(true);
    setCleanupError(null);
    setCleanupBanner(null);
    setDeleteResult(null);
    try {
      const raw = (await forkApi.memoryMaintenance.cleanup(mode, {
        runId: makeRunId(mode),
        previewHash: cleanupPreview.hash,
        sessionIds: selectedCleanupIds,
        agent,
        scopePaths,
        sessions,
        live: [],
        ...(mode === 'summarizeDelete'
          ? {
              model: selectedModel || null,
              catalogModelIds: catalogModelIds.length > 0 ? catalogModelIds : selectedModel ? [selectedModel] : [],
            }
          : {}),
      })) as Record<string, unknown>;

      if (raw?.status === 'refused') {
        setCleanupError(formatRefusalReason(String(raw.reason ?? 'unknown')));
        setDeleteModal(null);
        return;
      }

      const res: CleanupDeleteResult = {
        status: 'applied',
        deleted: typeof raw?.deleted === 'number' ? raw.deleted : 0,
        summarized: typeof raw?.summarized === 'number' ? raw.summarized : 0,
        refused: typeof raw?.refused === 'number' ? raw.refused : 0,
        failed: typeof raw?.failed === 'number' ? raw.failed : 0,
        sessions: Array.isArray(raw?.sessions)
          ? (raw.sessions as CleanupDeleteResult['sessions'])
          : [],
      };
      setDeleteResult(res);
      setDeleteModal(null);
      setSelectedIds({});
      await onReclassify();
      onDataMutated();
    } catch (err) {
      setCleanupError(err instanceof Error ? err.message : 'Cleanup delete failed');
      setDeleteModal(null);
    } finally {
      setCleanupBusy(false);
    }
  };

  const handleRestoreArchived = async (sessionId: string) => {
    setCleanupBusy(true);
    setCleanupError(null);
    setCleanupBanner(null);
    try {
      const raw = (await forkApi.memoryMaintenance.cleanup('restore', {
        runId: makeRunId('restore'),
        sessionIds: [sessionId],
        agent,
        scopePaths,
      })) as Record<string, unknown>;
      if (raw?.status === 'refused') {
        setCleanupError(formatRefusalReason(String(raw.reason ?? 'unknown')));
        return;
      }
      setCleanupBanner('Restored archived session.');
      await onReclassify();
      onDataMutated();
    } catch (err) {
      setCleanupError(err instanceof Error ? err.message : 'Restore failed');
    } finally {
      setCleanupBusy(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Sub-tab Strip */}
      <div className="px-4 sm:px-5 py-2.5 border-b border-border bg-sidebar/30 shrink-0">
        <SegmentedControl<SessionsSubTab>
          size="sm"
          value={subTab}
          onChange={onSubTabChange}
          options={[
            {
              value: 'list',
              label: 'Session List',
              icon: <Terminal className="w-3.5 h-3.5" />,
              badge: sessions.length || undefined,
            },
            {
              value: 'handoff',
              label: 'Context Handoff',
              icon: <Gauge className="w-3.5 h-3.5" />,
            },
            {
              value: 'cleanup',
              label: 'Cleanup',
              icon: <Archive className="w-3.5 h-3.5" />,
              badge: archivableTargets.length > 0 ? archivableTargets.length : undefined,
            },
          ]}
        />
      </div>

      {/* Sub-tab Content */}
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 sm:p-5">
        <div className="max-w-5xl space-y-5">
          {loadingSessions && sessions.length === 0 ? (
            <LoadingState label="Listing vault sessions and measuring context occupancy…" />
          ) : subTab === 'list' ? (
            /* ---------------------- Session List ---------------------- */
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter sessions by title, id, or folder…"
                    className="w-full h-9 pl-9 pr-3 rounded-xl bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                  />
                </div>
                <div className="flex items-center gap-1 flex-wrap">
                  {(['all', 'active', 'completed', 'abandoned', 'duplicate', 'unknown'] as const).map(
                    (c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setClassFilter(c)}
                        className={cn(
                          'px-2.5 py-1 rounded-full text-[11px] font-medium capitalize border cursor-pointer transition-colors',
                          classFilter === c
                            ? 'bg-card border-foreground/30 text-foreground'
                            : 'bg-surface/60 border-border text-muted-foreground hover-text-fg',
                        )}
                      >
                        {c}
                      </button>
                    ),
                  )}
                </div>
              </div>

              {filteredSessions.length === 0 ? (
                <EmptyState
                  icon={<Terminal className="w-6 h-6" />}
                  title={sessions.length === 0 ? `No ${agent} sessions in scope` : 'No sessions match filters'}
                />
              ) : (
                <div className="space-y-2.5">
                  {filteredSessions.map((s) => {
                    const cls = classBySessionId[s.sessionId] ?? 'unknown';
                    const occ = occupancy[s.sessionId];

                    return (
                      <div key={s.sessionId} className="orca-card rounded-2xl p-4 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-semibold text-foreground truncate">
                                {s.title}
                              </span>
                              <Badge variant={classBadgeVariant(cls)} className="capitalize">
                                {cls}
                              </Badge>
                            </div>
                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                              <span className="inline-flex items-center gap-1 orca-tabular">
                                <MessageSquare className="w-3 h-3" />
                                {s.messageCount} msgs
                              </span>
                              <span>Last activity: {formatTimestamp(s.updatedAt)}</span>
                              <span className="font-mono truncate max-w-[200px]">
                                {s.sessionId}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <Button
                              size="xs"
                              variant="outline"
                              icon={<Gauge className="w-3 h-3" />}
                              onClick={() => onSubTabChange('handoff')}
                            >
                              Handoff
                            </Button>
                            {cls !== 'active' && (
                              <Button
                                size="xs"
                                variant="ghost"
                                icon={<Archive className="w-3 h-3" />}
                                onClick={() => onSubTabChange('cleanup')}
                              >
                                Cleanup
                              </Button>
                            )}
                          </div>
                        </div>

                        <OccupancyBar measurement={occ} />
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : subTab === 'handoff' ? (
            /* --------------------- Context Handoff --------------------- */
            <>
              <div className="orca-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">Context Handoff</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Generate a structured 6-section handoff summary and launch a fresh session in
                    the Workbench.
                  </p>
                </div>
                <label className="flex items-center gap-2 text-xs shrink-0">
                  <span className="font-medium text-foreground">Summary Model</span>
                  <select
                    value={selectedModel}
                    onChange={(e) => onSelectModel(e.target.value)}
                    className="h-9 px-3 rounded-xl bg-surface border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 cursor-pointer max-w-[240px]"
                  >
                    {allowedModels.length === 0 ? (
                      <option value="">No catalog models</option>
                    ) : (
                      allowedModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))
                    )}
                  </select>
                </label>
              </div>

              {handoffError && (
                <ErrorBanner message={handoffError} onDismiss={() => setHandoffError(null)} />
              )}

              {/* Active Editable Handoff Form */}
              {handoffDraft && (
                <div className="orca-card rounded-2xl p-4 sm:p-5 space-y-4 border-ai-action/35">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/80 pb-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant="ai">Handoff Draft</Badge>
                        <Badge variant="neutral" className="font-mono">
                          {handoffDraft.model}
                        </Badge>
                      </div>
                      <h4 className="text-sm font-semibold text-foreground mt-1.5">
                        {handoffDraft.session.title}
                      </h4>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        Edit items below (one item per line). Launch starts a fresh {agent} session
                        with this prompt.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={handoffFinishing}
                        onClick={() => void handleDiscardHandoff()}
                      >
                        Discard
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        loading={handoffFinishing}
                        icon={<Rocket className="w-3.5 h-3.5" />}
                        onClick={() => void handleLaunchFreshSession()}
                      >
                        Start Fresh Session
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {HANDOFF_FIELDS.map((field) => {
                      const val = handoffDraft.fields[field];
                      const count = val
                        .split('\n')
                        .map((l) => l.trim())
                        .filter(Boolean).length;

                      return (
                        <label key={field} className="space-y-1.5 block">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-foreground">
                              {HANDOFF_FIELD_LABELS[field]}
                            </span>
                            <span className="text-[10.5px] text-muted-foreground orca-tabular">
                              {count} item{count === 1 ? '' : 's'}
                            </span>
                          </div>
                          <textarea
                            rows={4}
                            value={val}
                            onChange={(e) =>
                              setHandoffDraft((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      fields: { ...prev.fields, [field]: e.target.value },
                                    }
                                  : null,
                              )
                            }
                            placeholder={`One ${HANDOFF_FIELD_LABELS[field].toLowerCase()} item per line…`}
                            className="w-full p-2.5 rounded-xl bg-surface border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 resize-y leading-relaxed"
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Sessions ranked by occupancy */}
              {handoffSessions.length === 0 ? (
                <EmptyState
                  icon={<Gauge className="w-6 h-6" />}
                  title="No sessions available for handoff"
                />
              ) : (
                <div className="space-y-2.5">
                  {handoffSessions.map((s) => {
                    const occ = occupancy[s.sessionId];
                    const isSummarizing = summarizingId === s.sessionId;
                    return (
                      <div key={s.sessionId} className="orca-card rounded-2xl p-4 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="text-sm font-semibold text-foreground truncate">
                              {s.title}
                            </div>
                            <div className="text-[11px] text-muted-foreground flex flex-wrap items-center gap-3">
                              <span className="orca-tabular">{s.messageCount} messages</span>
                              <span>Updated {formatTimestamp(s.updatedAt)}</span>
                            </div>
                          </div>
                          <Button
                            size="sm"
                            variant={occ && occ.share > 0.65 ? 'primary' : 'secondary'}
                            loading={isSummarizing}
                            disabled={summarizingId !== null || !selectedModel}
                            icon={<Sparkles className="w-3.5 h-3.5" />}
                            onClick={() => void handleWriteSummary(s)}
                          >
                            Write Summary
                          </Button>
                        </div>
                        <OccupancyBar measurement={occ} />
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            /* ------------------------ Cleanup ------------------------ */
            <>
              {/* Cleanup Action Bar */}
              <div className="orca-card rounded-2xl p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">Session Cleanup</h3>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Active sessions are automatically protected. Archived sessions remain
                      restorable below.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="flex items-center gap-1.5 text-xs">
                      <span className="text-muted-foreground hidden sm:inline">Summary Model</span>
                      <select
                        value={selectedModel}
                        onChange={(e) => onSelectModel(e.target.value)}
                        className="h-8 px-2.5 rounded-lg bg-surface border border-border text-xs text-foreground cursor-pointer max-w-[200px]"
                      >
                        {allowedModels.length === 0 ? (
                          <option value="">No model</option>
                        ) : (
                          allowedModels.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))
                        )}
                      </select>
                    </label>
                    <Button
                      size="xs"
                      variant="outline"
                      loading={loadingCleanup}
                      icon={<RefreshCw className="w-3.5 h-3.5" />}
                      onClick={() => void onReclassify()}
                    >
                      Re-classify
                    </Button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-border/75">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={archivableTargets.length === 0}
                      onClick={() => {
                        const next: Record<string, boolean> = {};
                        for (const t of archivableTargets) next[t.sessionId] = true;
                        setSelectedIds(next);
                      }}
                    >
                      Select {archivableTargets.length} Archivable
                    </Button>
                    {selectedCleanupIds.length > 0 && (
                      <Button size="xs" variant="ghost" onClick={() => setSelectedIds({})}>
                        Clear ({selectedCleanupIds.length})
                      </Button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Button
                      size="xs"
                      variant="primary"
                      loading={cleanupBusy}
                      disabled={selectedCleanupIds.length === 0}
                      icon={<Archive className="w-3.5 h-3.5" />}
                      onClick={() => void handleArchiveSelected()}
                    >
                      Archive {selectedCleanupIds.length} Selected
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={cleanupBusy || selectedCleanupIds.length === 0 || !selectedModel}
                      icon={<FileText className="w-3.5 h-3.5" />}
                      onClick={() => setDeleteModal('summarizeDelete')}
                    >
                      Summarize & Delete…
                    </Button>
                    <Button
                      size="xs"
                      variant="danger"
                      disabled={cleanupBusy || selectedCleanupIds.length === 0}
                      icon={<Trash2 className="w-3.5 h-3.5" />}
                      onClick={() => setDeleteModal('delete')}
                    >
                      Delete…
                    </Button>
                  </div>
                </div>
              </div>

              {cleanupError && (
                <ErrorBanner message={cleanupError} onDismiss={() => setCleanupError(null)} />
              )}

              {cleanupBanner && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-success/10 border border-success/30 px-4 py-2.5 text-xs text-foreground">
                  <span className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
                    {cleanupBanner}
                  </span>
                  <button
                    type="button"
                    onClick={() => setCleanupBanner(null)}
                    className="text-muted-foreground hover-text-fg cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {deleteResult && (
                <div className="orca-card rounded-2xl p-4 space-y-2 border-success/30">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-foreground">
                    <CheckCircle2 className="w-4 h-4 text-success" />
                    <span>Cleanup Applied</span>
                    <Badge variant="success" className="orca-tabular">
                      {deleteResult.deleted} deleted
                    </Badge>
                    {deleteResult.summarized > 0 && (
                      <Badge variant="ai" className="orca-tabular">
                        {deleteResult.summarized} summarized
                      </Badge>
                    )}
                    {deleteResult.refused > 0 && (
                      <Badge variant="warning" className="orca-tabular">
                        {deleteResult.refused} refused
                      </Badge>
                    )}
                    {deleteResult.failed > 0 && (
                      <Badge variant="danger" className="orca-tabular">
                        {deleteResult.failed} failed
                      </Badge>
                    )}
                  </div>
                </div>
              )}

              {/* Classified Sessions List */}
              {loadingCleanup && cleanupTargets.length === 0 ? (
                <LoadingState compact label="Classifying sessions…" />
              ) : cleanupTargets.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Archive className="w-5 h-5" />}
                  title="No sessions to classify in this scope"
                />
              ) : (
                <div className="space-y-2">
                  {cleanupTargets.map((target) => {
                    const checked = Boolean(selectedIds[target.sessionId]);
                    const locked = !target.eligible;

                    return (
                      <div
                        key={target.sessionId}
                        onClick={() => {
                          if (locked) return;
                          setSelectedIds((prev) => ({
                            ...prev,
                            [target.sessionId]: !prev[target.sessionId],
                          }));
                        }}
                        className={cn(
                          'orca-card rounded-2xl p-3.5 flex items-start gap-3 transition-colors',
                          locked
                            ? 'opacity-70 cursor-not-allowed'
                            : checked
                              ? 'border-ai-action/45 bg-ai-action/8 cursor-pointer'
                              : 'hover-surface cursor-pointer',
                        )}
                      >
                        <div
                          className={cn(
                            'mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0',
                            locked
                              ? 'bg-surface border-border text-muted-foreground'
                              : checked
                                ? 'bg-ai-action border-ai-action text-white'
                                : 'bg-surface border-border',
                          )}
                        >
                          {locked ? (
                            <Lock className="w-3 h-3" />
                          ) : checked ? (
                            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                          ) : null}
                        </div>

                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-semibold text-foreground truncate">
                              {target.title}
                            </span>
                            <Badge variant={classBadgeVariant(target.classification)} className="capitalize">
                              {target.classification}
                            </Badge>
                            {locked && <Badge variant="neutral">Protected</Badge>}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {target.evidence.map((ev, i) => (
                              <span
                                key={i}
                                className="px-2 py-0.5 rounded-full bg-surface border border-border text-[10.5px] text-muted-foreground"
                              >
                                {formatEvidence(ev)}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Archived Sessions Section */}
              <div className="space-y-2.5 pt-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Archived Sessions ({cleanupPreview?.archived.length ?? 0})
                  </h4>
                </div>
                {!cleanupPreview || cleanupPreview.archived.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No archived sessions in this scope.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {cleanupPreview.archived.map((arc) => (
                      <div
                        key={arc.sessionId}
                        className="orca-card rounded-xl px-4 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-foreground truncate">
                            {arc.title}
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-0.5">
                            Archived {formatTimestamp(arc.archivedAt)} ·{' '}
                            <span className="font-mono">{arc.sessionId}</span>
                          </div>
                        </div>
                        <Button
                          size="xs"
                          variant="secondary"
                          disabled={cleanupBusy}
                          icon={<RotateCcw className="w-3.5 h-3.5" />}
                          onClick={() => void handleRestoreArchived(arc.sessionId)}
                        >
                          Restore
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Confirmed Delete / Summarize & Delete Modal */}
              <Modal
                open={deleteModal !== null}
                onClose={cleanupBusy ? () => {} : () => setDeleteModal(null)}
                title={
                  deleteModal === 'summarizeDelete'
                    ? `Summarize & Delete ${selectedCleanupIds.length} Session${selectedCleanupIds.length === 1 ? '' : 's'}?`
                    : `Delete ${selectedCleanupIds.length} Session${selectedCleanupIds.length === 1 ? '' : 's'}?`
                }
                subtitle={
                  cleanupPreview?.deletion === 'trash'
                    ? 'Moves session files to OS Trash on the host'
                    : 'Permanently removes session files on the host'
                }
                maxWidthClass="max-w-md"
                footer={
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={cleanupBusy}
                      onClick={() => setDeleteModal(null)}
                    >
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      loading={cleanupBusy}
                      icon={<Trash2 className="w-3.5 h-3.5" />}
                      onClick={() => deleteModal && void handleConfirmedDelete(deleteModal)}
                    >
                      {deleteModal === 'summarizeDelete' ? 'Summarize & Delete' : 'Confirm Delete'}
                    </Button>
                  </>
                }
              >
                <div className="space-y-3 text-xs text-muted-foreground leading-relaxed">
                  {deleteModal === 'summarizeDelete' ? (
                    <p>
                      Each selected session will be summarized into an agent-store report using{' '}
                      <strong className="text-foreground font-mono">{selectedModel}</strong> before
                      its transcript file is removed.
                    </p>
                  ) : (
                    <p>
                      This deletes the transcript files for {selectedCleanupIds.length} selected
                      session{selectedCleanupIds.length === 1 ? '' : 's'}. Active sessions remain
                      protected by the host recheck gate.
                    </p>
                  )}
                </div>
              </Modal>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
