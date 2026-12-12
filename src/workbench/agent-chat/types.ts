import type {
  AgentJournalResolution,
  AgentSessionContextUsage,
  AgentSessionPromptOption,
  AgentSessionQuestionDef
} from '@/rpc'

export interface EditPatchHunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: string[]
}

export interface EditPatch {
  filePath?: string
  hunks: EditPatchHunk[]
}

export interface ProjectedSubagentEntry {
  id: string
  label: string
  state: string
  agentType?: string
  model?: string
  effort?: string
  tokens?: number
  startedAt?: number
  settledAt?: number
  operation?: { toolName?: string; input?: unknown }
  lastMessage?: string
  /** The provider's id for the spawning tool call (Claude `Agent` call id), when it names one. */
  run?: string
  /** The subagent that spawned this one; absent when the session's own agent did. */
  parentId?: string
}

/** A durable provider task row (`background-task` block); kind/state stay open for newer vocabularies. */
export interface ProjectedBackgroundTask {
  taskId: string
  kind: string
  label: string
  state: string
  summary?: string
  error?: string
  outputFile?: string
  tokens?: number
  startedAt?: number
  settledAt?: number
}

export interface ProjectedToolCall {
  kind: 'tool-call'
  itemId: string
  sequence: number
  observedAt: number
  name: string
  callId?: string
  state: 'running' | 'completed' | 'failed'
  endedAs?: string
  input?: unknown
  outputHead?: string
  outputByteLength?: number
  outputTruncated?: boolean
  shortened?: boolean
  error?: string
  exitCode?: number
  durationMs?: number
  mcpIdentity?: { server: string; tool: string }
  /**
   * The tool row carries an MCP App (host `mcpApp` on a tool-call body/block). The iPad does not
   * run the app's iframe or call `agentSession.mcpApp*`; it shows a placeholder row instead.
   */
  mcpApp?: { server: string; tool: string }
  webSearchResults?: Array<{ title: string; url: string }>
  editPatch?: EditPatch
  fullOutputItemId?: string
}

export interface ProjectedDiff {
  kind: 'diff'
  itemId: string
  sequence: number
  observedAt: number
  path: string
  paths?: string[]
  patchHead: string
  truncated?: boolean
  shortened?: boolean
}

export interface ProjectedApproval {
  kind: 'approval'
  itemId: string
  revision: number
  sequence: number
  observedAt: number
  title: string
  displayName?: string
  toolName?: string
  description?: string
  decisionReason?: string
  blockedPath?: string
  matchedAskRule?: { source?: string; toolName?: string; ruleContent?: string }
  subject?: { kind: string; text?: string; filePath?: string; url?: string }
  declineFeedback?: boolean
  detail: string | null
  options: AgentSessionPromptOption[]
  resolution: AgentJournalResolution
}

export interface ProjectedQuestion {
  kind: 'question'
  itemId: string
  revision: number
  sequence: number
  observedAt: number
  question: string
  options: AgentSessionPromptOption[]
  questions: AgentSessionQuestionDef[]
  freeTextQuestionId?: string
  resolution: AgentJournalResolution
  isAsync?: boolean
}

export interface ProjectedMessage {
  kind: 'message'
  itemId: string
  sequence: number
  observedAt: number
  role: 'user' | 'assistant' | 'reasoning' | 'tool' | 'system'
  text: string
  state?: 'running' | 'completed'
  completedAt?: number
  skills?: Array<{ name: string; path: string }>
  command?: { name: string; instructions?: string }
  sentAs?: string
  images?: Array<{ path?: string; url?: string; alt?: string }>
  inlineTools?: ProjectedToolCall[]
  subagents?: ProjectedSubagentEntry[]
  backgroundTasks?: ProjectedBackgroundTask[]
  shortened?: boolean
  optimistic?: boolean
  /** Optimistic bubbles only: the send's client message id (its identity, never the text). */
  clientMessageId?: string
  /** Optimistic bubbles only: the host rejected the send; the bubble stays in place with a reason. */
  failed?: boolean
  failureReason?: string
  /** Why the bubble failed: the host never recorded it, or its delivery could not be confirmed. */
  failureKind?: 'not-sent' | 'unconfirmed'
}

/** One user send awaiting the journal: kept by `clientMessageId` so identical texts never merge. */
export interface OptimisticSend {
  clientMessageId: string
  /** The session the send targets; null for the first message of a not-yet-created chat. */
  sessionId: string | null
  message: ProjectedMessage
  status: 'pending' | 'failed'
  reason?: string
  failureKind?: 'not-sent' | 'unconfirmed'
  /** Cursor the host acknowledged the send at; a read at or past it supersedes the bubble. */
  ackCursor?: { epoch: string; sequence: number }
  /** Provider item the host adopted for the send (from its submission). */
  providerItemId?: string
}

export interface ProjectedStatus {
  kind: 'status'
  itemId: string
  sequence: number
  observedAt: number
  text: string
  tone?: string
  presentation?: string
  dividerKind?:
    | 'context-clear'
    | 'compaction'
    | 'forked-from'
    | 'harness-switch'
    | 'thread-goal'
    | 'failure'
    | 'stop'
  meta?: Record<string, unknown>
}

export interface ProjectedTurn {
  kind: 'turn'
  itemId: string
  sequence: number
  observedAt: number
  turnId: string
  state: 'running' | 'completed' | 'interrupted' | 'unverifiable' | string
  outcome?: string
  steered?: boolean
  startedAt?: number
  completedAt?: number
  durationMs?: number
  contextUsage?: AgentSessionContextUsage
}

export type ProjectedTimelineItem =
  | ProjectedMessage
  | ProjectedToolCall
  | ProjectedDiff
  | ProjectedApproval
  | ProjectedQuestion
  | ProjectedStatus
  | ProjectedTurn

export const FALLBACK_CHAT_AGENTS = [
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'cursor', label: 'Cursor' }
] as const

export const PERMISSION_MODES = [
  { id: 'own', label: 'Default' },
  { id: 'ask', label: 'Ask' },
  { id: 'accept-edits', label: 'Accept Edits' },
  { id: 'auto', label: 'Auto' },
  { id: 'full-access', label: 'Full Access' }
] as const

export function formatAgentName(agentId: string): string {
  const known = FALLBACK_CHAT_AGENTS.find((a) => a.id === agentId)
  if (known) return known.label
  return agentId
    .split(/[-_]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ')
}
