import { describe, expect, it } from 'vitest'
import {
  backgroundTaskId,
  backgroundTaskIsActive,
  backgroundTaskLabel,
  backgroundTaskStateWord,
  backgroundTaskStoppable,
  backgroundTaskTokens,
  formatTaskTokens
} from '../src/workbench/agent-chat/session/backgroundTasks'
import {
  scopeJournalToSubagent,
  stableStringMap,
  subagentEntries,
  subagentIdByCall,
  subagentPrompt
} from '../src/workbench/agent-chat/session/subagents'
import { projectJournalItems } from '../src/workbench/agent-chat/journalProjection'

describe('background task rows', () => {
  it('reads the roster wire shape: id, description, name, totalTokens', () => {
    const task = { id: 'task-1', kind: 'command' as const, description: 'npm run dev', state: 'working', totalTokens: 12_300 }
    expect(backgroundTaskId(task)).toBe('task-1')
    expect(backgroundTaskLabel(task)).toBe('npm run dev')
    expect(backgroundTaskTokens(task)).toBe(12_300)
    expect(formatTaskTokens(12_300)).toBe('12k')
    expect(formatTaskTokens(1_250)).toBe('1.3k')
    expect(formatTaskTokens(950)).toBe('950')
  })

  it('never shows an empty label: description, label, name, then the kind word', () => {
    expect(backgroundTaskLabel({ id: 'a', kind: 'command', name: 'Monitor logs' })).toBe('Monitor logs')
    expect(backgroundTaskLabel({ taskId: 'a', label: 'Legacy label' })).toBe('Legacy label')
    expect(backgroundTaskLabel({ id: 'a', kind: 'monitor', description: '  ' })).toBe('Monitor')
    expect(backgroundTaskLabel({ id: 'a', kind: 'workflow' })).toBe('Workflow')
    expect(backgroundTaskLabel({ id: 'a' })).toBe('Task')
    // Placeholder provider strings name no one task.
    expect(backgroundTaskLabel({ id: 'a', kind: 'command', description: 'unknown', name: 'Untitled' })).toBe('Command')
  })

  it('tells unnamed subagents apart by their id tail', () => {
    expect(backgroundTaskLabel({ id: 'agent-abc12345', kind: 'agent' })).toBe('Subagent · abc12345')
    expect(backgroundTaskLabel({ id: 'agent-abc12345', kind: 'agent', description: 'Fix bubble' })).toBe('Fix bubble')
  })

  it('treats a row with no state as running and words the states', () => {
    expect(backgroundTaskIsActive({ id: 'a' })).toBe(true)
    expect(backgroundTaskIsActive({ id: 'a', state: 'monitoring' })).toBe(true)
    expect(backgroundTaskIsActive({ id: 'a', state: 'done' })).toBe(false)
    expect(backgroundTaskStateWord({ id: 'a' })).toBe('Working')
    expect(backgroundTaskStateWord({ id: 'a', state: 'blocked' })).toBe('Blocked')
    expect(backgroundTaskStateWord({ id: 'a', state: 'future-state' })).toBe('future-state')
  })

  it('stops only rows that have an id and are not marked unstoppable', () => {
    expect(backgroundTaskStoppable({ id: 'a' })).toBe(true)
    expect(backgroundTaskStoppable({ id: 'a', stoppable: false })).toBe(false)
    expect(backgroundTaskStoppable({ state: 'working' })).toBe(false)
    expect(backgroundTaskStoppable({ taskId: 'legacy' })).toBe(true)
  })
})

const spawnCall = { itemId: 'c1', sequence: 1, agentId: undefined, body: { kind: 'tool-call', name: 'Agent', callId: 'toolu_1', state: 'completed', input: { prompt: 'Fix the bubble width' } } }
const rosterRow = {
  itemId: 'r1',
  sequence: 2,
  body: { kind: 'message', role: 'assistant', blocks: [{ type: 'subagent', id: 'sub-1', label: 'Fix bubble', state: 'working', run: 'toolu_1', groupId: 'g' }] }
}
const childRow = { itemId: 'k1', sequence: 3, agentId: 'sub-1', parentAgentId: undefined, body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'Looking at the CSS' }] } }
const otherChild = { itemId: 'k2', sequence: 4, agentId: 'sub-2', body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'Other' }] } }
const rootRow = { itemId: 'm1', sequence: 5, body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'Root reply' }] } }
const journal = [spawnCall, rosterRow, childRow, otherChild, rootRow]

describe('subagent views', () => {
  it('scopes the journal to one subagent by the id its rows carry', () => {
    expect(scopeJournalToSubagent(journal, 'sub-1').map((r) => r.itemId)).toEqual(['k1'])
    expect(scopeJournalToSubagent(journal, 'sub-2').map((r) => r.itemId)).toEqual(['k2'])
    expect(scopeJournalToSubagent(journal, 'missing')).toEqual([])
  })

  it("keeps a background task's own row with its parent, not in the task's scope", () => {
    const taskRow = {
      itemId: 't1',
      agentId: 'task-9',
      parentAgentId: 'sub-1',
      producerKind: 'background',
      body: { kind: 'message', role: 'assistant', blocks: [{ type: 'background-task', taskId: 'task-9', kind: 'command', label: 'x', state: 'working' }] }
    }
    expect(scopeJournalToSubagent([taskRow], 'task-9')).toEqual([])
    expect(scopeJournalToSubagent([taskRow], 'sub-1')).toHaveLength(1)
  })

  it('maps the spawning tool call id to the subagent it started', () => {
    expect(subagentIdByCall(journal).get('toolu_1')).toBe('sub-1')
    const group = { body: { kind: 'message', blocks: [{ type: 'subagent-group', groupId: 'g', agents: [{ id: 'sub-3', run: 'toolu_3' }] }] } }
    expect(subagentIdByCall([group]).get('toolu_3')).toBe('sub-3')
  })

  it("reads the main agent's prompt off the spawning call", () => {
    expect(subagentPrompt(journal, 'sub-1')).toBe('Fix the bubble width')
    expect(subagentPrompt(journal, 'sub-2')).toBeNull()
    const resume = { ...spawnCall, body: { ...spawnCall.body, input: { resume: 'x', prompt: 'follow-up' } } }
    expect(subagentPrompt([resume, rosterRow], 'sub-1')).toBeNull()
  })

  it('finds the prompt on an inline tool-call block too', () => {
    const inline = { itemId: 'i', body: { kind: 'message', blocks: [{ type: 'tool-call', name: 'Agent', callId: 'toolu_1', input: { prompt: 'Inline prompt' } }] } }
    expect(subagentPrompt([inline, rosterRow], 'sub-1')).toBe('Inline prompt')
  })

  it('projects only the subagent rows and keeps the roster entry fields', () => {
    const scoped = projectJournalItems(scopeJournalToSubagent(journal, 'sub-1'), { sessionId: 'test-subagent' })
    expect(scoped.items.map((i) => i.itemId)).toEqual(['k1'])
    const all = projectJournalItems(journal, { sessionId: 'test-subagent-all' })
    const entry = subagentEntries(all.items).get('sub-1')
    expect(entry).toMatchObject({ id: 'sub-1', label: 'Fix bubble', state: 'working', run: 'toolu_1' })
  })

  it('keeps the previous map while its pairs are unchanged', () => {
    const prev = new Map([['a', '1']])
    expect(stableStringMap(prev, new Map([['a', '1']]))).toBe(prev)
    const next = new Map([['a', '2']])
    expect(stableStringMap(prev, next)).toBe(next)
    expect(stableStringMap(prev, new Map())).not.toBe(prev)
  })
})
