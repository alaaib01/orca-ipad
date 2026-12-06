import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  GitFork,
  Play,
  ShieldAlert,
  Square,
  Terminal,
  XCircle,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { useConnectionStore } from '@/state';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  SegmentedControl,
  cn,
} from '@/components/ui';
import { PageFrame } from '../PageShell';

type OrchestraTab = 'dag' | 'tasks' | 'output' | 'gates';

interface ForkNodeRunState {
  id?: string;
  name?: string;
  status?: string;
  output?: string;
  gatePrompt?: string;
  dependsOn?: string[];
}

interface ForkWorkflowRun {
  id: string;
  templateId?: string;
  templateName?: string;
  objective?: string;
  status?: string;
  startedAt?: string;
  nodes?: Record<string, ForkNodeRunState>;
  template?: {
    nodes?: Array<{ id: string; name?: string; dependsOn?: string[] }>;
  };
}

interface ForkWorkflowTemplate {
  id: string;
  name: string;
  description?: string;
}

export function OrchestraPage() {
  const connStatus = useConnectionStore((s) => s.status);

  const [tab, setTab] = useState<OrchestraTab>('dag');
  const [runs, setRuns] = useState<ForkWorkflowRun[]>([]);
  const [templates, setTemplates] = useState<ForkWorkflowTemplate[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [objective, setObjective] = useState('');
  const [gateAnswer, setGateAnswer] = useState('');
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
      const [runsRes, tplRes] = await Promise.all([
        forkApi.orchestra.listRuns(),
        forkApi.orchestra.listTemplates(),
      ]);
      const runList = Array.isArray(runsRes)
        ? (runsRes as ForkWorkflowRun[])
        : Array.isArray((runsRes as { runs?: ForkWorkflowRun[] })?.runs)
          ? (runsRes as { runs: ForkWorkflowRun[] }).runs
          : [];
      const tplList = Array.isArray(tplRes)
        ? (tplRes as ForkWorkflowTemplate[])
        : Array.isArray((tplRes as { templates?: ForkWorkflowTemplate[] })?.templates)
          ? (tplRes as { templates: ForkWorkflowTemplate[] }).templates
          : [];

      setRuns(runList);
      setTemplates(tplList);
      if (!selectedTemplateId && tplList[0]?.id) {
        setSelectedTemplateId(tplList[0].id);
      }
      const cur = selectedIdRef.current;
      const next = cur && runList.some((r) => r.id === cur) ? cur : (runList[0]?.id ?? null);
      setSelectedId(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Orchestra runs');
    } finally {
      setLoading(false);
    }
  }, [connStatus, selectedTemplateId]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedRun = runs.find((r) => r.id === selectedId) ?? null;

  const nodeEntries = useMemo(() => {
    if (!selectedRun) return [];
    const map = selectedRun.nodes ?? {};
    const tplNodes = selectedRun.template?.nodes ?? [];
    if (tplNodes.length > 0) {
      return tplNodes.map((n) => ({
        id: n.id,
        name: n.name ?? n.id,
        dependsOn: n.dependsOn ?? [],
        ...(map[n.id] ?? {}),
      }));
    }
    return Object.entries(map).map(([id, state]) => ({
      id,
      name: state.name ?? id,
      dependsOn: state.dependsOn ?? [],
      ...state,
    }));
  }, [selectedRun]);

  const pendingGates = useMemo(
    () => nodeEntries.filter((n) => n.status === 'waiting_gate' || n.status === 'gate' || n.gatePrompt),
    [nodeEntries],
  );

  const handleStartRun = async () => {
    if (!selectedTemplateId || !objective.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await forkApi.orchestra.startRun({
        templateId: selectedTemplateId,
        environmentId: 'fork-local-host',
        coordinator: '',
        objective: objective.trim(),
      });
      setObjective('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start Orchestra run');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelRun = async (id: string) => {
    setBusy(true);
    try {
      await forkApi.orchestra.cancelRun({ id });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel run');
    } finally {
      setBusy(false);
    }
  };

  const handleDecide = async (nodeId: string, decision: 'approve' | 'reject') => {
    if (!selectedRun) return;
    setBusy(true);
    try {
      await forkApi.orchestra.decide({
        id: selectedRun.id,
        nodeId,
        decision,
        answer: gateAnswer.trim(),
      });
      setGateAnswer('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decision failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageFrame
      title="Orchestra"
      subtitle="Multi-agent workflow DAGs, worker streams, and decision gates"
      icon={<GitFork className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      actions={
        <Badge variant="ai" className="font-mono">
          Ceiling: claude-sonnet-5-5 · medium
        </Badge>
      }
      toolbar={
        <SegmentedControl<OrchestraTab>
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'dag', label: 'DAG Canvas' },
            { value: 'tasks', label: `Nodes (${nodeEntries.length})` },
            { value: 'output', label: 'Worker Output' },
            { value: 'gates', label: `Gates (${pendingGates.length})` },
          ]}
        />
      }
    >
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[320px_1fr] divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
        {/* Left: Start run + Run list */}
        <div className="flex flex-col min-h-0 bg-sidebar/20 overflow-hidden">
          <div className="p-3.5 border-b border-border bg-card/60 space-y-2">
            <select
              value={selectedTemplateId}
              onChange={(e) => setSelectedTemplateId(e.target.value)}
              className="w-full rounded-lg bg-input border border-border px-2.5 py-2 text-xs text-foreground focus:outline-none"
            >
              {templates.length === 0 && <option value="">No templates available</option>}
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <input
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void handleStartRun()}
              placeholder="Workflow objective…"
              className="w-full rounded-lg bg-input border border-border px-2.5 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <Button
              size="sm"
              variant="primary"
              className="w-full"
              disabled={busy || !selectedTemplateId || !objective.trim()}
              onClick={() => void handleStartRun()}
            >
              <Play className="w-3.5 h-3.5" />
              Start Workflow Run
            </Button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-3 space-y-2">
            {loading && runs.length === 0 ? (
              <LoadingState compact label="Loading runs…" />
            ) : runs.length === 0 ? (
              <EmptyState compact icon={<GitFork className="w-5 h-5" />} title="No Orchestra runs" />
            ) : (
              runs.map((run) => {
                const active = run.id === selectedId;
                return (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => setSelectedId(run.id)}
                    className={cn(
                      'w-full text-left rounded-xl border p-3 transition-colors space-y-1',
                      active ? 'bg-card border-ring/50 shadow-sm' : 'bg-card/50 border-border hover:bg-card',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground truncate">
                        {run.templateName ?? run.templateId ?? run.id}
                      </span>
                      <Badge
                        variant={
                          run.status === 'completed'
                            ? 'success'
                            : run.status === 'failed'
                              ? 'danger'
                              : run.status === 'running'
                                ? 'warning'
                                : 'neutral'
                        }
                      >
                        {run.status ?? 'pending'}
                      </Badge>
                    </div>
                    {run.objective && (
                      <p className="text-[11px] text-muted-foreground line-clamp-2">{run.objective}</p>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Active run inspector */}
        <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-5 space-y-4">
          {!selectedRun ? (
            <EmptyState icon={<GitFork className="w-6 h-6" />} title="Select or start a workflow run" />
          ) : (
            <>
              <div className="bg-card border border-border rounded-xl p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-foreground truncate">
                    {selectedRun.templateName ?? selectedRun.id}
                  </h2>
                  {selectedRun.objective && (
                    <p className="text-xs text-muted-foreground mt-0.5">{selectedRun.objective}</p>
                  )}
                </div>
                {selectedRun.status === 'running' && (
                  <Button size="xs" variant="danger" disabled={busy} onClick={() => void handleCancelRun(selectedRun.id)}>
                    <Square className="w-3 h-3" />
                    Cancel
                  </Button>
                )}
              </div>

              {tab === 'dag' ? (
                <div className="bg-card border border-border rounded-xl p-4 overflow-x-auto">
                  {nodeEntries.length === 0 ? (
                    <EmptyState compact icon={<GitFork className="w-5 h-5" />} title="No nodes in run" />
                  ) : (
                    <svg
                      width={Math.max(520, nodeEntries.length * 190)}
                      height={180}
                      className="block"
                    >
                      {nodeEntries.map((node, idx) => {
                        const x = 20 + idx * 180;
                        const y = 52;
                        const fill =
                          node.status === 'completed'
                            ? 'rgba(34,197,94,0.16)'
                            : node.status === 'running'
                              ? 'rgba(245,158,11,0.18)'
                              : node.status === 'failed'
                                ? 'rgba(239,68,68,0.18)'
                                : 'rgba(148,163,184,0.12)';
                        const stroke =
                          node.status === 'completed'
                            ? '#22c55e'
                            : node.status === 'running'
                              ? '#f59e0b'
                              : node.status === 'failed'
                                ? '#ef4444'
                                : '#64748b';
                        return (
                          <g key={node.id}>
                            {idx > 0 && (
                              <line
                                x1={x - 30}
                                y1={y + 34}
                                x2={x}
                                y2={y + 34}
                                stroke="#64748b"
                                strokeWidth={1.5}
                                strokeDasharray="3 3"
                              />
                            )}
                            <rect
                              x={x}
                              y={y}
                              width={150}
                              height={68}
                              rx={12}
                              fill={fill}
                              stroke={stroke}
                              strokeWidth={1.5}
                            />
                            <text x={x + 12} y={y + 28} fill="currentColor" fontSize={12} fontWeight={600}>
                              {(node.name ?? node.id).slice(0, 18)}
                            </text>
                            <text x={x + 12} y={y + 48} fill="#94a3b8" fontSize={10}>
                              {node.status ?? 'pending'}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  )}
                </div>
              ) : tab === 'tasks' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {nodeEntries.map((node) => (
                    <div key={node.id} className="bg-card border border-border rounded-xl p-4 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-foreground">{node.name}</span>
                        <Badge variant={node.status === 'completed' ? 'success' : node.status === 'failed' ? 'danger' : 'neutral'}>
                          {node.status ?? 'pending'}
                        </Badge>
                      </div>
                      <div className="text-[11px] font-mono text-muted-foreground">{node.id}</div>
                    </div>
                  ))}
                </div>
              ) : tab === 'output' ? (
                <div className="space-y-3">
                  {nodeEntries.map((node) => (
                    <div key={node.id} className="bg-card border border-border rounded-xl p-4 space-y-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                        <Terminal className="w-3.5 h-3.5 text-muted-foreground" />
                        <span>{node.name}</span>
                      </div>
                      <pre className="text-[11px] font-mono text-muted-foreground whitespace-pre-wrap bg-background/70 rounded-lg p-3 border border-border overflow-x-auto">
                        {node.output || 'No output recorded yet.'}
                      </pre>
                    </div>
                  ))}
                </div>
              ) : pendingGates.length === 0 ? (
                <EmptyState icon={<ShieldAlert className="w-6 h-6" />} title="No pending decision gates" />
              ) : (
                <div className="space-y-3">
                  {pendingGates.map((gate) => (
                    <div key={gate.id} className="bg-card border border-warning/40 rounded-xl p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-foreground">{gate.name}</span>
                        <Badge variant="warning">Decision Gate</Badge>
                      </div>
                      {gate.gatePrompt && (
                        <p className="text-xs text-muted-foreground">{gate.gatePrompt}</p>
                      )}
                      <input
                        value={gateAnswer}
                        onChange={(e) => setGateAnswer(e.target.value)}
                        placeholder="Optional guidance or reason…"
                        className="w-full rounded-lg bg-input border border-border px-3 py-2 text-xs text-foreground focus:outline-none"
                      />
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant="primary" disabled={busy} onClick={() => void handleDecide(gate.id, 'approve')}>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Approve
                        </Button>
                        <Button size="sm" variant="danger" disabled={busy} onClick={() => void handleDecide(gate.id, 'reject')}>
                          <XCircle className="w-3.5 h-3.5" />
                          Reject
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </PageFrame>
  );
}
