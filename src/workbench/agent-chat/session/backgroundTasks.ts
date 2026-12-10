import type { AgentSessionBackgroundTask } from '@/rpc'

/** Pure helpers over the host's background-task roster rows (orca-new `AgentSessionBackgroundTask`). */

/** Provider strings that name no one task; the next label wins (orca-new `usableAgentChildLabel`). */
const PLACEHOLDER_LABELS = new Set(['unknown', 'untitled', 'task', 'subagent'])

const ACTIVE_STATES = new Set(['working', 'monitoring', 'waiting', 'blocked'])

function usable(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed && !PLACEHOLDER_LABELS.has(trimmed.toLowerCase()) ? trimmed : undefined
}

/** The row's id: the roster's `id`, else the journal block's `taskId`; '' when neither is present. */
export function backgroundTaskId(task: AgentSessionBackgroundTask): string {
  return usable(task.id) ?? usable(task.taskId) ?? ''
}

export function backgroundTaskKindLabel(kind: string | undefined): string {
  switch (kind) {
    case 'agent':
      return 'Subagent'
    case 'workflow':
      return 'Workflow'
    case 'command':
      return 'Command'
    case 'monitor':
      return 'Monitor'
    default:
      return 'Task'
  }
}

/**
 * What a row shows as its name: the provider's description, else its identity (`name`, or the
 * journal block's `label`), else the kind word, with an agent's id tail so two unnamed subagents
 * differ. Never empty.
 */
export function backgroundTaskLabel(task: AgentSessionBackgroundTask): string {
  const named = usable(task.description) ?? usable(task.label) ?? usable(task.name)
  if (named) return named
  const kind = backgroundTaskKindLabel(task.kind)
  const tail = task.kind === 'agent' ? backgroundTaskId(task).split('-').at(-1)?.trim().slice(-8) : ''
  return tail ? `${kind} · ${tail}` : kind
}

/** The roster lists live work, so a row with no state (older hosts) still counts as running. */
export function backgroundTaskIsActive(task: AgentSessionBackgroundTask): boolean {
  return typeof task.state === 'string' && task.state ? ACTIVE_STATES.has(task.state) : true
}

export function backgroundTaskStateWord(task: AgentSessionBackgroundTask): string {
  switch (task.state) {
    case undefined:
    case '':
    case 'working':
      return 'Working'
    case 'monitoring':
      return 'Monitoring'
    case 'waiting':
      return 'Waiting'
    case 'blocked':
      return 'Blocked'
    case 'done':
      return 'Done'
    case 'idle':
      return 'Idle'
    case 'unverifiable':
      return 'Unverifiable'
    default:
      return String(task.state)
  }
}

export function backgroundTaskTokens(task: AgentSessionBackgroundTask): number | null {
  const value = typeof task.totalTokens === 'number' ? task.totalTokens : task.tokens
  return typeof value === 'number' && value > 0 ? value : null
}

/** Compact token count: 950, 12.3k, 1.2M. */
export function formatTaskTokens(tokens: number): string {
  if (tokens < 1000) return String(tokens)
  if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(tokens < 10_000 ? 1 : 0).replace(/\.0$/, '')}k`
  return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
}

/** Whether the row can be stopped: absent `stoppable` means yes (older hosts listed only targetable tasks). */
export function backgroundTaskStoppable(task: AgentSessionBackgroundTask): boolean {
  return task.stoppable !== false && backgroundTaskId(task) !== ''
}
