import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Code2,
  Eye,
  FolderGit2,
  Play,
  RotateCcw,
  Sliders,
  Sparkles,
} from 'lucide-react';
import type { RepoSummary } from '@/rpc';
import { Badge, Button, cn, type BadgeVariant } from '@/components/ui';
import { RUN_LIVE_LABEL, type RunLiveState } from './runLiveState';
import { usePlanRunLiveStates } from './usePlanRunLiveStates';
import { MarkdownView } from '@/components/MarkdownView';
import {
  FORK_TASK_STATUSES,
  type ForkAgentPreset,
  type ForkPlanDetail,
  type ForkPlanRun,
  type ForkPlanSidecar,
  type ForkPlanTask,
  type ForkTaskStatus,
} from './types';
import {
  TASK_STATUS_BADGE,
  TASK_STATUS_DOT,
  TASK_STATUS_LABELS,
  formatRunDuration,
  formatUpdatedAt,
  nextReadyTask,
  planFocusEntries,
  planTaskTotal,
} from './utils';

const UP_NEXT_LIMIT = 5;
const RUNS_COLLAPSED = 3;
const RUNS_EXPANDED = 10;

export interface PlanOverviewTabProps {
  plan: ForkPlanDetail;
  sidecar: ForkPlanSidecar;
  presets: ForkAgentPreset[];
  repos: RepoSummary[];
  readOnly: boolean;
  busy: boolean;
  onFilterByStatus: (status: ForkTaskStatus) => void;
  onOpenTask: (task: ForkPlanTask) => void;
  onSetPlanRepos: (repoIds: string[]) => Promise<void>;
  onSetDefaultPreset: (presetId: string | null) => Promise<void>;
  onRerun: (run: ForkPlanRun) => void;
  onEndRun: (run: ForkPlanRun, outcome: 'done' | 'failed' | 'stopped') => Promise<void>;
  onRunTask: (task: ForkPlanTask) => void;
  /** Moves a task to done (asks for evidence when it has none). */
  onCloseTask: (task: ForkPlanTask) => void;
}

const LIVE_BADGE: Record<RunLiveState, BadgeVariant> = {
  starting: 'warning',
  working: 'warning',
  waiting: 'danger',
  idle: 'neutral',
  finished: 'success',
  failed: 'danger',
  stopped: 'neutral',
  untracked: 'warning',
};

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
      {children}
    </h3>
  );
}

function TaskLine({
  task,
  onClick,
}: {
  task: ForkPlanTask;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover-surface transition-colors cursor-pointer"
    >
      <span className={cn('w-2 h-2 rounded-full shrink-0', TASK_STATUS_DOT[task.status])} />
      <span
        className={cn(
          'text-xs font-medium flex-1 min-w-0 truncate',
          task.status === 'done' ? 'line-through text-muted-foreground' : 'text-foreground',
        )}
      >
        {task.title}
      </span>
      {typeof task.priority === 'number' && (
        <span className="text-[10px] font-mono text-muted-foreground shrink-0">P{task.priority}</span>
      )}
      {task.phase && (
        <span className="text-[10.5px] text-muted-foreground shrink-0 max-w-[120px] truncate">
          {task.phase}
        </span>
      )}
    </button>
  );
}

export function PlanOverviewTab({
  plan,
  sidecar,
  presets,
  repos,
  readOnly,
  busy,
  onFilterByStatus,
  onOpenTask,
  onSetPlanRepos,
  onSetDefaultPreset,
  onRerun,
  onEndRun,
  onRunTask,
  onCloseTask,
}: PlanOverviewTabProps) {
  const [showDone, setShowDone] = useState(false);
  const [showAllRuns, setShowAllRuns] = useState(false);
  const [showRawDesc, setShowRawDesc] = useState(false);

  const total = planTaskTotal(plan);
  const pct = total > 0 ? Math.round((plan.counts.done / total) * 100) : 0;

  const focusEntries = useMemo(
    () => planFocusEntries(plan, sidecar.runs),
    [plan, sidecar.runs],
  );
  const upNext = useMemo(
    () => plan.workItems.filter((t) => t.status === 'open'),
    [plan.workItems],
  );
  const doneTasks = useMemo(
    () => plan.workItems.filter((t) => t.status === 'done'),
    [plan.workItems],
  );

  const allRuns = useMemo(() => {
    const list: ForkPlanRun[] = [];
    for (const group of Object.values(sidecar.runs)) {
      list.push(...group);
    }
    return list.sort((a, b) => b.startedAt - a.startedAt);
  }, [sidecar.runs]);

  const shownRuns = allRuns.slice(0, showAllRuns ? RUNS_EXPANDED : RUNS_COLLAPSED);
  const liveStates = usePlanRunLiveStates(allRuns);
  const nextTask = useMemo(
    () => nextReadyTask(plan.workItems, sidecar.runs),
    [plan.workItems, sidecar.runs],
  );
  const taskById = useMemo(
    () => new Map(plan.workItems.map((t) => [t.id, t])),
    [plan.workItems],
  );

  const toggleRepo = (repoId: string) => {
    if (readOnly || busy) return;
    const current = sidecar.repoIds;
    const next = current.includes(repoId)
      ? current.filter((id) => id !== repoId)
      : [...current, repoId];
    void onSetPlanRepos(next);
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Progress & Clickable Status Chips */}
      <section className="orca-card rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-semibold text-foreground orca-tabular">
              {plan.counts.done}/{total} done
            </span>
            <span className="text-muted-foreground orca-tabular">· {pct}%</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {FORK_TASK_STATUSES.map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => onFilterByStatus(status)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-border bg-surface/60 text-[11px] font-medium text-muted-foreground hover-surface hover-text-fg transition-colors cursor-pointer orca-tabular"
              >
                <span className={cn('w-2 h-2 rounded-full', TASK_STATUS_DOT[status])} />
                <span>{TASK_STATUS_LABELS[status]}</span>
                <span className="text-foreground font-semibold">{plan.counts[status]}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="h-2 rounded-full bg-muted overflow-hidden">
          <div
            className="h-full bg-success transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>
      </section>

      {/* Next ready task: open, dependencies done, not already running */}
      {!readOnly && nextTask && (
        <section className="orca-card rounded-xl p-3.5 flex flex-wrap items-center gap-2.5">
          <div className="min-w-0 flex-1 space-y-0.5">
            <SectionLabel>Next ready task</SectionLabel>
            <button
              type="button"
              onClick={() => onOpenTask(nextTask)}
              className="block max-w-full text-left text-xs font-semibold text-foreground hover:underline truncate cursor-pointer"
            >
              {typeof nextTask.priority === 'number' && (
                <span className="font-mono text-muted-foreground mr-1.5">P{nextTask.priority}</span>
              )}
              {nextTask.title}
            </button>
          </div>
          <Button
            size="xs"
            variant="primary"
            disabled={busy}
            onClick={() => onRunTask(nextTask)}
            icon={<Play className="w-3 h-3" />}
          >
            Run it
          </Button>
        </section>
      )}

      {/* Now / Active & Blocked Focus */}
      {focusEntries.length > 0 && (
        <section className="space-y-2">
          <SectionLabel>Now · Active &amp; Blocked ({focusEntries.length})</SectionLabel>
          <div className="space-y-2">
            {focusEntries.map(({ task, blocker, owner, lastEvidence }) => (
              <article
                key={task.id}
                className={cn(
                  'orca-card rounded-xl p-3.5 space-y-1.5',
                  task.status === 'blocked' && 'border-destructive/45',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenTask(task)}
                    className="flex items-center gap-2 min-w-0 text-left flex-1 cursor-pointer group"
                  >
                    <span className={cn('w-2 h-2 rounded-full shrink-0', TASK_STATUS_DOT[task.status])} />
                    <span className="text-xs font-semibold text-foreground group-hover:underline break-words">
                      {task.title}
                    </span>
                  </button>
                  <Badge variant={TASK_STATUS_BADGE[task.status]}>
                    {TASK_STATUS_LABELS[task.status]}
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground pl-4">
                  {owner && <span className="text-ai-action font-medium">{owner}</span>}
                  {task.phase && <span>{task.phase}</span>}
                  <span className="orca-tabular">{formatUpdatedAt(task.updatedAt)}</span>
                </div>
                {task.status === 'blocked' && blocker && (
                  <p className="text-xs text-destructive pl-4 whitespace-pre-wrap break-words">
                    {blocker}
                  </p>
                )}
                {lastEvidence && (
                  <p className="text-xs text-muted-foreground pl-4 line-clamp-3 whitespace-pre-wrap break-words">
                    {lastEvidence}
                  </p>
                )}
              </article>
            ))}
          </div>
        </section>
      )}

      {/* Up Next (first 5 open tasks) */}
      {upNext.length > 0 && (
        <section className="orca-card rounded-xl p-3.5 space-y-1.5">
          <div className="flex items-center justify-between px-1">
            <SectionLabel>Up Next · {upNext.length}</SectionLabel>
            {upNext.length > UP_NEXT_LIMIT && (
              <Button size="xs" variant="ghost" onClick={() => onFilterByStatus('open')}>
                +{upNext.length - UP_NEXT_LIMIT} more
              </Button>
            )}
          </div>
          <div className="divide-y divide-border/50">
            {upNext.slice(0, UP_NEXT_LIMIT).map((task) => (
              <TaskLine key={task.id} task={task} onClick={() => onOpenTask(task)} />
            ))}
          </div>
        </section>
      )}

      {/* Collapsible Done Section */}
      {doneTasks.length > 0 && (
        <section className="orca-card rounded-xl p-3.5 space-y-1.5">
          <button
            type="button"
            aria-expanded={showDone}
            onClick={() => setShowDone((v) => !v)}
            className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground hover-text-fg cursor-pointer px-1"
          >
            <ChevronRight
              className={cn('w-3.5 h-3.5 transition-transform', showDone && 'rotate-90')}
            />
            <span>Done · {doneTasks.length}</span>
          </button>
          {showDone && (
            <div className="divide-y divide-border/50 pt-1">
              {doneTasks.map((task) => (
                <TaskLine key={task.id} task={task} onClick={() => onOpenTask(task)} />
              ))}
            </div>
          )}
        </section>
      )}

      {/* Configuration Card: Linked Repos & Default Preset */}
      <section className="orca-card rounded-xl p-4 space-y-3.5">
        <div className="flex items-center gap-1.5">
          <Sliders className="w-3.5 h-3.5 text-muted-foreground" />
          <SectionLabel>Configuration</SectionLabel>
        </div>

        {/* Linked Repos */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-foreground flex items-center gap-1.5">
              <FolderGit2 className="w-3.5 h-3.5 text-muted-foreground" />
              Linked Repositories
            </span>
            {sidecar.repoIds.length > 0 && (
              <span className="text-[11px] text-muted-foreground orca-tabular">
                {sidecar.repoIds.length} linked
              </span>
            )}
          </div>
          {repos.length === 0 ? (
            <p className="text-xs text-muted-foreground">No repositories loaded in workspace.</p>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {repos.map((repo) => {
                  const selected = sidecar.repoIds.includes(repo.id);
                  const repoNameLower = (repo.name || '').toLowerCase();
                  const displayLower = (repo.displayName || '').toLowerCase();
                  const baseLower = (repo.path || '').split('/').pop()?.toLowerCase() ?? '';
                  const agentDefined = (plan.repos ?? []).some((r) => {
                    const key = r.trim().toLowerCase();
                    return (
                      key === repo.id.toLowerCase() ||
                      key === repoNameLower ||
                      key === displayLower ||
                      key === baseLower
                    );
                  });
                  const isPrimary =
                    sidecar.repoIds[0] === repo.id ||
                    (sidecar.repoIds.length === 0 &&
                      agentDefined &&
                      (plan.repos?.[0] ?? '').trim().toLowerCase() ===
                        (repoNameLower || displayLower || baseLower));
                  return (
                    <button
                      key={repo.id}
                      type="button"
                      disabled={readOnly || busy}
                      onClick={() => toggleRepo(repo.id)}
                      className={cn(
                        'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-colors',
                        selected
                          ? 'bg-ai-action/14 border-ai-action/35 text-foreground font-medium'
                          : agentDefined
                            ? 'bg-ai-action/8 border-ai-action/30 text-foreground'
                            : 'bg-surface/60 border-border text-muted-foreground hover-surface hover-text-fg',
                        (readOnly || busy) && 'opacity-60 cursor-not-allowed',
                      )}
                    >
                      <span>{repo.displayName || repo.name}</span>
                      {agentDefined && !selected && (
                        <span className="text-[9.5px] uppercase tracking-wider text-ai-action">
                          required
                        </span>
                      )}
                      {isPrimary && (
                        <span className="text-[9.5px] uppercase tracking-wider text-ai-action">
                          primary
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {(() => {
                const unmatched = (plan.repos ?? []).filter((r) => {
                  const key = r.trim().toLowerCase();
                  return !repos.some(
                    (repo) =>
                      repo.id.toLowerCase() === key ||
                      (repo.name || '').toLowerCase() === key ||
                      (repo.displayName || '').toLowerCase() === key ||
                      ((repo.path || '').split('/').pop()?.toLowerCase() ?? '') === key
                  );
                });
                if (unmatched.length === 0) return null;
                return (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[10.5px] text-warning-text">
                      Unmatched required projects:
                    </span>
                    {unmatched.map((name) => (
                      <Badge key={name} variant="warning">
                        {name}
                      </Badge>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}
        </div>

        {/* Default Preset */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60">
          <span className="text-xs font-medium text-foreground flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-ai-action" />
            Default Run Preset
          </span>
          <select
            disabled={readOnly || busy}
            value={sidecar.defaultPresetId ?? ''}
            onChange={(e) => void onSetDefaultPreset(e.target.value || null)}
            className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 disabled:opacity-55 min-w-[180px]"
          >
            <option value="">None (use Claude default)</option>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.kind} · {p.agent})
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* Summary & Keywords */}
      {(plan.summary || plan.keywords.length > 0) && (
        <section className="orca-card rounded-xl p-4 space-y-3">
          {plan.summary && (
            <div className="space-y-1">
              <SectionLabel>Summary</SectionLabel>
              <p className="text-xs leading-relaxed text-foreground whitespace-pre-wrap break-words">
                {plan.summary}
              </p>
            </div>
          )}
          {plan.keywords.length > 0 && (
            <div className="space-y-1.5">
              <SectionLabel>Keywords</SectionLabel>
              <div className="flex flex-wrap gap-1.5">
                {plan.keywords.map((kw) => (
                  <Badge key={kw} variant="neutral">
                    {kw}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Markdown Description with Preview / Raw Source toggle */}
      {plan.description && (
        <section className="orca-card rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <SectionLabel>Description</SectionLabel>
            <Button
              size="xs"
              variant="outline"
              onClick={() => setShowRawDesc((v) => !v)}
              icon={showRawDesc ? <Eye className="w-3 h-3" /> : <Code2 className="w-3 h-3" />}
            >
              {showRawDesc ? 'Preview' : 'Raw Source'}
            </Button>
          </div>
          {showRawDesc ? (
            <pre className="p-3 rounded-lg bg-surface border border-border text-xs font-mono text-foreground whitespace-pre-wrap break-words overflow-x-auto orca-scroll">
              {plan.description}
            </pre>
          ) : (
            <div className="text-sm">
              <MarkdownView content={plan.description} />
            </div>
          )}
        </section>
      )}

      {/* Recent Runs */}
      {allRuns.length > 0 && (
        <section className="orca-card rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <SectionLabel>Recent Runs · {allRuns.length}</SectionLabel>
            {allRuns.length > RUNS_COLLAPSED && (
              <Button size="xs" variant="ghost" onClick={() => setShowAllRuns((v) => !v)}>
                {showAllRuns ? 'Show fewer' : `Show up to ${Math.min(allRuns.length, RUNS_EXPANDED)}`}
              </Button>
            )}
          </div>
          <div className="space-y-2">
            {shownRuns.map((run) => {
              const taskTitle = run.taskId
                ? (plan.workItems.find((t) => t.id === run.taskId)?.title ?? run.taskId)
                : 'Whole plan';
              const presetName = run.presetId
                ? presets.find((p) => p.id === run.presetId)?.name
                : undefined;
              const outcomeVariant =
                run.outcome === 'done'
                  ? 'success'
                  : run.outcome === 'failed'
                    ? 'danger'
                    : run.outcome === 'running'
                      ? 'warning'
                      : 'neutral';
              const duration =
                run.endedAt !== undefined ? formatRunDuration(run.startedAt, run.endedAt) : null;
              const live = liveStates[run.runId];
              const runTask = run.taskId ? taskById.get(run.taskId) : undefined;
              const canClose = !readOnly && run.outcome === 'done' && runTask && runTask.status !== 'done';
              return (
                <div
                  key={run.runId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface/50 px-3 py-2"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <Play className="w-3 h-3 text-ai-action shrink-0" />
                      <span className="text-xs font-medium text-foreground truncate">
                        {taskTitle}
                      </span>
                      {live ? (
                        <Badge
                          variant={LIVE_BADGE[live]}
                          title={
                            live === 'untracked'
                              ? 'Started on another device or its tab is closed here'
                              : undefined
                          }
                        >
                          {RUN_LIVE_LABEL[live]}
                        </Badge>
                      ) : (
                        run.outcome && <Badge variant={outcomeVariant}>{run.outcome}</Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2.5 text-[10.5px] text-muted-foreground pl-5">
                      <span>
                        {run.agent}
                        {run.model ? ` · ${run.model}` : ''}
                      </span>
                      {presetName && <span>Preset: {presetName}</span>}
                      <span className="orca-tabular">{formatUpdatedAt(run.startedAt)}</span>
                      {duration && <span className="orca-tabular">took {duration}</span>}
                    </div>
                  </div>
                  {canClose && (
                    <Button
                      size="xs"
                      variant="primary"
                      disabled={busy}
                      onClick={() => onCloseTask(runTask)}
                      icon={<CheckCircle2 className="w-3 h-3" />}
                    >
                      Close task
                    </Button>
                  )}
                  {!readOnly && run.outcome === 'running' && (
                    <select
                      aria-label={`End the run of ${taskTitle}`}
                      value=""
                      disabled={busy}
                      onChange={(e) => {
                        const next = e.target.value;
                        if (next === 'done' || next === 'failed' || next === 'stopped') {
                          void onEndRun(run, next);
                        }
                      }}
                      className="rounded-md border border-border bg-surface px-1.5 py-1 text-[10.5px] text-foreground cursor-pointer disabled:opacity-45 pointer-coarse:min-h-11"
                    >
                      <option value="">End run…</option>
                      <option value="done">Mark done</option>
                      <option value="failed">Mark failed</option>
                      <option value="stopped">Mark stopped</option>
                    </select>
                  )}
                  {!readOnly && (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => onRerun(run)}
                      icon={<RotateCcw className="w-3 h-3" />}
                    >
                      Re-run
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
