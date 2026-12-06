import React, { useCallback, useEffect, useState } from 'react';
import { Check, Play, Shield, Workflow, X } from 'lucide-react';
import { forkApi } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  SegmentedControl,
  cn,
} from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

interface OrchestraTask {
  id: string;
  title?: string;
  status?: string;
  dependsOn?: string[];
  output?: string;
}

interface OrchestraRun {
  id: string;
  name?: string;
  status?: string;
  modelCeiling?: string;
  tasks?: OrchestraTask[];
  gates?: Array<{ id: string; title?: string; status?: string }>;
  [key: string]: unknown;
}

function SimpleDagSvg({ tasks }: { tasks: OrchestraTask[] }) {
  if (tasks.length === 0) return null;
  const colW = 160;
  const rowH = 56;
  const positions = new Map<string, { x: number; y: number }>();
  tasks.forEach((t, i) => {
    const col = Math.min(3, t.dependsOn?.length ? 1 + (i % 2) : 0);
    positions.set(t.id, { x: 20 + col * colW, y: 16 + i * rowH });
  });
  const height = Math.max(120, tasks.length * rowH + 24);
  const width = Math.max(420, 4 * colW);

  return (
    <div className="rounded-xl border border-border bg-card p-3 overflow-x-auto orca-scroll">
      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">
        Task Dependency DAG
      </div>
      <svg width={width} height={height} className="block">
        {tasks.map((t) =>
          (t.dependsOn ?? []).map((dep) => {
            const from = positions.get(dep);
            const to = positions.get(t.id);
            if (!from || !to) return null;
            return (
              <line
                key={`${dep}->${t.id}`}
                x1={from.x + 124}
                y1={from.y + 18}
                x2={to.x}
                y2={to.y + 18}
                stroke="var(--border)"
                strokeWidth={1.5}
              />
            );
          })
        )}
        {tasks.map((t) => {
          const pos = positions.get(t.id)!;
          const color =
            t.status === 'done' || t.status === 'completed'
              ? 'var(--success)'
              : t.status === 'running'
              ? 'var(--agent-working)'
              : t.status === 'failed'
              ? 'var(--destructive)'
              : 'var(--border)';
          return (
            <g key={t.id} transform={`translate(${pos.x}, ${pos.y})`}>
              <rect
                width={124}
                height={36}
                rx={8}
                fill="var(--surface)"
                stroke={color}
                strokeWidth={1.5}
              />
              <text
                x={10}
                y={22}
                fill="var(--foreground)"
                fontSize={11}
                fontFamily="var(--font-mono)"
              >
                {(t.title || t.id).slice(0, 15)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function OrchestraPage() {
  const [tab, setTab] = useState<'runs' | 'workflows'>('runs');
  const [filter, setFilter] = useState<'all' | 'active' | 'failed'>('all');
  const [runs, setRuns] = useState<OrchestraRun[]>([]);
  const [workflows, setWorkflows] = useState<Array<Record<string, unknown>>>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [runsRes, wfRes] = await Promise.allSettled([
        forkApi.orchestra.call({ op: 'runs.list' }),
        forkApi.orchestra.call({ op: 'workflows.list' }),
      ]);
      if (runsRes.status === 'fulfilled') {
        const list = extractList<OrchestraRun>(runsRes.value, ['runs', 'items']);
        setRuns(list);
        if (list.length > 0 && !selectedId) setSelectedId(list[0].id);
      }
      if (wfRes.status === 'fulfilled') {
        setWorkflows(extractList<Record<string, unknown>>(wfRes.value, ['workflows', 'templates', 'items']));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Orchestra');
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredRuns = runs.filter((r) => {
    if (filter === 'active') return r.status === 'running' || r.status === 'active';
    if (filter === 'failed') return r.status === 'failed' || r.status === 'error';
    return true;
  });

  const selected = filteredRuns.find((r) => r.id === selectedId) ?? filteredRuns[0] ?? null;

  const handleGate = async (runId: string, gateId: string, approve: boolean) => {
    nativeBridge.haptic(approve ? 'success' : 'warning');
    try {
      await forkApi.orchestra.call({
        op: approve ? 'gate.approve' : 'gate.reject',
        runId,
        gateId,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gate action failed');
    }
  };

  return (
    <PageFrame
      title="Orchestra"
      subtitle="Multi-agent DAG runs, decision gates & workflow templates"
      icon={<Workflow className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      toolbar={
        <div className="flex items-center gap-2">
          <SegmentedControl
            value={tab}
            onChange={setTab}
            options={[
              { value: 'runs', label: 'Runs', badge: runs.length },
              { value: 'workflows', label: 'Workflows', badge: workflows.length },
            ]}
          />
          {tab === 'runs' && (
            <SegmentedControl
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'All' },
                { value: 'active', label: 'Active' },
                { value: 'failed', label: 'Failed' },
              ]}
            />
          )}
        </div>
      }
    >
      {tab === 'runs' ? (
        <div className="h-full flex flex-col md:flex-row overflow-hidden">
          <div className="w-full md:w-[300px] border-b md:border-b-0 md:border-r border-border overflow-y-auto orca-scroll p-2 space-y-1 shrink-0">
            {loading && runs.length === 0 ? (
              <LoadingState compact label="Loading runs…" />
            ) : filteredRuns.length === 0 ? (
              <EmptyState compact icon={<Workflow className="w-4 h-4" />} title="No orchestration runs" />
            ) : (
              filteredRuns.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedId(r.id)}
                  className={cn(
                    'w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer space-y-1',
                    selected?.id === r.id ? 'bg-muted border-border' : 'bg-card/50 border-transparent hover-surface'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground truncate">{r.name || r.id}</span>
                    <Badge
                      variant={
                        r.status === 'running' ? 'warning' : r.status === 'failed' ? 'danger' : 'success'
                      }
                    >
                      {r.status || 'done'}
                    </Badge>
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="flex-1 min-w-0 overflow-y-auto orca-scroll p-4 space-y-4">
            {selected ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-foreground">{selected.name || selected.id}</h2>
                  {selected.modelCeiling && (
                    <Badge variant="ai">
                      <Shield className="w-3 h-3" />
                      <span>Ceiling: {selected.modelCeiling}</span>
                    </Badge>
                  )}
                </div>

                <SimpleDagSvg tasks={selected.tasks ?? []} />

                {(selected.gates ?? []).length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Decision Gates
                    </div>
                    {selected.gates!.map((g) => (
                      <div
                        key={g.id}
                        className="flex items-center justify-between gap-2 p-3 rounded-xl border border-warning/30 bg-warning/10 text-xs"
                      >
                        <span className="font-medium text-foreground">{g.title || g.id}</span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="xs"
                            variant="primary"
                            icon={<Check className="w-3 h-3" />}
                            onClick={() => void handleGate(selected.id, g.id, true)}
                          >
                            Approve
                          </Button>
                          <Button
                            size="xs"
                            variant="danger"
                            icon={<X className="w-3 h-3" />}
                            onClick={() => void handleGate(selected.id, g.id, false)}
                          >
                            Reject
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Worker Tasks ({(selected.tasks ?? []).length})
                  </div>
                  {(selected.tasks ?? []).map((t) => (
                    <div key={t.id} className="rounded-xl border border-border bg-card p-3 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-foreground">{t.title || t.id}</span>
                        <Badge variant="outline">{t.status || 'pending'}</Badge>
                      </div>
                      {t.output && (
                        <pre className="font-mono text-[11px] text-muted-foreground whitespace-pre-wrap max-h-40 overflow-y-auto orca-scroll">
                          {t.output}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <EmptyState icon={<Workflow className="w-5 h-5" />} title="Select a run" />
            )}
          </div>
        </div>
      ) : (
        <div className="h-full overflow-y-auto orca-scroll p-4 grid grid-cols-1 md:grid-cols-2 gap-3 content-start">
          {workflows.length === 0 ? (
            <EmptyState compact title="No workflow templates" />
          ) : (
            workflows.map((wf, idx) => (
              <div key={String(wf.id ?? idx)} className="rounded-xl border border-border bg-card p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">{String(wf.name ?? wf.id)}</span>
                  <Button
                    size="xs"
                    variant="primary"
                    icon={<Play className="w-3 h-3" />}
                    onClick={() =>
                      void forkApi.orchestra
                        .call({ op: 'workflows.launch', workflowId: wf.id })
                        .then(() => {
                          setTab('runs');
                          return load();
                        })
                    }
                  >
                    Launch
                  </Button>
                </div>
                {Boolean(wf.description) && (
                  <p className="text-xs text-muted-foreground">{String(wf.description)}</p>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </PageFrame>
  );
}
