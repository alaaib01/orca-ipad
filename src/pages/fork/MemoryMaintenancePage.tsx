import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Brain,
  CheckCircle2,
  History,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { useConnectionStore, useWorkspaceStore } from '@/state';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  SegmentedControl,
} from '@/components/ui';
import { PageFrame } from '../PageShell';

type MemoryTab = 'review' | 'memory' | 'sessions' | 'activity';

export function MemoryMaintenancePage() {
  const connStatus = useConnectionStore((s) => s.status);
  const cwd = useWorkspaceStore((s) => s.activeWorktreePath);

  const [tab, setTab] = useState<MemoryTab>('review');
  const [agent, setAgent] = useState<'claude' | 'codex'>('claude');
  const [capabilities, setCapabilities] = useState<unknown>(null);
  const [previewResult, setPreviewResult] = useState<unknown>(null);
  const [browseResult, setBrowseResult] = useState<Record<string, unknown>[]>([]);
  const [runs, setRuns] = useState<Record<string, unknown>[]>([]);
  const [stats, setStats] = useState<Record<string, unknown> | null>(null);
  const [memoryOutput, setMemoryOutput] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (connStatus !== 'connected') return;
    setLoading(true);
    setError(null);
    try {
      const [caps, hist] = await Promise.all([
        forkApi.memoryMaintenance.capabilities().catch(() => null),
        forkApi.memoryMaintenance.history(),
      ]);
      setCapabilities(caps);
      setRuns((hist.runs ?? []) as Record<string, unknown>[]);
      setStats((hist.stats as Record<string, unknown>) ?? null);

      if (tab === 'sessions') {
        const res = (await forkApi.memoryMaintenance.browse(
          agent,
          cwd ? [cwd] : [],
        )) as Record<string, unknown>[] | { sessions?: Record<string, unknown>[]; items?: Record<string, unknown>[] };
        const list = Array.isArray(res)
          ? res
          : Array.isArray(res?.sessions)
            ? res.sessions
            : Array.isArray(res?.items)
              ? res.items
              : [];
        setBrowseResult(list);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Memory Maintenance');
    } finally {
      setLoading(false);
    }
  }, [connStatus, tab, agent, cwd]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRunPreview = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await forkApi.memoryMaintenance.preview({
        agent,
        hostId: 'local',
        scopePaths: cwd ? [cwd] : [],
      });
      setPreviewResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed');
    } finally {
      setBusy(false);
    }
  };

  const handleMemoryOp = async (op: 'propose' | 'audit' | 'apply' | 'discard') => {
    setBusy(true);
    setError(null);
    try {
      const res = await forkApi.memoryMaintenance.memory(op, {
        agent,
        hostId: 'local',
        scopePaths: cwd ? [cwd] : [],
      });
      setMemoryOutput(res);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Memory ${op} failed`);
    } finally {
      setBusy(false);
    }
  };

  const handleCleanupOp = async (
    op: 'classify' | 'archive' | 'delete' | 'summarizeDelete',
    sessionId?: string,
  ) => {
    setBusy(true);
    setError(null);
    try {
      await forkApi.memoryMaintenance.cleanup(op, {
        agent,
        hostId: 'local',
        scopePaths: cwd ? [cwd] : [],
        ...(sessionId ? { sessionIds: [sessionId] } : {}),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Cleanup ${op} failed`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageFrame
      title="AI Memory Maintenance"
      subtitle="Audit agent memory, classify stale sessions, and archive safely"
      icon={<Brain className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      actions={
        <SegmentedControl<'claude' | 'codex'>
          size="sm"
          value={agent}
          onChange={setAgent}
          options={[
            { value: 'claude', label: 'Claude' },
            { value: 'codex', label: 'Codex' },
          ]}
        />
      }
      toolbar={
        <SegmentedControl<MemoryTab>
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'review', label: 'Review' },
            { value: 'memory', label: 'Memory' },
            { value: 'sessions', label: `Sessions (${browseResult.length})` },
            { value: 'activity', label: `Activity (${runs.length})` },
          ]}
        />
      }
    >
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-5 space-y-5">
        {/* KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-card border border-border rounded-xl p-4">
            <div className="text-[11px] text-muted-foreground">Maintenance Runs</div>
            <div className="text-2xl font-semibold text-foreground tabular-nums mt-1">{runs.length}</div>
          </div>
          <div className="bg-card border border-border rounded-xl p-4">
            <div className="text-[11px] text-muted-foreground">Active Agent</div>
            <div className="text-2xl font-semibold text-foreground capitalize mt-1">{agent}</div>
          </div>
          <div className="bg-card border border-border rounded-xl p-4">
            <div className="text-[11px] text-muted-foreground">Scanned Sessions</div>
            <div className="text-2xl font-semibold text-foreground tabular-nums mt-1">{browseResult.length}</div>
          </div>
          <div className="bg-card border border-border rounded-xl p-4">
            <div className="text-[11px] text-muted-foreground">Host Status</div>
            <div className="text-sm font-medium text-success flex items-center gap-1.5 mt-2">
              <CheckCircle2 className="w-4 h-4" />
              {capabilities ? 'Ready' : 'Connected'}
            </div>
          </div>
        </div>

        {loading ? (
          <LoadingState label="Loading memory state…" />
        ) : tab === 'review' ? (
          <div className="bg-card border border-border rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Maintenance Preview</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Dry-run scan for stale sessions and memory consolidation candidates.
                </p>
              </div>
              <Button size="sm" variant="primary" disabled={busy} onClick={() => void handleRunPreview()}>
                <Search className="w-3.5 h-3.5" />
                Run Preview
              </Button>
            </div>
            {previewResult ? (
              <pre className="text-xs font-mono text-muted-foreground bg-background/70 rounded-lg p-4 border border-border overflow-x-auto max-h-96">
                {JSON.stringify(previewResult, null, 2)}
              </pre>
            ) : (
              <EmptyState compact icon={<Sparkles className="w-5 h-5" />} title="No preview run yet" />
            )}
          </div>
        ) : tab === 'memory' ? (
          <div className="bg-card border border-border rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="primary" disabled={busy} onClick={() => void handleMemoryOp('propose')}>
                Propose
              </Button>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => void handleMemoryOp('audit')}>
                Audit
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void handleMemoryOp('apply')}>
                Apply
              </Button>
              <Button size="sm" variant="danger" disabled={busy} onClick={() => void handleMemoryOp('discard')}>
                Discard
              </Button>
            </div>
            {memoryOutput ? (
              <pre className="text-xs font-mono text-foreground/90 bg-background/70 rounded-lg p-4 border border-border overflow-x-auto max-h-96">
                {JSON.stringify(memoryOutput, null, 2)}
              </pre>
            ) : (
              <EmptyState compact icon={<Brain className="w-5 h-5" />} title="Run Propose or Audit to inspect memory updates" />
            )}
          </div>
        ) : tab === 'sessions' ? (
          <div className="space-y-3">
            <div className="flex items-center justify-end gap-2">
              <Button size="xs" variant="secondary" disabled={busy} onClick={() => void handleCleanupOp('classify')}>
                Classify All
              </Button>
            </div>
            {browseResult.length === 0 ? (
              <EmptyState icon={<Archive className="w-6 h-6" />} title="No sessions found in scope" />
            ) : (
              browseResult.map((s, idx) => {
                const sid = String(s.id ?? s.sessionId ?? idx);
                return (
                  <div key={sid} className="bg-card border border-border rounded-xl px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-foreground truncate">
                        {String(s.title ?? s.summary ?? sid)}
                      </div>
                      <div className="text-[11px] font-mono text-muted-foreground truncate mt-0.5">
                        {sid}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button size="xs" variant="outline" disabled={busy} onClick={() => void handleCleanupOp('archive', sid)}>
                        <Archive className="w-3.5 h-3.5" />
                      </Button>
                      <Button size="xs" variant="danger" disabled={busy} onClick={() => void handleCleanupOp('delete', sid)}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {stats && (
              <div className="bg-card border border-border rounded-xl p-4">
                <div className="text-xs font-semibold text-foreground mb-2">Aggregate Stats</div>
                <pre className="text-[11px] font-mono text-muted-foreground overflow-x-auto">
                  {JSON.stringify(stats, null, 2)}
                </pre>
              </div>
            )}
            {runs.length === 0 ? (
              <EmptyState icon={<History className="w-6 h-6" />} title="No maintenance runs recorded" />
            ) : (
              runs.map((run, idx) => (
                <div key={idx} className="bg-card border border-border rounded-xl px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-foreground truncate">
                      {String(run.kind ?? run.op ?? 'Maintenance Run')} · {String(run.id ?? idx)}
                    </div>
                    <div className="text-[11px] text-muted-foreground tabular-nums mt-0.5">
                      {String(run.createdAt ?? run.startedAt ?? '')}
                    </div>
                  </div>
                  <Badge variant={run.status === 'failed' ? 'danger' : 'success'}>
                    {String(run.status ?? 'done')}
                  </Badge>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </PageFrame>
  );
}
