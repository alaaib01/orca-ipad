export const FORK_PLAN_STATUSES = ['draft', 'approved', 'done', 'abandoned'] as const;
export const FORK_TASK_STATUSES = ['open', 'in-progress', 'blocked', 'done'] as const;

export type ForkPlanStatus = (typeof FORK_PLAN_STATUSES)[number];
export type ForkTaskStatus = (typeof FORK_TASK_STATUSES)[number];

export interface ForkPlanTask {
  id: string;
  title: string;
  status: ForkTaskStatus;
  version: number;
  description?: string;
  phase?: string;
  priority?: number | null;
  labels: string[];
  result?: string;
  dependsOn: string[];
  evidence: string[];
  createdAt: number;
  updatedAt: number;
}

export interface ForkPlanSummary {
  id: string;
  title: string;
  status: ForkPlanStatus;
  summary: string;
  description: string | null;
  keywords: string[];
  repos?: string[];
  archived: boolean;
  version: number;
  updatedAt: number;
  counts: Record<ForkTaskStatus, number>;
}

export interface ForkPlanDetail extends ForkPlanSummary {
  workItems: ForkPlanTask[];
}

export interface ForkPlansProject {
  path: string;
  name: string;
}

export interface ForkSubAgentSpec {
  role: string;
  agent: string;
  model?: string;
}

export interface ForkAgentPreset {
  id: string;
  name: string;
  kind: 'task' | 'plan';
  agent: string;
  model?: string;
  promptTemplate?: string;
  subAgents?: ForkSubAgentSpec[];
  maxParallel?: number;
  updatedAt: number;
}

export interface ForkPlanRun {
  runId: string;
  taskId?: string;
  tabId?: string;
  paneKey?: string;
  worktreeId?: string;
  agent: string;
  model?: string;
  presetId?: string;
  startedAt: number;
  endedAt?: number;
  outcome?: 'running' | 'done' | 'failed' | 'stopped';
  note?: string;
  attempt?: number;
  completionReason?: string;
  blockedReason?: string;
  nextAction?: string;
  resolvedModel?: string;
  costEstimateUsd?: number;
}

export interface ForkPlanSidecar {
  defaultPresetId?: string;
  taskPresetIds: Record<string, string>;
  repoIds: string[];
  taskRepoIds: Record<string, string>;
  runs: Record<string, ForkPlanRun[]>;
}

export type ForkPlanDetailTab = 'overview' | 'board' | 'tasks';
export type ForkPlanSort = 'manual' | 'priority' | 'updated' | 'title';
export type ForkPlanGroupBy = 'status' | 'phase' | 'priority' | 'none';
export type ForkPlanStatusFilter = 'all' | ForkPlanStatus;

export interface ForkPlanTaskFilters {
  search: string;
  status: 'all' | ForkTaskStatus;
  phase: string;
  priority: string; // 'any' | 'none' | '0' | '1' | '2' | '3'
  label: string;
  sort: ForkPlanSort;
  groupBy: ForkPlanGroupBy;
}

export const DEFAULT_TASK_FILTERS: ForkPlanTaskFilters = {
  search: '',
  status: 'all',
  phase: '',
  priority: 'any',
  label: '',
  sort: 'manual',
  groupBy: 'status',
};

export interface ForkVersionConflict {
  message: string;
  retryLabel: string;
  retryAction?: (fresh: ForkPlanDetail) => Promise<void>;
}

export const FORK_PLAN_RUN_KEY = '__plan__';

/* -------------------------------------------------------------------------- */
/* Safe Normalization Helpers (never allow raw objects into React children)   */
/* -------------------------------------------------------------------------- */

export function safeStr(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

export function safeNum(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
    const dateMs = Date.parse(value);
    if (Number.isFinite(dateMs)) return dateMs;
  }
  return fallback;
}

function safeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => (typeof entry === 'string' ? entry.trim() : safeStr(entry).trim()))
    .filter(Boolean);
}

function asPlanStatus(value: unknown): ForkPlanStatus {
  const s = safeStr(value);
  if ((FORK_PLAN_STATUSES as readonly string[]).includes(s)) {
    return s as ForkPlanStatus;
  }
  return 'draft';
}

function asTaskStatus(value: unknown): ForkTaskStatus {
  const s = safeStr(value).trim().toLowerCase().replace(/_/g, '-');
  if ((FORK_TASK_STATUSES as readonly string[]).includes(s)) {
    return s as ForkTaskStatus;
  }
  if (s === 'inprogress' || s === 'active' || s === 'working' || s === 'running') {
    return 'in-progress';
  }
  if (s === 'completed' || s === 'complete' || s === 'closed' || s === 'resolved') {
    return 'done';
  }
  if (s === 'blocked' || s === 'stuck' || s === 'failed') {
    return 'blocked';
  }
  return 'open';
}

export function normalizeTask(raw: unknown): ForkPlanTask | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = safeStr(obj.id).trim();
  if (!id) return null;
  const priorityRaw = obj.priority;
  const priority =
    typeof priorityRaw === 'number' && Number.isFinite(priorityRaw)
      ? priorityRaw
      : typeof priorityRaw === 'string' && priorityRaw.trim() !== '' && Number.isFinite(Number(priorityRaw))
        ? Number(priorityRaw)
        : null;
  return {
    id,
    title: safeStr(obj.title, id),
    status: asTaskStatus(obj.status),
    version: Math.max(1, Math.floor(safeNum(obj.version, 1))),
    description: typeof obj.description === 'string' ? obj.description : undefined,
    phase: typeof obj.phase === 'string' && obj.phase.trim() ? obj.phase.trim() : undefined,
    priority,
    labels: safeStringArray(obj.labels),
    result: typeof obj.result === 'string' ? obj.result : undefined,
    dependsOn: safeStringArray(obj.dependsOn),
    evidence: safeStringArray(obj.evidence),
    createdAt: safeNum(obj.createdAt, 0),
    updatedAt: safeNum(obj.updatedAt, 0),
  };
}

function normalizeCounts(
  raw: unknown,
  workItems?: ForkPlanTask[],
  doneCountFallback?: unknown,
  taskCountFallback?: unknown,
): Record<ForkTaskStatus, number> {
  if (raw && typeof raw === 'object') {
    const c = raw as Record<string, unknown>;
    return {
      open: safeNum(c.open, 0),
      'in-progress': safeNum(c['in-progress'], 0),
      blocked: safeNum(c.blocked, 0),
      done: safeNum(c.done, 0),
    };
  }
  if (workItems) {
    const counts: Record<ForkTaskStatus, number> = {
      open: 0,
      'in-progress': 0,
      blocked: 0,
      done: 0,
    };
    for (const t of workItems) {
      counts[t.status] += 1;
    }
    return counts;
  }
  const done = safeNum(doneCountFallback, 0);
  const total = Math.max(done, safeNum(taskCountFallback, 0));
  return {
    open: Math.max(0, total - done),
    'in-progress': 0,
    blocked: 0,
    done,
  };
}

export function normalizePlanSummary(raw: unknown): ForkPlanSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = safeStr(obj.id).trim();
  if (!id) return null;
  const workItems = Array.isArray(obj.workItems)
    ? obj.workItems.map(normalizeTask).filter((t): t is ForkPlanTask => t !== null)
    : undefined;
  return {
    id,
    title: safeStr(obj.title, id),
    status: asPlanStatus(obj.status),
    summary: safeStr(obj.summary, ''),
    description: typeof obj.description === 'string' ? obj.description : null,
    keywords: safeStringArray(obj.keywords),
    repos: Array.isArray(obj.repos) ? safeStringArray(obj.repos) : undefined,
    archived: Boolean(obj.archived),
    version: Math.max(1, Math.floor(safeNum(obj.version, 1))),
    updatedAt: safeNum(obj.updatedAt, 0),
    counts: normalizeCounts(obj.counts, workItems, obj.doneCount, obj.taskCount),
  };
}

export function normalizePlanDetail(raw: unknown): ForkPlanDetail | null {
  if (!raw || typeof raw !== 'object') return null;
  const container = raw as Record<string, unknown>;
  const planRaw =
    container.plan && typeof container.plan === 'object' ? container.plan : container;
  const summary = normalizePlanSummary(planRaw);
  if (!summary) return null;
  const rawItems = Array.isArray((planRaw as Record<string, unknown>).workItems)
    ? ((planRaw as Record<string, unknown>).workItems as unknown[])
    : Array.isArray(container.workItems)
      ? (container.workItems as unknown[])
      : [];
  const workItems = rawItems
    .map(normalizeTask)
    .filter((t): t is ForkPlanTask => t !== null);
  const counts = normalizeCounts((planRaw as Record<string, unknown>).counts, workItems);
  return { ...summary, counts, workItems };
}

export function normalizePreset(raw: unknown): ForkAgentPreset | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = safeStr(obj.id).trim();
  const name = safeStr(obj.name).trim();
  if (!id || !name) return null;
  const kind = obj.kind === 'plan' ? 'plan' : 'task';
  const subAgents = Array.isArray(obj.subAgents)
    ? obj.subAgents
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .map((s) => ({
          role: safeStr(s.role, 'general'),
          agent: safeStr(s.agent, 'claude'),
          ...(typeof s.model === 'string' && s.model.trim() ? { model: s.model.trim() } : {}),
        }))
    : undefined;
  return {
    id,
    name,
    kind,
    agent: safeStr(obj.agent, 'claude') || 'claude',
    model: typeof obj.model === 'string' && obj.model.trim() ? obj.model.trim() : undefined,
    promptTemplate: typeof obj.promptTemplate === 'string' ? obj.promptTemplate : undefined,
    subAgents,
    maxParallel:
      typeof obj.maxParallel === 'number' && Number.isFinite(obj.maxParallel)
        ? obj.maxParallel
        : undefined,
    updatedAt: safeNum(obj.updatedAt, Date.now()),
  };
}

export function normalizeRun(raw: unknown): ForkPlanRun | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const runId = safeStr(obj.runId).trim();
  if (!runId) return null;
  const outcomeRaw = safeStr(obj.outcome);
  const outcome =
    outcomeRaw === 'running' ||
    outcomeRaw === 'done' ||
    outcomeRaw === 'failed' ||
    outcomeRaw === 'stopped'
      ? outcomeRaw
      : undefined;
  return {
    runId,
    taskId: typeof obj.taskId === 'string' && obj.taskId.trim() ? obj.taskId.trim() : undefined,
    tabId: typeof obj.tabId === 'string' ? obj.tabId : undefined,
    paneKey: typeof obj.paneKey === 'string' ? obj.paneKey : undefined,
    worktreeId: typeof obj.worktreeId === 'string' ? obj.worktreeId : undefined,
    agent: safeStr(obj.agent, 'claude') || 'claude',
    model: typeof obj.model === 'string' && obj.model.trim() ? obj.model.trim() : undefined,
    presetId: typeof obj.presetId === 'string' ? obj.presetId : undefined,
    startedAt: safeNum(obj.startedAt, 0),
    endedAt: typeof obj.endedAt === 'number' ? obj.endedAt : undefined,
    outcome,
    note: typeof obj.note === 'string' ? obj.note : undefined,
    attempt: typeof obj.attempt === 'number' ? obj.attempt : undefined,
    completionReason:
      typeof obj.completionReason === 'string' ? obj.completionReason : undefined,
    blockedReason: typeof obj.blockedReason === 'string' ? obj.blockedReason : undefined,
    nextAction: typeof obj.nextAction === 'string' ? obj.nextAction : undefined,
    resolvedModel: typeof obj.resolvedModel === 'string' ? obj.resolvedModel : undefined,
    costEstimateUsd:
      typeof obj.costEstimateUsd === 'number' ? obj.costEstimateUsd : undefined,
  };
}

export function normalizeSidecar(raw: unknown): ForkPlanSidecar {
  if (!raw || typeof raw !== 'object') {
    return { taskPresetIds: {}, repoIds: [], taskRepoIds: {}, runs: {} };
  }
  const obj = raw as Record<string, unknown>;
  const taskPresetIds: Record<string, string> = {};
  if (obj.taskPresetIds && typeof obj.taskPresetIds === 'object') {
    for (const [k, v] of Object.entries(obj.taskPresetIds as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) taskPresetIds[k] = v.trim();
    }
  }
  const taskRepoIds: Record<string, string> = {};
  if (obj.taskRepoIds && typeof obj.taskRepoIds === 'object') {
    for (const [k, v] of Object.entries(obj.taskRepoIds as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) taskRepoIds[k] = v.trim();
    }
  }
  const runs: Record<string, ForkPlanRun[]> = {};
  if (obj.runs && typeof obj.runs === 'object') {
    for (const [k, v] of Object.entries(obj.runs as Record<string, unknown>)) {
      if (Array.isArray(v)) {
        runs[k] = v.map(normalizeRun).filter((r): r is ForkPlanRun => r !== null);
      }
    }
  }
  return {
    defaultPresetId:
      typeof obj.defaultPresetId === 'string' && obj.defaultPresetId.trim()
        ? obj.defaultPresetId.trim()
        : undefined,
    taskPresetIds,
    repoIds: safeStringArray(obj.repoIds),
    taskRepoIds,
    runs,
  };
}

/* -------------------------------------------------------------------------- */
/* Cross-page Navigation (Reports -> Plans)                                   */
/* -------------------------------------------------------------------------- */

const OPEN_PLAN_STORAGE_KEY = 'orca.ipad.fork.openPlan.v1';

export interface PendingPlanOpen {
  planId: string;
  includeArchived?: boolean;
}

export function requestOpenPlan(planId: string, includeArchived?: boolean): void {
  try {
    sessionStorage.setItem(
      OPEN_PLAN_STORAGE_KEY,
      JSON.stringify({ planId, includeArchived: Boolean(includeArchived) }),
    );
  } catch {
    // ignore storage errors
  }
}

export function consumeRequestedPlan(): PendingPlanOpen | null {
  try {
    const raw = sessionStorage.getItem(OPEN_PLAN_STORAGE_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(OPEN_PLAN_STORAGE_KEY);
    const parsed = JSON.parse(raw) as Partial<PendingPlanOpen>;
    if (typeof parsed.planId === 'string' && parsed.planId.trim()) {
      return { planId: parsed.planId.trim(), includeArchived: Boolean(parsed.includeArchived) };
    }
  } catch {
    // ignore
  }
  return null;
}
