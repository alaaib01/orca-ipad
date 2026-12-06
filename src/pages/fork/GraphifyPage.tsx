import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Network,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  Terminal,
  Wrench,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { useConnectionStore, useWorkspaceStore } from '@/state';
import { Badge, Button, EmptyState, LoadingState, cn } from '@/components/ui';
import { PageFrame } from '../PageShell';

interface GraphifyWorkspaceStatus {
  worktreeId: string;
  name: string;
  branch: string;
  status: {
    graph?: { exists?: boolean; state?: string };
    stats?: { nodes?: number; edges?: number; communities?: number; files?: number };
    progress?: { running?: boolean; log?: string[] | string };
    enrichment?: { running?: boolean; status?: string };
  } | null;
}

export function GraphifyPage() {
  const connStatus = useConnectionStore((s) => s.status);
  const worktrees = useWorkspaceStore((s) => s.worktrees);

  const [items, setItems] = useState<GraphifyWorkspaceStatus[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  const load = useCallback(async () => {
    if (connStatus !== 'connected') return;
    setLoading(true);
    setError(null);
    try {
      const results = await Promise.all(
        worktrees.map(async (wt) => {
          try {
            const res = (await forkApi.graphify.call<{ status?: GraphifyWorkspaceStatus['status'] }>(
              'status',
              { kind: 'worktree', id: wt.id },
            )) as { status?: GraphifyWorkspaceStatus['status'] } | GraphifyWorkspaceStatus['status'];
            const statusObj =
              res && typeof res === 'object' && 'status' in res ? (res.status ?? null) : (res as GraphifyWorkspaceStatus['status']);
            return { worktreeId: wt.id, name: wt.name, branch: wt.branch, status: statusObj };
          } catch {
            return { worktreeId: wt.id, name: wt.name, branch: wt.branch, status: null };
          }
        }),
      );
      setItems(results);
      const cur = selectedIdRef.current;
      const next = cur && results.some((i) => i.worktreeId === cur) ? cur : (results[0]?.worktreeId ?? null);
      setSelectedId(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Graphify status');
    } finally {
      setLoading(false);
    }
  }, [connStatus, worktrees]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = items.find((i) => i.worktreeId === selectedId) ?? null;

  const runOp = async (
    op: 'initialize' | 'update' | 'rebuild' | 'enrich' | 'enrichStop' | 'enrichAgy',
  ) => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      await forkApi.graphify.call(op, { kind: 'worktree', id: selected.worktreeId });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Graphify ${op} failed`);
    } finally {
      setBusy(false);
    }
  };

  const stats = selected?.status?.stats;
  const rawLog = selected?.status?.progress?.log;
  const logText = Array.isArray(rawLog) ? rawLog.join('\n') : typeof rawLog === 'string' ? rawLog : '';

  return (
    <PageFrame
      title="Graphify"
      subtitle="Knowledge graphs, community clusters, and semantic enrichment per worktree"
      icon={<Network className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
    >
      {worktrees.length === 0 ? (
        <EmptyState
          icon={<Network className="w-7 h-7" />}
          title="No worktrees registered"
          description="Add a repository or worktree on your Orca host to build Graphify knowledge graphs."
        />
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[300px_1fr] divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
          <div className="overflow-y-auto orca-scroll p-3 space-y-2 bg-sidebar/20">
            {loading && items.length === 0 ? (
              <LoadingState compact label="Checking graphs…" />
            ) : (
              items.map((item) => {
                const active = item.worktreeId === selectedId;
                const nodes = item.status?.stats?.nodes ?? 0;
                return (
                  <button
                    key={item.worktreeId}
                    type="button"
                    onClick={() => setSelectedId(item.worktreeId)}
                    className={cn(
                      'w-full text-left rounded-xl border p-3.5 transition-colors space-y-1',
                      active ? 'bg-card border-ring/50 shadow-sm' : 'bg-card/50 border-border hover:bg-card',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground truncate">{item.name}</span>
                      <Badge variant={nodes > 0 ? 'success' : 'neutral'} className="tabular-nums">
                        {nodes > 0 ? `${nodes} nodes` : 'Unbuilt'}
                      </Badge>
                    </div>
                    <div className="text-[11px] font-mono text-muted-foreground truncate">{item.branch}</div>
                  </button>
                );
              })
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-5 space-y-5">
            {!selected ? (
              <EmptyState icon={<Network className="w-6 h-6" />} title="Select a worktree" />
            ) : (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {[
                    { label: 'Nodes', value: stats?.nodes ?? 0 },
                    { label: 'Edges', value: stats?.edges ?? 0 },
                    { label: 'Communities', value: stats?.communities ?? 0 },
                    { label: 'Files', value: stats?.files ?? 0 },
                  ].map((m) => (
                    <div key={m.label} className="bg-card border border-border rounded-xl p-4">
                      <div className="text-[11px] text-muted-foreground">{m.label}</div>
                      <div className="text-2xl font-semibold text-foreground tabular-nums mt-1">
                        {m.value.toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="bg-card border border-border rounded-xl p-4 flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="primary" disabled={busy} onClick={() => void runOp('initialize')}>
                    <Play className="w-3.5 h-3.5" />
                    Initialize
                  </Button>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void runOp('update')}>
                    <RefreshCw className="w-3.5 h-3.5" />
                    Update
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void runOp('rebuild')}>
                    <Wrench className="w-3.5 h-3.5" />
                    Rebuild
                  </Button>
                  <div className="h-5 w-px bg-border mx-1 hidden sm:block" />
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void runOp('enrich')}>
                    <Sparkles className="w-3.5 h-3.5" />
                    Enrich
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void runOp('enrichAgy')}>
                    Enrich (Agy)
                  </Button>
                  <Button size="sm" variant="danger" disabled={busy} onClick={() => void runOp('enrichStop')}>
                    <Square className="w-3 h-3" />
                    Stop
                  </Button>
                </div>

                <div className="bg-card border border-border rounded-xl p-4 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                    <Terminal className="w-3.5 h-3.5 text-muted-foreground" />
                    <span>Graph Build & Enrichment Log</span>
                  </div>
                  <pre className="text-[11px] font-mono text-muted-foreground bg-background/70 rounded-lg p-3.5 border border-border overflow-x-auto min-h-[160px] max-h-[45vh] whitespace-pre-wrap">
                    {logText || 'No build output yet. Run Initialize or Update to index this worktree.'}
                  </pre>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </PageFrame>
  );
}
