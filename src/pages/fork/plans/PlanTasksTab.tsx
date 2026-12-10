import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  Copy,
  Edit3,
  Link2,
  OctagonAlert,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, EmptyState, cn } from '@/components/ui';
import { MarkdownView } from '@/components/MarkdownView';
import {
  DEFAULT_TASK_FILTERS,
  FORK_TASK_STATUSES,
  type ForkPlanGroupBy,
  type ForkPlanSort,
  type ForkPlanTask,
  type ForkPlanTaskFilters,
  type ForkTaskStatus,
} from './types';
import {
  PRIORITY_OPTIONS,
  TASK_STATUS_BADGE,
  TASK_STATUS_DOT,
  TASK_STATUS_LABELS,
  countActiveTaskFilters,
  filterTasks,
  formatUpdatedAt,
  groupTasks,
  priorityBadgeVariant,
  sortTasks,
} from './utils';

export interface PlanTasksTabProps {
  tasks: readonly ForkPlanTask[];
  filters: ForkPlanTaskFilters;
  onFiltersChange: (patch: Partial<ForkPlanTaskFilters>) => void;
  readOnly: boolean;
  busy: boolean;
  /** Resolves true when the task was added; the typed title is kept otherwise. */
  onQuickAddTask: (title: string) => Promise<boolean>;
  onChangeStatus: (task: ForkPlanTask, status: ForkTaskStatus) => Promise<unknown>;
  onEditTask: (task: ForkPlanTask) => void;
  onRunTask: (task: ForkPlanTask) => void;
  onDeleteTask: (task: ForkPlanTask) => Promise<void>;
}

function statusIcon(status: ForkTaskStatus) {
  if (status === 'done') return <CheckCircle2 className="w-4 h-4 text-success shrink-0" />;
  if (status === 'in-progress') return <Clock className="w-4 h-4 text-warning shrink-0" />;
  if (status === 'blocked') return <OctagonAlert className="w-4 h-4 text-destructive shrink-0" />;
  return <Circle className="w-4 h-4 text-muted-foreground shrink-0" />;
}

export function PlanTasksTab({
  tasks,
  filters,
  onFiltersChange,
  readOnly,
  busy,
  onQuickAddTask,
  onChangeStatus,
  onEditTask,
  onRunTask,
  onDeleteTask,
}: PlanTasksTabProps) {
  const [quickTitle, setQuickTitle] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const phases = useMemo(
    () => [...new Set(tasks.map((t) => t.phase).filter((p): p is string => Boolean(p)))],
    [tasks],
  );
  const labels = useMemo(
    () => [...new Set(tasks.flatMap((t) => t.labels))].sort(),
    [tasks],
  );
  const taskById = useMemo(
    () => new Map(tasks.map((t) => [t.id, t])),
    [tasks],
  );

  const activeFilterCount = countActiveTaskFilters(filters);

  const grouped = useMemo(() => {
    const filtered = filterTasks(tasks, filters);
    const sorted = sortTasks(filtered, filters.sort);
    return groupTasks(sorted, filters.groupBy);
  }, [tasks, filters]);

  const totalShown = grouped.reduce((sum, g) => sum + g.tasks.length, 0);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopyId = async (id: string) => {
    const ok = await nativeBridge.copyText(id);
    if (ok) {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    }
  };

  const handleQuickAdd = async () => {
    const trimmed = quickTitle.trim();
    if (!trimmed || readOnly || busy) return;
    if (await onQuickAddTask(trimmed)) {
      // Keep whatever was typed meanwhile; clear only the title that was added.
      setQuickTitle((current) => (current.trim() === trimmed ? '' : current));
    }
  };

  const selectClass =
    'h-8 rounded-lg border border-border bg-surface px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40';

  return (
    <div className="space-y-3 pb-6">
      {/* Filter, Sort & Group Toolbar */}
      <div className="orca-card rounded-xl p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={filters.search}
              onChange={(e) => onFiltersChange({ search: e.target.value })}
              placeholder="Search tasks, IDs, labels…"
              className="w-full h-8 pl-8 pr-7 rounded-lg border border-border bg-surface text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            />
            {filters.search && (
              <button
                type="button"
                onClick={() => onFiltersChange({ search: '' })}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover-text-fg cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            aria-label="Filter by status"
            value={filters.status}
            onChange={(e) =>
              onFiltersChange({ status: e.target.value as ForkPlanTaskFilters['status'] })
            }
            className={selectClass}
          >
            <option value="all">Status: All</option>
            {FORK_TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {TASK_STATUS_LABELS[s]}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by phase"
            value={filters.phase}
            onChange={(e) => onFiltersChange({ phase: e.target.value })}
            className={selectClass}
          >
            <option value="">Phase: All</option>
            {phases.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by priority"
            value={filters.priority}
            onChange={(e) => onFiltersChange({ priority: e.target.value })}
            className={selectClass}
          >
            <option value="any">Priority: Any</option>
            {PRIORITY_OPTIONS.map((p) => (
              <option key={p} value={p}>
                P{p}
              </option>
            ))}
            <option value="none">No priority</option>
          </select>

          <select
            aria-label="Filter by label"
            value={filters.label}
            onChange={(e) => onFiltersChange({ label: e.target.value })}
            className={selectClass}
          >
            <option value="">Label: All</option>
            {labels.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <span>Sort</span>
              <select
                value={filters.sort}
                onChange={(e) => onFiltersChange({ sort: e.target.value as ForkPlanSort })}
                className={selectClass}
              >
                <option value="manual">Manual</option>
                <option value="priority">Priority</option>
                <option value="updated">Updated</option>
                <option value="title">Title</option>
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <span>Group</span>
              <select
                value={filters.groupBy}
                onChange={(e) => onFiltersChange({ groupBy: e.target.value as ForkPlanGroupBy })}
                className={selectClass}
              >
                <option value="status">Status</option>
                <option value="phase">Phase</option>
                <option value="priority">Priority</option>
                <option value="none">None</option>
              </select>
            </label>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] text-muted-foreground orca-tabular">
              Showing {totalShown} of {tasks.length}
            </span>
            {activeFilterCount > 0 && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  onFiltersChange({
                    search: DEFAULT_TASK_FILTERS.search,
                    status: DEFAULT_TASK_FILTERS.status,
                    phase: DEFAULT_TASK_FILTERS.phase,
                    priority: DEFAULT_TASK_FILTERS.priority,
                    label: DEFAULT_TASK_FILTERS.label,
                  })
                }
              >
                Clear ({activeFilterCount})
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Quick Inline Add Task */}
      {!readOnly && (
        <div className="flex items-center gap-2 orca-card rounded-xl p-2">
          <input
            value={quickTitle}
            onChange={(e) => setQuickTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleQuickAdd();
            }}
            placeholder="Quick-add a task title and press Enter…"
            className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground px-2.5 focus:outline-none"
          />
          <Button
            size="sm"
            variant="primary"
            disabled={busy || !quickTitle.trim()}
            onClick={() => void handleQuickAdd()}
            icon={<Plus className="w-3.5 h-3.5" />}
          >
            Add
          </Button>
        </div>
      )}

      {/* Task Groups */}
      {totalShown === 0 ? (
        <EmptyState
          compact
          title={tasks.length === 0 ? 'No tasks in this plan' : 'No tasks match your filters'}
          description={
            tasks.length === 0
              ? 'Add tasks above or via "+ Add Task" to start tracking work items.'
              : 'Try adjusting or clearing active filters.'
          }
        />
      ) : (
        <div className="space-y-4">
          {grouped.map((group) => (
            <div key={group.key} className="space-y-2">
              {group.label && (
                <div className="flex items-center gap-2 px-1">
                  {filters.groupBy === 'status' &&
                    (FORK_TASK_STATUSES as readonly string[]).includes(group.key) && (
                      <span
                        className={cn(
                          'w-2 h-2 rounded-full',
                          TASK_STATUS_DOT[group.key as ForkTaskStatus],
                        )}
                      />
                    )}
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {group.label}
                  </h4>
                  <span className="text-[11px] text-muted-foreground orca-tabular">
                    ({group.tasks.length})
                  </span>
                </div>
              )}

              <div className="space-y-1.5">
                {group.tasks.map((task) => {
                  const expanded = Boolean(expandedIds[task.id]);
                  const confirmingDelete = confirmDeleteId === task.id;
                  return (
                    <div
                      key={task.id}
                      className={cn(
                        'orca-card rounded-xl overflow-hidden transition-colors',
                        task.status === 'blocked' && 'border-destructive/35',
                      )}
                    >
                      {/* Row Header */}
                      <div className="flex items-center gap-2 px-3 py-2.5">
                        <button
                          type="button"
                          onClick={() => toggleExpand(task.id)}
                          aria-expanded={expanded}
                          aria-label={expanded ? 'Collapse task' : 'Expand task'}
                          className="p-1 rounded-md text-muted-foreground hover-surface hover-text-fg cursor-pointer shrink-0"
                        >
                          {expanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </button>

                        {statusIcon(task.status)}

                        <button
                          type="button"
                          onClick={() => toggleExpand(task.id)}
                          className="flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={cn(
                                'text-xs font-medium break-words',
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
                                className="font-mono"
                              >
                                P{task.priority}
                              </Badge>
                            )}
                            {task.phase && <Badge variant="outline">{task.phase}</Badge>}
                            {task.labels.map((lbl) => (
                              <Badge key={lbl} variant="neutral">
                                {lbl}
                              </Badge>
                            ))}
                            {task.dependsOn.length > 0 && (
                              <Badge variant="outline" className="orca-tabular">
                                <Link2 className="w-2.5 h-2.5" />
                                {task.dependsOn.length}
                              </Badge>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-1.5 shrink-0">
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
                            <div className="inline-flex items-center gap-1.5 h-7 pl-2 pr-1 rounded-md border border-border bg-surface">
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
                                  void onChangeStatus(task, e.target.value as ForkTaskStatus)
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
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => onRunTask(task)}
                              title="Run task"
                              icon={<Play className="w-3 h-3 text-ai-action" />}
                            >
                              Run
                            </Button>
                          )}
                        </div>
                      </div>

                      {/* Expanded Body */}
                      {expanded && (
                        <div className="px-4 pb-3.5 pt-2.5 border-t border-border/70 bg-surface/35 space-y-3">
                          {/* Description */}
                          {task.description ? (
                            <div className="text-xs">
                              <MarkdownView content={task.description} />
                            </div>
                          ) : (
                            <p className="text-xs text-muted-foreground italic">No description.</p>
                          )}

                          {/* Dependencies */}
                          {task.dependsOn.length > 0 && (
                            <div className="space-y-1">
                              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                                Depends On
                              </span>
                              <div className="flex flex-wrap gap-1.5">
                                {task.dependsOn.map((depId) => {
                                  const dep = taskById.get(depId);
                                  return (
                                    <button
                                      key={depId}
                                      type="button"
                                      onClick={() => dep && onEditTask(dep)}
                                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-border bg-card text-[11px] text-foreground hover-surface cursor-pointer"
                                    >
                                      {dep && (
                                        <span
                                          className={cn(
                                            'w-1.5 h-1.5 rounded-full',
                                            TASK_STATUS_DOT[dep.status],
                                          )}
                                        />
                                      )}
                                      <span>{dep ? dep.title : depId}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Result */}
                          {task.result && (
                            <div className="rounded-lg border border-border bg-card px-3 py-2 space-y-1">
                              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                                Result
                              </span>
                              <p className="text-xs text-foreground whitespace-pre-wrap break-words">
                                {task.result}
                              </p>
                            </div>
                          )}

                          {/* Evidence */}
                          {task.evidence.length > 0 && (
                            <div className="space-y-1">
                              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                                Evidence ({task.evidence.length})
                              </span>
                              <ul className="space-y-1">
                                {task.evidence.map((ev, idx) => (
                                  <li
                                    key={`${idx}-${ev.slice(0, 24)}`}
                                    className="text-xs text-muted-foreground font-mono bg-card border border-border rounded-md px-2.5 py-1.5 break-all"
                                  >
                                    {ev}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {/* Footer Actions */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60">
                            <div className="flex items-center gap-2 text-[10.5px] text-muted-foreground">
                              <span className="font-mono">{task.id}</span>
                              <span>· v{task.version}</span>
                              {task.updatedAt > 0 && (
                                <span className="orca-tabular">
                                  · {formatUpdatedAt(task.updatedAt)}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => void handleCopyId(task.id)}
                                icon={
                                  copiedId === task.id ? (
                                    <Check className="w-3 h-3 text-success" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )
                                }
                              >
                                {copiedId === task.id ? 'Copied' : 'Copy ID'}
                              </Button>

                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => onEditTask(task)}
                                icon={<Edit3 className="w-3 h-3" />}
                              >
                                {readOnly ? 'Inspect' : 'Edit'}
                              </Button>

                              {!readOnly && (
                                <Button
                                  size="xs"
                                  variant="secondary"
                                  onClick={() => onRunTask(task)}
                                  icon={<Play className="w-3 h-3 text-ai-action" />}
                                >
                                  Run
                                </Button>
                              )}

                              {!readOnly &&
                                (confirmingDelete ? (
                                  <div className="inline-flex items-center gap-1">
                                    <Button
                                      size="xs"
                                      variant="danger"
                                      disabled={busy}
                                      onClick={() => {
                                        setConfirmDeleteId(null);
                                        void onDeleteTask(task);
                                      }}
                                    >
                                      Confirm Delete
                                    </Button>
                                    <Button
                                      size="xs"
                                      variant="ghost"
                                      onClick={() => setConfirmDeleteId(null)}
                                    >
                                      Cancel
                                    </Button>
                                  </div>
                                ) : (
                                  <Button
                                    size="xs"
                                    variant="danger"
                                    disabled={busy}
                                    onClick={() => setConfirmDeleteId(task.id)}
                                    icon={<Trash2 className="w-3 h-3" />}
                                  >
                                    Delete
                                  </Button>
                                ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
