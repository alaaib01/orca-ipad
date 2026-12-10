import React, { useMemo } from 'react';
import { GitBranch } from 'lucide-react';
import { EmptyState, cn } from '@/components/ui';
import type { ForkPlanTask } from './types';
import { TASK_STATUS_DOT, TASK_STATUS_LABELS, layerTasks } from './utils';

const NODE_WIDTH = 248;
const NODE_HEIGHT = 60;
const COLUMN_GAP = 68;
const ROW_GAP = 14;
const PADDING = 16;

export interface PlanDependencyGraphProps {
  tasks: readonly ForkPlanTask[];
  onOpenTask: (task: ForkPlanTask) => void;
}

export function PlanDependencyGraph({ tasks, onOpenTask }: PlanDependencyGraphProps) {
  const { layout, positions, width, height } = useMemo(() => {
    const result = layerTasks(tasks);
    const placed = new Map<string, { x: number; y: number }>();
    result.layers.forEach((layer, colIdx) => {
      layer.forEach((id, rowIdx) => {
        placed.set(id, {
          x: PADDING + colIdx * (NODE_WIDTH + COLUMN_GAP),
          y: PADDING + rowIdx * (NODE_HEIGHT + ROW_GAP),
        });
      });
    });
    const maxRows = Math.max(1, ...result.layers.map((l) => l.length));
    const cols = Math.max(1, result.layers.length);
    return {
      layout: result,
      positions: placed,
      width: PADDING * 2 + cols * NODE_WIDTH + Math.max(0, cols - 1) * COLUMN_GAP,
      height: PADDING * 2 + maxRows * NODE_HEIGHT + Math.max(0, maxRows - 1) * ROW_GAP,
    };
  }, [tasks]);

  if (tasks.length === 0) {
    return (
      <EmptyState
        compact
        icon={<GitBranch className="w-5 h-5" />}
        title="No tasks to graph"
        description="Add tasks and link dependencies to visualize the execution DAG."
      />
    );
  }

  return (
    <div className="orca-card rounded-xl overflow-hidden flex flex-col">
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-border bg-surface/50 text-[11px] text-muted-foreground">
        <span className="font-medium text-foreground">Dependency Graph</span>
        <span className="orca-tabular">
          {tasks.length} tasks · {layout.edges.length} edges · {layout.layers.length} layers
        </span>
      </div>
      {layout.edges.length === 0 ? (
        <div className="p-3 space-y-2.5">
          <p className="text-[11px] text-muted-foreground">
            No dependencies linked yet — these tasks can run in any order. Edit a task to add “Depends on” links.
          </p>
          <div className="grid gap-2 grid-cols-[repeat(auto-fill,minmax(240px,1fr))]">
            {tasks.map((task) => (
              <GraphNode key={task.id} task={task} onOpenTask={onOpenTask} style={{ height: NODE_HEIGHT }} />
            ))}
          </div>
        </div>
      ) : (
      <div className="overflow-auto orca-scroll p-2 min-h-[240px]">
        <div className="relative" style={{ width, height }}>
          <svg
            className="absolute inset-0 pointer-events-none"
            width={width}
            height={height}
            aria-hidden="true"
          >
            <defs>
              <marker
                id="orca-dag-arrow"
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 7 4 L 0 7 z" className="fill-muted-foreground/60" />
              </marker>
            </defs>
            {layout.edges.map((edge) => {
              const from = positions.get(edge.from);
              const to = positions.get(edge.to);
              if (!from || !to) return null;
              const startX = from.x + NODE_WIDTH;
              const startY = from.y + NODE_HEIGHT / 2;
              const endX = to.x - 2;
              const endY = to.y + NODE_HEIGHT / 2;
              const bend = Math.max(24, (endX - startX) / 2);
              return (
                <path
                  key={`${edge.from}->${edge.to}`}
                  d={`M ${startX} ${startY} C ${startX + bend} ${startY}, ${endX - bend} ${endY}, ${endX} ${endY}`}
                  fill="none"
                  className="stroke-muted-foreground/45"
                  strokeWidth={1.6}
                  markerEnd="url(#orca-dag-arrow)"
                />
              );
            })}
          </svg>

          {tasks.map((task) => {
            const pos = positions.get(task.id);
            if (!pos) return null;
            return (
              <GraphNode
                key={task.id}
                task={task}
                onOpenTask={onOpenTask}
                className="absolute"
                style={{ left: pos.x, top: pos.y, width: NODE_WIDTH, height: NODE_HEIGHT }}
              />
            );
          })}
        </div>
      </div>
      )}
    </div>
  );
}

interface GraphNodeProps {
  task: ForkPlanTask;
  onOpenTask: (task: ForkPlanTask) => void;
  className?: string;
  style?: React.CSSProperties;
}

function GraphNode({ task, onOpenTask, className, style }: GraphNodeProps) {
  return (
    <button
      type="button"
      onClick={() => onOpenTask(task)}
      title={task.title}
      style={style}
      className={cn(
        'flex flex-col justify-center gap-1 rounded-xl border px-3 text-left transition-colors cursor-pointer bg-card hover-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        task.status === 'blocked'
          ? 'border-destructive/45'
          : task.status === 'in-progress'
            ? 'border-warning/45'
            : task.status === 'done'
              ? 'border-success/35 opacity-85'
              : 'border-border',
        className,
      )}
    >
      <div className="flex items-center gap-2 min-w-0">
        <span className={cn('w-2 h-2 rounded-full shrink-0', TASK_STATUS_DOT[task.status])} />
        <span
          className={cn(
            'text-xs font-medium truncate flex-1',
            task.status === 'done' ? 'line-through text-muted-foreground' : 'text-foreground',
          )}
        >
          {task.title}
        </span>
        {typeof task.priority === 'number' && (
          <span className="text-[10px] font-mono text-muted-foreground shrink-0">P{task.priority}</span>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 pl-4 text-[10.5px] text-muted-foreground min-w-0">
        <span className="shrink-0">{TASK_STATUS_LABELS[task.status]}</span>
        <span className="font-mono truncate opacity-70 min-w-0">{task.id}</span>
      </div>
    </button>
  );
}
