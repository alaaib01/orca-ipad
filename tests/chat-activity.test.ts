import { describe, expect, it } from 'vitest'
import { journalActivity, sessionActivityLabel, turnActivityLabel } from '../src/workbench/agent-chat/session/chatActivity'
import { readBookmarks, toggleBookmark, MAX_BOOKMARKS } from '../src/workbench/agent-chat/session/bookmarks'
import type { ProjectedMessage, ProjectedToolCall } from '../src/workbench/agent-chat/types'

const tool: ProjectedToolCall = { kind: 'tool-call', itemId: 't1', callId: 'call', sequence: 1, observedAt: 1, name: 'bash', state: 'running' }
const message: ProjectedMessage = { kind: 'message', itemId: 'm', sequence: 2, observedAt: 2, role: 'assistant', text: '', inlineTools: [tool], skills: [{name: 'review', path: '/review'}] }

describe('session activity', () => {
  it('deduplicates inline and standalone tool calls and uses latest state', () => {
    const activity = journalActivity([message, { ...tool, itemId: 't2', sequence: 3, state: 'failed' }])
    expect(activity.tools).toHaveLength(1)
    expect(activity.tools[0]?.state).toBe('failed')
    expect(activity.skills).toEqual([{name: 'review', path: '/review'}])
  })
  it('reports actions and failures without making up progress', () => {
    expect(turnActivityLabel([{ kind: 'run', key: 'run', calls: [{ ...tool, state: 'failed' }] }])).toBe('1 tool · 1 failed')
  })
  it('prioritizes actionable requests over a running label', () => {
    const base = { sessionId: 's', reconnecting: false, loading: false, streaming: true, approvals: 0, questions: 0 }
    expect(sessionActivityLabel(base)).toBe('Working')
    expect(sessionActivityLabel({...base, approvals: 1})).toBe('Approval needed')
    expect(sessionActivityLabel({...base, reconnecting: true})).toBe('Reconnecting')
    expect(sessionActivityLabel({...base, connected: false})).toBe('Disconnected')
    expect(sessionActivityLabel({...base, streaming: false, lastTurn: {state: 'failed'}})).toBe('Last turn failed')
  })
})
describe('local bookmarks', () => {
  it('toggles and bounds bookmarks', () => {
    expect(toggleBookmark(['a'], 'a')).toEqual([])
    expect(toggleBookmark(['a'], 'b')).toEqual(['b', 'a'])
    expect(toggleBookmark(Array.from({length: MAX_BOOKMARKS}, (_, i) => String(i)), 'new')).toHaveLength(MAX_BOOKMARKS)
  })
  it('handles unavailable or malformed storage', () => {
    expect(readBookmarks(null, 's')).toEqual([])
    expect(readBookmarks({getItem: () => 'bad', setItem() {}, removeItem() {}}, 's')).toEqual([])
  })
})
