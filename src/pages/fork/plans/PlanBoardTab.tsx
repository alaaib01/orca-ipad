import React, { useState } from 'react';
import { Columns3, GitBranch, Link2, Play } from 'lucide-react';
import { Badge, SegmentedControl, cn } from '@/components/ui';
import { FORK_TASK_STATUSES, type ForkPlanTask, type ForkTaskStatus } from './types';
import {
  TASK_COLUMN_LABELS,
  TASK_STATUS_BADGE,
  TASK_STATUS_DOT,
  TASK_STATUS_LABELS,
  priorityBadgeVariant,
} from './utils';
import { PlanDependencyGraph } from './PlanDependencyGraph';

type BoardSubMode = 'columns' | 'graph';

export interface PlanBoardTabProps {
  tasks: readonly ForkPlanTask[];
  readOnly: boolean;
  busy: boolean;
  onMoveStatus: (task: ForkPlanTask, status: ForkTaskStatus) => Promise<void>;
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
            return (
              <div
                key={colStatus}
                className="bg-surface/45 border border-border rounded-xl p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between px-0.5">
                  <div className="flex items-center gap-2">
                    <span className={cn('w-2 h-2 rounded-full', TASK_STATUS_DOT[colStatus])} />
                    <span className="text-xs font-semibold text-foreground">
                      {TASK_COLUMN_LABELS[colStatus]}
                    </span>
                  </div>
                  <Badge variant={TASK_STATUS_BADGE[colStatus]} className="orca-tabular">
                    {colTasks.length}
                  </Badge>
                </div>

                {colTasks.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border/80 py-6 text-center text-[11px] text-muted-foreground">
                    No items
                  </div>
                ) : (
                  <div className="space-y-2">
                    {colTasks.map((task) => (
                      <div
                        key={task.id}
                        className={cn(
                          'orca-card rounded-xl p-3 space-y-2 transition-colors',
                          colStatus === 'blocked' && 'border-destructive/35',
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => onOpenTask(task)}
                          className="w-full text-left space-y-1 cursor-pointer group"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span
                              className={cn(
                                'text-xs font-medium leading-snug group-hover:underline break-words',
                                task.status === 'done'
                                  ? 'line-through text-muted-foreground'
                                  : 'text-foreground',
                              )}
                            >
                              {task.title}
                            </span>
                            {typeof task.priority === 'number' && (
                              <Badge
                                variant={priorityBadgeVariant(task.priority)}
                                className="shrink-0 font-mono"
                              >
                                P{task.priority}
                              </Badge>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {task.phase && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface text-muted-foreground border border-border">
                                {task.phase}
                              </span>
                            )}
                            {task.dependsOn.length > 0 && (
                              <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground orca-tabular">
                                <Link2 className="w-2.5 h-2.5" />
                                {task.dependsOn.length}
                              </span>
                            )}
                            {task.labels.slice(0, 2).map((lbl) => (
                              <span
                                key={lbl}
                                className="text-[10px] px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground"
                              >
                                {lbl}
                              </span>
                            ))}
                          </div>
                        </button>

                        {/* Task's actual current state (editable single picker) + Run */}
                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/60">
                          {readOnly ? (
                            <Badge variant={TASK_STATUS_BADGE[task.status]}>
                              <span
                                className={cn(
                                  'w-1.5 h-1.5 rounded-full',
                                  TASK_STATUS_DOT[task.status],
                                )}
                              />
                              <span>{TASK_STATUS_LABELS[task.status]}</span>
                            </Badge>
                          ) : (
                            <div className="inline-flex items-center gap-1.5 h-7 pl-2 pr-1 rounded-md border border-border bg-surface/80">
                              <span
                                className={cn(
                                  'w-1.5 h-1.5 rounded-full shrink-0',
                                  TASK_STATUS_DOT[task.status],
                                )}
                              />
                              <select
                                aria-label={`Status for ${task.title}`}
                                disabled={busy}
                                value={task.status}
                                onChange={(e) =>
                                  void onMoveStatus(task, e.target.value as ForkTaskStatus)
                                }
                                className="bg-transparent text-[11px] font-medium text-foreground pr-1 focus:outline-none cursor-pointer disabled:opacity-45"
                              >
                                {FORK_TASK_STATUSES.map((s) => (
                                  <option key={s} value={s}>
                                    {TASK_STATUS_LABELS[s]}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                          {!readOnly && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => onRunTask(task)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-ai-action/30 bg-ai-action/10 text-[10.5px] font-medium text-ai-action hover:bg-ai-action/20 cursor-pointer disabled:opacity-45 shrink-0"
                              title="Run task"
                            >
                              <Play className="w-2.5 h-2.5" />
                              <span>Run</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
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
