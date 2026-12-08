import type { ProjectedMessage, ProjectedSubagentEntry, ProjectedTimelineItem, ProjectedToolCall } from '../types'
import type { TurnChild } from '../transcript/turns'
import { summarizeToolRun } from '../transcript/toolRuns'

export interface JournalActivity {
  tools: ProjectedToolCall[]
  agents: { agent: ProjectedSubagentEntry; itemId: string }[]
  skills: { name: string; path: string }[]
  compactions: { itemId: string; text: string; observedAt: number }[]
  messages: ProjectedMessage[]
  diffs: Extract<ProjectedTimelineItem, { kind: 'diff' }>[]
}

/** A journal may report the same call inline and as a standalone event. Latest observation wins. */
export function journalActivity(items: readonly ProjectedTimelineItem[]): JournalActivity {
  const tools = new Map<string, ProjectedToolCall>()
  const agents = new Map<string, JournalActivity['agents'][number]>()
  const skills = new Map<string, JournalActivity['skills'][number]>()
  const compactions: JournalActivity['compactions'] = []
  const messages: ProjectedMessage[] = []
  const diffs: JournalActivity['diffs'] = []
  const addTool = (call: ProjectedToolCall) => {
    const key = call.callId || call.itemId
    const previous = tools.get(key)
    if (!previous || call.sequence >= previous.sequence) tools.set(key, call)
  }
  for (const item of items) {
    if (item.kind === 'tool-call') addTool(item)
    if (item.kind === 'diff') diffs.push(item)
    if (item.kind === 'status' && item.dividerKind === 'compaction') compactions.push(item)
    if (item.kind !== 'message') continue
    if ((item.role === 'user' || item.role === 'assistant') && !item.optimistic && !item.failed) messages.push(item)
    for (const call of item.inlineTools ?? []) addTool(call)
    for (const skill of item.skills ?? []) skills.set(skill.path, skill)
    for (const agent of item.subagents ?? []) agents.set(agent.id, { agent, itemId: item.itemId })
  }
  return { tools: [...tools.values()], agents: [...agents.values()], skills: [...skills.values()], compactions, messages, diffs }
}

export function turnActivityLabel(children: readonly TurnChild[]): string {
  const items: ProjectedTimelineItem[] = []
  for (const child of children) {
    if (child.kind === 'run') items.push(...child.calls)
    else items.push(child.item)
  }
  const { tools, agents, diffs } = journalActivity(items)
  const counts = summarizeToolRun(tools)
  const parts: string[] = []
  if (counts.total) parts.push(`${counts.total} ${counts.total === 1 ? 'tool' : 'tools'}`)
  if (counts.running) parts.push(`${counts.running} running`)
  if (counts.failed) parts.push(`${counts.failed} failed`)
  if (counts.interrupted) parts.push(`${counts.interrupted} interrupted`)
  if (agents.length) parts.push(`${agents.length} ${agents.length === 1 ? 'agent' : 'agents'}`)
  if (diffs.length) parts.push(`${diffs.length} ${diffs.length === 1 ? 'diff' : 'diffs'}`)
  return parts.join(' · ')
}

/** No inferred progress percentages or success states: report only known journal state. */
export function sessionActivityLabel(input: {
  sessionId: string | null
  reconnecting: boolean
  connected?: boolean
  lastTurn?: { state: string; outcome?: string } | null
  loading: boolean
  streaming: boolean
  approvals: number
  questions: number
  error?: string | null
}): string {
  if (input.reconnecting) return 'Reconnecting'
  if (input.connected === false) return 'Disconnected'
  if (input.loading) return 'Loading'
  if (input.approvals) return 'Approval needed'
  if (input.questions) return 'Answer needed'
  if (input.error) return 'Error'
  if (input.streaming) return 'Working'
  if (input.lastTurn?.state === 'failed' || input.lastTurn?.outcome === 'failure') return 'Last turn failed'
  if (input.lastTurn?.state === 'interrupted' || input.lastTurn?.outcome === 'cancellation' || input.lastTurn?.outcome === 'superseded') return 'Interrupted'
  return input.sessionId ? 'Ready' : 'New chat'
}

export function latestTurn(items: readonly ProjectedTimelineItem[]) {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]
    if (item.kind === 'turn') return item
  }
  return null
}

/** Copy only the material already available locally; full output remains an explicit host read. */
export function loadedExecutionLog(tools: readonly ProjectedToolCall[]): string {
  return tools.map((call) => {
    const lines = [`[${call.state}] ${call.name}`]
    if (call.exitCode !== undefined) lines.push(`Exit code: ${call.exitCode}`)
    if (call.durationMs !== undefined) lines.push(`Duration: ${call.durationMs} ms`)
    if (call.input !== undefined) lines.push(`Input: ${typeof call.input === 'string' ? call.input : JSON.stringify(call.input)}`)
    if (call.outputHead) lines.push(`Output: ${call.outputHead}`)
    if (call.outputTruncated || call.shortened) lines.push('[Output truncated by host]')
    if (call.error) lines.push(`Error: ${call.error}`)
    return lines.join('\n')
  }).join('\n\n---\n\n')
}
