import type {
  AgentJournalRenderItem,
  AgentJournalResolution,
  AgentSessionContextUsage,
  AgentSessionPromptOption,
  AgentSessionQuestionDef
} from '@/rpc'
import type {
  EditPatch,
  ProjectedApproval,
  ProjectedDiff,
  ProjectedMessage,
  ProjectedQuestion,
  ProjectedStatus,
  ProjectedSubagentEntry,
  ProjectedTimelineItem,
  ProjectedToolCall,
  ProjectedTurn
} from './types'

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null
}

function normalizePromptOptions(raw: unknown): AgentSessionPromptOption[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((entry): AgentSessionPromptOption | null => {
      if (typeof entry === 'string') return { id: entry, label: entry }
      const obj = asRecord(entry)
      if (!obj) return null
      const id = String(obj.id ?? obj.optionId ?? obj.value ?? obj.label ?? '')
      if (!id) return null
      const label = String(obj.label ?? obj.title ?? obj.name ?? id)
      return {
        id,
        label,
        ...(typeof obj.description === 'string' ? { description: obj.description } : {}),
        ...(typeof obj.preview === 'string' ? { preview: obj.preview } : {}),
        ...(typeof obj.intent === 'string'
          ? { intent: obj.intent as AgentSessionPromptOption['intent'] }
          : {})
      }
    })
    .filter((o): o is AgentSessionPromptOption => o !== null)
}

function normalizeResolution(raw: unknown): AgentJournalResolution {
  const obj = asRecord(raw)
  const stateRaw = typeof obj?.state === 'string' ? obj.state : 'pending'
  const state: AgentJournalResolution['state'] =
    stateRaw === 'resolved' || stateRaw === 'cancelled' ? stateRaw : 'pending'
  return {
    state,
    selectedOptionId:
      typeof obj?.selectedOptionId === 'string' ? obj.selectedOptionId : null,
    ...(Array.isArray(obj?.answers) ? { answers: obj.answers as AgentJournalResolution['answers'] } : {}),
    ...(typeof obj?.feedback === 'string' ? { feedback: obj.feedback } : {}),
    resolvedBy: typeof obj?.resolvedBy === 'string' ? obj.resolvedBy : null,
    ...(asRecord(obj?.resolvedByDevice)
      ? { resolvedByDevice: obj!.resolvedByDevice as AgentJournalResolution['resolvedByDevice'] }
      : {}),
    resolvedAt: typeof obj?.resolvedAt === 'number' ? obj.resolvedAt : null
  }
}

function normalizeSubagentEntry(raw: unknown): ProjectedSubagentEntry | null {
  const obj = asRecord(raw)
  if (!obj) return null
  const id = String(obj.id ?? obj.agentId ?? '')
  const label = String(obj.label ?? obj.name ?? obj.agentType ?? id ?? 'Subagent')
  if (!id && !label) return null
  return {
    id: id || label,
    label,
    state: typeof obj.state === 'string' ? obj.state : 'working',
    ...(typeof obj.agentType === 'string' ? { agentType: obj.agentType } : {}),
    ...(typeof obj.model === 'string' ? { model: obj.model } : {}),
    ...(typeof obj.effort === 'string' ? { effort: obj.effort } : {}),
    ...(typeof obj.tokens === 'number' ? { tokens: obj.tokens } : {}),
    ...(typeof obj.startedAt === 'number' ? { startedAt: obj.startedAt } : {}),
    ...(typeof obj.settledAt === 'number' ? { settledAt: obj.settledAt } : {}),
    ...(asRecord(obj.operation)
      ? { operation: obj.operation as ProjectedSubagentEntry['operation'] }
      : {}),
    ...(typeof obj.lastMessage === 'string' ? { lastMessage: obj.lastMessage } : {})
  }
}

export interface ProjectedTodoItem {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
}

export interface ProjectedChangedFile {
  path: string
  added: number
  removed: number
  itemId: string
}

export interface JournalProjectionResult {
  items: ProjectedTimelineItem[]
  pendingApprovals: ProjectedApproval[]
  pendingQuestions: ProjectedQuestion[]
  streaming: boolean
  activeTurn: ProjectedTurn | null
  latestContextUsage: AgentSessionContextUsage | null
  todos: ProjectedTodoItem[]
  changedFiles: ProjectedChangedFile[]
}

/**
 * Safely merges an incoming journal render item into the client map:
 * - Reconstructs `textAppend: { from, text }` deltas if the host ever sends append frames.
 * - Never lets a lower `revision` from a stale history page overwrite a newer live `revision`
 *   when `preserveNewer` is true.
 */
export function mergeJournalItem(
  existing: AgentJournalRenderItem | Record<string, unknown> | undefined,
  incoming: AgentJournalRenderItem | Record<string, unknown>,
  preserveNewer = false
): AgentJournalRenderItem | Record<string, unknown> {
  const inc = incoming as Record<string, unknown>
  const prev = existing as Record<string, unknown> | undefined

  if (preserveNewer && prev) {
    const prevRev = typeof prev.revision === 'number' ? prev.revision : 0
    const incRev = typeof inc.revision === 'number' ? inc.revision : 0
    if (prevRev > incRev) {
      return prev
    }
  }

  const textAppend = asRecord(inc.textAppend)
  if (
    prev &&
    textAppend &&
    typeof textAppend.from === 'number' &&
    typeof textAppend.text === 'string'
  ) {
    const prevBody = asRecord(prev.body) ?? prev
    const incBody = asRecord(inc.body) ?? inc
    if (
      incBody.kind === 'message' &&
      Array.isArray(incBody.blocks) &&
      incBody.blocks.length === 1 &&
      asRecord(incBody.blocks[0])?.type === 'text' &&
      prevBody.kind === 'message' &&
      Array.isArray(prevBody.blocks) &&
      prevBody.blocks.length === 1 &&
      asRecord(prevBody.blocks[0])?.type === 'text'
    ) {
      const baseText = String(asRecord(prevBody.blocks[0])?.text ?? '')
      if (baseText.length === textAppend.from) {
        const nextBlock = { ...(asRecord(incBody.blocks[0]) ?? {}), text: baseText + textAppend.text }
        const { textAppend: _drop, ...rest } = inc
        return {
          ...rest,
          body: { ...incBody, blocks: [nextBlock] }
        }
      }
    }
    if (incBody.kind === 'tool-call' && prevBody.kind === 'tool-call') {
      const prevOut = asRecord(prevBody.output)
      const incOut = asRecord(incBody.output)
      if (prevOut && incOut && typeof prevOut.head === 'string' && prevOut.head.length === textAppend.from) {
        const { textAppend: _drop, ...rest } = inc
        return {
          ...rest,
          body: {
            ...incBody,
            output: { ...incOut, head: prevOut.head + textAppend.text }
          }
        }
      }
    }
  }

  return incoming
}

function extractTodosFromTool(name: string, input: unknown): ProjectedTodoItem[] | null {
  const lower = name.toLowerCase()
  const obj = asRecord(input)
  if (!obj) return null

  if (lower.includes('todowrite') || lower.includes('todo_write')) {
    const arr = Array.isArray(obj.todos) ? obj.todos : null
    if (!arr) return null
    return arr
      .map((entry): ProjectedTodoItem | null => {
        const o = asRecord(entry)
        if (!o) return null
        const content = String(o.content ?? o.activeForm ?? o.title ?? '').trim()
        if (!content) return null
        const st = String(o.status ?? 'pending').toLowerCase()
        const status: ProjectedTodoItem['status'] =
          st === 'completed' || st === 'done'
            ? 'completed'
            : st === 'in_progress' || st === 'in-progress' || st === 'running'
              ? 'in_progress'
              : 'pending'
        return { content, status }
      })
      .filter((x): x is ProjectedTodoItem => x !== null)
  }

  if (lower === 'update_plan' || lower === 'update_steps' || lower.includes('plan')) {
    const arr = Array.isArray(obj.plan)
      ? obj.plan
      : Array.isArray(obj.steps)
        ? obj.steps
        : null
    if (!arr) return null
    return arr
      .map((entry): ProjectedTodoItem | null => {
        const o = asRecord(entry)
        if (!o) return null
        const content = String(o.step ?? o.title ?? o.content ?? '').trim()
        if (!content) return null
        const st = String(o.status ?? 'pending').toLowerCase()
        const status: ProjectedTodoItem['status'] =
          st === 'completed' || st === 'done'
            ? 'completed'
            : st === 'in_progress' || st === 'in-progress' || st === 'running'
              ? 'in_progress'
              : 'pending'
        return { content, status }
      })
      .filter((x): x is ProjectedTodoItem => x !== null)
  }

  return null
}

function countDiffLines(patch: string): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const line of patch.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) added += 1
    else if (line.startsWith('-') && !line.startsWith('---')) removed += 1
  }
  return { added, removed }
}

/**
 * Projects raw `AgentJournalRenderItem[]` (from `agentSession.history` / `subscribe`)
 * ordered strictly by `(sequence, sequenceIndex ?? 0)` into typed timeline entries.
 * Handles both canonical `orca-new` `item.body.*` items and legacy flat fallback items.
 */
export function projectJournalItems(
  rawItems: Iterable<AgentJournalRenderItem | Record<string, unknown>>,
  opts?: {
    serverWorking?: boolean | null
    optimisticMessages?: ProjectedMessage[]
  }
): JournalProjectionResult {
  const sorted = Array.from(rawItems).sort((a, b) => {
    const seqA = typeof a.sequence === 'number' ? a.sequence : Number.MAX_SAFE_INTEGER
    const seqB = typeof b.sequence === 'number' ? b.sequence : Number.MAX_SAFE_INTEGER
    if (seqA !== seqB) return seqA - seqB
    const idxA = typeof a.sequenceIndex === 'number' ? a.sequenceIndex : 0
    const idxB = typeof b.sequenceIndex === 'number' ? b.sequenceIndex : 0
    return idxA - idxB
  })

  const timeline: ProjectedTimelineItem[] = []
  const pendingApprovals: ProjectedApproval[] = []
  const pendingQuestions: ProjectedQuestion[] = []
  let activeTurn: ProjectedTurn | null = null
  let latestContextUsage: AgentSessionContextUsage | null = null
  let anyRunningItem = false
  let latestTodos: ProjectedTodoItem[] = []
  const changedFileMap = new Map<string, ProjectedChangedFile>()

  // Track tool results by callId so inline tool-call blocks can merge their outputs
  const inlineToolsByCallId = new Map<string, ProjectedToolCall>()

  for (let i = 0; i < sorted.length; i++) {
    const raw = sorted[i] as Record<string, unknown>
    const itemId = String(raw.itemId ?? raw.id ?? `item-${i}`)
    const sequence = typeof raw.sequence === 'number' ? raw.sequence : i + 1
    const observedAt = typeof raw.observedAt === 'number' ? raw.observedAt : Date.now()
    const revision = typeof raw.revision === 'number' ? raw.revision : 1
    const shortened = raw.shortened === true

    // Canonical items carry structured payload in `raw.body`; fall back to `raw` if flat
    const body = asRecord(raw.body) ?? raw
    const kind = String(body.kind ?? body.type ?? 'message').toLowerCase()

    // 1. Turn lifecycle item
    if (kind === 'turn') {
      const state = typeof body.state === 'string' ? body.state : 'running'
      const ctxUsage = asRecord(body.contextUsage) as AgentSessionContextUsage | null
      if (ctxUsage) latestContextUsage = ctxUsage
      const turn: ProjectedTurn = {
        kind: 'turn',
        itemId,
        sequence,
        observedAt,
        turnId: typeof body.turnId === 'string' ? body.turnId : itemId,
        state,
        ...(typeof body.outcome === 'string' ? { outcome: body.outcome } : {}),
        ...(body.steered === true ? { steered: true } : {}),
        ...(typeof body.startedAt === 'number' ? { startedAt: body.startedAt } : {}),
        ...(typeof body.completedAt === 'number' ? { completedAt: body.completedAt } : {}),
        ...(typeof body.durationMs === 'number' ? { durationMs: body.durationMs } : {}),
        ...(ctxUsage ? { contextUsage: ctxUsage } : {})
      }
      if (state === 'running') {
        activeTurn = turn
        anyRunningItem = true
      } else if (activeTurn && activeTurn.turnId === turn.turnId) {
        activeTurn = null
      }
      timeline.push(turn)
      continue
    }

    // 2. Approval prompt item
    if (kind === 'approval' || kind === 'approval_request') {
      const resolution = normalizeResolution(body.resolution)
      const options = normalizePromptOptions(body.options)
      const approval: ProjectedApproval = {
        kind: 'approval',
        itemId,
        revision,
        sequence,
        observedAt,
        title: String(body.title ?? body.displayName ?? body.toolName ?? 'Approval Required'),
        ...(typeof body.displayName === 'string' ? { displayName: body.displayName } : {}),
        ...(typeof body.toolName === 'string' ? { toolName: body.toolName } : {}),
        ...(typeof body.description === 'string' ? { description: body.description } : {}),
        ...(typeof body.decisionReason === 'string' ? { decisionReason: body.decisionReason } : {}),
        ...(typeof body.blockedPath === 'string' ? { blockedPath: body.blockedPath } : {}),
        ...(asRecord(body.matchedAskRule)
          ? { matchedAskRule: body.matchedAskRule as ProjectedApproval['matchedAskRule'] }
          : {}),
        ...(asRecord(body.subject)
          ? { subject: body.subject as ProjectedApproval['subject'] }
          : {}),
        ...(body.declineFeedback === true ? { declineFeedback: true } : {}),
        detail:
          typeof body.detail === 'string'
            ? body.detail
            : body.input !== undefined
              ? typeof body.input === 'string'
                ? body.input
                : JSON.stringify(body.input, null, 2)
              : null,
        options:
          options.length > 0
            ? options
            : [
                { id: 'allow', label: 'Allow once', intent: 'allow_once' },
                { id: 'deny', label: 'Deny', intent: 'reject_once' }
              ],
        resolution
      }
      if (resolution.state === 'pending') {
        pendingApprovals.push(approval)
      }
      timeline.push(approval)
      continue
    }

    // 3. Question prompt item
    if (kind === 'question' || kind === 'user_question') {
      const resolution = normalizeResolution(body.resolution)
      const fallbackOptions = normalizePromptOptions(body.options)
      const promptText = String(body.question ?? body.prompt ?? 'Agent needs your input')
      const rawQuestions = Array.isArray(body.questions) ? body.questions : null
      const questions: AgentSessionQuestionDef[] =
        rawQuestions && rawQuestions.length > 0
          ? rawQuestions
              .map((q, qIdx): AgentSessionQuestionDef | null => {
                const qo = asRecord(q)
                if (!qo) return null
                return {
                  id: String(qo.id ?? qo.freeTextQuestionId ?? `q${qIdx + 1}`),
                  question: String(qo.question ?? promptText),
                  ...(typeof qo.header === 'string' ? { header: qo.header } : {}),
                  multiSelect: Boolean(qo.multiSelect),
                  options: normalizePromptOptions(qo.options),
                  ...(typeof qo.freeTextQuestionId === 'string'
                    ? { freeTextQuestionId: qo.freeTextQuestionId }
                    : {}),
                  ...(asRecord(qo.freeTextInput)
                    ? { freeTextInput: qo.freeTextInput as AgentSessionQuestionDef['freeTextInput'] }
                    : {}),
                  ...(qo.skippable === true ? { skippable: true } : {})
                }
              })
              .filter((q): q is AgentSessionQuestionDef => q !== null)
          : [
              {
                id:
                  typeof body.freeTextQuestionId === 'string'
                    ? body.freeTextQuestionId
                    : 'q1',
                question: promptText,
                multiSelect: false,
                options: fallbackOptions,
                ...(typeof body.freeTextQuestionId === 'string'
                  ? { freeTextQuestionId: body.freeTextQuestionId }
                  : {}),
                ...(asRecord(body.freeTextInput)
                  ? { freeTextInput: body.freeTextInput as AgentSessionQuestionDef['freeTextInput'] }
                  : {})
              }
            ]

      const qItem: ProjectedQuestion = {
        kind: 'question',
        itemId,
        revision,
        sequence,
        observedAt,
        question: promptText,
        options: fallbackOptions,
        questions,
        ...(typeof body.freeTextQuestionId === 'string'
          ? { freeTextQuestionId: body.freeTextQuestionId }
          : {}),
        resolution
      }
      if (resolution.state === 'pending') {
        pendingQuestions.push(qItem)
      }
      timeline.push(qItem)
      continue
    }

    // 4. Standalone tool-call item
    if (kind === 'tool-call' || kind === 'tool_call' || kind === 'tool') {
      const stateRaw = String(body.state ?? body.status ?? 'running').toLowerCase()
      const state: ProjectedToolCall['state'] =
        stateRaw === 'completed' || stateRaw === 'done' || stateRaw === 'success'
          ? 'completed'
          : stateRaw === 'failed' || stateRaw === 'error'
            ? 'failed'
            : 'running'
      if (state === 'running') anyRunningItem = true

      const outObj = asRecord(body.output)
      const outputHead =
        typeof outObj?.head === 'string'
          ? outObj.head
          : typeof body.output === 'string'
            ? body.output
            : body.result !== undefined
              ? typeof body.result === 'string'
                ? body.result
                : JSON.stringify(body.result, null, 2)
              : undefined

      const tool: ProjectedToolCall = {
        kind: 'tool-call',
        itemId,
        sequence,
        observedAt,
        name: String(body.name ?? body.toolName ?? 'tool'),
        ...(typeof body.callId === 'string' ? { callId: body.callId } : {}),
        state,
        ...(typeof body.endedAs === 'string' ? { endedAs: body.endedAs } : {}),
        ...(body.input !== undefined ? { input: body.input } : {}),
        ...(outputHead !== undefined ? { outputHead } : {}),
        ...(typeof outObj?.byteLength === 'number' ? { outputByteLength: outObj.byteLength } : {}),
        ...(outObj?.truncated === true ? { outputTruncated: true } : {}),
        ...(shortened ? { shortened: true } : {}),
        ...(typeof body.error === 'string' ? { error: body.error } : {}),
        ...(typeof body.exitCode === 'number' ? { exitCode: body.exitCode } : {}),
        ...(typeof body.durationMs === 'number' ? { durationMs: body.durationMs } : {}),
        ...(asRecord(body.mcpIdentity)
          ? { mcpIdentity: body.mcpIdentity as { server: string; tool: string } }
          : {}),
        ...(Array.isArray(body.webSearchResults)
          ? {
              webSearchResults: body.webSearchResults as Array<{ title: string; url: string }>
            }
          : {})
      }
      const parsedTodos = extractTodosFromTool(tool.name, tool.input)
      if (parsedTodos && parsedTodos.length > 0) {
        latestTodos = parsedTodos
      }
      timeline.push(tool)
      continue
    }

    // 5. Standalone diff item
    if (kind === 'diff') {
      const patchObj = asRecord(body.patch)
      const patchHead =
        typeof patchObj?.head === 'string'
          ? patchObj.head
          : typeof body.patch === 'string'
            ? body.patch
            : ''
      const diffItem: ProjectedDiff = {
        kind: 'diff',
        itemId,
        sequence,
        observedAt,
        path: String(body.path ?? (Array.isArray(body.paths) ? body.paths[0] : 'diff')),
        ...(Array.isArray(body.paths) ? { paths: body.paths.map(String) } : {}),
        patchHead,
        ...(patchObj?.truncated === true ? { truncated: true } : {}),
        ...(shortened ? { shortened: true } : {})
      }
      const counts = countDiffLines(patchHead)
      const fileList = diffItem.paths && diffItem.paths.length > 0 ? diffItem.paths : [diffItem.path]
      for (const fp of fileList) {
        if (!fp || fp === 'diff') continue
        const prev = changedFileMap.get(fp)
        changedFileMap.set(fp, {
          path: fp,
          added: (prev?.added ?? 0) + counts.added,
          removed: (prev?.removed ?? 0) + counts.removed,
          itemId
        })
      }
      timeline.push(diffItem)
      continue
    }

    // 6. Status / divider / legacy turnLifecycle item
    if (kind === 'status') {
      const legacyTurn = asRecord(body.turnLifecycle)
      if (legacyTurn) {
        const state = typeof legacyTurn.state === 'string' ? legacyTurn.state : 'completed'
        const ctxUsage = asRecord(legacyTurn.contextUsage) as AgentSessionContextUsage | null
        if (ctxUsage) latestContextUsage = ctxUsage
        if (state === 'running') anyRunningItem = true
        const turn: ProjectedTurn = {
          kind: 'turn',
          itemId,
          sequence,
          observedAt,
          turnId: typeof legacyTurn.turnId === 'string' ? legacyTurn.turnId : itemId,
          state,
          ...(typeof legacyTurn.outcome === 'string' ? { outcome: legacyTurn.outcome } : {}),
          ...(typeof legacyTurn.startedAt === 'number' ? { startedAt: legacyTurn.startedAt } : {}),
          ...(typeof legacyTurn.completedAt === 'number'
            ? { completedAt: legacyTurn.completedAt }
            : {}),
          ...(typeof legacyTurn.durationMs === 'number'
            ? { durationMs: legacyTurn.durationMs }
            : {}),
          ...(ctxUsage ? { contextUsage: ctxUsage } : {})
        }
        if (state === 'running') activeTurn = turn
        else if (activeTurn?.turnId === turn.turnId) activeTurn = null
        timeline.push(turn)
        continue
      }

      let dividerKind: ProjectedStatus['dividerKind']
      if (body.contextClear) dividerKind = 'context-clear'
      else if (body.compaction) dividerKind = 'compaction'
      else if (body.forkedFrom) dividerKind = 'forked-from'
      else if (body.harnessSwitch) dividerKind = 'harness-switch'
      else if (body.threadGoal) dividerKind = 'thread-goal'
      else if (body.failure) dividerKind = 'failure'
      else if (body.orcaStop) dividerKind = 'stop'

      const text = typeof body.text === 'string' ? body.text : ''
      if (!text && !dividerKind) continue

      const statusItem: ProjectedStatus = {
        kind: 'status',
        itemId,
        sequence,
        observedAt,
        text:
          text ||
          (dividerKind === 'context-clear'
            ? 'Context cleared'
            : dividerKind === 'compaction'
              ? 'Context compacted'
              : dividerKind === 'forked-from'
                ? 'Forked conversation'
                : dividerKind === 'harness-switch'
                  ? 'Switched agent harness'
                  : dividerKind === 'stop'
                    ? 'Turn stopped'
                    : 'Status update'),
        ...(typeof body.tone === 'string' ? { tone: body.tone } : {}),
        ...(typeof body.presentation === 'string' ? { presentation: body.presentation } : {}),
        ...(dividerKind ? { dividerKind } : {}),
        meta: body
      }
      timeline.push(statusItem)
      continue
    }

    // 7. Message item (user | assistant | reasoning | tool | system | orca-card)
    if (
      kind === 'message' ||
      kind === 'user' ||
      kind === 'assistant' ||
      kind === 'reasoning' ||
      kind === 'thinking' ||
      kind === 'orca-card'
    ) {
      const roleRaw = String(
        body.role ??
          (kind === 'user'
            ? 'user'
            : kind === 'reasoning' || kind === 'thinking'
              ? 'reasoning'
              : kind === 'orca-card'
                ? 'system'
                : 'assistant')
      ).toLowerCase()
      const role: ProjectedMessage['role'] =
        roleRaw === 'user'
          ? 'user'
          : roleRaw === 'reasoning' || roleRaw === 'thinking'
            ? 'reasoning'
            : roleRaw === 'tool'
              ? 'tool'
              : roleRaw === 'system'
                ? 'system'
                : 'assistant'

      const blocks = Array.isArray(body.blocks) ? body.blocks : []
      const textParts: string[] = []
      const images: Array<{ path?: string; url?: string; alt?: string }> = []
      const inlineTools: ProjectedToolCall[] = []
      const subagents: ProjectedSubagentEntry[] = []

      for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
        const blk = blocks[bIdx]
        if (typeof blk === 'string') {
          if (blk) textParts.push(blk)
          continue
        }
        const bo = asRecord(blk)
        if (!bo) continue
        const bType = String(bo.type ?? 'text')
        if (bType === 'text' || bType === 'markdown' || bType === 'thinking' || bType === 'reasoning') {
          const val =
            typeof bo.text === 'string'
              ? bo.text
              : typeof bo.markdown === 'string'
                ? bo.markdown
                : typeof bo.content === 'string'
                  ? bo.content
                  : ''
          if (val) textParts.push(val)
        } else if (bType === 'image-ref') {
          images.push({
            ...(typeof bo.path === 'string' ? { path: bo.path } : {}),
            ...(typeof bo.url === 'string' ? { url: bo.url } : {}),
            ...(typeof bo.alt === 'string' ? { alt: bo.alt } : {})
          })
        } else if (bType === 'tool-call') {
          const st = String(bo.state ?? 'completed').toLowerCase()
          const toolState: ProjectedToolCall['state'] =
            st === 'running' ? 'running' : st === 'failed' || st === 'error' ? 'failed' : 'completed'
          if (toolState === 'running') anyRunningItem = true
          const tc: ProjectedToolCall = {
            kind: 'tool-call',
            itemId: `${itemId}-tool-${bIdx}`,
            sequence,
            observedAt,
            name: String(bo.name ?? 'tool'),
            ...(typeof bo.callId === 'string' ? { callId: bo.callId } : {}),
            state: toolState,
            ...(bo.input !== undefined ? { input: bo.input } : {}),
            ...(typeof bo.exitCode === 'number' ? { exitCode: bo.exitCode } : {}),
            ...(typeof bo.durationMs === 'number' ? { durationMs: bo.durationMs } : {}),
            ...(asRecord(bo.mcpIdentity)
              ? { mcpIdentity: bo.mcpIdentity as { server: string; tool: string } }
              : {}),
            ...(Array.isArray(bo.webSearchResults)
              ? { webSearchResults: bo.webSearchResults as Array<{ title: string; url: string }> }
              : {})
          }
          const parsedTodos = extractTodosFromTool(tc.name, tc.input)
          if (parsedTodos && parsedTodos.length > 0) latestTodos = parsedTodos
          if (tc.callId) inlineToolsByCallId.set(tc.callId, tc)
          inlineTools.push(tc)
        } else if (bType === 'tool-result') {
          const callId = typeof bo.callId === 'string' ? bo.callId : undefined
          const target = callId ? inlineToolsByCallId.get(callId) : undefined
          const outText = typeof bo.output === 'string' ? bo.output : ''
          const editPatch = asRecord(bo.editPatch) as EditPatch | null
          if (editPatch?.filePath && Array.isArray(editPatch.hunks)) {
            const patchText = editPatch.hunks.flatMap((h) => h.lines ?? []).join('\n')
            const counts = countDiffLines(patchText)
            const prev = changedFileMap.get(editPatch.filePath)
            changedFileMap.set(editPatch.filePath, {
              path: editPatch.filePath,
              added: (prev?.added ?? 0) + counts.added,
              removed: (prev?.removed ?? 0) + counts.removed,
              itemId
            })
          }
          if (target) {
            target.outputHead = outText
            target.state = bo.isError ? 'failed' : 'completed'
            if (editPatch) target.editPatch = editPatch
            if (typeof bo.fullOutputItemId === 'string') {
              target.fullOutputItemId = bo.fullOutputItemId
              target.outputTruncated = true
            }
          } else if (outText || editPatch) {
            inlineTools.push({
              kind: 'tool-call',
              itemId: `${itemId}-res-${bIdx}`,
              sequence,
              observedAt,
              name: callId ? `Result (${callId.slice(0, 8)})` : 'Tool Result',
              callId,
              state: bo.isError ? 'failed' : 'completed',
              outputHead: outText,
              ...(editPatch ? { editPatch } : {}),
              ...(typeof bo.fullOutputItemId === 'string'
                ? { fullOutputItemId: bo.fullOutputItemId, outputTruncated: true }
                : {})
            })
          }
        } else if (bType === 'subagent-group' && Array.isArray(bo.agents)) {
          for (const ag of bo.agents) {
            const norm = normalizeSubagentEntry(ag)
            if (norm) subagents.push(norm)
          }
        } else if (bType === 'subagent') {
          const norm = normalizeSubagentEntry(bo)
          if (norm) subagents.push(norm)
        } else if (typeof bo.text === 'string' && bo.text) {
          // Never silently drop unknown future text-bearing blocks
          textParts.push(bo.text)
        }
      }

      if (textParts.length === 0) {
        if (typeof body.text === 'string' && body.text) textParts.push(body.text)
        else if (typeof body.content === 'string' && body.content) textParts.push(body.content)
        else if (typeof body.summary === 'string' && body.summary) textParts.push(body.summary)
        else if (typeof body.title === 'string' && body.title) textParts.push(body.title)
      }

      const text = textParts.join('\n')
      const msgState =
        body.state === 'running' || body.state === 'completed'
          ? (body.state as 'running' | 'completed')
          : undefined

      if (
        !text &&
        images.length === 0 &&
        inlineTools.length === 0 &&
        subagents.length === 0 &&
        msgState !== 'running'
      ) {
        continue
      }

      if ((role === 'reasoning' || role === 'assistant') && msgState === 'running') {
        anyRunningItem = true
      }

      const msg: ProjectedMessage = {
        kind: 'message',
        itemId,
        sequence,
        observedAt,
        role,
        text,
        ...(msgState ? { state: msgState } : {}),
        ...(typeof body.completedAt === 'number' ? { completedAt: body.completedAt } : {}),
        ...(Array.isArray(body.skills)
          ? { skills: body.skills as Array<{ name: string; path: string }> }
          : {}),
        ...(asRecord(body.command)
          ? { command: body.command as { name: string; instructions?: string } }
          : {}),
        ...(typeof body.sentAs === 'string' ? { sentAs: body.sentAs } : {}),
        ...(images.length > 0 ? { images } : {}),
        ...(inlineTools.length > 0 ? { inlineTools } : {}),
        ...(subagents.length > 0 ? { subagents } : {}),
        ...(shortened ? { shortened: true } : {})
      }
      timeline.push(msg)
    }
  }

  // Reconcile optimistic user messages that haven't appeared in the journal yet
  if (opts?.optimisticMessages && opts.optimisticMessages.length > 0) {
    const existingUserTexts = new Set(
      timeline
        .filter((it): it is ProjectedMessage => it.kind === 'message' && it.role === 'user')
        .map((it) => it.text.trim())
    )
    for (const opt of opts.optimisticMessages) {
      if (!existingUserTexts.has(opt.text.trim())) {
        timeline.push(opt)
      }
    }
  }

  const streaming =
    opts?.serverWorking === true ||
    activeTurn !== null ||
    (opts?.serverWorking !== false && anyRunningItem)

  return {
    items: timeline,
    pendingApprovals,
    pendingQuestions,
    streaming,
    activeTurn,
    latestContextUsage,
    todos: latestTodos,
    changedFiles: Array.from(changedFileMap.values())
  }
}
