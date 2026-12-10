import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  Link2,
  Lock,
  Search,
  X,
} from 'lucide-react';
import { ForkRpcError, forkApi } from '@/rpc';
import { useConnectionStore, useUiStore, useWorkspaceStore } from '@/state';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  cn,
} from '@/components/ui';
import { PageFrame } from '../PageShell';
import {
  normalizePlanSummary,
  requestOpenPlan,
  type ForkPlansProject,
} from './plans/types';
import { formatUpdatedAt } from './plans/utils';
import {
  FORK_RECORD_KINDS,
  RECORD_KIND_BADGE,
  linkedPlanId,
  normalizeRecordDetail,
  normalizeRecordSummary,
  recordKindLabel,
  recordStatusDot,
  type ForkPlanLinkRef,
  type ForkRecordDetail,
  type ForkRecordKindFilter,
  type ForkRecordSummary,
} from './reports/types';
import { RecordDocumentView } from './reports/RecordDocumentView';

function extractRecordItems(res: unknown): {
  items: ForkRecordSummary[];
  nextCursor: number | null;
} {
  let rawItems: unknown[] = [];
  let rawCursor: unknown = undefined;
  if (Array.isArray(res)) {
    rawItems = res;
  } else if (res && typeof res === 'object') {
    const obj = res as Record<string, unknown>;
    if (Array.isArray(obj.items)) rawItems = obj.items;
    else if (Array.isArray(obj.records)) rawItems = obj.records;
    rawCursor = obj.nextCursor;
  }
  const items = rawItems
    .map(normalizeRecordSummary)
    .filter((r): r is ForkRecordSummary => r !== null);
  const parsedCursor =
    rawCursor !== undefined && rawCursor !== null && rawCursor !== ''
      ? Number(rawCursor)
      : NaN;
  return {
    items,
    nextCursor: Number.isInteger(parsedCursor) && parsedCursor >= 0 ? parsedCursor : null,
  };
}

function extractPlanRefs(res: unknown): ForkPlanLinkRef[] {
  const rawList = Array.isArray(res)
    ? res
    : res && typeof res === 'object' && Array.isArray((res as Record<string, unknown>).items)
      ? ((res as Record<string, unknown>).items as unknown[])
      : res && typeof res === 'object' && Array.isArray((res as Record<string, unknown>).plans)
        ? ((res as Record<string, unknown>).plans as unknown[])
        : [];
  const refs: ForkPlanLinkRef[] = [];
  for (const item of rawList) {
    const plan = normalizePlanSummary(item);
    if (plan) {
      refs.push({ id: plan.id, title: plan.title, archived: plan.archived });
    }
  }
  return refs;
}

export function ReportsPage() {
  const connStatus = useConnectionStore((s) => s.status);
  const workspaceCwd = useWorkspaceStore((s) => s.activeWorktreePath);
  const setActiveView = useUiStore((s) => s.setActiveView);

  // Project / scope picker
  const [localProjects, setLocalProjects] = useState<ForkPlansProject[]>([]);
  const [sharedProjects, setSharedProjects] = useState<ForkPlansProject[]>([]);
  const [selectedLocalCwd, setSelectedLocalCwd] = useState('');
  const [sharedProjectPath, setSharedProjectPath] = useState('');

  const effectiveCwd = selectedLocalCwd || workspaceCwd || '';
  const isReadOnly = Boolean(sharedProjectPath);

  // Data & pagination
  const [records, setRecords] = useState<ForkRecordSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [plans, setPlans] = useState<ForkPlanLinkRef[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);
  const [detail, setDetail] = useState<ForkRecordDetail | null>(null);

  // Filters
  const [kindFilter, setKindFilter] = useState<ForkRecordKindFilter>('all');
  const [planFilter, setPlanFilter] = useState<string>('all'); // 'all' | 'unlinked' | planId
  const [searchQuery, setSearchQuery] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);

  // UI feedback
  const [loadingList, setLoadingList] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);

  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  const listReqSeq = useRef(0);
  const detailReqSeq = useRef(0);

  // Reset overrides when active workspace changes
  useEffect(() => {
    setSharedProjectPath('');
    setSelectedLocalCwd('');
  }, [workspaceCwd]);

  // Load projects (local + shared)
  const loadProjects = useCallback(async () => {
    if (connStatus !== 'connected') return;
    try {
      const [localRes, sharedRes] = await Promise.allSettled([
        forkApi.plans.listProjects(),
        effectiveCwd ? forkApi.plans.sharedProjects(effectiveCwd) : Promise.resolve({ items: [] }),
      ]);
      if (localRes.status === 'fulfilled' && Array.isArray(localRes.value?.items)) {
        setLocalProjects(
          localRes.value.items.filter(
            (p): p is ForkPlansProject =>
              Boolean(p && typeof p.path === 'string' && typeof p.name === 'string'),
          ),
        );
      }
      if (sharedRes.status === 'fulfilled' && Array.isArray(sharedRes.value?.items)) {
        setSharedProjects(
          sharedRes.value.items.filter(
            (p): p is ForkPlansProject =>
              Boolean(p && typeof p.path === 'string' && typeof p.name === 'string'),
          ),
        );
      } else {
        setSharedProjects([]);
      }
    } catch {
      // Non-blocking
    }
  }, [connStatus, effectiveCwd]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const loadDetail = useCallback(
    async (recordId: string) => {
      if (connStatus !== 'connected' || !effectiveCwd) return;
      const seq = ++detailReqSeq.current;
      setLoadingDetail(true);
      try {
        const res = await forkApi.reports.recordsShow(
          effectiveCwd,
          recordId,
          sharedProjectPath || undefined,
        );
        if (seq !== detailReqSeq.current) return;
        const normalized = normalizeRecordDetail(res);
        setDetail(normalized);
      } catch (err) {
        if (seq === detailReqSeq.current) {
          setError(err instanceof Error ? err.message : 'Failed to load record document');
        }
      } finally {
        if (seq === detailReqSeq.current) {
          setLoadingDetail(false);
        }
      }
    },
    [connStatus, effectiveCwd, sharedProjectPath],
  );

  // NOTE: selectedId is NOT in loadList deps (uses selectedIdRef) to prevent refetch loops on row selection.
  const loadList = useCallback(async () => {
    if (connStatus !== 'connected' || !effectiveCwd) return;
    const seq = ++listReqSeq.current;
    setLoadingList(true);
    setError(null);
    try {
      const [recordsRes, plansRes] = await Promise.allSettled([
        forkApi.reports.recordsList(effectiveCwd, {
          includeArchived,
          ...(sharedProjectPath ? { project: sharedProjectPath } : {}),
        }),
        forkApi.plans.list(effectiveCwd, {
          includeArchived: true,
          ...(sharedProjectPath ? { project: sharedProjectPath } : {}),
        }),
      ]);
      if (seq !== listReqSeq.current) return;

      if (recordsRes.status === 'rejected') {
        throw recordsRes.reason;
      }
      const { items, nextCursor: cursor } = extractRecordItems(recordsRes.value);
      setRecords(items);
      setNextCursor(cursor);

      if (plansRes.status === 'fulfilled') {
        setPlans(extractPlanRefs(plansRes.value));
      } else {
        setPlans([]);
      }

      const currentId = selectedIdRef.current;
      const nextId =
        currentId && items.some((r) => r.id === currentId) ? currentId : (items[0]?.id ?? null);
      setSelectedId(nextId);
      if (nextId) {
        void loadDetail(nextId);
      } else {
        setDetail(null);
      }
    } catch (err) {
      if (seq === listReqSeq.current) {
        setError(err instanceof Error ? err.message : 'Failed to load reports');
      }
    } finally {
      if (seq === listReqSeq.current) {
        setLoadingList(false);
      }
    }
  }, [connStatus, effectiveCwd, includeArchived, sharedProjectPath, loadDetail]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const handleLoadMore = async () => {
    if (connStatus !== 'connected' || !effectiveCwd || nextCursor === null || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const res = await forkApi.reports.recordsList(effectiveCwd, {
        includeArchived,
        cursor: nextCursor,
        ...(sharedProjectPath ? { project: sharedProjectPath } : {}),
      });
      const { items, nextCursor: cursor } = extractRecordItems(res);
      setRecords((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        const added = items.filter((r) => !seen.has(r.id));
        return [...prev, ...added];
      });
      setNextCursor(cursor);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load more records');
    } finally {
      setLoadingMore(false);
    }
  };

  // Linked plan resolver
  const planLookup = useMemo(() => {
    const byId = new Map(plans.map((p) => [p.id, p]));
    const idSet = new Set(byId.keys());
    return {
      planOf: (rec: Pick<ForkRecordSummary, 'parentId' | 'worktreeId'>): ForkPlanLinkRef | null => {
        const id = linkedPlanId(rec, idSet);
        return id ? (byId.get(id) ?? null) : null;
      },
    };
  }, [plans]);

  // Live counts per kind across all 8 FORK_RECORD_KINDS
  const kindCounts = useMemo(() => {
    const counts: Record<string, number> = { all: records.length };
    for (const k of FORK_RECORD_KINDS) counts[k] = 0;
    for (const r of records) {
      counts[r.kind] = (counts[r.kind] ?? 0) + 1;
    }
    return counts;
  }, [records]);

  const filteredRecords = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    return records.filter((rec) => {
      if (kindFilter !== 'all' && rec.kind !== kindFilter) return false;
      if (planFilter !== 'all') {
        const linked = planLookup.planOf(rec);
        if (planFilter === 'unlinked') {
          if (linked !== null) return false;
        } else if (linked?.id !== planFilter) {
          return false;
        }
      }
      if (!needle) return true;
      return [rec.title, rec.summary, rec.id, rec.status, ...rec.keywords].some((s) =>
        s.toLowerCase().includes(needle),
      );
    });
  }, [records, kindFilter, planFilter, searchQuery, planLookup]);

  const handleSelectRecord = (id: string) => {
    setSelectedId(id);
    setMobileShowDetail(true);
    setConflictMsg(null);
    void loadDetail(id);
  };

  const handleOpenLinkedPlan = (plan: ForkPlanLinkRef) => {
    requestOpenPlan(plan.id, plan.archived);
    setActiveView('fork:plans');
  };

  const handleSaveBody = async (
    baseRecord: ForkRecordDetail,
    nextBody: string,
  ): Promise<boolean> => {
    if (!effectiveCwd || isReadOnly) return false;
    setBusy(true);
    setError(null);
    setConflictMsg(null);
    try {
      await forkApi.reports.recordsUpdate(
        effectiveCwd,
        baseRecord.id,
        baseRecord.version,
        nextBody,
      );
      await loadDetail(baseRecord.id);
      await loadList();
      return true;
    } catch (err) {
      if (err instanceof ForkRpcError && err.code === 'agent_store_version_conflict') {
        setConflictMsg(
          'This record was modified after you started editing. Copy your edits if needed, then reload the latest version.',
        );
      } else {
        setError(err instanceof Error ? err.message : 'Failed to save record body');
      }
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleToggleArchive = async (rec: ForkRecordDetail) => {
    if (!effectiveCwd || isReadOnly) return;
    setBusy(true);
    setError(null);
    setConflictMsg(null);
    try {
      await forkApi.reports.recordsArchive(
        effectiveCwd,
        rec.id,
        rec.version,
        !rec.archived,
      );
      await loadDetail(rec.id);
      await loadList();
    } catch (err) {
      if (err instanceof ForkRpcError && err.code === 'agent_store_version_conflict') {
        setConflictMsg(
          'This record changed after it was loaded. Reload the latest version and try again.',
        );
        await loadDetail(rec.id);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to update archive state');
      }
    } finally {
      setBusy(false);
    }
  };

  /* ------------------------------------------------------------------------ */
  /* Project Picker Helpers                                                   */
  /* ------------------------------------------------------------------------ */

  const pickerValue = sharedProjectPath
    ? `shared:${sharedProjectPath}`
    : selectedLocalCwd
      ? `local:${selectedLocalCwd}`
      : 'workspace';

  const handlePickerChange = (val: string) => {
    setConflictMsg(null);
    setSelectedId(null);
    setDetail(null);
    setPlanFilter('all');
    if (val === 'workspace') {
      setSharedProjectPath('');
      setSelectedLocalCwd('');
    } else if (val.startsWith('shared:')) {
      setSharedProjectPath(val.slice('shared:'.length));
    } else if (val.startsWith('local:')) {
      setSharedProjectPath('');
      setSelectedLocalCwd(val.slice('local:'.length));
    }
  };

  const scopeLabel = useMemo(() => {
    if (sharedProjectPath) {
      const match = sharedProjects.find((p) => p.path === sharedProjectPath);
      return match ? `${match.name} (Shared · Read-only)` : `${sharedProjectPath} (Read-only)`;
    }
    if (selectedLocalCwd) {
      const match = localProjects.find((p) => p.path === selectedLocalCwd);
      return match ? match.name : selectedLocalCwd;
    }
    return workspaceCwd || 'Agent store reports, decisions, deviations, bugs, and memory records';
  }, [sharedProjectPath, sharedProjects, selectedLocalCwd, localProjects, workspaceCwd]);

  return (
    <PageFrame
      title="Reports"
      subtitle={scopeLabel}
      icon={<FileText className="w-4 h-4" />}
      loading={loadingList || loadingDetail}
      error={error}
      onRefresh={() => void loadList()}
      onClearError={() => setError(null)}
      actions={
        isReadOnly ? (
          <Badge variant="warning">
            <Lock className="w-3 h-3" />
            Read-only
          </Badge>
        ) : undefined
      }
      toolbar={
        <div className="space-y-2">
          {/* Row 1: Scope Picker, Plan Filter, Show Archived */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Project scope"
              value={pickerValue}
              onChange={(e) => handlePickerChange(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 max-w-[230px]"
            >
              <option value="workspace">
                {workspaceCwd ? 'Current Workspace' : 'No Active Workspace'}
              </option>
              {localProjects.length > 0 && (
                <optgroup label="Local Projects">
                  {localProjects.map((p) => (
                    <option key={p.path} value={`local:${p.path}`}>
                      {p.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {sharedProjects.length > 0 && (
                <optgroup label="Shared Projects (Read-only)">
                  {sharedProjects.map((p) => (
                    <option key={p.path} value={`shared:${p.path}`}>
                      {p.name} (read-only)
                    </option>
                  ))}
                </optgroup>
              )}
            </select>

            <select
              aria-label="Filter by linked plan"
              value={planFilter}
              onChange={(e) => setPlanFilter(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 max-w-[240px]"
            >
              <option value="all">All plans</option>
              <option value="unlinked">Not linked to a plan</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                  {p.archived ? ' (archived)' : ''}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg border border-border bg-surface/60 text-xs text-muted-foreground hover-text-fg cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => setIncludeArchived(e.target.checked)}
                className="rounded border-border"
              />
              <span>Show archived</span>
            </label>
          </div>

          {/* Row 2: Kind Filter Pills across all 8 FORK_RECORD_KINDS + All */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', ...FORK_RECORD_KINDS] as const).map((kind) => {
              const active = kindFilter === kind;
              const count = kindCounts[kind] ?? 0;
              return (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setKindFilter(kind)}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full border text-[11.5px] font-medium whitespace-nowrap transition-colors cursor-pointer shrink-0',
                    active
                      ? 'bg-card border-ring/50 text-foreground [box-shadow:var(--shadow-card)]'
                      : 'bg-surface/60 border-border text-muted-foreground hover-surface hover-text-fg',
                  )}
                >
                  <span>{kind === 'all' ? 'All' : recordKindLabel(kind)}</span>
                  <span
                    className="text-[10px] px-1.5 py-px rounded-full bg-muted text-muted-foreground orca-tabular"
                    title={nextCursor !== null ? 'Counts cover loaded records; load more to see the rest' : undefined}
                  >
                    {count}
                    {nextCursor !== null && count > 0 ? '+' : ''}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      }
    >
      {!effectiveCwd ? (
        <EmptyState
          icon={<FileText className="w-7 h-7" />}
          title="No active worktree or project selected"
          description="Select a workspace from the sidebar or pick a project above to read agent reports and engineering records."
        />
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[340px_1fr] divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
          {/* Left: Records List */}
          <div
            className={cn(
              'flex flex-col min-h-0 bg-sidebar/25 overflow-hidden',
              mobileShowDetail && detail ? 'hidden lg:flex' : 'flex',
            )}
          >
            {/* Search Input */}
            <div className="p-3 border-b border-border shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search title, summary, ID, status, keywords…"
                  className="w-full h-8 pl-8 pr-7 rounded-lg border border-border bg-surface text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover-text-fg cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-3 space-y-2">
              {loadingList && records.length === 0 ? (
                <LoadingState compact label="Loading records…" />
              ) : filteredRecords.length === 0 ? (
                <EmptyState
                  compact
                  icon={<FileText className="w-5 h-5" />}
                  title={records.length === 0 ? 'No records found' : 'No matching records'}
                  description={
                    records.length === 0
                      ? 'Records created by agents (reports, decisions, bugs, memory) will appear here.'
                      : 'Try clearing the kind, plan, or search filter.'
                  }
                />
              ) : (
                <>
                  {filteredRecords.map((rec) => {
                    const active = rec.id === selectedId;
                    const linked = planLookup.planOf(rec);
                    return (
                      <button
                        key={rec.id}
                        type="button"
                        onClick={() => handleSelectRecord(rec.id)}
                        className={cn(
                          'w-full text-left rounded-xl border p-3.5 transition-all space-y-1.5 cursor-pointer',
                          active
                            ? 'orca-card border-ring/50'
                            : 'bg-card/55 border-border hover:bg-card',
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span
                            className="text-xs font-semibold text-foreground line-clamp-2 leading-snug"
                            title={rec.title}
                          >
                            {rec.title}
                          </span>
                          <Badge
                            variant={RECORD_KIND_BADGE[rec.kind] ?? 'neutral'}
                            className="shrink-0"
                          >
                            {recordKindLabel(rec.kind)}
                          </Badge>
                        </div>

                        {rec.summary && (
                          <p className="text-[11px] text-muted-foreground line-clamp-2 leading-relaxed">
                            {rec.summary}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-muted-foreground pt-0.5">
                          <span className="inline-flex items-center gap-1">
                            <span
                              className={cn('w-1.5 h-1.5 rounded-full', recordStatusDot(rec.status))}
                            />
                            {rec.status}
                          </span>
                          {linked && (
                            <span className="inline-flex items-center gap-1 text-ai-action truncate max-w-[140px]">
                              <Link2 className="w-2.5 h-2.5 shrink-0" />
                              <span className="truncate">{linked.title}</span>
                            </span>
                          )}
                          {rec.archived && <Badge variant="outline">Archived</Badge>}
                          <span className="ml-auto orca-tabular">
                            {formatUpdatedAt(rec.updatedAt || rec.createdAt)}
                          </span>
                        </div>
                      </button>
                    );
                  })}

                  {/* Pagination: Load More when nextCursor is returned */}
                  {nextCursor !== null && (
                    <div className="pt-2 flex justify-center">
                      <Button
                        size="sm"
                        variant="outline"
                        loading={loadingMore}
                        onClick={() => void handleLoadMore()}
                        className="w-full"
                      >
                        Load more records
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Right: Record Document View */}
          <div
            className={cn(
              'flex-1 min-h-0 flex flex-col overflow-hidden',
              mobileShowDetail && detail ? 'flex' : 'hidden lg:flex',
            )}
          >
            {!detail ? (
              loadingDetail ? (
                <LoadingState label="Loading document…" />
              ) : (
                <EmptyState
                  icon={<FileText className="w-6 h-6" />}
                  title="Select a record"
                  description="Choose a report, decision, deviation, bug, or memory record on the left to inspect or edit it."
                />
              )
            ) : (
              <RecordDocumentView
                record={detail}
                linkedPlan={planLookup.planOf(detail)}
                readOnly={isReadOnly}
                busy={busy}
                conflictMessage={conflictMsg}
                onBackMobile={() => setMobileShowDetail(false)}
                onOpenPlan={handleOpenLinkedPlan}
                onSaveBody={handleSaveBody}
                onToggleArchive={handleToggleArchive}
                onReloadLatest={async () => {
                  setConflictMsg(null);
                  if (selectedIdRef.current) {
                    await loadDetail(selectedIdRef.current);
                  }
                  await loadList();
                }}
                onDismissConflict={() => setConflictMsg(null)}
              />
            )}
          </div>
        </div>
      )}
    </PageFrame>
  );
}
