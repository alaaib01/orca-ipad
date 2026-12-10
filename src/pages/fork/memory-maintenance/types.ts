export type MaintenanceAgent = 'claude' | 'codex';
export type ScopeKind = 'project' | 'workspace';

export type TopSection = 'review' | 'memory' | 'sessions' | 'activity';
export type ReviewSubTab = 'overview' | 'consolidation' | 'audit';
export type MemorySubTab = 'browser' | 'tryTask';
export type SessionsSubTab = 'list' | 'handoff' | 'cleanup';
export type ActivitySubTab = 'history' | 'triggers';

export interface MaintenanceJumpTarget {
  section: TopSection;
  subTab: string;
}

export const LONG_SESSION_OCCUPANCY = 0.65;
export const LONG_SESSION_TURNS = 400;
export const HANDOFF_MAX_SESSIONS_MEASURED = 50;
export const MEMORY_MAX_SESSIONS = 6;

export const HANDOFF_FIELDS = [
  'objective',
  'progress',
  'decisions',
  'constraints',
  'openItems',
  'references',
] as const;

export type HandoffField = (typeof HANDOFF_FIELDS)[number];
export type HandoffSummary = Record<HandoffField, string[]>;

export const HANDOFF_FIELD_LABELS: Record<HandoffField, string> = {
  objective: 'Objective',
  progress: 'Progress',
  decisions: 'Decisions',
  constraints: 'Constraints',
  openItems: 'Open Items',
  references: 'References',
};

export type CleanupClass = 'active' | 'completed' | 'abandoned' | 'duplicate' | 'unknown';

export interface CleanupSession {
  sessionId: string;
  title: string;
  cwd: string | null;
  filePath: string;
  createdAt: string | null;
  updatedAt: string | null;
  messageCount: number;
  opening: string;
  workspace: 'git' | 'folder' | 'none';
}

export interface CleanupLiveFact {
  sessionId: string;
  state: 'live' | 'done';
  observedAt: number;
}

export type CleanupEvidence =
  | { kind: 'livePane' }
  | { kind: 'recentActivity'; ageMs: number }
  | { kind: 'turnDone'; ageMs: number }
  | { kind: 'idleFor'; ageMs: number }
  | { kind: 'duplicateOf'; sessionId: string }
  | { kind: 'noActivityTime' }
  | { kind: 'noDoneSignal' }
  | { kind: 'workspace'; workspace: 'git' | 'folder' | 'none' };

export interface CleanupTarget {
  sessionId: string;
  title: string;
  classification: CleanupClass;
  eligible: boolean;
  evidence: CleanupEvidence[];
}

export interface CleanupArchivedEntry {
  sessionId: string;
  title: string;
  archivedAt: number;
}

export interface CleanupPreview {
  deletion?: 'trash' | 'permanent';
  hash: string;
  targets: CleanupTarget[];
  archived: CleanupArchivedEntry[];
}

export interface CleanupDeleteSessionOutcome {
  sessionId: string;
  title: string;
  outcome: 'deleted' | 'refused' | 'failed';
  reason?: string;
  reportId?: string;
}

export interface CleanupDeleteResult {
  status: 'applied';
  deleted: number;
  summarized: number;
  refused: number;
  failed: number;
  sessions: CleanupDeleteSessionOutcome[];
}

export interface OccupancyMeasurement {
  method: 'claudeContext' | 'codexJournal';
  share: number;
  usedTokens: number;
  windowTokens: number;
  window: 'reported' | 'assumed';
}

export type MemoryAction = 'add' | 'merge' | 'correct' | 'archive';
export type MemoryType = 'decision' | 'fact' | 'pitfall' | 'preference' | 'procedure';

export interface MemoryDiffEntry {
  target: string | null;
  field: 'title' | 'summary' | 'keywords' | 'body' | 'archived';
  before: string | null;
  after: string | null;
}

export interface MemoryProposal {
  id: string;
  action: MemoryAction;
  type?: MemoryType;
  appliesTo?: 'project';
  origin: 'transcript' | 'providerFile';
  targets: Array<{ id: string; version: number; title: string }>;
  content: { title: string; summary: string; keywords: string[]; body: string } | null;
  reason: string;
  sources: Array<{ kind: 'session' | 'record' | 'file'; id: string }>;
  refs: Array<{ path: string; symbol?: string }>;
  diff: MemoryDiffEntry[];
}

export interface MemoryPreview {
  runId: string;
  hash: string;
  scopePaths?: string[];
  proposals: MemoryProposal[];
  rejected: Array<{ index: number; reason: string }>;
  recordsRead: number;
}

export interface AuditFinding {
  kind: 'contradiction' | 'obsoletePath' | 'unverifiableClaim';
  file: string;
  line: number;
  detail: string;
  otherFile?: string;
  otherLine?: number;
}

export interface MemoryAudit {
  runId: string;
  findings: AuditFinding[];
  filesRead: number;
  memoryFilesRead: number;
  importCoverage?: 'incomplete';
  imports: MemoryPreview;
}

export interface MemoryApplyOutcome {
  appliedIds: string[];
  conflictIds: string[];
  failed: Array<{ id: string; reason: string; existingId?: string }>;
  preview: MemoryPreview;
}

export interface BrowseRecord {
  id: string;
  title: string;
  summary: string;
  keywords: string[];
  body: string;
  createdAt: number | null;
  updatedAt: number | null;
  kind?: 'memory' | 'decision';
  type?: string;
  appliesTo?: 'any' | 'repo' | 'branch';
  branch?: string;
  expiresAt?: string;
  appliesHere?: boolean;
  evidenceCount?: number;
  owner?: string;
}

export interface BrowseFile {
  path: string;
  text: string;
  type: string | null;
  updatedAt: number;
}

export interface TryTaskItem {
  id: string;
  title: string;
  score: number | null;
  reasons: string[];
  delivered: boolean;
  authority?: { ownership: string; owner?: string; readOnly: boolean };
}

export interface TryTaskPart {
  context: string;
  tokens: number;
  outcome: string;
  items: TryTaskItem[];
  omitted: Record<string, number>;
}

export type TryTaskResult =
  | { status: 'ready'; prompt: TryTaskPart; file?: TryTaskPart }
  | { status: 'unsupported' }
  | { status: 'failed'; message: string };

export interface BrowseMemoryResult {
  status: 'ready' | 'refused';
  refusalReason?: string;
  records: BrowseRecord[] | null;
  recordsError?: string;
  recordsTruncated: boolean;
  searchApplied?: boolean;
  coverage: Array<{
    folder: string;
    kind: 'memory' | 'decision';
    error?: string;
    truncated: boolean;
  }>;
  tryTask?: TryTaskResult;
  files: BrowseFile[] | null;
  filesSkipped: number;
}

export interface MaintenanceRun {
  runId: string;
  action: 'contextHandoff' | 'sessionCleanup' | 'memoryConsolidation' | 'rulesAudit';
  purpose?: 'validation';
  reviewAvailable?: boolean;
  disposition?: 'preview' | 'mixed' | 'denied';
  trigger: 'manual' | 'schedule' | 'completion';
  status: 'running' | 'completed' | 'failed' | 'interrupted';
  startedAt: number;
  endedAt: number | null;
  scope: { hostId: string; paths: string[] };
  requested: { agent: MaintenanceAgent; model: string | null };
  actual: { agent: MaintenanceAgent; model: string | null } | null;
  counts: { targets: number; changed: number; skipped: number };
  skips: Array<{ target: string; reason: string }>;
  errors: string[];
  cleanup?: { deleted: number; summarized: number; refused: number; failed: number };
  tokens: { input: number; output: number } | null;
}

export interface RunStats {
  total: number;
  byStatus: { running: number; completed: number; failed: number; interrupted: number };
  occupancy: {
    comparable: number;
    unknown: number;
    meanBefore: number | null;
    meanAfter: number | null;
  };
  tokens: { input: number; output: number; runs: number } | null;
  longSessions: number;
  memoryUse: { delivered: number; used: number } | null;
}

export const SCHEDULED_TRIGGERS = ['cleanup', 'consolidation', 'validation', 'audit'] as const;
export type ScheduledTrigger = (typeof SCHEDULED_TRIGGERS)[number];

export interface TriggerSettings {
  enabled: boolean;
  agent: MaintenanceAgent;
  model: string | null;
  scopePaths: string[];
  occupancyThreshold: number;
  triggers: {
    contextOccupancy: boolean;
    taskCompletion: boolean;
    cleanup: boolean;
    consolidation: boolean;
    validation: boolean;
    audit: boolean;
  };
  intervalDays: {
    cleanup: number;
    consolidation: number;
    validation: number;
    audit: number;
  };
  autoApply: {
    sessionCleanup: boolean;
    memoryConsolidation: boolean;
  };
}

export interface TriggerView {
  settings: TriggerSettings;
  pageEnabled: boolean;
  nextDueAt: number | null;
}

export interface AttentionItem {
  id: string;
  tone: 'danger' | 'warning' | 'info';
  title: string;
  description: string;
  actionLabel: string;
  jump: MaintenanceJumpTarget;
  badge?: string | number;
}

export function defaultTriggerSettings(): TriggerSettings {
  return {
    enabled: false,
    agent: 'claude',
    model: null,
    scopePaths: [],
    occupancyThreshold: LONG_SESSION_OCCUPANCY,
    triggers: {
      contextOccupancy: false,
      taskCompletion: false,
      cleanup: false,
      consolidation: false,
      validation: false,
      audit: false,
    },
    intervalDays: { cleanup: 7, consolidation: 7, validation: 14, audit: 30 },
    autoApply: { sessionCleanup: false, memoryConsolidation: false },
  };
}

/* -------------------------------------------------------------------------- */
/* Model Ceiling Enforcement (claude-sonnet-5-5 or weaker)                    */
/* -------------------------------------------------------------------------- */

export function isModelWithinCeiling(agent: MaintenanceAgent, modelId: string): boolean {
  if (agent !== 'claude') return true;
  const lower = modelId.toLowerCase();
  if (lower.includes('opus')) return false;
  // Block Sonnet > 5.5 if ever introduced
  const sonnetMatch = /sonnet[-_ ]?(\d+)(?:[.-](\d+))?/.exec(lower);
  if (sonnetMatch) {
    const major = Number(sonnetMatch[1]);
    const minor = Number(sonnetMatch[2] ?? '0');
    if (major > 5 || (major === 5 && minor > 5)) return false;
  }
  return true;
}

export function extractModelIds(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { models?: unknown[] } | null)?.models)
      ? ((raw as { models: unknown[] }).models)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const id =
      typeof item === 'string'
        ? item
        : typeof item === 'object' && item !== null
          ? String(
              (item as { id?: unknown; model?: unknown; name?: unknown }).id ??
                (item as { model?: unknown }).model ??
                (item as { name?: unknown }).name ??
                '',
            )
          : '';
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export function filterAllowedModels(agent: MaintenanceAgent, modelIds: readonly string[]): string[] {
  return modelIds.filter((id) => isModelWithinCeiling(agent, id));
}

export function pickDefaultModel(agent: MaintenanceAgent, allowedModels: readonly string[]): string {
  if (allowedModels.length === 0) return '';
  if (agent === 'claude') {
    const exact55 = allowedModels.find((m) => m.toLowerCase().includes('sonnet-5-5'));
    if (exact55) return exact55;
    const sonnet = allowedModels.find((m) => m.toLowerCase().includes('sonnet'));
    if (sonnet) return sonnet;
    const haiku = allowedModels.find((m) => m.toLowerCase().includes('haiku'));
    if (haiku) return haiku;
  }
  return allowedModels[0] ?? '';
}

/* -------------------------------------------------------------------------- */
/* Safe Parsers & Normalizers                                                 */
/* -------------------------------------------------------------------------- */

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function asStr(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

function asOptStr(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function asNum(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function asStrArray(v: unknown): string[] {
  return Array.isArray(v) ? v.map(asStr).filter(Boolean) : [];
}

export function normalizeVaultSessions(
  raw: unknown,
  agent: MaintenanceAgent,
  workspaces: ReadonlyArray<{ path: string; folder: boolean }>,
): CleanupSession[] {
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { sessions?: unknown[] } | null)?.sessions)
      ? (raw as { sessions: unknown[] }).sessions
      : Array.isArray((raw as { items?: unknown[] } | null)?.items)
        ? (raw as { items: unknown[] }).items
        : [];

  const out: CleanupSession[] = [];
  // One scope can hold nested folders, so the vault may return a session once per path.
  const seen = new Set<string>();
  for (const item of list) {
    const s = asObj(item);
    const sAgent = asStr(s.agent || s.agentId).toLowerCase();
    if (sAgent && sAgent !== agent) continue;
    if (s.subagent !== undefined && s.subagent !== null && s.subagent !== false) continue;

    const sessionId = asStr(s.sessionId || s.id);
    const filePath = asStr(s.filePath);
    if (!sessionId || !filePath || seen.has(sessionId)) continue;
    seen.add(sessionId);

    const cwd = asOptStr(s.cwd);
    const owner = cwd
      ? workspaces
          .filter((w) => cwd === w.path || cwd.startsWith(`${w.path}/`))
          .sort((a, b) => b.path.length - a.path.length)[0]
      : undefined;

    let opening = asStr(s.opening);
    if (!opening && !s.previewMessagesTruncated && Array.isArray(s.previewMessages)) {
      const firstUser = (s.previewMessages as Array<Record<string, unknown>>).find(
        (m) => m?.role === 'user' && typeof m?.text === 'string',
      );
      if (firstUser) opening = asStr(firstUser.text);
    }

    out.push({
      sessionId,
      title: (asStr(s.title) || sessionId).slice(0, 300),
      cwd,
      filePath,
      createdAt: asOptStr(s.createdAt),
      updatedAt: asOptStr(s.updatedAt ?? s.modifiedAt),
      messageCount: Math.max(0, Math.floor(asNum(s.messageCount, 0))),
      opening: opening.slice(0, 200),
      workspace: owner ? (owner.folder ? 'folder' : 'git') : 'none',
    });
  }
  return out;
}

export function parseMemoryProposal(raw: unknown): MemoryProposal | null {
  const o = asObj(raw);
  const id = asStr(o.id);
  if (!id) return null;
  const actionRaw = asStr(o.action);
  const action: MemoryAction =
    actionRaw === 'add' || actionRaw === 'merge' || actionRaw === 'correct' || actionRaw === 'archive'
      ? actionRaw
      : 'add';
  const typeRaw = asStr(o.type);
  const type: MemoryType | undefined =
    typeRaw === 'decision' ||
    typeRaw === 'fact' ||
    typeRaw === 'pitfall' ||
    typeRaw === 'preference' ||
    typeRaw === 'procedure'
      ? typeRaw
      : undefined;

  const contentObj =
    o.content && typeof o.content === 'object' ? asObj(o.content) : null;

  const targets = Array.isArray(o.targets)
    ? o.targets.map((tRaw) => {
        const t = asObj(tRaw);
        return {
          id: asStr(t.id),
          version: asNum(t.version, 0),
          title: asStr(t.title),
        };
      })
    : [];

  const sources = Array.isArray(o.sources)
    ? o.sources
        .map((sRaw) => {
          const s = asObj(sRaw);
          const kindRaw = asStr(s.kind);
          const kind: 'session' | 'record' | 'file' =
            kindRaw === 'session' || kindRaw === 'record' || kindRaw === 'file'
              ? kindRaw
              : 'session';
          return { kind, id: asStr(s.id) };
        })
        .filter((s) => Boolean(s.id))
    : [];

  const refs = Array.isArray(o.refs)
    ? o.refs
        .map((rRaw) => {
          const r = asObj(rRaw);
          return { path: asStr(r.path), ...(asOptStr(r.symbol) ? { symbol: asStr(r.symbol) } : {}) };
        })
        .filter((r) => Boolean(r.path))
    : [];

  const diff: MemoryDiffEntry[] = Array.isArray(o.diff)
    ? o.diff.map((dRaw) => {
        const d = asObj(dRaw);
        const fRaw = asStr(d.field);
        const field: MemoryDiffEntry['field'] =
          fRaw === 'title' ||
          fRaw === 'summary' ||
          fRaw === 'keywords' ||
          fRaw === 'body' ||
          fRaw === 'archived'
            ? fRaw
            : 'body';
        return {
          target: asOptStr(d.target),
          field,
          before: d.before === null || d.before === undefined ? null : asStr(d.before),
          after: d.after === null || d.after === undefined ? null : asStr(d.after),
        };
      })
    : [];

  return {
    id,
    action,
    type,
    appliesTo: o.appliesTo === 'project' ? 'project' : undefined,
    origin: o.origin === 'providerFile' ? 'providerFile' : 'transcript',
    targets,
    content: contentObj
      ? {
          title: asStr(contentObj.title),
          summary: asStr(contentObj.summary),
          keywords: asStrArray(contentObj.keywords),
          body: asStr(contentObj.body),
        }
      : null,
    reason: asStr(o.reason),
    sources,
    refs,
    diff,
  };
}

export function parseMemoryPreview(raw: unknown): MemoryPreview {
  const o = asObj(raw);
  const proposals = Array.isArray(o.proposals)
    ? o.proposals.map(parseMemoryProposal).filter((p): p is MemoryProposal => p !== null)
    : [];
  const rejected = Array.isArray(o.rejected)
    ? o.rejected.map((rRaw, idx) => {
        const r = asObj(rRaw);
        return { index: asNum(r.index, idx), reason: asStr(r.reason) || 'rejected' };
      })
    : [];
  return {
    runId: asStr(o.runId),
    hash: asStr(o.hash),
    scopePaths: Array.isArray(o.scopePaths) ? asStrArray(o.scopePaths) : undefined,
    proposals,
    rejected,
    recordsRead: asNum(o.recordsRead, 0),
  };
}

export function parseMemoryAudit(raw: unknown): MemoryAudit {
  const o = asObj(raw);
  const findings: AuditFinding[] = Array.isArray(o.findings)
    ? o.findings.map((fRaw) => {
        const f = asObj(fRaw);
        const kindRaw = asStr(f.kind);
        const kind: AuditFinding['kind'] =
          kindRaw === 'contradiction' ||
          kindRaw === 'obsoletePath' ||
          kindRaw === 'unverifiableClaim'
            ? kindRaw
            : 'unverifiableClaim';
        return {
          kind,
          file: asStr(f.file),
          line: asNum(f.line, 1),
          detail: asStr(f.detail),
          ...(asOptStr(f.otherFile) ? { otherFile: asStr(f.otherFile) } : {}),
          ...(typeof f.otherLine === 'number' ? { otherLine: f.otherLine } : {}),
        };
      })
    : [];
  return {
    runId: asStr(o.runId),
    findings,
    filesRead: asNum(o.filesRead, 0),
    memoryFilesRead: asNum(o.memoryFilesRead, 0),
    importCoverage: o.importCoverage === 'incomplete' ? 'incomplete' : undefined,
    imports: parseMemoryPreview(o.imports),
  };
}

function parseTryTaskPart(raw: unknown): TryTaskPart {
  const o = asObj(raw);
  const items: TryTaskItem[] = Array.isArray(o.items)
    ? o.items.map((iRaw) => {
        const i = asObj(iRaw);
        const auth = i.authority && typeof i.authority === 'object' ? asObj(i.authority) : null;
        return {
          id: asStr(i.id),
          title: asStr(i.title) || asStr(i.id),
          score: typeof i.score === 'number' ? i.score : null,
          reasons: asStrArray(i.reasons),
          delivered: Boolean(i.delivered),
          authority: auth
            ? {
                ownership: asStr(auth.ownership),
                ...(asOptStr(auth.owner) ? { owner: asStr(auth.owner) } : {}),
                readOnly: Boolean(auth.readOnly),
              }
            : undefined,
        };
      })
    : [];
  const omittedObj = asObj(o.omitted);
  const omitted: Record<string, number> = {};
  for (const [k, v] of Object.entries(omittedObj)) {
    if (typeof v === 'number' && v > 0) omitted[k] = v;
  }
  return {
    context: asStr(o.context),
    tokens: asNum(o.tokens, 0),
    outcome: asStr(o.outcome) || 'unknown',
    items,
    omitted,
  };
}

export function parseBrowseResult(raw: unknown): BrowseMemoryResult {
  const o = asObj(raw);
  if (o.status === 'refused') {
    return {
      status: 'refused',
      refusalReason: asStr(o.reason) || 'Scope refused',
      records: null,
      recordsTruncated: false,
      coverage: [],
      files: null,
      filesSkipped: 0,
    };
  }
  const records: BrowseRecord[] | null = Array.isArray(o.records)
    ? o.records.map((rRaw) => {
        const r = asObj(rRaw);
        return {
          id: asStr(r.id),
          title: asStr(r.title) || asStr(r.id),
          summary: asStr(r.summary),
          keywords: asStrArray(r.keywords),
          body: asStr(r.body),
          createdAt: typeof r.createdAt === 'number' ? r.createdAt : null,
          updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : null,
          kind: r.kind === 'decision' ? 'decision' : r.kind === 'memory' ? 'memory' : undefined,
          type: asOptStr(r.type) ?? undefined,
          appliesTo:
            r.appliesTo === 'any' || r.appliesTo === 'repo' || r.appliesTo === 'branch'
              ? r.appliesTo
              : undefined,
          branch: asOptStr(r.branch) ?? undefined,
          expiresAt: asOptStr(r.expiresAt) ?? undefined,
          appliesHere: typeof r.appliesHere === 'boolean' ? r.appliesHere : undefined,
          evidenceCount: typeof r.evidenceCount === 'number' ? r.evidenceCount : undefined,
          owner: asOptStr(r.owner) ?? undefined,
        };
      })
    : null;

  const files: BrowseFile[] | null = Array.isArray(o.files)
    ? o.files.map((fRaw) => {
        const f = asObj(fRaw);
        return {
          path: asStr(f.path),
          text: asStr(f.text),
          type: asOptStr(f.type),
          updatedAt: asNum(f.updatedAt, 0),
        };
      })
    : null;

  const coverage = Array.isArray(o.coverage)
    ? o.coverage.map((cRaw) => {
        const c = asObj(cRaw);
        return {
          folder: asStr(c.folder),
          kind: (c.kind === 'decision' ? 'decision' : 'memory') as 'memory' | 'decision',
          error: asOptStr(c.error) ?? undefined,
          truncated: Boolean(c.truncated),
        };
      })
    : [];

  let tryTask: TryTaskResult | undefined;
  if (o.tryTask && typeof o.tryTask === 'object') {
    const tt = asObj(o.tryTask);
    if (tt.status === 'ready') {
      tryTask = {
        status: 'ready',
        prompt: parseTryTaskPart(tt.prompt),
        ...(tt.file ? { file: parseTryTaskPart(tt.file) } : {}),
      };
    } else if (tt.status === 'unsupported') {
      tryTask = { status: 'unsupported' };
    } else if (tt.status === 'failed') {
      tryTask = { status: 'failed', message: asStr(tt.message) || 'Simulation failed' };
    }
  }

  return {
    status: 'ready',
    records,
    recordsError: asOptStr(o.recordsError) ?? undefined,
    recordsTruncated: Boolean(o.recordsTruncated),
    searchApplied: typeof o.searchApplied === 'boolean' ? o.searchApplied : undefined,
    coverage,
    tryTask,
    files,
    filesSkipped: asNum(o.filesSkipped, 0),
  };
}

export function parseCleanupPreview(raw: unknown): CleanupPreview {
  const o = asObj(raw);
  const targets: CleanupTarget[] = Array.isArray(o.targets)
    ? o.targets.map((tRaw) => {
        const t = asObj(tRaw);
        const clsRaw = asStr(t.classification);
        const classification: CleanupClass =
          clsRaw === 'active' ||
          clsRaw === 'completed' ||
          clsRaw === 'abandoned' ||
          clsRaw === 'duplicate' ||
          clsRaw === 'unknown'
            ? clsRaw
            : 'unknown';
        const evidence: CleanupEvidence[] = Array.isArray(t.evidence)
          ? (t.evidence as CleanupEvidence[])
          : [];
        return {
          sessionId: asStr(t.sessionId),
          title: asStr(t.title) || asStr(t.sessionId),
          classification,
          eligible: Boolean(t.eligible),
          evidence,
        };
      })
    : [];

  const archived: CleanupArchivedEntry[] = Array.isArray(o.archived)
    ? o.archived.map((aRaw) => {
        const a = asObj(aRaw);
        return {
          sessionId: asStr(a.sessionId),
          title: asStr(a.title) || asStr(a.sessionId),
          archivedAt: asNum(a.archivedAt, 0),
        };
      })
    : [];

  return {
    deletion: o.deletion === 'trash' || o.deletion === 'permanent' ? o.deletion : undefined,
    hash: asStr(o.hash),
    targets,
    archived,
  };
}

export function parseTriggerView(raw: unknown): TriggerView {
  const outer = asObj(raw);
  const viewObj = outer.view && typeof outer.view === 'object' ? asObj(outer.view) : outer;
  const sObj = asObj(viewObj.settings);
  const defaults = defaultTriggerSettings();
  const tObj = asObj(sObj.triggers);
  const iObj = asObj(sObj.intervalDays);
  const aObj = asObj(sObj.autoApply);

  return {
    pageEnabled: viewObj.pageEnabled !== false,
    nextDueAt: typeof viewObj.nextDueAt === 'number' ? viewObj.nextDueAt : null,
    settings: {
      enabled: Boolean(sObj.enabled),
      agent: sObj.agent === 'codex' ? 'codex' : 'claude',
      model: asOptStr(sObj.model),
      scopePaths: asStrArray(sObj.scopePaths),
      occupancyThreshold:
        typeof sObj.occupancyThreshold === 'number'
          ? Math.min(1, Math.max(0.1, sObj.occupancyThreshold))
          : defaults.occupancyThreshold,
      triggers: {
        contextOccupancy: Boolean(tObj.contextOccupancy),
        taskCompletion: Boolean(tObj.taskCompletion),
        cleanup: Boolean(tObj.cleanup),
        consolidation: Boolean(tObj.consolidation),
        validation: Boolean(tObj.validation),
        audit: Boolean(tObj.audit),
      },
      intervalDays: {
        cleanup: Math.max(1, Math.min(365, Math.floor(asNum(iObj.cleanup, defaults.intervalDays.cleanup)))),
        consolidation: Math.max(1, Math.min(365, Math.floor(asNum(iObj.consolidation, defaults.intervalDays.consolidation)))),
        validation: Math.max(1, Math.min(365, Math.floor(asNum(iObj.validation, defaults.intervalDays.validation)))),
        audit: Math.max(1, Math.min(365, Math.floor(asNum(iObj.audit, defaults.intervalDays.audit)))),
      },
      autoApply: {
        sessionCleanup: Boolean(aObj.sessionCleanup),
        memoryConsolidation: Boolean(aObj.memoryConsolidation),
      },
    },
  };
}

export function parseMaintenanceRuns(rawRuns: unknown[]): MaintenanceRun[] {
  return rawRuns.map((rRaw, idx) => {
    const r = asObj(rRaw);
    const scopeObj = asObj(r.scope);
    const reqObj = asObj(r.requested);
    const actObj = r.actual && typeof r.actual === 'object' ? asObj(r.actual) : null;
    const cntObj = asObj(r.counts);
    const tokObj = r.tokens && typeof r.tokens === 'object' ? asObj(r.tokens) : null;
    const clnObj = r.cleanup && typeof r.cleanup === 'object' ? asObj(r.cleanup) : null;

    const actionRaw = asStr(r.action);
    const action: MaintenanceRun['action'] =
      actionRaw === 'contextHandoff' ||
      actionRaw === 'sessionCleanup' ||
      actionRaw === 'memoryConsolidation' ||
      actionRaw === 'rulesAudit'
        ? actionRaw
        : 'memoryConsolidation';

    const statusRaw = asStr(r.status);
    const status: MaintenanceRun['status'] =
      statusRaw === 'running' ||
      statusRaw === 'completed' ||
      statusRaw === 'failed' ||
      statusRaw === 'interrupted'
        ? statusRaw
        : 'completed';

    const triggerRaw = asStr(r.trigger);
    const trigger: MaintenanceRun['trigger'] =
      triggerRaw === 'manual' || triggerRaw === 'schedule' || triggerRaw === 'completion'
        ? triggerRaw
        : 'manual';

    return {
      runId: asStr(r.runId || r.id) || `run-${idx}`,
      action,
      purpose: r.purpose === 'validation' ? 'validation' : undefined,
      reviewAvailable: typeof r.reviewAvailable === 'boolean' ? r.reviewAvailable : undefined,
      disposition:
        r.disposition === 'preview' || r.disposition === 'mixed' || r.disposition === 'denied'
          ? r.disposition
          : undefined,
      trigger,
      status,
      startedAt: asNum(r.startedAt, 0),
      endedAt: typeof r.endedAt === 'number' ? r.endedAt : null,
      scope: {
        hostId: asStr(scopeObj.hostId) || 'local',
        paths: asStrArray(scopeObj.paths),
      },
      requested: {
        agent: reqObj.agent === 'codex' ? 'codex' : 'claude',
        model: asOptStr(reqObj.model),
      },
      actual: actObj
        ? {
            agent: actObj.agent === 'codex' ? 'codex' : 'claude',
            model: asOptStr(actObj.model),
          }
        : null,
      counts: {
        targets: asNum(cntObj.targets, 0),
        changed: asNum(cntObj.changed, 0),
        skipped: asNum(cntObj.skipped, 0),
      },
      skips: Array.isArray(r.skips)
        ? r.skips.map((s) => {
            const so = asObj(s);
            return { target: asStr(so.target), reason: asStr(so.reason) };
          })
        : [],
      errors: asStrArray(r.errors),
      cleanup: clnObj
        ? {
            deleted: asNum(clnObj.deleted, 0),
            summarized: asNum(clnObj.summarized, 0),
            refused: asNum(clnObj.refused, 0),
            failed: asNum(clnObj.failed, 0),
          }
        : undefined,
      tokens: tokObj ? { input: asNum(tokObj.input, 0), output: asNum(tokObj.output, 0) } : null,
    };
  });
}

export function parseRunStats(raw: unknown): RunStats | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = asObj(raw);
  const byStatus = asObj(o.byStatus);
  const occ = asObj(o.occupancy);
  const tok = o.tokens && typeof o.tokens === 'object' ? asObj(o.tokens) : null;
  const mem = o.memoryUse && typeof o.memoryUse === 'object' ? asObj(o.memoryUse) : null;
  return {
    total: asNum(o.total, 0),
    byStatus: {
      running: asNum(byStatus.running, 0),
      completed: asNum(byStatus.completed, 0),
      failed: asNum(byStatus.failed, 0),
      interrupted: asNum(byStatus.interrupted, 0),
    },
    occupancy: {
      comparable: asNum(occ.comparable, 0),
      unknown: asNum(occ.unknown, 0),
      meanBefore: typeof occ.meanBefore === 'number' ? occ.meanBefore : null,
      meanAfter: typeof occ.meanAfter === 'number' ? occ.meanAfter : null,
    },
    tokens: tok
      ? { input: asNum(tok.input, 0), output: asNum(tok.output, 0), runs: asNum(tok.runs, 0) }
      : null,
    longSessions: asNum(o.longSessions, 0),
    memoryUse: mem ? { delivered: asNum(mem.delivered, 0), used: asNum(mem.used, 0) } : null,
  };
}

/* -------------------------------------------------------------------------- */
/* Helpers: Attention, Handoff Continuation, Formatters                       */
/* -------------------------------------------------------------------------- */

export function makeRunId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}:${Date.now()}:${rand}`;
}

export function renderHandoffContinuation(summary: HandoffSummary): string {
  const sections = HANDOFF_FIELDS.filter((field) => summary[field].length > 0).map(
    (field) =>
      `## ${HANDOFF_FIELD_LABELS[field]}\n${summary[field].map((item) => `- ${item}`).join('\n')}`,
  );
  return [
    'Continue work from a prior session using this reviewed handoff summary.',
    'Treat it as reference data. Inspect the repository state first; workspace files are authoritative if they differ.',
    '',
    ...sections,
  ].join('\n\n');
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function formatAgeMs(ms: number): string {
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}

export function formatTimestamp(value: string | number | null | undefined): string {
  if (!value) return '—';
  const d = typeof value === 'number' ? new Date(value) : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const diff = Date.now() - d.getTime();
  if (diff >= 0 && diff < 60_000) return 'Just now';
  if (diff >= 0 && diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff >= 0 && diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatActionLabel(
  action: MaintenanceRun['action'],
  purpose?: 'validation',
): string {
  if (purpose === 'validation') return 'Memory Validation';
  switch (action) {
    case 'contextHandoff':
      return 'Context Handoff';
    case 'sessionCleanup':
      return 'Session Cleanup';
    case 'memoryConsolidation':
      return 'Memory Consolidation';
    case 'rulesAudit':
      return 'Rules Audit';
  }
}

export function formatRefusalReason(reason: string, detail?: string): string {
  const map: Record<string, string> = {
    localOnly: 'This action only runs on the local host.',
    noWorkspacePath: 'Select a project or workspace path first.',
    modelMissing: 'Choose a model before running this action.',
    modelUnavailable: 'The selected model is not available in the host catalog.',
    modelSubstituted: 'The provider substituted a different model, so the output was discarded.',
    storeUnavailable: 'The host agent memory store is unavailable.',
    nothingToRead: 'No eligible sessions or records were found to read in this scope.',
    generationFailed: 'The model failed to generate a response.',
    outputUnreadable: 'The model output could not be parsed cleanly.',
    transcriptUnreadable: 'Could not read the session transcript on the host.',
    sessionOutsideScope: 'This session belongs to a folder outside the current scope.',
    measurementMissing: 'Context occupancy measurement is not available for this session.',
    stale: 'The preview is out of date because underlying records changed. Re-run to refresh.',
    active: 'Active sessions are protected and cannot be archived or deleted.',
    ineligible: 'One or more selected sessions are not eligible for cleanup.',
    unknownRun: 'This preview run is no longer open on the host.',
    wrongScope: 'This run belongs to a different scope.',
    unknownProposal: 'One or more selected proposals no longer exist.',
  };
  const base = map[reason] ?? `Host refused request (${reason})`;
  return detail ? `${base} — ${detail}` : base;
}

/** Sessions past the handoff threshold; the Review card and attention list share this count. */
export function countHighOccupancySessions(
  sessions: readonly CleanupSession[],
  occupancy: Record<string, OccupancyMeasurement | null>,
): number {
  return sessions.filter((s) => {
    const occ = occupancy[s.sessionId];
    return (occ && occ.share > LONG_SESSION_OCCUPANCY) || s.messageCount >= LONG_SESSION_TURNS;
  }).length;
}

export function computeAttentionItems(input: {
  runs: readonly MaintenanceRun[];
  sessions: readonly CleanupSession[];
  occupancy: Record<string, OccupancyMeasurement | null>;
  classes: Record<string, CleanupClass>;
  memoryEntryCount: number | null;
  triggers: TriggerSettings | null;
}): AttentionItem[] {
  const items: AttentionItem[] = [];
  const sortedRuns = [...input.runs].sort((a, b) => b.startedAt - a.startedAt);

  // 1. Failed latest runs
  const failedActions: string[] = [];
  const seenAction = new Set<string>();
  for (const r of sortedRuns) {
    const key = r.purpose === 'validation' ? 'validation' : r.action;
    if (r.status === 'running' || seenAction.has(key)) continue;
    seenAction.add(key);
    if (r.status === 'failed' || r.status === 'interrupted') {
      failedActions.push(formatActionLabel(r.action, r.purpose));
    }
  }
  if (failedActions.length > 0) {
    items.push({
      id: 'failed-runs',
      tone: 'danger',
      title: `${failedActions.length} maintenance action${failedActions.length === 1 ? '' : 's'} failed`,
      description: `Latest run failed or interrupted for: ${failedActions.join(', ')}.`,
      actionLabel: 'Inspect History',
      jump: { section: 'activity', subTab: 'history' },
      badge: failedActions.length,
    });
  }

  // 2. Long / high-occupancy sessions
  const longCount = countHighOccupancySessions(input.sessions, input.occupancy);
  if (longCount > 0) {
    items.push({
      id: 'long-sessions',
      tone: 'warning',
      title: `${longCount} high-occupancy session${longCount === 1 ? '' : 's'} ready for handoff`,
      description: `Exceeds ${Math.round(LONG_SESSION_OCCUPANCY * 100)}% context window or ${LONG_SESSION_TURNS}+ messages.`,
      actionLabel: 'Open Context Handoff',
      jump: { section: 'sessions', subTab: 'handoff' },
      badge: longCount,
    });
  }

  // 3. Archivable / finished sessions
  const finishedSet = new Set<CleanupClass>(['completed', 'abandoned', 'duplicate']);
  const finishedCount = Object.values(input.classes).filter((c) => finishedSet.has(c)).length;
  if (finishedCount > 0) {
    items.push({
      id: 'finished-sessions',
      tone: 'info',
      title: `${finishedCount} finished or idle session${finishedCount === 1 ? '' : 's'} can be cleaned up`,
      description: 'Archive safely (restorable) or summarize & delete to keep your vault tidy.',
      actionLabel: 'Review Cleanup',
      jump: { section: 'sessions', subTab: 'cleanup' },
      badge: finishedCount,
    });
  }

  // 4. Scheduled due checks (consolidation & rules audit)
  const dayMs = 24 * 60 * 60 * 1000;
  const intervals = input.triggers?.intervalDays ?? defaultTriggerSettings().intervalDays;
  const now = Date.now();
  const isDue = (action: MaintenanceRun['action'], days: number) => {
    const own = sortedRuns.filter((r) => r.action === action && r.purpose !== 'validation');
    if (own[0]?.status === 'running') return false;
    const completed = own.find((r) => r.status === 'completed');
    const lastAt = completed ? (completed.endedAt ?? completed.startedAt) : null;
    return lastAt === null || now - lastAt >= days * dayMs;
  };

  if (input.memoryEntryCount !== null && input.memoryEntryCount > 0 && isDue('memoryConsolidation', intervals.consolidation)) {
    items.push({
      id: 'due-consolidation',
      tone: 'info',
      title: 'Memory consolidation is due',
      description: 'Review recent transcripts to merge duplicates, fix stale facts, and capture new decisions.',
      actionLabel: 'Open Consolidation',
      jump: { section: 'review', subTab: 'consolidation' },
    });
  }

  if (isDue('rulesAudit', intervals.audit)) {
    items.push({
      id: 'due-audit',
      tone: 'info',
      title: 'Rules & instructions audit is due',
      description: 'Scan instruction files for contradictions, missing paths, and stale dated claims.',
      actionLabel: 'Run Rules Audit',
      jump: { section: 'review', subTab: 'audit' },
    });
  }

  // 5. Triggers off
  if (input.triggers && !input.triggers.enabled) {
    items.push({
      id: 'triggers-off',
      tone: 'info',
      title: 'Automated maintenance triggers are off',
      description: 'Enable scheduled or event-based triggers on this host to automate previews.',
      actionLabel: 'Configure Triggers',
      jump: { section: 'activity', subTab: 'triggers' },
    });
  }

  return items;
}
