import React, { useMemo, useState } from 'react';
import {
  Maximize2,
  MessageSquare,
  Network,
  Play,
  ShieldAlert,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Badge, Button, EmptyState, IconButton, cn } from '@/components/ui';
import { MarkdownView } from '@/components/MarkdownView';
import type { OrchestraActionRequest } from './actions';
import { WorkerOutputViewer } from './WorkersOutputTab';
import type {
  OrchestraGate,
  OrchestraSnapshot,
  OrchestraTask,
  OrchestraTaskStatus,
} from './types';

export interface LiveDagTabProps {
  snapshot: OrchestraSnapshot;
  observing: boolean;
  disabled: boolean;
  onAction: (request: OrchestraActionRequest) => void;
}

const TASK_COLORS: Record<
  OrchestraTaskStatus,
  { fill: string; stroke: string; label: string; badge: 'neutral' | 'success' | 'warning' | 'danger' | 'ai' }
> = {
  pending: { fill: 'rgba(148,163,184,0.10)', stroke: '#64748b', label: 'Pending', badge: 'neutral' },
  ready: { fill: 'rgba(59,130,246,0.15)', stroke: '#3b82f6', label: 'Ready', badge: 'ai' },
  dispatched: { fill: 'rgba(245,158,11,0.18)', stroke: '#f59e0b', label: 'In Progress', badge: 'warning' },
  completed: { fill: 'rgba(34,197,94,0.16)', stroke: '#22c55e', label: 'Completed', badge: 'success' },
  failed: { fill: 'rgba(239,68,68,0.18)', stroke: '#ef4444', label: 'Failed', badge: 'danger' },
  blocked: { fill: 'rgba(234,179,8,0.18)', stroke: '#eab308', label: 'Blocked', badge: 'warning' },
};

interface LaidTask {
  task: OrchestraTask;
  x: number;
  y: number;
  layer: number;
}

function layoutTaskGraph(tasks: OrchestraTask[]): {
  nodes: LaidTask[];
  posById: Map<string, { x: number; y: number }>;
  width: number;
  height: number;
  nodeW: number;
  nodeH: number;
} {
  const NODE_W = 216;
  const NODE_H = 74;
  const COL_GAP = 72;
  const ROW_GAP = 26;
  const PAD = 32;

  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const memo = new Map<string, number>();
  const visiting = new Set<string>();

  const depthOf = (id: string): number => {
    if (memo.has(id)) return memo.get(id)!;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const t = taskMap.get(id);
    let maxDep = -1;
    if (t) {
      for (const dep of t.deps) {
        if (taskMap.has(dep)) {
          maxDep = Math.max(maxDep, depthOf(dep));
        }
      }
    }
    visiting.delete(id);
    const d = maxDep + 1;
    memo.set(id, d);
    return d;
  };

  const byLayer = new Map<number, OrchestraTask[]>();
  for (const t of tasks) {
    const l = depthOf(t.id);
    const bucket = byLayer.get(l) ?? [];
    bucket.push(t);
    byLayer.set(l, bucket);
  }

  const layers = [...byLayer.keys()].sort((a, b) => a - b);
  const nodes: LaidTask[] = [];
  const posById = new Map<string, { x: number; y: number }>();
  let maxRows = 1;

  for (const l of layers) {
    const bucket = byLayer.get(l) ?? [];
    maxRows = Math.max(maxRows, bucket.length);
    bucket.forEach((task, rowIdx) => {
      const x = PAD + l * (NODE_W + COL_GAP);
      const y = PAD + rowIdx * (NODE_H + ROW_GAP);
      nodes.push({ task, x, y, layer: l });
      posById.set(task.id, { x, y });
    });
  }

  const width = Math.max(560, PAD * 2 + Math.max(1, layers.length) * (NODE_W + COL_GAP) - COL_GAP);
  const height = Math.max(240, PAD * 2 + maxRows * (NODE_H + ROW_GAP) - ROW_GAP);

  return { nodes, posById, width, height, nodeW: NODE_W, nodeH: NODE_H };
}

export function LiveDagTab({ snapshot, observing, disabled, onAction }: LiveDagTabProps) {
  const [zoom, setZoom] = useState(100);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const layout = useMemo(() => layoutTaskGraph(snapshot.tasks), [snapshot.tasks]);

  const pendingGatesByTask = useMemo(() => {
    const map = new Map<string, OrchestraGate[]>();
    for (const g of snapshot.gates) {
      if (g.status !== 'pending') continue;
      const arr = map.get(g.task_id) ?? [];
      arr.push(g);
      map.set(g.task_id, arr);
    }
    return map;
  }, [snapshot.gates]);

  const selectedTask = useMemo(
    () => snapshot.tasks.find((t) => t.id === selectedTaskId) ?? null,
    [snapshot.tasks, selectedTaskId]
  );

  const selectedTaskGates = useMemo(
    () => (selectedTask ? pendingGatesByTask.get(selectedTask.id) ?? [] : []),
    [selectedTask, pendingGatesByTask]
  );

  const selectedWorker = useMemo(() => {
    if (!selectedTask) return null;
    if (selectedTask.dispatch_id) {
      return snapshot.workers.find((w) => w.dispatchId === selectedTask.dispatch_id) ?? null;
    }
    return snapshot.workers.find((w) => w.taskId === selectedTask.id) ?? null;
  }, [selectedTask, snapshot.workers]);

  if (snapshot.tasks.length === 0) {
    return (
      <EmptyState
        icon={<Network className="w-6 h-6" />}
        title="No tasks in this run yet"
        description="Add a task from the run header to start building the execution dependency graph."
        action={
          <Button
            size="sm"
            variant="primary"
            disabled={disabled}
            onClick={() => onAction({ kind: 'task' })}
          >
            + Add Task
          </Button>
        }
      />
    );
  }

  const scale = zoom / 100;

  return (
    <div className="space-y-4">
      {/* Graph Canvas Card */}
      <div className="orca-card overflow-hidden">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-border bg-sidebar/45">
          <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-muted-foreground">
            {(['ready', 'dispatched', 'completed', 'blocked', 'failed'] as OrchestraTaskStatus[]).map(
              (st) => (
                <span key={st} className="inline-flex items-center gap-1">
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: TASK_COLORS[st].stroke }}
                  />
                  {TASK_COLORS[st].label}
                </span>
              )
            )}
          </div>

          <div className="flex items-center gap-1">
            <IconButton
              size="xs"
              label="Zoom out"
              disabled={zoom <= 50}
              onClick={() => setZoom((z) => Math.max(50, z - 15))}
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </IconButton>
            <span className="text-[11px] font-mono text-muted-foreground w-10 text-center orca-tabular">
              {zoom}%
            </span>
            <IconButton
              size="xs"
              label="Zoom in"
              disabled={zoom >= 150}
              onClick={() => setZoom((z) => Math.min(150, z + 15))}
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </IconButton>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => setZoom(100)}
              icon={<Maximize2 className="w-3 h-3" />}
            >
              Fit
            </Button>
          </div>
        </div>

        {/* Scrollable SVG Area */}
        <div className="overflow-auto orca-scroll bg-background/40 max-h-[420px]">
          <svg
            width={Math.round(layout.width * scale)}
            height={Math.round(layout.height * scale)}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            className="block"
          >
            <defs>
              <marker
                id="dag-arrow"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#64748b" />
              </marker>
            </defs>

            {/* Dependency Edges */}
            {layout.nodes.map(({ task, x, y }) =>
              task.deps.map((depId) => {
                const depPos = layout.posById.get(depId);
                if (!depPos) return null;
                const x1 = depPos.x + layout.nodeW;
                const y1 = depPos.y + layout.nodeH / 2;
                const x2 = x;
                const y2 = y + layout.nodeH / 2;
                const dx = Math.max(32, Math.abs(x2 - x1) * 0.45);
                const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
                const highlighted = selectedTaskId === task.id || selectedTaskId === depId;
                return (
                  <path
                    key={`${depId}->${task.id}`}
                    d={d}
                    fill="none"
                    stroke={highlighted ? '#3b82f6' : '#64748b'}
                    strokeOpacity={highlighted ? 0.9 : 0.45}
                    strokeWidth={highlighted ? 2.2 : 1.5}
                    markerEnd="url(#dag-arrow)"
                  />
                );
              })
            )}

            {/* Task Nodes */}
            {layout.nodes.map(({ task, x, y }) => {
              const style = TASK_COLORS[task.status];
              const isSelected = task.id === selectedTaskId;
              const gates = pendingGatesByTask.get(task.id) ?? [];
              const title = task.task_title || task.display_name || task.id;
              return (
                <g
                  key={task.id}
                  onClick={() => setSelectedTaskId(task.id)}
                  className="cursor-pointer"
                >
                  <rect
                    x={x}
                    y={y}
                    width={layout.nodeW}
                    height={layout.nodeH}
                    rx={12}
                    fill={style.fill}
                    stroke={isSelected ? '#3b82f6' : style.stroke}
                    strokeWidth={isSelected ? 2.4 : 1.5}
                  />
                  <text
                    x={x + 12}
                    y={y + 22}
                    fontSize={9.5}
                    fontWeight={600}
                    fill={style.stroke}
                  >
                    {style.label.toUpperCase()}
                  </text>
                  {gates.length > 0 && (
                    <g transform={`translate(${x + layout.nodeW - 58}, ${y + 10})`}>
                      <rect
                        width={48}
                        height={16}
                        rx={8}
                        fill="rgba(234,179,8,0.22)"
                        stroke="#eab308"
                        strokeWidth={1}
                      />
                      <text
                        x={24}
                        y={11}
                        textAnchor="middle"
                        fontSize={9}
                        fontWeight={600}
                        fill="#eab308"
                      >
                        {gates.length} gate
                      </text>
                    </g>
                  )}
                  <text
                    x={x + 12}
                    y={y + 44}
                    fontSize={12}
                    fontWeight={600}
                    fill="var(--foreground)"
                  >
                    {title.length > 25 ? `${title.slice(0, 24)}…` : title}
                  </text>
                  <text
                    x={x + 12}
                    y={y + 62}
                    fontSize={9.5}
                    fill="var(--muted-foreground)"
                  >
                    {task.assignee_handle
                      ? `→ ${task.assignee_handle.slice(0, 24)}`
                      : task.id.slice(0, 22)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Tap-to-Inspect Detail Drawer */}
      {selectedTask && (
        <div className="orca-card p-4 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-foreground truncate">
                  {selectedTask.task_title || selectedTask.display_name || selectedTask.id}
                </h3>
                <Badge variant={TASK_COLORS[selectedTask.status].badge}>
                  {TASK_COLORS[selectedTask.status].label}
                </Badge>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-muted-foreground">
                <span>id: {selectedTask.id}</span>
                {selectedTask.assignee_handle && (
                  <span>· assignee: {selectedTask.assignee_handle}</span>
                )}
                {selectedTask.dispatch_id && (
                  <span>· dispatch: {selectedTask.dispatch_id}</span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {selectedTask.status === 'ready' && (
                <Button
                  size="xs"
                  variant="primary"
                  disabled={disabled}
                  onClick={() =>
                    onAction({
                      kind: 'dispatch',
                      taskId: selectedTask.id,
                      taskTitle: selectedTask.task_title || selectedTask.id,
                    })
                  }
                  icon={<Play className="w-3 h-3" />}
                >
                  Dispatch to agent
                </Button>
              )}
              {selectedTask.status === 'dispatched' && (
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={disabled}
                  onClick={() =>
                    onAction({
                      kind: 'message',
                      to:
                        selectedTask.assignee_handle ||
                        selectedTask.dispatch_id ||
                        selectedWorker?.agentTerminalHandle ||
                        undefined,
                    })
                  }
                  icon={<MessageSquare className="w-3 h-3" />}
                >
                  Send intervention
                </Button>
              )}
              <IconButton
                size="xs"
                label="Close task details"
                onClick={() => setSelectedTaskId(null)}
              >
                <X className="w-3.5 h-3.5" />
              </IconButton>
            </div>
          </div>

          {/* Pending Gates on this task */}
          {selectedTaskGates.length > 0 && (
            <div className="space-y-2">
              {selectedTaskGates.map((gate) => (
                <div
                  key={gate.id}
                  className="rounded-xl border border-warning/40 bg-warning/8 p-3 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <ShieldAlert className="w-4 h-4 text-warning shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-foreground">{gate.question}</p>
                      <p className="text-[10.5px] font-mono text-muted-foreground">{gate.id}</p>
                    </div>
                  </div>
                  <Button
                    size="xs"
                    variant="primary"
                    disabled={disabled}
                    onClick={() =>
                      onAction({
                        kind: 'gate',
                        gateId: gate.id,
                        question: gate.question,
                        options: gate.options,
                      })
                    }
                  >
                    Resolve Gate
                  </Button>
                </div>
              ))}
            </div>
          )}

          {/* Dependencies */}
          {selectedTask.deps.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold text-muted-foreground">Dependencies</span>
              <div className="flex flex-wrap gap-1.5">
                {selectedTask.deps.map((depId) => {
                  const dep = snapshot.tasks.find((t) => t.id === depId);
                  return (
                    <button
                      key={depId}
                      type="button"
                      onClick={() => setSelectedTaskId(depId)}
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-surface border border-border text-[11px] hover:bg-muted cursor-pointer"
                    >
                      <span className="font-mono text-foreground">
                        {dep?.task_title || depId}
                      </span>
                      {dep && (
                        <Badge variant={TASK_COLORS[dep.status].badge} className="text-[9.5px]">
                          {dep.status}
                        </Badge>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Task Spec */}
          <div className="space-y-1.5">
            <span className="text-[11px] font-semibold text-muted-foreground">
              Task Spec / Instructions
            </span>
            <pre className="rounded-lg bg-surface/60 border border-border p-3 text-xs font-mono text-foreground/90 whitespace-pre-wrap break-words max-h-48 overflow-y-auto orca-scroll">
              {selectedTask.spec || 'No spec provided.'}
            </pre>
          </div>

          {/* Task Result */}
          {selectedTask.result && (
            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold text-muted-foreground">Result</span>
              <div className="rounded-lg bg-background/70 border border-border p-3 max-h-64 overflow-y-auto orca-scroll">
                <MarkdownView content={selectedTask.result} />
              </div>
            </div>
          )}

          {/* Embedded Live Worker Output */}
          {(selectedTask.dispatch_id || selectedWorker?.dispatchId) && (
            <div className="space-y-2 pt-2 border-t border-border">
              <span className="text-xs font-semibold text-foreground">Live Worker Output</span>
              <WorkerOutputViewer
                dispatchId={selectedTask.dispatch_id || selectedWorker?.dispatchId || null}
                live={observing && selectedTask.status === 'dispatched'}
                compact
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
