import React, { useState } from 'react';
import { ChevronDown, ChevronRight, GitBranch, MessageSquare, Play } from 'lucide-react';
import { Badge, Button, EmptyState, cn } from '@/components/ui';
import type { OrchestraActionRequest } from './actions';
import type { OrchestraTask } from './types';

export interface TaskBoardTabProps {
  tasks: OrchestraTask[];
  disabled: boolean;
  onAction: (request: OrchestraActionRequest) => void;
}

interface BoardColumn {
  id: string;
  title: string;
  accent: string;
  items: OrchestraTask[];
}

export function TaskBoardTab({ tasks, disabled, onAction }: TaskBoardTabProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  if (tasks.length === 0) {
    return (
      <EmptyState
        icon={<GitBranch className="w-6 h-6" />}
        title="No tasks yet"
        description="Add a task to populate the 4-column execution board."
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

  const columns: BoardColumn[] = [
    {
      id: 'waiting',
      title: 'Waiting',
      accent: 'text-muted-foreground',
      items: tasks.filter((t) => t.status === 'pending' || t.status === 'blocked'),
    },
    {
      id: 'ready',
      title: 'Ready',
      accent: 'text-ai-action',
      items: tasks.filter((t) => t.status === 'ready'),
    },
    {
      id: 'in-progress',
      title: 'In Progress',
      accent: 'text-warning',
      items: tasks.filter((t) => t.status === 'dispatched'),
    },
    {
      id: 'finished',
      title: 'Finished',
      accent: 'text-success',
      items: tasks.filter((t) => t.status === 'completed' || t.status === 'failed'),
    },
  ];

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 items-start">
      {columns.map((col) => (
        <div
          key={col.id}
          className="rounded-xl border border-border bg-sidebar/35 overflow-hidden flex flex-col"
        >
          <div className="flex items-center justify-between px-3 py-2.5 border-b border-border bg-card/60">
            <span className={cn('text-xs font-semibold', col.accent)}>{col.title}</span>
            <Badge variant="neutral" className="orca-tabular">
              {col.items.length}
            </Badge>
          </div>

          <div className="p-2.5 space-y-2.5 min-h-[120px]">
            {col.items.length === 0 ? (
              <p className="text-[11px] text-muted-foreground text-center py-6">No tasks</p>
            ) : (
              col.items.map((task) => {
                const isOpen = Boolean(expanded[task.id]);
                const title = task.task_title || task.display_name || task.id;
                return (
                  <div
                    key={task.id}
                    className="rounded-xl border border-border bg-card p-3 space-y-2 shadow-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpanded((prev) => ({ ...prev, [task.id]: !prev[task.id] }))
                        }
                        className="flex items-start gap-1.5 text-left min-w-0 flex-1 cursor-pointer"
                      >
                        {isOpen ? (
                          <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0 mt-0.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0 mt-0.5" />
                        )}
                        <span className="text-xs font-semibold text-foreground leading-snug break-words">
                          {title}
                        </span>
                      </button>
                      <Badge
                        variant={
                          task.status === 'completed'
                            ? 'success'
                            : task.status === 'failed'
                              ? 'danger'
                              : task.status === 'dispatched' || task.status === 'blocked'
                                ? 'warning'
                                : task.status === 'ready'
                                  ? 'ai'
                                  : 'neutral'
                        }
                        className="shrink-0"
                      >
                        {task.status}
                      </Badge>
                    </div>

                    <div className="text-[10.5px] font-mono text-muted-foreground truncate">
                      {task.id}
                    </div>

                    {task.deps.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {task.deps.map((dep) => (
                          <span
                            key={dep}
                            className="px-1.5 py-0.5 rounded bg-surface border border-border text-[10px] font-mono text-muted-foreground"
                          >
                            dep:{dep.slice(0, 8)}
                          </span>
                        ))}
                      </div>
                    )}

                    {task.assignee_handle && (
                      <div className="text-[10.5px] text-muted-foreground truncate">
                        Assignee:{' '}
                        <span className="font-mono text-foreground/85">{task.assignee_handle}</span>
                      </div>
                    )}

                    {isOpen && (
                      <div className="space-y-2 pt-1.5 border-t border-border/60">
                        <div>
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                            Spec
                          </span>
                          <pre className="mt-1 text-[11px] font-mono text-foreground/85 whitespace-pre-wrap break-words bg-surface/60 rounded-lg p-2 max-h-36 overflow-y-auto orca-scroll">
                            {task.spec || '—'}
                          </pre>
                        </div>
                        {task.result && (
                          <div>
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                              Result
                            </span>
                            <pre className="mt-1 text-[11px] font-mono text-foreground/85 whitespace-pre-wrap break-words bg-background/70 rounded-lg p-2 max-h-36 overflow-y-auto orca-scroll border border-border">
                              {task.result}
                            </pre>
                          </div>
                        )}
                      </div>
                    )}

                    {task.status === 'ready' && (
                      <Button
                        size="xs"
                        variant="primary"
                        className="w-full"
                        disabled={disabled}
                        onClick={() =>
                          onAction({
                            kind: 'dispatch',
                            taskId: task.id,
                            taskTitle: title,
                          })
                        }
                        icon={<Play className="w-3 h-3" />}
                      >
                        Dispatch
                      </Button>
                    )}

                    {task.status === 'dispatched' && (
                      <Button
                        size="xs"
                        variant="outline"
                        className="w-full"
                        disabled={disabled}
                        onClick={() =>
                          onAction({
                            kind: 'message',
                            to: task.assignee_handle || task.dispatch_id || undefined,
                          })
                        }
                        icon={<MessageSquare className="w-3 h-3" />}
                      >
                        Intervene
                      </Button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
