import type { BadgeVariant } from '@/components/ui';
import {
  FORK_TASK_STATUSES,
  type ForkPlanDetail,
  type ForkPlanGroupBy,
  type ForkPlanRun,
  type ForkPlanSort,
  type ForkPlanStatus,
  type ForkPlanSummary,
  type ForkPlanTask,
  type ForkPlanTaskFilters,
  type ForkSubAgentSpec,
  type ForkTaskStatus,
} from './types';

/* -------------------------------------------------------------------------- */
/* Status Labels, Colors & Metadata                                           */
/* -------------------------------------------------------------------------- */

export const PLAN_STATUS_LABELS: Record<ForkPlanStatus, string> = {
  draft: 'Draft',
  approved: 'Approved',
  done: 'Done',
  abandoned: 'Abandoned',
};

export const PLAN_STATUS_BADGE: Record<ForkPlanStatus, BadgeVariant> = {
  draft: 'neutral',
  approved: 'ai',
  done: 'success',
  abandoned: 'danger',
};

export const PLAN_STATUS_DOT: Record<ForkPlanStatus, string> = {
  draft: 'bg-muted-foreground/60',
  approved: 'bg-ai-action',
  done: 'bg-success',
  abandoned: 'bg-destructive',
};

export const TASK_STATUS_LABELS: Record<ForkTaskStatus, string> = {
  open: 'Open',
  'in-progress': 'In Progress',
  blocked: 'Blocked',
  done: 'Done',
};

export const TASK_COLUMN_LABELS: Record<ForkTaskStatus, string> = {
  open: 'Open / Todo',
  'in-progress': 'In Progress',
  blocked: 'Blocked',
  done: 'Done',
};

export const TASK_STATUS_BADGE: Record<ForkTaskStatus, BadgeVariant> = {
  open: 'neutral',
  'in-progress': 'warning',
  blocked: 'danger',
  done: 'success',
};

export const TASK_STATUS_DOT: Record<ForkTaskStatus, string> = {
  open: 'bg-muted-foreground/60',
  'in-progress': 'bg-warning',
  blocked: 'bg-destructive',
  done: 'bg-success',
};

export const NEXT_TASK_STATUS: Record<ForkTaskStatus, ForkTaskStatus> = {
  open: 'in-progress',
  'in-progress': 'done',
  done: 'open',
  blocked: 'in-progress',
};

export const PRIORITY_OPTIONS = ['0', '1', '2', '3'] as const;

export function priorityBadgeVariant(priority: number | null | undefined): BadgeVariant {
  if (priority === 0) return 'danger';
  if (priority === 1) return 'warning';
  if (priority === 2) return 'unread';
  return 'neutral';
}

export function planTaskTotal(plan: Pick<ForkPlanSummary, 'counts'>): number {
  return (
    plan.counts.open +
    plan.counts['in-progress'] +
    plan.counts.blocked +
    plan.counts.done
  );
}

const DATE_TIME_FMT = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function formatUpdatedAt(ts: number | undefined | null): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return '—';
  try {
    return DATE_TIME_FMT.format(new Date(ts));
  } catch {
    return '—';
  }
}

/** "42s", "12m", "1h 05m" between a run's start and end; null when the times make no sense. */
export function formatRunDuration(startedAt: number, endedAt: number): string | null {
  const ms = endedAt - startedAt;
  if (!Number.isFinite(ms) || ms < 0 || startedAt <= 0) return null;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

/* -------------------------------------------------------------------------- */
/* Model Ceiling Enforcement (Binding: <= claude-sonnet-5-5, effort <= med)   */
/* -------------------------------------------------------------------------- */

export const AGENT_OPTIONS = [
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' },
  { id: 'gemini', label: 'Gemini' },
] as const;

export const CLAUDE_SAFE_MODELS = [
  'claude-sonnet-5-5',
  'claude-sonnet-4-5',
  'claude-haiku-4-5',
] as const;

const DISALLOWED_MODEL_RE = /opus/i;

export function isModelWithinCeiling(model: string): boolean {
  const trimmed = model.trim();
  if (!trimmed) return true;
  return !DISALLOWED_MODEL_RE.test(trimmed);
}

export function sanitizeModelForCeiling(model: string): string {
  const trimmed = model.trim();
  if (!trimmed) return '';
  if (DISALLOWED_MODEL_RE.test(trimmed)) return 'claude-sonnet-5-5';
  return trimmed;
}

/* -------------------------------------------------------------------------- */
/* Filtering, Sorting, Grouping & DAG Layering                                */
/* -------------------------------------------------------------------------- */

export function countActiveTaskFilters(f: ForkPlanTaskFilters): number {
  return (
    (f.search.trim() ? 1 : 0) +
    (f.status !== 'all' ? 1 : 0) +
    (f.phase ? 1 : 0) +
    (f.priority !== 'any' ? 1 : 0) +
    (f.label ? 1 : 0)
  );
}

export function filterTasks(
  tasks: readonly ForkPlanTask[],
  filters: ForkPlanTaskFilters,
): ForkPlanTask[] {
  const needle = filters.search.trim().toLowerCase();
  return tasks.filter((task) => {
    if (filters.status !== 'all' && task.status !== filters.status) return false;
    if (filters.phase && (task.phase ?? '') !== filters.phase) return false;
    if (filters.priority !== 'any') {
      if (filters.priority === 'none') {
        if (typeof task.priority === 'number') return false;
      } else if (String(task.priority) !== filters.priority) {
        return false;
      }
    }
    if (filters.label && !task.labels.includes(filters.label)) return false;
    if (!needle) return true;
    return [task.title, task.description ?? '', task.id, task.phase ?? '', ...task.labels].some(
      (part) => part.toLowerCase().includes(needle),
    );
  });
}

export function sortTasks(tasks: readonly ForkPlanTask[], sort: ForkPlanSort): ForkPlanTask[] {
  const list = [...tasks];
  switch (sort) {
    case 'manual':
      return list;
    case 'priority':
      return list.sort(
        (a, b) =>
          (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER),
      );
    case 'updated':
      return list.sort((a, b) => b.updatedAt - a.updatedAt);
    case 'title':
      return list.sort((a, b) => a.title.localeCompare(b.title));
  }
}

export interface ForkPlanTaskGroup {
  key: string;
  label: string;
  tasks: ForkPlanTask[];
}

export function groupTasks(
  tasks: readonly ForkPlanTask[],
  groupBy: ForkPlanGroupBy,
): ForkPlanTaskGroup[] {
  if (groupBy === 'none') {
    return [{ key: 'all', label: '', tasks: [...tasks] }];
  }
  if (groupBy === 'status') {
    return FORK_TASK_STATUSES.map((status) => ({
      key: status,
      label: TASK_STATUS_LABELS[status],
      tasks: tasks.filter((t) => t.status === status),
    })).filter((g) => g.tasks.length > 0);
  }
  const map = new Map<string, ForkPlanTask[]>();
  const add = (key: string, task: ForkPlanTask) => {
    const existing = map.get(key);
    if (existing) existing.push(task);
    else map.set(key, [task]);
  };
  for (const task of tasks) {
    if (groupBy === 'phase') {
      add(task.phase ?? '', task);
    } else if (groupBy === 'priority') {
      add(typeof task.priority === 'number' ? `P${task.priority}` : '', task);
    }
  }
  const entries = [...map.entries()].map(([key, grouped]) => ({
    key: key || '__none__',
    label: key || (groupBy === 'phase' ? 'No phase' : 'No priority'),
    tasks: grouped,
  }));
  // Priority groups read P0, P1, P2… whatever order the tasks arrive in.
  if (groupBy === 'priority') {
    entries.sort((a, b) => Number(a.key.slice(1)) - Number(b.key.slice(1)));
  }
  return [
    ...entries.filter((e) => e.key !== '__none__'),
    ...entries.filter((e) => e.key === '__none__'),
  ];
}

export interface ForkPlanGraphLayout {
  layers: string[][];
  edges: Array<{ from: string; to: string }>;
}

/** Layers tasks by dependsOn; cycles are broken safely at back edges. */
export function layerTasks(tasks: readonly ForkPlanTask[]): ForkPlanGraphLayout {
  const ids = new Set(tasks.map((t) => t.id));
  const deps = new Map(
    tasks.map((t) => [t.id, t.dependsOn.filter((dep) => ids.has(dep) && dep !== t.id)]),
  );
  const depth = new Map<string, number>();
  const visiting = new Set<string>();

  const depthOf = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return -1;
    visiting.add(id);
    const parentDepths = (deps.get(id) ?? []).map(depthOf);
    const value = 1 + Math.max(-1, ...parentDepths);
    visiting.delete(id);
    depth.set(id, value);
    return value;
  };

  const layers: string[][] = [];
  for (const task of tasks) {
    const layer = depthOf(task.id);
    if (!layers[layer]) layers[layer] = [];
    layers[layer].push(task.id);
  }
  const edges = tasks.flatMap((task) =>
    (deps.get(task.id) ?? []).map((from) => ({ from, to: task.id })),
  );
  return { layers: layers.filter(Boolean), edges };
}

/* -------------------------------------------------------------------------- */
/* Focus (Now: Active & Blocked)                                              */
/* -------------------------------------------------------------------------- */

export interface ForkPlanFocusEntry {
  task: ForkPlanTask;
  blocker: string | null;
  owner: string | null;
  lastEvidence: string | null;
}

function ownerOf(runs: ForkPlanRun[]): string | null {
  if (runs.length === 0) return null;
  const sorted = [...runs].sort((a, b) => b.startedAt - a.startedAt);
  const run = sorted.find((r) => !r.outcome || r.outcome === 'running') ?? sorted[0];
  if (!run) return null;
  return run.model ? `${run.agent} · ${run.model}` : run.agent;
}

export function planFocusEntries(
  plan: ForkPlanDetail,
  runsByTask: Record<string, ForkPlanRun[]>,
): ForkPlanFocusEntry[] {
  return plan.workItems
    .filter((t) => t.status === 'in-progress' || t.status === 'blocked')
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'blocked' ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    })
    .map((task) => {
      const result = task.result?.trim() || null;
      return {
        task,
        blocker: task.status === 'blocked' ? result : null,
        owner: ownerOf(runsByTask[task.id] ?? []),
        lastEvidence:
          task.evidence.length > 0
            ? task.evidence[task.evidence.length - 1]
            : task.status === 'blocked'
              ? null
              : result,
      };
    });
}

/* -------------------------------------------------------------------------- */
/* Markdown Export & Prompt Template Interpolation                            */
/* -------------------------------------------------------------------------- */

function taskToMarkdown(task: ForkPlanTask, titleOf: Map<string, string>): string {
  const meta = [
    `status: ${task.status}`,
    task.phase ? `phase: ${task.phase}` : null,
    typeof task.priority === 'number' ? `priority: P${task.priority}` : null,
    task.labels.length ? `labels: ${task.labels.join(', ')}` : null,
    task.dependsOn.length
      ? `depends on: ${task.dependsOn.map((id) => titleOf.get(id) ?? id).join(', ')}`
      : null,
  ].filter((entry): entry is string => entry !== null);

  const lines = [`### ${task.title}`, '', `\`${task.id}\` · ${meta.join(' · ')}`];
  if (task.description?.trim()) {
    lines.push('', task.description.trim());
  }
  if (task.result?.trim()) {
    lines.push('', '**Result**', '', task.result.trim());
  }
  if (task.evidence.length > 0) {
    lines.push('', '**Evidence**', '', ...task.evidence.map((e) => `- ${e}`));
  }
  return lines.join('\n');
}

export function planToMarkdown(plan: ForkPlanDetail): string {
  const titleOf = new Map(plan.workItems.map((t) => [t.id, t.title]));
  const lines = [
    `# ${plan.title}`,
    '',
    `\`${plan.id}\` · status: ${plan.status}${plan.archived ? ' · archived' : ''} · ${plan.counts.done}/${plan.workItems.length} tasks done`,
  ];
  if (plan.keywords.length > 0) {
    lines.push('', `Keywords: ${plan.keywords.join(', ')}`);
  }
  if (plan.summary.trim()) {
    lines.push('', '## Summary', '', plan.summary.trim());
  }
  if (plan.description?.trim()) {
    lines.push('', '## Description', '', plan.description.trim());
  }
  lines.push('', '## Tasks');
  if (plan.workItems.length === 0) {
    lines.push('', '_No tasks._');
  } else {
    const phases = [...new Set(plan.workItems.map((t) => t.phase ?? ''))];
    for (const phase of phases) {
      if (phase) {
        lines.push('', `## Phase: ${phase}`);
      }
      for (const task of plan.workItems.filter((t) => (t.phase ?? '') === phase)) {
        lines.push('', taskToMarkdown(task, titleOf));
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

const TEMPLATE_VAR_RE =
  /\{\{\s*(plan\.title|plan\.summary|task\.title|task\.description|task\.id)\s*\}\}/g;

export type ForkPromptTemplateValues = Partial<
  Record<'plan.title' | 'plan.summary' | 'task.title' | 'task.description' | 'task.id', string>
>;

export function fillPromptTemplate(
  template: string,
  values: ForkPromptTemplateValues,
): string {
  return template.replace(
    TEMPLATE_VAR_RE,
    (_match, name: keyof ForkPromptTemplateValues) => values[name] ?? '',
  );
}

/** Task id to the repo workspace its work belongs in (named in the plan prompt). */
export type ForkTaskWorkspaces = Record<string, { repo: string; worktreeId: string; path: string }>;

export interface ForkPlanRunSpec {
  subAgents: ForkSubAgentSpec[];
  maxParallel: number;
  instructions?: string;
  taskWorkspaces?: ForkTaskWorkspaces;
}

const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

const AGENT_STORE_RULES = (planId: string): string =>
  [
    'Task state lives in the orca-util agent store and must always match reality:',
    `- Read the plan with: orca-util plan show ${planId}`,
    `- Change a task with: orca-util plan item update ${planId} <taskId> --expect-version <version> --status <open|in-progress|blocked|done> [--result <text>] [--evidence <proof>]`,
    '- On a version conflict, show the plan again and retry with the new version.',
  ].join('\n');

function planTaskBlock(task: ForkPlanTask, workspaces: ForkTaskWorkspaces = {}): string {
  const ws = workspaces[task.id];
  return [
    `- ${task.id} [${task.status}] ${task.title}`,
    ws ? `  repo: ${ws.repo}, workspace: ${ws.path} (--worktree id:${ws.worktreeId})` : null,
    task.dependsOn.length ? `  depends on: ${task.dependsOn.join(', ')}` : null,
    task.description ? `  ${task.description.replace(/\n/g, '\n  ')}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Prompt for running a whole plan: the agent becomes an orchestrator that delegates every
 * ready task to the allowed sub-agents through Orca orchestration until all tasks are done.
 */
export function buildDefaultPlanPrompt(plan: ForkPlanDetail, spec?: ForkPlanRunSpec): string {
  const subAgents = spec?.subAgents ?? [];
  const maxParallel = spec?.maxParallel ?? 2;
  const pending = plan.workItems.filter((t) => t.status !== 'done');
  const workers = subAgents.map((sub, index) => {
    const flags = [
      `--agent ${sub.agent}`,
      sub.model?.trim() ? `--model ${shellQuote(sub.model.trim())}` : null,
    ]
      .filter(Boolean)
      .join(' ');
    return `${index + 1}. ${sub.role.trim() || 'general'}: ${flags}`;
  });
  const hasWorkspaces = Object.keys(spec?.taskWorkspaces ?? {}).length > 0;
  const orchestration =
    subAgents.length > 0
      ? [
          'Delegate each ready task (all of its dependencies are done) to a sub-agent through Orca orchestration:',
          '  orca orchestration worker-start --spec <task prompt> --task-title <task title> <sub-agent flags>',
          ...(hasWorkspaces
            ? [
                "A task that lists a repo workspace belongs in that repo: start its worker there with the --worktree flag shown on the task (add it to worker-start) and tell the worker to change only that repo. Tasks without a repo run in your own workspace. Verify each worker's work in its workspace.",
              ]
            : []),
          'Follow workers with `orca orchestration worker-list`, `worker-show --dispatch <id>` and `worker-read --dispatch <id>`.',
          `Sub-agents you may start (pick by role):\n${workers.join('\n')}`,
          `Run at most ${maxParallel} workers at once.`,
          'Each task prompt must include the task id, its description, the plan id, the agent-store rules above and any skill files listed below, so the worker can follow them and report its own status.',
          'Mark a task in-progress when its worker starts. When a worker finishes, verify its work, then mark the task done or blocked with --result and --evidence.',
        ].join('\n')
      : 'No sub-agents are allowed: implement the ready tasks yourself, one after another, in dependency order, updating each task status as you go.';
  return [
    `You are the main agent coordinating plan ${plan.id} ("${plan.title}"). Implement EVERY task of the plan, not only the first one.`,
    plan.summary ? `Plan summary: ${plan.summary}` : null,
    plan.description ? `Plan description:\n${plan.description}` : null,
    `Tasks not done yet:\n${pending.map((t) => planTaskBlock(t, spec?.taskWorkspaces)).join('\n') || '(none)'}`,
    AGENT_STORE_RULES(plan.id),
    orchestration,
    'Stop only when every task is done or the remaining ones are blocked, then summarize the outcome.',
    spec?.instructions?.trim()
      ? `Additional instructions. Treat any skill files listed here as the best practices for this work: read each one before you start and follow it.\n${spec.instructions.trim()}`
      : null,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function buildDefaultTaskPrompt(
  plan: ForkPlanDetail,
  task: ForkPlanTask,
  extra?: string,
): string {
  const lines = [
    `Work on task ${task.id} ("${task.title}") of plan ${plan.id} ("${plan.title}").`,
    plan.summary ? `Plan summary: ${plan.summary}` : null,
    task.description ? `Task description:\n${task.description}` : null,
    task.dependsOn.length ? `Depends on: ${task.dependsOn.join(', ')}` : null,
    `Agent store commands:\n- orca-util plan show ${plan.id}\n- orca-util plan item update ${plan.id} ${task.id} --expect-version ${task.version} --status <in-progress|done|blocked> [--result <text>] [--evidence <proof>]`,
    extra?.trim() ? `Additional instructions:\n${extra.trim()}` : null,
  ].filter(Boolean);
  return lines.join('\n\n');
}

export function makeRunId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `run-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function makePresetId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const suffix = Date.now().toString(36).slice(-5);
  return `${slug || 'preset'}-${suffix}`;
}

/* -------------------------------------------------------------------------- */
/* Evidence, Labels & Diff-Based Updates                                      */
/* -------------------------------------------------------------------------- */

const EVIDENCE_EXIT = /\bexit(?:\s+code)?\s*[:=]?\s*-?\d+\b/i;

/**
 * Mirrors orca-util `structured_evidence`: the host closes a work item only with at least one
 * `<command> -> exit <n>` (any text naming an exit code) or `manual: <check>` entry, sent or stored.
 */
export function isStructuredEvidence(text: string): boolean {
  const t = text.trim();
  if (t.toLowerCase().startsWith('manual:')) return t.slice(7).trim().length > 0;
  return EVIDENCE_EXIT.test(t);
}

export function hasStructuredEvidence(entries: readonly string[]): boolean {
  return entries.some(isStructuredEvidence);
}

/** Labels the host contract accepts: trimmed, no commas, 1–40 chars, at most 20, no duplicates. */
export function cleanLabels(labels: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of labels) {
    const label = raw.trim().replace(/,/g, '').trim();
    if (label.length === 0 || label.length > 40 || out.includes(label)) continue;
    out.push(label);
    if (out.length === 20) break;
  }
  return out;
}

export interface TaskEditValues {
  title: string;
  description: string;
  phase: string;
  priority: number | null;
  labels: string[];
  status: ForkTaskStatus;
  dependsOn: string[];
  result: string;
  evidence: string[];
}

export interface TaskUpdateFields {
  title?: string;
  description?: string;
  phase?: string;
  priority?: number | null;
  labels?: string[];
  status?: ForkTaskStatus;
  dependsOn?: string[];
  result?: string;
  evidence?: string[];
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);
const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((v) => b.includes(v));

/**
 * Only the fields the user changed against the task they opened. The host appends `evidence`
 * (it never replaces the list), so only entries that are not stored yet are sent; an unchanged
 * `status` is left out so editing a done task never re-runs the host's completion gate, and a
 * retry after a version conflict never overwrites what an agent changed meanwhile.
 */
export function diffTaskUpdate(original: ForkPlanTask, values: TaskEditValues): TaskUpdateFields {
  const out: TaskUpdateFields = {};
  const title = values.title.trim();
  if (title && title !== original.title) out.title = title;
  if (values.description !== (original.description ?? '')) out.description = values.description;
  if (values.phase !== (original.phase ?? '')) out.phase = values.phase;
  const priorBefore = typeof original.priority === 'number' ? original.priority : null;
  if (values.priority !== priorBefore) out.priority = values.priority;
  const labels = cleanLabels(values.labels);
  if (!sameList(labels, original.labels)) out.labels = labels;
  if (values.status !== original.status) out.status = values.status;
  if (!sameSet(values.dependsOn, original.dependsOn)) out.dependsOn = values.dependsOn;
  if (values.result !== (original.result ?? '')) out.result = values.result;
  const added = values.evidence
    .map((e) => e.trim())
    .filter((e) => e.length > 0 && !original.evidence.includes(e));
  if (added.length > 0) out.evidence = [...new Set(added)].slice(0, 20);
  return out;
}

export interface PlanEditValues {
  title: string;
  summary: string;
  keywords: string;
  description: string;
  status: ForkPlanStatus;
}

export interface PlanUpdateFields {
  title?: string;
  summary?: string;
  keywords?: string;
  description?: string;
  status?: ForkPlanStatus;
}

/** Only the plan fields the user changed against the plan they opened (see `diffTaskUpdate`). */
export function diffPlanUpdate(original: ForkPlanDetail, values: PlanEditValues): PlanUpdateFields {
  const out: PlanUpdateFields = {};
  const title = values.title.trim();
  const summary = values.summary.trim();
  const keywords = values.keywords.trim();
  if (title && title !== original.title) out.title = title;
  if (summary && summary !== original.summary) out.summary = summary;
  const keywordList = keywords.split(',').map((k) => k.trim()).filter(Boolean);
  if (keywords && !sameList(keywordList, original.keywords)) out.keywords = keywords;
  if (values.description !== (original.description ?? '')) out.description = values.description;
  if (values.status !== original.status) out.status = values.status;
  return out;
}

/** True when `taskId` depending on `depId` closes a cycle (depId already reaches taskId). */
export function wouldCreateCycle(
  tasks: readonly ForkPlanTask[],
  taskId: string,
  depId: string,
): boolean {
  if (taskId === depId) return true;
  const deps = new Map(tasks.map((t) => [t.id, t.dependsOn]));
  const seen = new Set<string>();
  const stack = [depId];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (id === taskId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(deps.get(id) ?? []));
  }
  return false;
}

/** Open tasks whose dependencies are not all done yet, mapped to the unfinished dependency ids. */
export function blockedByDependencies(tasks: readonly ForkPlanTask[]): Map<string, string[]> {
  const status = new Map(tasks.map((t) => [t.id, t.status]));
  const out = new Map<string, string[]>();
  for (const task of tasks) {
    if (task.status === 'done') continue;
    const pending = task.dependsOn.filter((d) => status.has(d) && status.get(d) !== 'done');
    if (pending.length > 0) out.set(task.id, pending);
  }
  return out;
}

/**
 * The open task to run next: no unfinished dependency, no run of it still going, the lowest
 * priority number first (unprioritised last), then plan order.
 */
export function nextReadyTask(
  tasks: readonly ForkPlanTask[],
  runsByTask: Record<string, ForkPlanRun[]>,
): ForkPlanTask | null {
  const blocked = blockedByDependencies(tasks);
  const rank = (t: ForkPlanTask) =>
    typeof t.priority === 'number' ? t.priority : Number.POSITIVE_INFINITY;
  let best: ForkPlanTask | null = null;
  for (const task of tasks) {
    if (task.status !== 'open' || blocked.has(task.id)) continue;
    const running = (runsByTask[task.id] ?? []).some((r) => !r.outcome || r.outcome === 'running');
    if (running) continue;
    if (!best || rank(task) < rank(best)) best = task;
  }
  return best;
}
