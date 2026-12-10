import React, { useMemo, useState } from 'react';
import { Columns3, GitBranch, GripVertical, Hourglass, Link2, Play } from 'lucide-react';
import { Badge, SegmentedControl, cn } from '@/components/ui';
import { FORK_TASK_STATUSES, type ForkPlanTask, type ForkTaskStatus } from './types';
import {
  TASK_COLUMN_LABELS,
  TASK_STATUS_BADGE,
  TASK_STATUS_DOT,
  TASK_STATUS_LABELS,
  blockedByDependencies,
  priorityBadgeVariant,
} from './utils';
import { PlanDependencyGraph } from './PlanDependencyGraph';

type BoardSubMode = 'columns' | 'graph';

export interface PlanBoardTabProps {
  tasks: readonly ForkPlanTask[];
  readOnly: boolean;
  busy: boolean;
  onMoveStatus: (task: ForkPlanTask, status: ForkTaskStatus) => Promise<unknown>;
  onOpenTask: (task: ForkPlanTask) => void;
  onRunTask: (task: ForkPlanTask) => void;
}

export function PlanBoardTab({
  tasks,
  readOnly,
  busy,
  onMoveStatus,
  onOpenTask,
  onRunTask,
}: PlanBoardTabProps) {
  const [mode, setMode] = useState<BoardSubMode>('columns');
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<ForkTaskStatus | null>(null);

  const canDrag = !readOnly && !busy;
  const waitingOn = useMemo(() => blockedByDependencies(tasks), [tasks]);
  const titleOf = useMemo(() => new Map(tasks.map((t) => [t.id, t.title])), [tasks]);

  const handleDropOnColumn = (e: React.DragEvent<HTMLDivElement>, targetStatus: ForkTaskStatus) => {
    e.preventDefault();
    const taskId = draggedTaskId || e.dataTransfer.getData('text/plain');
    setDragOverCol(null);
    setDraggedTaskId(null);
    if (!taskId || !canDrag) return;
    const task = tasks.find((t) => t.id === taskId);
    if (!task || task.status === targetStatus) return;
    void onMoveStatus(task, targetStatus);
  };

  return (
    <div className="space-y-3 pb-6">
      <div className="flex items-center justify-between gap-2">
        <SegmentedControl<BoardSubMode>
          size="sm"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'columns', label: 'Columns', icon: <Columns3 className="w-3.5 h-3.5" /> },
            { value: 'graph', label: 'Dependencies', icon: <GitBranch className="w-3.5 h-3.5" /> },
          ]}
        />
        <span className="text-[11px] text-muted-foreground orca-tabular">
          {tasks.length} {tasks.length === 1 ? 'task' : 'tasks'}
        </span>
      </div>

      {mode === 'graph' ? (
        <PlanDependencyGraph tasks={tasks} onOpenTask={onOpenTask} />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 items-start">
          {FORK_TASK_STATUSES.map((colStatus) => {
            const colTasks = tasks.filter((t) => t.status === colStatus);
            const isDropTarget = dragOverCol === colStatus && draggedTaskId !== null;
            return (
              <div
                key={colStatus}
                onDragOver={(e) => {
                  if (!canDrag) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverCol !== colStatus) setDragOverCol(colStatus);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setDragOverCol((prev) => (prev === colStatus ? null : prev));
                  }
                }}
                onDrop={(e) => handleDropOnColumn(e, colStatus)}
                className={cn(
                  'min-w-0 bg-surface/45 border border-border rounded-xl p-3 space-y-2.5 transition-colors',
                  isDropTarget && 'border-ai-action bg-ai-action/6 ring-2 ring-ai-action/30',
                )}
              >
                <div className="flex items-center justify-between gap-2 px-0.5 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={cn('w-2 h-2 rounded-full shrink-0', TASK_STATUS_DOT[colStatus])}
                    />
                    <span className="text-xs font-semibold text-foreground truncate">
                      {TASK_COLUMN_LABELS[colStatus]}
                    </span>
                  </div>
                  <Badge variant={TASK_STATUS_BADGE[colStatus]} className="orca-tabular shrink-0">
                    {colTasks.length}
                  </Badge>
                </div>

                {colTasks.length === 0 ? (
                  <div
                    className={cn(
                      'rounded-lg border border-dashed py-6 text-center text-[11px] transition-colors',
                      isDropTarget
                        ? 'border-ai-action/60 text-ai-action bg-ai-action/5'
                        : 'border-border/80 text-muted-foreground',
                    )}
                  >
                    {isDropTarget ? 'Drop here' : 'No items'}
                  </div>
                ) : (
                  <div className="space-y-2 min-w-0">
                    {colTasks.map((task) => {
                      const isDragging = draggedTaskId === task.id;
                      return (
                        <div
                          key={task.id}
                          draggable={canDrag}
                          onDragStart={(e) => {
                            if (!canDrag) return;
                            setDraggedTaskId(task.id);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', task.id);
                          }}
                          onDragEnd={() => {
                            setDraggedTaskId(null);
                            setDragOverCol(null);
                          }}
                          className={cn(
                            'orca-card rounded-xl p-3 space-y-2 transition-all min-w-0 overflow-hidden',
                            canDrag && 'cursor-grab active:cursor-grabbing',
                            colStatus === 'blocked' && 'border-destructive/35',
                            isDragging && 'opacity-45 scale-[0.98]',
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => onOpenTask(task)}
                            className="w-full min-w-0 text-left space-y-1.5 cursor-pointer group"
                          >
                            <div className="flex items-start justify-between gap-2 min-w-0">
                              <div className="flex items-start gap-1.5 min-w-0 flex-1">
                                {canDrag && (
                                  <GripVertical
                                    aria-hidden
                                    className="w-3.5 h-3.5 mt-0.5 text-muted-foreground/45 group-hover:text-muted-foreground shrink-0"
                                  />
                                )}
                                <span
                                  className={cn(
                                    'text-xs font-medium leading-snug group-hover:underline min-w-0 flex-1 [overflow-wrap:anywhere]',
                                    task.status === 'done'
                                      ? 'line-through text-muted-foreground'
                                      : 'text-foreground',
                                  )}
                                >
                                  {task.title}
                                </span>
                              </div>
                              {typeof task.priority === 'number' && (
                                <Badge
                                  variant={priorityBadgeVariant(task.priority)}
                                  className="shrink-0 font-mono"
                                >
                                  P{task.priority}
                                </Badge>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 min-w-0">
                              {task.phase && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface text-muted-foreground border border-border max-w-full truncate">
                                  {task.phase}
                                </span>
                              )}
                              {task.dependsOn.length > 0 && (
                                <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground orca-tabular shrink-0">
                                  <Link2 className="w-2.5 h-2.5" />
                                  {task.dependsOn.length}
                                </span>
                              )}
                              {waitingOn.has(task.id) && (
                                <span
                                  className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-warning/12 text-warning-text border border-warning/25 max-w-full truncate"
                                  title={`Waiting on: ${(waitingOn.get(task.id) ?? []).map((id) => titleOf.get(id) ?? id).join(', ')}`}
                                >
                                  <Hourglass className="w-2.5 h-2.5 shrink-0" aria-hidden />
                                  Waiting on {waitingOn.get(task.id)?.length}
                                </span>
                              )}
                              {task.labels.slice(0, 2).map((lbl) => (
                                <span
                                  key={lbl}
                                  className="text-[10px] px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground max-w-full truncate"
                                >
                                  {lbl}
                                </span>
                              ))}
                            </div>
                          </button>

                          {/* Status badge + Run action (contained inside card) */}
                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/60 min-w-0">
                            <Badge variant={TASK_STATUS_BADGE[task.status]} className="min-w-0 truncate">
                              <span
                                className={cn(
                                  'w-1.5 h-1.5 rounded-full shrink-0',
                                  TASK_STATUS_DOT[task.status],
                                )}
                              />
                              <span className="truncate">{TASK_STATUS_LABELS[task.status]}</span>
                            </Badge>
                            {!readOnly && (
                              // Drag and drop is awkward on touch; this moves a card without it.
                              <select
                                aria-label={`Move "${task.title}" to`}
                                value={task.status}
                                disabled={busy}
                                onChange={(e) => void onMoveStatus(task, e.target.value as ForkTaskStatus)}
                                className="ml-auto min-w-0 max-w-[7.5rem] rounded-md border border-border bg-surface px-1.5 py-1 text-[10.5px] text-foreground cursor-pointer disabled:opacity-45 pointer-coarse:min-h-11"
                              >
                                {FORK_TASK_STATUSES.map((s) => (
                                  <option key={s} value={s}>
                                    {s === task.status ? TASK_STATUS_LABELS[s] : `Move to ${TASK_STATUS_LABELS[s]}`}
                                  </option>
                                ))}
                              </select>
                            )}
                            {!readOnly && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onRunTask(task);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-ai-action/30 bg-ai-action/10 text-[10.5px] font-medium text-ai-action hover:bg-ai-action/20 cursor-pointer disabled:opacity-45 shrink-0"
                                title="Run task"
                              >
                                <Play className="w-2.5 h-2.5" />
                                <span>Run</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
