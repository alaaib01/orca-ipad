export const FORK_LOCAL_HOST_ENVIRONMENT_ID = 'fork-local-host'
export const DEFAULT_AGENT = 'claude'
export const DEFAULT_MODEL = 'claude-sonnet-5-5'
export const DEFAULT_EFFORT = 'medium'

export const ALLOWED_CLAUDE_MODELS = [
  'claude-sonnet-5-5',
  'claude-sonnet-4-5',
  'claude-sonnet-4-20250514',
  'claude-haiku-4-5',
  'sonnet',
  'haiku',
] as const

export const ALLOWED_EFFORTS = ['low', 'medium'] as const
export type AllowedEffort = (typeof ALLOWED_EFFORTS)[number]

export const FORK_TASK_ROLES = ['build', 'review', 'test', 'research'] as const
export type ForkTaskRole = (typeof FORK_TASK_ROLES)[number]

export const FORK_EDGE_WHEN = ['success', 'failure', 'always'] as const
export type ForkEdgeWhen = (typeof FORK_EDGE_WHEN)[number]

export const FORK_PR_EVENTS = [
  'opened',
  'merged',
  'closed',
  'checks-passed',
  'checks-failed',
] as const
export type ForkPrEvent = (typeof FORK_PR_EVENTS)[number]

export const FORK_NOTIFY_CHANNELS = ['orca', 'phone'] as const
export type ForkNotifyChannel = (typeof FORK_NOTIFY_CHANNELS)[number]

export const FORK_SWITCH_OTHERWISE = 'otherwise'

/* ----------------------------- Server Models ----------------------------- */

export type OrchestraTaskStatus =
  | 'pending'
  | 'ready'
  | 'dispatched'
  | 'completed'
  | 'failed'
  | 'blocked'

export interface OrchestraRun {
  id: string
  objective: string
  coordinator_handle: string | null
  legacy: number
  created_at: string
  updated_at: string
}

export interface OrchestraTask {
  id: string
  run_id: string
  task_title: string | null
  display_name: string | null
  spec: string
  status: OrchestraTaskStatus
  deps: string[]
  result: string | null
  assignee_handle: string | null
  dispatch_id: string | null
  text_truncated?: boolean
}

export interface OrchestraGate {
  id: string
  run_id: string
  task_id: string
  question: string
  options: string[]
  status: 'pending' | 'resolved' | 'timeout'
  resolution: string | null
}

export interface OrchestraWorkerLiveness {
  verdict: 'live' | 'unverifiable' | 'exited'
  reason?: string
}

export interface OrchestraWorkerProjection {
  provider: { id: string; model: string | null } | null
  host: { kind: 'local' | 'remote'; id: string }
  stage: { activity: string; detail: string | null }
  liveness: OrchestraWorkerLiveness
  evidence?: {
    liveStatus: 'fresh' | 'stale' | 'unavailable' | 'redacted_restore'
    lastObservedAt: number | null
  }
  outcome: string
}

export interface OrchestraWorker {
  dispatchId: string
  taskId: string
  runId: string
  workerState: string
  dispatchStatus: string
  agentTerminalHandle: string | null
  terminalState: string | null
  projection: OrchestraWorkerProjection | null
}

export interface OrchestraSnapshot {
  runId: string
  tasks: OrchestraTask[]
  gates: OrchestraGate[]
  workers: OrchestraWorker[]
  legacyReadOnly: boolean
  workerTotal: number
  hasMoreWorkers: boolean
  workerCursor: string | null
  warnings: string[]
}

export type WorkerOutputSource = 'auto' | 'transcript' | 'terminal'

export interface WorkerOutputSnapshot {
  dispatchId: string
  source: 'terminal' | 'transcript'
  text: string
  cursor: string | null
  liveness?: 'live' | 'unverifiable' | 'exited'
  agentLiveness?: 'live' | 'unverifiable' | 'exited'
  clipped: boolean
  warnings: string[]
}

export interface OrchestraTerminal {
  handle: string
  title: string
  branch: string
  worktreePath: string
}

/* ----------------------------- Workflow Models ---------------------------- */

export type ForkStepType =
  | 'task'
  | 'approval'
  | 'delay'
  | 'condition'
  | 'judge'
  | 'switch'
  | 'join'
  | 'value'
  | 'foreach'
  | 'retry'
  | 'notify'
  | 'gate'
  | 'waitfor'
  | 'subflow'
  | 'end'

export interface ForkPosition {
  x: number
  y: number
}

export interface ForkTaskNode {
  id: string
  type: 'task'
  position: ForkPosition
  title: string
  spec: string
  role?: ForkTaskRole
  agent?: string
  model?: string
  effort?: string
  timeoutMs?: number
  retries?: number
  repo?: string
  worktree?: string
  baseBranch?: string
  setup?: 'run' | 'skip' | 'inherit'
  displayName?: string
}

export interface ForkApprovalNode {
  id: string
  type: 'approval'
  position: ForkPosition
  title: string
  instructions?: string
  answerName?: string
}

export interface ForkDelayNode {
  id: string
  type: 'delay'
  position: ForkPosition
  title?: string
  minutes: number
}

export type ForkConditionTest =
  | { kind: 'status'; status: 'completed' | 'failed' }
  | { kind: 'result'; op: 'includes' | 'notIncludes' | 'equals'; value: string }

export interface ForkConditionNode {
  id: string
  type: 'condition'
  position: ForkPosition
  title?: string
  test: ForkConditionTest
}

export interface ForkJudgeNode {
  id: string
  type: 'judge'
  position: ForkPosition
  title?: string
  question: string
  agent?: string
  model?: string
  effort?: string
  timeoutMs?: number
}

export interface ForkSwitchCase {
  id: string
  label?: string
  op: 'includes' | 'notIncludes' | 'equals'
  value: string
  stops?: boolean
}

export interface ForkSwitchNode {
  id: string
  type: 'switch'
  position: ForkPosition
  title?: string
  value?: string
  cases: ForkSwitchCase[]
  otherwiseStops?: boolean
}

export interface ForkJoinNode {
  id: string
  type: 'join'
  position: ForkPosition
  title?: string
  mode: 'all' | 'any'
}

export type ForkValueSource =
  | { kind: 'literal'; text: string }
  | { kind: 'json'; from: string; path: string }
  | { kind: 'between'; from: string; after: string; before: string }

export interface ForkValueNode {
  id: string
  type: 'value'
  position: ForkPosition
  title?: string
  name: string
  source: ForkValueSource
}

export type ForkForEachItems =
  | { kind: 'list'; items: string[] }
  | { kind: 'result'; from: string }
  | { kind: 'value'; name: string }

export interface ForkForEachBody {
  spec: string
  role?: ForkTaskRole
  agent?: string
  model?: string
  effort?: string
  timeoutMs?: number
  retries?: number
  worktree?: 'current' | 'new-child' | 'new-top-level'
}

export interface ForkForEachNode {
  id: string
  type: 'foreach'
  position: ForkPosition
  title?: string
  items: ForkForEachItems
  maxConcurrent?: number
  onFailure: 'continue' | 'fail'
  body: ForkForEachBody
}

export interface ForkRetryNode {
  id: string
  type: 'retry'
  position: ForkPosition
  title?: string
  maxIterations: number
  until: { op: 'includes' | 'notIncludes' | 'equals'; value: string }
  body: Omit<ForkForEachBody, 'retries'>
}

export interface ForkNotifyNode {
  id: string
  type: 'notify'
  position: ForkPosition
  title?: string
  channels: ForkNotifyChannel[]
  heading: string
  message?: string
}

export interface ForkGateNode {
  id: string
  type: 'gate'
  position: ForkPosition
  title?: string
  question: string
  options: string[]
  onOther: 'else' | 'fail'
}

export type ForkWaitForCheck =
  | { kind: 'pr-checks'; repo: string; branch: string }
  | { kind: 'branch-merged'; repo: string; branch: string }
  | { kind: 'file-exists'; worktree: string; path: string }

export interface ForkWaitForNode {
  id: string
  type: 'waitfor'
  position: ForkPosition
  title?: string
  check: ForkWaitForCheck
  intervalSeconds: number
  timeoutMinutes: number
}

export interface ForkSubflowInput {
  name: string
  value: string
}

export interface ForkSubflowNode {
  id: string
  type: 'subflow'
  position: ForkPosition
  title?: string
  templateId?: string
  inputs?: ForkSubflowInput[]
}

export interface ForkEndNode {
  id: string
  type: 'end'
  position: ForkPosition
  title?: string
  outcome: 'succeeded' | 'failed'
  message?: string
}

export type ForkWorkflowNode =
  | ForkTaskNode
  | ForkApprovalNode
  | ForkDelayNode
  | ForkConditionNode
  | ForkJudgeNode
  | ForkSwitchNode
  | ForkJoinNode
  | ForkValueNode
  | ForkForEachNode
  | ForkRetryNode
  | ForkNotifyNode
  | ForkGateNode
  | ForkWaitForNode
  | ForkSubflowNode
  | ForkEndNode

export interface ForkWorkflowEdge {
  id: string
  source: string
  target: string
  branch?: string
  when?: ForkEdgeWhen
}

export interface ForkWorkflowSchedule {
  enabled: boolean
  cron: string
  environmentId: string
  coordinator: string
}

export interface ForkPlanItemReadyTrigger {
  id: string
  kind: 'plan-item-ready'
  projectPath: string
  planId: string
  enabled: boolean
  environmentId: string
  coordinator: string
  intervalSeconds: number
}

export interface ForkPrStateTrigger {
  id: string
  kind: 'pr-state-change'
  repo: string
  branch: string
  event: ForkPrEvent
  enabled: boolean
  environmentId: string
  coordinator: string
  intervalSeconds: number
}

export interface ForkPetHubTrigger {
  id: string
  kind: 'pet-hub'
  enabled: boolean
}

export type ForkWorkflowTrigger =
  | ForkPlanItemReadyTrigger
  | ForkPrStateTrigger
  | ForkPetHubTrigger

export interface ForkWorkflowInput {
  name: string
  label?: string
  default?: string
}

export interface ForkWorkflowLimits {
  maxConcurrentAgents?: number
  maxRunMinutes?: number
}

export interface ForkWorkflowTemplate {
  id: string
  name: string
  description?: string
  nodes: ForkWorkflowNode[]
  edges: ForkWorkflowEdge[]
  schedule?: ForkWorkflowSchedule
  triggers?: ForkWorkflowTrigger[]
  inputs?: ForkWorkflowInput[]
  limits?: ForkWorkflowLimits
  projectIds?: string[]
  updatedAt: number
}

export interface ForkWorkflowVersion {
  savedAt: number
  template: ForkWorkflowTemplate
}

export interface ForkItemRunState {
  text: string
  status: 'waiting' | 'running' | 'completed' | 'failed' | 'skipped'
  taskId?: string
  attempt?: number
  error?: string
  result?: string
}

export type ForkNodeRunStatus =
  | 'waiting'
  | 'running'
  | 'awaiting'
  | 'completed'
  | 'failed'
  | 'skipped'

export interface ForkNodeRunState {
  status: ForkNodeRunStatus
  taskId?: string
  branch?: string
  error?: string
  until?: number
  checkAt?: number
  result?: string
  childRunId?: string
  items?: ForkItemRunState[]
}

export type ForkWorkflowRunStatus =
  | 'starting'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface ForkWorkflowRun {
  id: string
  templateId: string
  templateName: string
  template: ForkWorkflowTemplate
  environmentId: string
  coordinator: string
  projectIds?: string[]
  targetWorktreeId?: string
  targetProjectId?: string
  objective: string
  inputs?: Record<string, string>
  values?: Record<string, string>
  orchestrationRunId: string | null
  status: ForkWorkflowRunStatus
  nodes: Record<string, ForkNodeRunState>
  error?: string
  trigger: 'manual' | 'schedule' | 'event'
  parentRunId?: string
  parentNodeId?: string
  startedAt: number
  finishedAt?: number
  updatedAt: number
}

/* ----------------------------- Merged Run Row ----------------------------- */

export interface RunEntry {
  key: string
  serverRunId: string | null
  title: string
  objective: string
  startedAt: number
  legacy: boolean
  workflow: ForkWorkflowRun | null
  serverRun: OrchestraRun | null
}

/* ----------------------------- Safe Coercers ------------------------------ */

export function asRecord(val: unknown): Record<string, unknown> | null {
  return val !== null && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null
}

export function asString(val: unknown, fallback = ''): string {
  if (typeof val === 'string') return val
  if (typeof val === 'number' || typeof val === 'boolean') return String(val)
  return fallback
}

export function asNullableString(val: unknown): string | null {
  if (typeof val === 'string') return val
  if (typeof val === 'number') return String(val)
  return null
}

export function asNumber(val: unknown, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback
}

export function asStringArray(val: unknown): string[] {
  if (Array.isArray(val)) {
    return val.map((item) => asString(item)).filter((item) => item.length > 0)
  }
  if (typeof val === 'string' && val.trim().startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(val)
      if (Array.isArray(parsed)) {
        return parsed.map((item) => asString(item)).filter((item) => item.length > 0)
      }
    } catch {
      return []
    }
  }
  return []
}

/* ----------------------------- Parsers ----------------------------------- */

const SQLITE_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/

export function parseServerTime(value: string): number {
  if (!value) return 0
  const normalized = SQLITE_TIME.test(value) ? `${value.replace(' ', 'T')}Z` : value
  const parsed = Date.parse(normalized)
  return Number.isNaN(parsed) ? 0 : parsed
}

export function parseServerRuns(raw: unknown): { runs: OrchestraRun[]; nextCursor: string | null } {
  const obj = asRecord(raw)
  const list = Array.isArray(raw) ? raw : Array.isArray(obj?.runs) ? obj.runs : []
  const runs: OrchestraRun[] = []
  for (const item of list) {
    const rec = asRecord(item)
    if (!rec) continue
    const id = asString(rec.id)
    if (!id) continue
    runs.push({
      id,
      objective: asString(rec.objective, id),
      coordinator_handle: asNullableString(rec.coordinator_handle),
      legacy: asNumber(rec.legacy, 0),
      created_at: asString(rec.created_at),
      updated_at: asString(rec.updated_at),
    })
  }
  return {
    runs,
    nextCursor: asNullableString(obj?.nextCursor),
  }
}

const VALID_TASK_STATUS = new Set<OrchestraTaskStatus>([
  'pending',
  'ready',
  'dispatched',
  'completed',
  'failed',
  'blocked',
])

export function parseServerTasks(
  raw: unknown,
  fallbackRunId: string
): { tasks: OrchestraTask[]; legacyReadOnly: boolean; count: number } {
  const obj = asRecord(raw)
  const list = Array.isArray(raw) ? raw : Array.isArray(obj?.tasks) ? obj.tasks : []
  const tasks: OrchestraTask[] = []
  for (const item of list) {
    const rec = asRecord(item)
    if (!rec) continue
    const id = asString(rec.id)
    if (!id) continue
    const rawStatus = asString(rec.status, 'pending') as OrchestraTaskStatus
    tasks.push({
      id,
      run_id: asString(rec.run_id, fallbackRunId),
      task_title: asNullableString(rec.task_title),
      display_name: asNullableString(rec.display_name),
      spec: asString(rec.spec),
      status: VALID_TASK_STATUS.has(rawStatus) ? rawStatus : 'pending',
      deps: asStringArray(rec.deps),
      result: asNullableString(rec.result),
      assignee_handle: asNullableString(rec.assignee_handle),
      dispatch_id: asNullableString(rec.dispatch_id),
      text_truncated: rec.text_truncated === true,
    })
  }
  return {
    tasks,
    legacyReadOnly: obj?.legacyReadOnly === true,
    count: asNumber(obj?.count, tasks.length),
  }
}

export function parseServerGates(raw: unknown, fallbackRunId: string): OrchestraGate[] {
  const obj = asRecord(raw)
  const list = Array.isArray(raw) ? raw : Array.isArray(obj?.gates) ? obj.gates : []
  const gates: OrchestraGate[] = []
  for (const item of list) {
    const rec = asRecord(item)
    if (!rec) continue
    const id = asString(rec.id)
    if (!id) continue
    const rawStatus = asString(rec.status, 'pending')
    const status: OrchestraGate['status'] =
      rawStatus === 'resolved' || rawStatus === 'timeout' ? rawStatus : 'pending'
    gates.push({
      id,
      run_id: asString(rec.run_id, fallbackRunId),
      task_id: asString(rec.task_id),
      question: asString(rec.question),
      options: asStringArray(rec.options),
      status,
      resolution: asNullableString(rec.resolution),
    })
  }
  return gates
}

export function parseServerWorkers(raw: unknown): {
  workers: OrchestraWorker[]
  total: number
  hasMore: boolean
  nextCursor: string | null
  warnings: string[]
} {
  const obj = asRecord(raw)
  const list = Array.isArray(raw) ? raw : Array.isArray(obj?.workers) ? obj.workers : []
  const workers: OrchestraWorker[] = []
  for (const item of list) {
    const rec = asRecord(item)
    if (!rec) continue
    const dispatchId = asString(rec.dispatchId)
    if (!dispatchId) continue
    const proj = asRecord(rec.projection)
    let projection: OrchestraWorkerProjection | null = null
    if (proj) {
      const prov = asRecord(proj.provider)
      const host = asRecord(proj.host)
      const stage = asRecord(proj.stage)
      const liveness = asRecord(proj.liveness)
      const evidence = asRecord(proj.evidence)
      const verdictRaw = asString(liveness?.verdict, 'unverifiable')
      const verdict: OrchestraWorkerLiveness['verdict'] =
        verdictRaw === 'live' || verdictRaw === 'exited' ? verdictRaw : 'unverifiable'
      projection = {
        provider: prov ? { id: asString(prov.id), model: asNullableString(prov.model) } : null,
        host: {
          kind: host?.kind === 'remote' ? 'remote' : 'local',
          id: asString(host?.id, 'local'),
        },
        stage: {
          activity: asString(stage?.activity, 'unknown'),
          detail: asNullableString(stage?.detail),
        },
        liveness: {
          verdict,
          reason: typeof liveness?.reason === 'string' ? liveness.reason : undefined,
        },
        evidence: evidence
          ? {
              liveStatus:
                evidence.liveStatus === 'fresh' ||
                evidence.liveStatus === 'stale' ||
                evidence.liveStatus === 'redacted_restore'
                  ? evidence.liveStatus
                  : 'unavailable',
              lastObservedAt:
                typeof evidence.lastObservedAt === 'number' ? evidence.lastObservedAt : null,
            }
          : undefined,
        outcome: asString(proj.outcome),
      }
    }
    workers.push({
      dispatchId,
      taskId: asString(rec.taskId),
      runId: asString(rec.runId),
      workerState: asString(rec.workerState, 'unknown'),
      dispatchStatus: asString(rec.dispatchStatus, 'unknown'),
      agentTerminalHandle: asNullableString(rec.agentTerminalHandle),
      terminalState: asNullableString(rec.terminalState),
      projection,
    })
  }
  const page = asRecord(obj?.page)
  const warnings = asStringArray(obj?.warnings)
  const partialErrors = Array.isArray(obj?.partialHostErrors) ? obj.partialHostErrors : []
  if (partialErrors.length > 0) {
    warnings.push('Some execution hosts could not be observed.')
  }
  return {
    workers,
    total: asNumber(page?.total, workers.length),
    hasMore: page?.hasMore === true,
    nextCursor: asNullableString(page?.nextCursor),
    warnings,
  }
}

const OUTPUT_LIMIT = 64_000

export function parseWorkerOutput(raw: unknown): WorkerOutputSnapshot {
  const obj = asRecord(raw)
  if (!obj) {
    throw new Error('Server returned an invalid worker output response.')
  }
  const dispatchId = asString(obj.dispatchId)
  const source: 'terminal' | 'transcript' =
    obj.source === 'transcript' ? 'transcript' : 'terminal'
  const terminal = asRecord(obj.terminal)
  const transcript = asRecord(obj.transcript)
  const status = asRecord(obj.status)
  const projection = asRecord(obj.projection)
  const projLiveness = asRecord(projection?.liveness)

  let text = ''
  if (source === 'terminal') {
    const tail = Array.isArray(terminal?.tail)
      ? terminal.tail.map((line) => asString(line))
      : []
    text = tail.join('\n')
  } else {
    const messages = Array.isArray(transcript?.messages) ? transcript.messages : []
    text = messages
      .map((entry) => {
        const msg = asRecord(entry)
        if (!msg) return ''
        const role = asString(msg.role, 'agent')
        const blocks = Array.isArray(msg.blocks) ? msg.blocks : []
        const body = blocks
          .map((b) => {
            const block = asRecord(b)
            if (!block) return ''
            return block.type === 'text' ? asString(block.text) : `[${asString(block.type, 'block')}]`
          })
          .filter(Boolean)
          .join('\n')
        return `[${role}]\n${body}`
      })
      .filter(Boolean)
      .join('\n\n')
  }

  const livenessRaw = asString(status?.liveness)
  const agentLivenessRaw = asString(projLiveness?.verdict)
  return {
    dispatchId,
    source,
    text: text.slice(-OUTPUT_LIMIT),
    cursor: asNullableString(obj.cursor),
    liveness:
      livenessRaw === 'live' || livenessRaw === 'unverifiable' || livenessRaw === 'exited'
        ? livenessRaw
        : undefined,
    agentLiveness:
      agentLivenessRaw === 'live' ||
      agentLivenessRaw === 'unverifiable' ||
      agentLivenessRaw === 'exited'
        ? agentLivenessRaw
        : undefined,
    clipped:
      text.length > OUTPUT_LIMIT ||
      terminal?.truncated === true ||
      terminal?.limited === true ||
      transcript?.limited === true ||
      obj.contentComplete === false,
    warnings: asStringArray(obj.warnings),
  }
}

export function parseWorkflowTemplate(raw: unknown): ForkWorkflowTemplate | null {
  const obj = asRecord(raw)
  if (!obj) return null
  const id = asString(obj.id)
  if (!id) return null
  const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : []
  const nodes: ForkWorkflowNode[] = []
  for (const item of rawNodes) {
    const rec = asRecord(item)
    if (!rec) continue
    const nodeId = asString(rec.id)
    const type = asString(rec.type) as ForkStepType
    if (!nodeId || !type) continue
    const pos = asRecord(rec.position)
    const position: ForkPosition = {
      x: asNumber(pos?.x, 0),
      y: asNumber(pos?.y, 0),
    }
    nodes.push({ ...rec, id: nodeId, type, position } as unknown as ForkWorkflowNode)
  }
  const rawEdges = Array.isArray(obj.edges) ? obj.edges : []
  const edges: ForkWorkflowEdge[] = []
  for (const item of rawEdges) {
    const rec = asRecord(item)
    if (!rec) continue
    const edgeId = asString(rec.id)
    const source = asString(rec.source)
    const target = asString(rec.target)
    if (!edgeId || !source || !target) continue
    const whenRaw = asString(rec.when)
    edges.push({
      id: edgeId,
      source,
      target,
      ...(typeof rec.branch === 'string' && rec.branch ? { branch: rec.branch } : {}),
      ...(whenRaw === 'success' || whenRaw === 'failure' || whenRaw === 'always'
        ? { when: whenRaw }
        : {}),
    })
  }

  return {
    id,
    name: asString(obj.name, id),
    description: typeof obj.description === 'string' ? obj.description : undefined,
    nodes,
    edges,
    schedule: asRecord(obj.schedule)
      ? (obj.schedule as unknown as ForkWorkflowSchedule)
      : undefined,
    triggers: Array.isArray(obj.triggers)
      ? (obj.triggers as ForkWorkflowTrigger[])
      : undefined,
    inputs: Array.isArray(obj.inputs) ? (obj.inputs as ForkWorkflowInput[]) : undefined,
    limits: asRecord(obj.limits) ? (obj.limits as ForkWorkflowLimits) : undefined,
    projectIds: Array.isArray(obj.projectIds) ? asStringArray(obj.projectIds) : undefined,
    updatedAt: asNumber(obj.updatedAt, Date.now()),
  }
}

export function parseWorkflowTemplates(raw: unknown): ForkWorkflowTemplate[] {
  const obj = asRecord(raw)
  const list = Array.isArray(raw) ? raw : Array.isArray(obj?.templates) ? obj.templates : []
  return list
    .map((item) => parseWorkflowTemplate(item))
    .filter((item): item is ForkWorkflowTemplate => item !== null)
}

export function parseWorkflowRuns(raw: unknown): ForkWorkflowRun[] {
  const obj = asRecord(raw)
  const list = Array.isArray(raw) ? raw : Array.isArray(obj?.runs) ? obj.runs : []
  const runs: ForkWorkflowRun[] = []
  for (const item of list) {
    const rec = asRecord(item)
    if (!rec) continue
    const id = asString(rec.id)
    if (!id) continue
    const tpl = parseWorkflowTemplate(rec.template) ?? {
      id: asString(rec.templateId, id),
      name: asString(rec.templateName, 'Workflow'),
      nodes: [],
      edges: [],
      updatedAt: 0,
    }
    const rawNodes = asRecord(rec.nodes) ?? {}
    const nodes: Record<string, ForkNodeRunState> = {}
    for (const [k, v] of Object.entries(rawNodes)) {
      const nr = asRecord(v)
      if (!nr) continue
      const st = asString(nr.status, 'waiting') as ForkNodeRunStatus
      const rawItems = Array.isArray(nr.items) ? nr.items : undefined
      const items: ForkItemRunState[] | undefined = rawItems
        ? rawItems.reduce<ForkItemRunState[]>((acc, entry) => {
            const ir = asRecord(entry)
            if (!ir) return acc
            const ist = asString(ir.status, 'waiting') as ForkItemRunState['status']
            acc.push({
              text: asString(ir.text),
              status: ist,
              ...(typeof ir.taskId === 'string' ? { taskId: ir.taskId } : {}),
              ...(typeof ir.attempt === 'number' ? { attempt: ir.attempt } : {}),
              ...(typeof ir.error === 'string' ? { error: ir.error } : {}),
              ...(typeof ir.result === 'string' ? { result: ir.result } : {}),
            })
            return acc
          }, [])
        : undefined
      nodes[k] = {
        status: st,
        taskId: typeof nr.taskId === 'string' ? nr.taskId : undefined,
        branch: typeof nr.branch === 'string' ? nr.branch : undefined,
        error: typeof nr.error === 'string' ? nr.error : undefined,
        until: typeof nr.until === 'number' ? nr.until : undefined,
        checkAt: typeof nr.checkAt === 'number' ? nr.checkAt : undefined,
        result: typeof nr.result === 'string' ? nr.result : undefined,
        childRunId: typeof nr.childRunId === 'string' ? nr.childRunId : undefined,
        items,
      }
    }
    const statusRaw = asString(rec.status, 'running') as ForkWorkflowRunStatus
    const triggerRaw = asString(rec.trigger, 'manual')
    runs.push({
      id,
      templateId: asString(rec.templateId, tpl.id),
      templateName: asString(rec.templateName, tpl.name),
      template: tpl,
      environmentId: asString(rec.environmentId, FORK_LOCAL_HOST_ENVIRONMENT_ID),
      coordinator: asString(rec.coordinator),
      projectIds: Array.isArray(rec.projectIds) ? asStringArray(rec.projectIds) : undefined,
      targetWorktreeId:
        typeof rec.targetWorktreeId === 'string' ? rec.targetWorktreeId : undefined,
      targetProjectId:
        typeof rec.targetProjectId === 'string' ? rec.targetProjectId : undefined,
      objective: asString(rec.objective),
      inputs: asRecord(rec.inputs)
        ? Object.fromEntries(
            Object.entries(rec.inputs as Record<string, unknown>).map(([k, v]) => [k, asString(v)])
          )
        : undefined,
      values: asRecord(rec.values)
        ? Object.fromEntries(
            Object.entries(rec.values as Record<string, unknown>).map(([k, v]) => [k, asString(v)])
          )
        : undefined,
      orchestrationRunId: asNullableString(rec.orchestrationRunId),
      status: statusRaw,
      nodes,
      error: typeof rec.error === 'string' ? rec.error : undefined,
      trigger:
        triggerRaw === 'schedule' || triggerRaw === 'event' ? triggerRaw : 'manual',
      parentRunId: typeof rec.parentRunId === 'string' ? rec.parentRunId : undefined,
      parentNodeId: typeof rec.parentNodeId === 'string' ? rec.parentNodeId : undefined,
      startedAt: asNumber(rec.startedAt, Date.now()),
      finishedAt: typeof rec.finishedAt === 'number' ? rec.finishedAt : undefined,
      updatedAt: asNumber(rec.updatedAt, Date.now()),
    })
  }
  return runs
}

export function parseTerminals(raw: unknown): OrchestraTerminal[] {
  const list = Array.isArray(raw) ? raw : []
  const out: OrchestraTerminal[] = []
  for (const item of list) {
    const rec = asRecord(item)
    if (!rec) continue
    const handle = asString(rec.handle)
    if (!handle) continue
    out.push({
      handle,
      title: asString(rec.title, handle),
      branch: asString(rec.branch),
      worktreePath: asString(rec.worktreePath),
    })
  }
  return out
}

/* ----------------------------- Helpers ----------------------------------- */

export function isWorkflowRunActive(run: ForkWorkflowRun): boolean {
  return run.status === 'starting' || run.status === 'running'
}

export function workflowRunKey(run: ForkWorkflowRun): string {
  return run.orchestrationRunId ?? `workflow:${run.id}`
}

export function buildRunEntries(
  serverRuns: readonly OrchestraRun[],
  workflowRuns: readonly ForkWorkflowRun[],
  showLegacy: boolean
): { entries: RunEntry[]; legacyCount: number; missingServerRunIds: string[] } {
  const byServerId = new Map<string, ForkWorkflowRun>()
  for (const wf of workflowRuns) {
    if (wf.orchestrationRunId) {
      byServerId.set(wf.orchestrationRunId, wf)
    }
  }
  const entries: RunEntry[] = serverRuns.map((run) => {
    const wf = byServerId.get(run.id) ?? null
    return {
      key: run.id,
      serverRunId: run.id,
      title: wf ? wf.templateName : run.objective || run.id,
      objective: wf?.objective || run.objective,
      startedAt: wf ? wf.startedAt : parseServerTime(run.created_at),
      legacy: run.legacy !== 0,
      workflow: wf,
      serverRun: run,
    }
  })

  const loadedIds = new Set(serverRuns.map((r) => r.id))
  const missingServerRunIds: string[] = []
  for (const wf of workflowRuns) {
    if (wf.orchestrationRunId && loadedIds.has(wf.orchestrationRunId)) continue
    if (wf.orchestrationRunId) missingServerRunIds.push(wf.orchestrationRunId)
    entries.push({
      key: workflowRunKey(wf),
      serverRunId: wf.orchestrationRunId,
      title: wf.templateName,
      objective: wf.objective,
      startedAt: wf.startedAt,
      legacy: false,
      workflow: wf,
      serverRun: null,
    })
  }

  entries.sort((a, b) => b.startedAt - a.startedAt || a.key.localeCompare(b.key))
  const legacyCount = entries.filter((e) => e.legacy).length
  return {
    entries: showLegacy ? entries : entries.filter((e) => !e.legacy),
    legacyCount,
    missingServerRunIds,
  }
}

export function stepDisplayName(node: ForkWorkflowNode): string {
  if ('title' in node && node.title && node.title.trim()) return node.title.trim()
  switch (node.type) {
    case 'task':
      return node.id
    case 'approval':
      return 'Approval'
    case 'delay':
      return `Wait ${node.minutes}m`
    case 'condition':
      return 'Condition'
    case 'judge':
      return 'AI Judge'
    case 'switch':
      return 'Switch'
    case 'join':
      return node.mode === 'all' ? 'Join (all)' : 'Join (any)'
    case 'value':
      return `Set ${node.name || 'value'}`
    case 'foreach':
      return 'For each'
    case 'retry':
      return `Retry (≤${node.maxIterations})`
    case 'notify':
      return node.heading || 'Notify'
    case 'gate':
      return 'Decision Gate'
    case 'waitfor':
      return `Wait for ${node.check.kind}`
    case 'subflow':
      return 'Sub-workflow'
    case 'end':
      return node.outcome === 'failed' ? 'End (failed)' : 'End (succeeded)'
  }
}

export function edgeLabel(
  edge: ForkWorkflowEdge,
  sourceNode?: ForkWorkflowNode
): string {
  if (edge.branch) {
    if (sourceNode?.type === 'switch') {
      if (edge.branch === FORK_SWITCH_OTHERWISE) return 'otherwise'
      const matched = sourceNode.cases.find((c) => c.id === edge.branch)
      return matched?.label || edge.branch
    }
    return edge.branch
  }
  const w = edge.when ?? 'success'
  if (w === 'failure') return 'on failure'
  if (w === 'always') return 'always'
  return ''
}

export function formatRelativeTime(timestampMs: number): string {
  if (!timestampMs) return '—'
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000))
  if (diffSec < 60) return `${diffSec}s ago`
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDay = Math.floor(diffHr / 24)
  return `${diffDay}d ago`
}

export function formatDuration(startMs: number, endMs?: number): string {
  if (!startMs) return '—'
  const elapsedSec = Math.max(0, Math.floor(((endMs ?? Date.now()) - startMs) / 1000))
  if (elapsedSec < 60) return `${elapsedSec}s`
  const m = Math.floor(elapsedSec / 60)
  const s = elapsedSec % 60
  if (m < 60) return `${m}m ${s}s`
  const h = Math.floor(m / 60)
  const rm = m % 60
  return `${h}h ${rm}m`
}

/* ----------------------------- Model Ceiling ------------------------------ */

const ALLOWED_EFFORT_SET = new Set(['low', 'medium', 'light', 'minimal'])
const CLAUDE_FAMILY = /\b(?:opus|fable|mythos|opusplan|best)\b|claude/i

export function modelCeilingProblem(
  agent: string | undefined,
  model: string | undefined,
  effort: string | undefined
): string | null {
  const m = model?.trim() ?? ''
  if (m) {
    const lower = m.toLowerCase().replace(/\[.*?\]$/, '')
    if (/opus|fable|mythos|\bbest\b/.test(lower)) {
      return `Model "${m}" exceeds ceiling (max claude-sonnet-5-5).`
    }
    const found = /sonnet[-_ ]?(\d+)(?:[-_.](\d+))?/.exec(lower)
    if (found) {
      const major = Number(found[1])
      const minor = found[2] && found[2].length <= 2 ? Number(found[2]) : 0
      if (major > 5 || (major === 5 && minor > 5)) {
        return `Model "${m}" exceeds claude-sonnet-5-5.`
      }
    } else if (!/haiku|sonnet/.test(lower) && CLAUDE_FAMILY.test(lower)) {
      return `Model "${m}" must be a Sonnet (≤5.5) or Haiku model.`
    }
  }
  const e = effort?.trim().toLowerCase() ?? ''
  if (e && !ALLOWED_EFFORT_SET.has(e)) {
    return `Effort "${effort}" exceeds medium (allowed: low or medium).`
  }
  const ag = (agent ?? DEFAULT_AGENT).trim().toLowerCase()
  if (ag === 'claude' && !m) {
    return 'Claude steps require an explicit model (e.g. claude-sonnet-5-5).'
  }
  if ((ag === 'claude' || ag === 'codex' || ag === 'agy') && !e) {
    return `Agent "${ag}" requires an explicit effort (low or medium).`
  }
  return null
}

export function extractErrorMessage(err: unknown, fallback = 'Request failed'): string {
  if (err instanceof Error && err.message) return err.message
  const rec = asRecord(err)
  if (typeof rec?.message === 'string' && rec.message) return rec.message
  if (typeof err === 'string' && err) return err
  return fallback
}

export function extractRequestId(err: unknown): string {
  const rec = asRecord(err)
  if (typeof rec?.requestId === 'string') return rec.requestId
  const data = asRecord(rec?.data)
  if (typeof data?.requestId === 'string') return data.requestId
  return ''
}
