import React, { useMemo, useState } from 'react';
import {
  Clock,
  GitFork,
  Plus,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
  Workflow,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  IconButton,
  LoadingState,
  StatusDot,
  cn,
} from '@/components/ui';
import {
  formatRelativeTime,
  isWorkflowRunActive,
  parseServerTime,
  type OrchestraTerminal,
  type RunEntry,
} from './types';

export type RunFilterKind = 'all' | 'active' | 'failed';

export interface RunListSidebarProps {
  entries: RunEntry[];
  selectedKey: string | null;
  legacyCount: number;
  showLegacy: boolean;
  hasMoreRuns: boolean;
  loading: boolean;
  loadingMore: boolean;
  busy: boolean;
  finishedWorkflowRunsCount: number;
  coordinator: string;
  terminals: OrchestraTerminal[];
  loadingTerminals: boolean;
  canCreateRun: boolean;
  onSelect: (key: string) => void;
  onToggleLegacy: () => void;
  onLoadMore: () => void;
  onCreateRun: () => void;
  onClearFinished: () => void;
  onCoordinatorChange: (handle: string) => void;
  onRefreshTerminals: () => void;
}

function entryStatusMeta(entry: RunEntry): {
  label: string;
  variant: 'neutral' | 'success' | 'warning' | 'danger' | 'ai';
  dot: 'connected' | 'working' | 'error' | 'idle';
  isActive: boolean;
  isFailed: boolean;
} {
  if (entry.workflow) {
    const st = entry.workflow.status;
    if (st === 'completed') {
      return { label: 'completed', variant: 'success', dot: 'connected', isActive: false, isFailed: false };
    }
    if (st === 'failed') {
      return { label: 'failed', variant: 'danger', dot: 'error', isActive: false, isFailed: true };
    }
    if (st === 'cancelled') {
      return { label: 'cancelled', variant: 'neutral', dot: 'idle', isActive: false, isFailed: false };
    }
    return { label: st, variant: 'warning', dot: 'working', isActive: true, isFailed: false };
  }
  if (entry.legacy) {
    return { label: 'legacy', variant: 'neutral', dot: 'idle', isActive: false, isFailed: false };
  }
  // runList carries no run status, so treat a server run as active only while it is still being updated.
  const updatedMs = parseServerTime(entry.serverRun?.updated_at ?? '');
  const recent = updatedMs > 0 && Date.now() - updatedMs < SERVER_RUN_ACTIVE_WINDOW_MS;
  return { label: 'server', variant: 'ai', dot: recent ? 'working' : 'idle', isActive: recent, isFailed: false };
}

const SERVER_RUN_ACTIVE_WINDOW_MS = 60 * 60 * 1000;

export function RunListSidebar({
  entries,
  selectedKey,
  legacyCount,
  showLegacy,
  hasMoreRuns,
  loading,
  loadingMore,
  busy,
  finishedWorkflowRunsCount,
  coordinator,
  terminals,
  loadingTerminals,
  canCreateRun,
  onSelect,
  onToggleLegacy,
  onLoadMore,
  onCreateRun,
  onClearFinished,
  onCoordinatorChange,
  onRefreshTerminals,
}: RunListSidebarProps) {
  const [filter, setFilter] = useState<RunFilterKind>('all');
  const [query, setQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [manualCoord, setManualCoord] = useState(false);
  const [coordOpen, setCoordOpen] = useState(false);

  const counts = useMemo(() => {
    let active = 0;
    let failed = 0;
    for (const e of entries) {
      const m = entryStatusMeta(e);
      if (m.isActive) active++;
      if (m.isFailed) failed++;
    }
    return { all: entries.length, active, failed };
  }, [entries]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((entry) => {
      const meta = entryStatusMeta(entry);
      if (filter === 'active' && !meta.isActive) return false;
      if (filter === 'failed' && !meta.isFailed) return false;
      if (!q) return true;
      return (
        entry.title.toLowerCase().includes(q) ||
        entry.objective.toLowerCase().includes(q) ||
        entry.key.toLowerCase().includes(q) ||
        (entry.serverRunId?.toLowerCase().includes(q) ?? false) ||
        (entry.workflow?.id.toLowerCase().includes(q) ?? false)
      );
    });
  }, [entries, filter, query]);

  const handleClearTap = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      window.setTimeout(() => setConfirmClear(false), 3500);
      return;
    }
    setConfirmClear(false);
    onClearFinished();
  };

  return (
    <aside className="flex flex-col min-h-0 bg-sidebar/30 overflow-hidden">
      {/* Top Actions + Search + Filter */}
      <div className="p-3 border-b border-border bg-card/55 space-y-2.5 shrink-0">
        <div className="flex items-center gap-1.5">
          <Button
            size="xs"
            variant="primary"
            className="flex-1"
            disabled={busy}
            onClick={canCreateRun ? onCreateRun : () => setCoordOpen(true)}
            icon={<Plus className="w-3.5 h-3.5" />}
            title={
              canCreateRun
                ? 'Create a new server orchestration run'
                : 'Pick a coordinator terminal first'
            }
          >
            New Run
          </Button>
          {finishedWorkflowRunsCount > 0 && (
            <Button
              size="xs"
              variant={confirmClear ? 'danger' : 'secondary'}
              disabled={busy}
              onClick={handleClearTap}
              icon={<Trash2 className="w-3 h-3" />}
            >
              {confirmClear ? 'Confirm Clear' : `Clear (${finishedWorkflowRunsCount})`}
            </Button>
          )}
        </div>

        {/* Search input */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search runs by title, objective, ID…"
            className="w-full rounded-lg bg-input border border-border pl-8 pr-7 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Filter pills */}
        <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-surface/80 border border-border">
          {(
            [
              { id: 'all', label: 'All', count: counts.all },
              { id: 'active', label: 'Active', count: counts.active },
              { id: 'failed', label: 'Failed', count: counts.failed },
            ] as const
          ).map((item) => {
            const active = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={cn(
                  'flex items-center justify-center gap-1 h-7 rounded-[6px] text-[11.5px] font-medium transition-colors cursor-pointer',
                  active
                    ? 'bg-card text-foreground shadow-xs'
                    : 'text-muted-foreground hover-text-fg'
                )}
              >
                <span>{item.label}</span>
                <span className="text-[10px] opacity-75 orca-tabular">{item.count}</span>
              </button>
            );
          })}
        </div>

        {legacyCount > 0 && (
          <button
            type="button"
            onClick={onToggleLegacy}
            className="text-[11px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          >
            {showLegacy ? `Hide ${legacyCount} legacy runs` : `Show ${legacyCount} legacy runs`}
          </button>
        )}
      </div>

      {/* Scrollable Run List */}
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-2.5 space-y-2">
        {loading && entries.length === 0 ? (
          <LoadingState compact label="Loading runs…" />
        ) : filtered.length === 0 ? (
          <EmptyState
            compact
            icon={<GitFork className="w-5 h-5" />}
            title={entries.length === 0 ? 'No Orchestra runs' : 'No matching runs'}
            description={
              entries.length === 0
                ? 'Create a server run or launch a workflow from the Workflows tab.'
                : 'Try adjusting your filter or search query.'
            }
          />
        ) : (
          <>
            {filtered.map((entry) => {
              const selected = entry.key === selectedKey;
              const meta = entryStatusMeta(entry);
              const wfActive = entry.workflow ? isWorkflowRunActive(entry.workflow) : false;
              const pendingApprovals = entry.workflow
                ? Object.values(entry.workflow.nodes).filter((n) => n.status === 'awaiting').length
                : 0;
              return (
                <button
                  key={entry.key}
                  type="button"
                  onClick={() => onSelect(entry.key)}
                  className={cn(
                    'w-full text-left rounded-xl border p-3 transition-all space-y-1.5 cursor-pointer',
                    selected
                      ? 'bg-card border-ring/55 [box-shadow:var(--shadow-card),var(--highlight-rim)]'
                      : 'bg-card/45 border-border hover:bg-card/85'
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <StatusDot kind={meta.dot} pulse={wfActive} size="xs" />
                      <span className="text-xs font-semibold text-foreground truncate">
                        {entry.title}
                      </span>
                    </div>
                    <Badge variant={meta.variant} className="shrink-0">
                      {meta.label}
                    </Badge>
                  </div>

                  {entry.objective && entry.objective !== entry.title && (
                    <p className="text-[11px] text-muted-foreground line-clamp-2 leading-relaxed">
                      {entry.objective}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-0.5 text-[10.5px] text-muted-foreground">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {entry.workflow && (
                        <span className="inline-flex items-center gap-1 text-ai-action font-medium">
                          <Workflow className="w-3 h-3" />
                          {entry.workflow.trigger}
                        </span>
                      )}
                      {entry.serverRunId && (
                        <span className="font-mono truncate max-w-[100px]" title={entry.serverRunId}>
                          {entry.serverRunId.slice(0, 10)}
                        </span>
                      )}
                      {pendingApprovals > 0 && (
                        <Badge variant="warning" className="text-[9.5px] px-1.5 py-0">
                          {pendingApprovals} waiting
                        </Badge>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 shrink-0 orca-tabular">
                      <Clock className="w-2.5 h-2.5" />
                      {formatRelativeTime(entry.startedAt)}
                    </span>
                  </div>
                </button>
              );
            })}

            {hasMoreRuns && (
              <div className="pt-1">
                <Button
                  size="xs"
                  variant="outline"
                  className="w-full"
                  loading={loadingMore}
                  onClick={onLoadMore}
                >
                  Load more runs
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer: Coordinator Terminal Picker */}
      <div className="p-3 border-t border-border bg-card/70 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setCoordOpen((v) => !v)}
            aria-expanded={coordOpen}
            className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground cursor-pointer min-w-0"
          >
            <Terminal className="w-3.5 h-3.5 text-muted-foreground" />
            <span className="truncate">Coordinator Terminal</span>
            <span className="text-muted-foreground">{coordOpen ? '▾' : '▸'}</span>
            {!coordOpen && !coordinator && (
              <span className="text-[10.5px] font-normal text-warning truncate">· none selected</span>
            )}
          </button>
          {coordOpen && <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setManualCoord((v) => !v)}
              className="text-[10.5px] text-muted-foreground hover:text-foreground cursor-pointer px-1"
            >
              {manualCoord ? 'List' : 'Manual'}
            </button>
            <IconButton
              size="xs"
              label="Refresh terminals"
              onClick={onRefreshTerminals}
              disabled={loadingTerminals}
            >
              <RefreshCw className={cn('w-3 h-3', loadingTerminals && 'animate-spin')} />
            </IconButton>
          </div>}
        </div>

        {coordOpen && manualCoord ? (
          <input
            value={coordinator}
            onChange={(e) => onCoordinatorChange(e.target.value)}
            placeholder="Exact terminal handle…"
            className="w-full rounded-lg bg-input border border-border px-2.5 py-1.5 text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
          />
        ) : !coordOpen ? null : (
          <select
            value={coordinator}
            onChange={(e) => onCoordinatorChange(e.target.value)}
            className="w-full rounded-lg bg-input border border-border px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
          >
            <option value="">None — read-only</option>
            {coordinator && !terminals.some((t) => t.handle === coordinator) && (
              <option value={coordinator}>{coordinator} (remembered)</option>
            )}
            {terminals.map((term) => (
              <option key={term.handle} value={term.handle}>
                {term.title}
                {term.branch ? ` [${term.branch}]` : ''} · {term.handle}
              </option>
            ))}
          </select>
        )}

        {coordOpen && <p className="text-[10.5px] text-muted-foreground leading-snug">
          {coordinator
            ? `Server writes authorized as ${coordinator}`
            : 'Pick a live terminal handle to enable server write mutations.'}
        </p>}
      </div>
    </aside>
  );
}
