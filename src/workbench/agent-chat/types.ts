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
  shortened?: boolean
  optimistic?: boolean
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
