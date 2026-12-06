import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileWarning,
  Info,
  Layers,
  LayoutDashboard,
  ScrollText,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { Badge, Button, EmptyState, ErrorBanner, SegmentedControl, cn } from '@/components/ui';
import { ProposalReviewPanel } from './ProposalReviewPanel';
import {
  MEMORY_MAX_SESSIONS,
  formatRefusalReason,
  makeRunId,
  parseMemoryAudit,
  parseMemoryPreview,
  type AttentionItem,
  type AuditFinding,
  type CleanupClass,
  type CleanupSession,
  type MaintenanceAgent,
  type MaintenanceJumpTarget,
  type MemoryAudit,
  type MemoryPreview,
  type OccupancyMeasurement,
  type ReviewSubTab,
  type TriggerSettings,
} from './types';

export interface ReviewSectionProps {
  subTab: ReviewSubTab;
  onSubTabChange: (tab: ReviewSubTab) => void;
  agent: MaintenanceAgent;
  scopePaths: string[];
  sessions: CleanupSession[];
  occupancy: Record<string, OccupancyMeasurement | null>;
  classes: Record<string, CleanupClass>;
  memoryEntryCount: number | null;
  triggers: TriggerSettings | null;
  attention: AttentionItem[];
  allowedModels: string[];
  catalogModelIds: string[];
  selectedModel: string;
  onSelectModel: (model: string) => void;
  onJump: (target: MaintenanceJumpTarget) => void;
  onDataMutated: () => void;
}

function findingMeta(kind: AuditFinding['kind']): {
  label: string;
  variant: 'danger' | 'warning' | 'ai';
} {
  switch (kind) {
    case 'contradiction':
      return { label: 'Contradiction', variant: 'danger' };
    case 'obsoletePath':
      return { label: 'Obsolete Path', variant: 'warning' };
    case 'unverifiableClaim':
      return { label: 'Stale / Unverifiable', variant: 'ai' };
  }
}

export function ReviewSection({
  subTab,
  onSubTabChange,
  agent,
  scopePaths,
  sessions,
  occupancy,
  classes,
  memoryEntryCount,
  triggers,
  attention,
  allowedModels,
  catalogModelIds,
  selectedModel,
  onSelectModel,
  onJump,
  onDataMutated,
}: ReviewSectionProps) {
  // Consolidation state
  const [proposing, setProposing] = useState(false);
  const [consolidationPreview, setConsolidationPreview] = useState<MemoryPreview | null>(null);
  const [consolidationError, setConsolidationError] = useState<string | null>(null);

  // Audit state
  const [auditing, setAuditing] = useState(false);
  const [auditResult, setAuditResult] = useState<MemoryAudit | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [findingFilter, setFindingFilter] = useState<'all' | AuditFinding['kind']>('all');

  const highOccCount = useMemo(() => {
    return sessions.filter((s) => {
      const m = occupancy[s.sessionId];
      return (m && m.share > 0.65) || s.messageCount >= 400;
    }).length;
  }, [sessions, occupancy]);

  const archivableCount = useMemo(() => {
    return Object.values(classes).filter(
      (c) => c === 'completed' || c === 'abandoned' || c === 'duplicate',
    ).length;
  }, [classes]);

  const handlePropose = async () => {
    if (scopePaths.length === 0) {
      setConsolidationError('Select a project or workspace first.');
      return;
    }
    if (!selectedModel) {
      setConsolidationError('Select a model from the catalog before proposing memory updates.');
      return;
    }
    setProposing(true);
    setConsolidationError(null);
    try {
      const candidateSessions = sessions.slice(0, MEMORY_MAX_SESSIONS).map((s) => ({
        sessionId: s.sessionId,
        filePath: s.filePath,
        title: s.title,
        cwd: s.cwd,
      }));
      const raw = (await forkApi.memoryMaintenance.memory('propose', {
        runId: makeRunId('consolidate'),
        agent,
        model: selectedModel,
        catalogModelIds: catalogModelIds.length > 0 ? catalogModelIds : [selectedModel],
        scopePaths,
        sessions: candidateSessions,
      })) as Record<string, unknown>;

      if (raw?.status === 'refused') {
        setConsolidationError(
          formatRefusalReason(String(raw.reason ?? 'unknown'), raw.detail ? String(raw.detail) : undefined),
        );
        return;
      }
      setConsolidationPreview(parseMemoryPreview(raw?.preview ?? raw));
      onDataMutated();
    } catch (err) {
      setConsolidationError(err instanceof Error ? err.message : 'Memory proposal failed');
    } finally {
      setProposing(false);
    }
  };

  const handleAudit = async () => {
    if (scopePaths.length === 0) {
      setAuditError('Select a project or workspace first.');
      return;
    }
    setAuditing(true);
    setAuditError(null);
    try {
      const raw = (await forkApi.memoryMaintenance.memory('audit', {
        runId: makeRunId('audit'),
        agent,
        scopePaths,
      })) as Record<string, unknown>;

      if (raw?.status === 'refused') {
        setAuditError(formatRefusalReason(String(raw.reason ?? 'unknown')));
        return;
      }
      setAuditResult(parseMemoryAudit(raw?.audit ?? raw));
      onDataMutated();
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Rules audit failed');
    } finally {
      setAuditing(false);
    }
  };

  const filteredFindings = useMemo(() => {
    const list = auditResult?.findings ?? [];
    if (findingFilter === 'all') return list;
    return list.filter((f) => f.kind === findingFilter);
  }, [auditResult, findingFilter]);

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Sub-tab Strip */}
      <div className="px-4 sm:px-5 py-2.5 border-b border-border bg-sidebar/30 shrink-0">
        <SegmentedControl<ReviewSubTab>
          size="sm"
          value={subTab}
          onChange={onSubTabChange}
          options={[
            {
              value: 'overview',
              label: 'Overview',
              icon: <LayoutDashboard className="w-3.5 h-3.5" />,
              badge: attention.length > 0 ? attention.length : undefined,
            },
            {
              value: 'consolidation',
              label: 'Consolidation',
              icon: <Layers className="w-3.5 h-3.5" />,
              badge: consolidationPreview?.proposals.length || undefined,
            },
            {
              value: 'audit',
              label: 'Audit',
              icon: <ScrollText className="w-3.5 h-3.5" />,
              badge: auditResult?.findings.length || undefined,
            },
          ]}
        />
      </div>

      {/* Sub-tab Content */}
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 sm:p-5">
        <div className="max-w-5xl space-y-5">
          {subTab === 'overview' ? (
            <>
              {/* KPI Summary Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="orca-card rounded-2xl p-4">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    Sessions in Scope
                  </div>
                  <div className="text-2xl font-semibold text-foreground orca-tabular mt-1">
                    {sessions.length}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5 capitalize">
                    {agent} agent
                  </div>
                </div>
                <div className="orca-card rounded-2xl p-4">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    Memory Entries
                  </div>
                  <div className="text-2xl font-semibold text-foreground orca-tabular mt-1">
                    {memoryEntryCount ?? '—'}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">
                    Records & files
                  </div>
                </div>
                <div className="orca-card rounded-2xl p-4">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    High-Occupancy
                  </div>
                  <div
                    className={cn(
                      'text-2xl font-semibold orca-tabular mt-1',
                      highOccCount > 0 ? 'text-warning' : 'text-foreground',
                    )}
                  >
                    {highOccCount}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">
                    Ready for handoff
                  </div>
                </div>
                <div className="orca-card rounded-2xl p-4">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    Archivable / Triggers
                  </div>
                  <div className="flex items-center gap-2 mt-1.5">
                    <span className="text-2xl font-semibold text-foreground orca-tabular leading-none">
                      {archivableCount}
                    </span>
                    <Badge variant={triggers?.enabled ? 'success' : 'neutral'}>
                      {triggers?.enabled ? 'Auto On' : 'Auto Off'}
                    </Badge>
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-1">
                    Idle / finished sessions
                  </div>
                </div>
              </div>

              {/* Prioritized Attention Cards */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Needs Attention
                  </h3>
                  <Badge variant={attention.length > 0 ? 'warning' : 'success'} className="orca-tabular">
                    {attention.length === 0 ? 'All Clear' : `${attention.length} items`}
                  </Badge>
                </div>

                {attention.length === 0 ? (
                  <div className="orca-card rounded-2xl p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-success/12 text-success flex items-center justify-center shrink-0">
                        <CheckCircle2 className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="text-sm font-semibold text-foreground">
                          Memory & sessions look healthy
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          No failed runs, overloaded sessions, or overdue audits detected for this scope.
                        </p>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => onSubTabChange('consolidation')}
                    >
                      Run Consolidation
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {attention.map((item) => (
                      <div
                        key={item.id}
                        className={cn(
                          'orca-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border',
                          item.tone === 'danger'
                            ? 'border-destructive/35 bg-destructive/6'
                            : item.tone === 'warning'
                              ? 'border-warning/35 bg-warning/6'
                              : 'border-border',
                        )}
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            className={cn(
                              'w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5',
                              item.tone === 'danger'
                                ? 'bg-destructive/15 text-destructive'
                                : item.tone === 'warning'
                                  ? 'bg-warning/15 text-warning'
                                  : 'bg-ai-action/14 text-ai-action',
                            )}
                          >
                            {item.tone === 'danger' ? (
                              <AlertCircle className="w-4 h-4" />
                            ) : item.tone === 'warning' ? (
                              <AlertTriangle className="w-4 h-4" />
                            ) : (
                              <Info className="w-4 h-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-semibold text-foreground">
                                {item.title}
                              </span>
                              {item.badge !== undefined && (
                                <Badge
                                  variant={
                                    item.tone === 'danger'
                                      ? 'danger'
                                      : item.tone === 'warning'
                                        ? 'warning'
                                        : 'ai'
                                  }
                                  className="orca-tabular"
                                >
                                  {item.badge}
                                </Badge>
                              )}
                            </div>
                            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                              {item.description}
                            </p>
                          </div>
                        </div>

                        <Button
                          size="sm"
                          variant={item.tone === 'danger' ? 'danger' : 'secondary'}
                          className="shrink-0"
                          onClick={() => onJump(item.jump)}
                        >
                          {item.actionLabel}
                          <ArrowRight className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : subTab === 'consolidation' ? (
            <>
              {/* Consolidation Action Header */}
              <div className="orca-card rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">
                      Memory Consolidation
                    </h3>
                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                      Reads up to {MEMORY_MAX_SESSIONS} recent {agent} transcripts in scope and
                      proposes additions, merges, corrections, or archives for your review.
                    </p>
                  </div>
                  <Badge variant="outline" className="orca-tabular shrink-0">
                    {Math.min(sessions.length, MEMORY_MAX_SESSIONS)} of {sessions.length} sessions
                  </Badge>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-border/75">
                  <label className="flex items-center gap-2 text-xs text-muted-foreground flex-1 min-w-[210px]">
                    <span className="shrink-0 font-medium text-foreground">Model</span>
                    <select
                      value={selectedModel}
                      onChange={(e) => onSelectModel(e.target.value)}
                      className="flex-1 h-9 px-3 rounded-xl bg-surface border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 cursor-pointer"
                    >
                      {allowedModels.length === 0 ? (
                        <option value="">No catalog models loaded</option>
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
                    size="md"
                    variant="primary"
                    loading={proposing}
                    disabled={scopePaths.length === 0 || !selectedModel}
                    icon={<Sparkles className="w-4 h-4" />}
                    onClick={() => void handlePropose()}
                  >
                    Read & Propose
                  </Button>
                </div>
              </div>

              {consolidationError && (
                <ErrorBanner
                  message={consolidationError}
                  onDismiss={() => setConsolidationError(null)}
                />
              )}

              {consolidationPreview ? (
                <ProposalReviewPanel
                  preview={consolidationPreview}
                  onPreviewChange={setConsolidationPreview}
                  onApplied={onDataMutated}
                  title="Proposed Memory Changes"
                />
              ) : (
                <EmptyState
                  icon={<Layers className="w-6 h-6" />}
                  title="No consolidation preview yet"
                  description="Tap Read & Propose to scan recent transcripts and generate diff-backed memory updates."
                />
              )}
            </>
          ) : (
            <>
              {/* Audit Action Header */}
              <div className="orca-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    Rules & Instruction Files Audit
                  </h3>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    Read-only scan for contradictory directives, broken file paths, stale dated
                    claims, and provider-file memories ready to import.
                  </p>
                </div>
                <Button
                  size="md"
                  variant="primary"
                  loading={auditing}
                  disabled={scopePaths.length === 0}
                  icon={<ScrollText className="w-4 h-4" />}
                  onClick={() => void handleAudit()}
                  className="shrink-0"
                >
                  Run Rules Audit
                </Button>
              </div>

              {auditError && (
                <ErrorBanner message={auditError} onDismiss={() => setAuditError(null)} />
              )}

              {auditResult ? (
                <div className="space-y-5">
                  {/* Audit Summary Strip */}
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="neutral" className="orca-tabular">
                      {auditResult.filesRead} instruction files read
                    </Badge>
                    <Badge variant="neutral" className="orca-tabular">
                      {auditResult.memoryFilesRead} memory files read
                    </Badge>
                    <Badge
                      variant={auditResult.findings.length > 0 ? 'warning' : 'success'}
                      className="orca-tabular"
                    >
                      {auditResult.findings.length} finding
                      {auditResult.findings.length === 1 ? '' : 's'}
                    </Badge>
                    {auditResult.importCoverage === 'incomplete' && (
                      <Badge variant="warning">Import scan incomplete (capped)</Badge>
                    )}
                  </div>

                  {/* Findings Filter + Cards */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Audit Findings
                      </h4>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {(
                          [
                            ['all', 'All'],
                            ['contradiction', 'Contradictions'],
                            ['obsoletePath', 'Obsolete Paths'],
                            ['unverifiableClaim', 'Stale Claims'],
                          ] as const
                        ).map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setFindingFilter(val)}
                            className={cn(
                              'px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer transition-colors',
                              findingFilter === val
                                ? 'bg-card border-foreground/30 text-foreground'
                                : 'bg-surface/60 border-border text-muted-foreground hover-text-fg',
                            )}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {filteredFindings.length === 0 ? (
                      <div className="orca-card rounded-2xl p-5 flex items-center gap-3 text-xs text-muted-foreground">
                        <CheckCircle2 className="w-5 h-5 text-success shrink-0" />
                        <span>
                          {auditResult.findings.length === 0
                            ? 'No contradictions, obsolete paths, or stale claims found.'
                            : 'No findings match the selected filter.'}
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {filteredFindings.map((f, idx) => {
                          const meta = findingMeta(f.kind);
                          return (
                            <div
                              key={`${f.file}-${f.line}-${idx}`}
                              className="orca-card rounded-2xl p-4 space-y-2"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge variant={meta.variant}>
                                  {f.kind === 'contradiction' ? (
                                    <ShieldAlert className="w-3 h-3" />
                                  ) : (
                                    <FileWarning className="w-3 h-3" />
                                  )}
                                  {meta.label}
                                </Badge>
                                <span className="px-2 py-0.5 rounded-md bg-surface border border-border font-mono text-[11px] text-foreground break-all">
                                  {f.file}:{f.line}
                                </span>
                                {f.otherFile && (
                                  <span className="px-2 py-0.5 rounded-md bg-surface border border-border font-mono text-[11px] text-muted-foreground break-all">
                                    vs {f.otherFile}:{f.otherLine ?? 1}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-foreground/90 leading-relaxed">
                                {f.detail}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Provider File Import Proposals */}
                  {auditResult.imports.proposals.length > 0 && (
                    <ProposalReviewPanel
                      preview={auditResult.imports}
                      onPreviewChange={(next) =>
                        setAuditResult((prev) =>
                          prev
                            ? {
                                ...prev,
                                imports: next ?? {
                                  ...prev.imports,
                                  proposals: [],
                                },
                              }
                            : null,
                        )
                      }
                      onApplied={onDataMutated}
                      title="Provider-File Import Proposals"
                    />
                  )}
                </div>
              ) : (
                <EmptyState
                  icon={<ScrollText className="w-6 h-6" />}
                  title="No audit run yet"
                  description="Run Rules Audit to verify instruction files and discover provider memory files."
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
