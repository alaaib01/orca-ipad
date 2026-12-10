import { journalItemSubagentId } from '../journalProjection'
import type { ProjectedSubagentEntry, ProjectedTimelineItem } from '../types'

/**
 * Pure subagent-view logic. The host gives no separate subagent transcript: a subagent's rows ride
 * the session's one journal, each carrying the subagent's `agentId` (orca-new
 * `agentJournalItemSubagentId`), so opening a subagent means projecting just those rows.
 */

type RawItem = Record<string, unknown>

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function messageBlocks(raw: RawItem): Record<string, unknown>[] {
  const body = asRecord(raw.body)
  const blocks = Array.isArray(raw.blocks) ? raw.blocks : body?.kind === 'message' && Array.isArray(body.blocks) ? body.blocks : []
  return blocks.flatMap((block) => {
    const record = asRecord(block)
    return record ? [record] : []
  })
}

/** Every `subagent` block, plus the entries of `subagent-group` blocks. */
function subagentBlocks(raw: RawItem): Record<string, unknown>[] {
  return messageBlocks(raw).flatMap((block) => {
    if (block.type === 'subagent') return [block]
    if (block.type === 'subagent-group' && Array.isArray(block.agents)) {
      return block.agents.flatMap((agent) => {
        const record = asRecord(agent)
        return record ? [record] : []
      })
    }
    return []
  })
}

/** The raw journal rows one subagent produced; the session's own agent produces none of them. */
export function scopeJournalToSubagent<T extends RawItem>(items: Iterable<T>, agentId: string): T[] {
  const rows: T[] = []
  for (const raw of items) if (journalItemSubagentId(raw) === agentId) rows.push(raw)
  return rows
}

/** Spawning tool call id to the subagent it started (Claude names the call as the block's `run`). */
export function subagentIdByCall(items: Iterable<RawItem>): Map<string, string> {
  const byCall = new Map<string, string>()
  for (const raw of items) {
    for (const block of subagentBlocks(raw)) {
      const id = typeof block.id === 'string' ? block.id : typeof block.agentId === 'string' ? block.agentId : ''
      if (id && typeof block.run === 'string' && block.run) byCall.set(block.run, id)
    }
  }
  return byCall
}

/** Keeps `prev` while `next` holds the same pairs, so memoized rows reading it skip re-rendering on each journal event. */
export function stableStringMap(prev: ReadonlyMap<string, string>, next: Map<string, string>): ReadonlyMap<string, string> {
  if (prev.size !== next.size) return next
  for (const [key, value] of next) if (prev.get(key) !== value) return next
  return prev
}

function promptOf(input: unknown): string | null {
  const prompt = asRecord(input)?.prompt
  return typeof prompt === 'string' && prompt.trim() ? prompt : null
}

/**
 * What the main agent asked a subagent to do: the `prompt` of the tool call that spawned it. A
 * pre-2.1.77 Claude `Agent({ resume, prompt })` call carries the follow-up, not the assignment, so
 * it is skipped.
 */
export function subagentPrompt(items: readonly RawItem[], agentId: string): string | null {
  let run: string | undefined
  for (let i = items.length - 1; i >= 0 && run === undefined; i -= 1) {
    for (const block of subagentBlocks(items[i]!)) {
      const id = typeof block.id === 'string' ? block.id : block.agentId
      if (id === agentId && typeof block.run === 'string' && block.run) run = block.run
    }
  }
  if (run === undefined) return null
  for (const raw of items) {
    const body = asRecord(raw.body)
    const calls = [
      ...(body && (body.kind === 'tool-call' || body.kind === 'tool_call' || body.kind === 'tool') ? [body] : []),
      ...messageBlocks(raw).filter((block) => block.type === 'tool-call')
    ]
    for (const call of calls) {
      if (call.callId !== run) continue
      const input = asRecord(call.input)
      return input && 'resume' in input ? null : promptOf(call.input)
    }
  }
  return null
}

/** The newest roster entry per subagent id, from the projected timeline. */
export function subagentEntries(items: readonly ProjectedTimelineItem[]): Map<string, ProjectedSubagentEntry> {
  const entries = new Map<string, ProjectedSubagentEntry>()
  for (const item of items) {
    if (item.kind !== 'message') continue
    for (const agent of item.subagents ?? []) entries.set(agent.id, agent)
  }
  return entries
}
