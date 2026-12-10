import { describe, expect, it } from 'vitest'
import type { AgentSessionStatusSummary } from '../src/rpc'
import { buildAwayDigest, digestIsEmpty, formatAway } from '../src/components/away/awayDigest'

const SINCE = 1_000_000
const NOW = SINCE + 2 * 60 * 60_000
const s = (id: string, over: Partial<AgentSessionStatusSummary>): AgentSessionStatusSummary => ({
  sessionId: id,
  workspaceId: 'w',
  agent: 'claude',
  status: 'idle',
  ...over
})

describe('buildAwayDigest', () => {
  const sessions = [
    s('wait', { status: 'attention', statusStartedAt: SINCE - 5 }),
    s('done', { statusStartedAt: SINCE + 10, turnOutcome: 'success' }),
    s('old', { statusStartedAt: SINCE - 10, turnOutcome: 'success' }),
    s('fail', { statusStartedAt: SINCE + 20, turnOutcome: 'interruption' }),
    s('busy', { status: 'working' })
  ]
  const runs = [
    { runId: 'r1', planId: 'p', title: 'Task: A', outcome: 'done' as const, at: SINCE + 5 },
    { runId: 'r0', planId: 'p', title: 'Task: B', outcome: 'failed' as const, at: SINCE - 5 }
  ]

  it('sorts chats into waiting, finished, failed and working since the time away', () => {
    const d = buildAwayDigest(SINCE, NOW, sessions, runs)
    expect(d.waiting.map((r) => r.session.sessionId)).toEqual(['wait'])
    expect(d.finished.map((r) => r.session.sessionId)).toEqual(['done'])
    expect(d.failed.map((r) => r.session.sessionId)).toEqual(['fail'])
    expect(d.working).toBe(1)
    expect(d.runs.map((r) => r.runId)).toEqual(['r1'])
    expect(d.awayMs).toBe(NOW - SINCE)
    expect(digestIsEmpty(d)).toBe(false)
  })

  it('is empty when nothing happened', () => {
    expect(digestIsEmpty(buildAwayDigest(SINCE, NOW, [s('busy', { status: 'working' })], []))).toBe(true)
  })
})

describe('formatAway', () => {
  it('reads naturally', () => {
    expect(formatAway(35 * 60_000)).toBe('35 min')
    expect(formatAway(134 * 60_000)).toBe('2 h 14 min')
    expect(formatAway(3 * 60 * 60_000)).toBe('3 h')
    expect(formatAway(76 * 60 * 60_000)).toBe('3 d 4 h')
  })
})
