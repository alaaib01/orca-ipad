import { describe, expect, it } from 'vitest'
import { contextPercentage, hasThreadGoal, sessionWindowLabel } from '../src/workbench/agent-chat/session/chatTelemetry'

describe('chat telemetry', () => {
  it('distinguishes missing context from a real zero', () => {
    expect(contextPercentage(null)).toBeNull()
    expect(contextPercentage({})).toBeNull()
    expect(contextPercentage({ windowTokens: 200000 })).toBeNull()
    expect(contextPercentage({ usedTokens: 0, windowTokens: 200000 })).toBe(0)
    expect(contextPercentage({ percentage: 0 })).toBe(0)
  })
  it('prefers finite reported context and otherwise derives from valid token counts', () => {
    expect(contextPercentage({ percentage: 23.6, usedTokens: 0, windowTokens: 200000 })).toBe(24)
    expect(contextPercentage({ percentage: NaN, usedTokens: 30000, windowTokens: 200000 })).toBe(15)
    expect(contextPercentage({ usedTokens: 1, windowTokens: 0 })).toBeNull()
    expect(contextPercentage({ usedTokens: -1, windowTokens: 200000 })).toBeNull()
    expect(contextPercentage({ percentage: 110 })).toBe(100)
    expect(contextPercentage({ percentage: -1 })).toBe(0)
  })
  it('does not invent five-hour windows for other providers', () => {
    expect(sessionWindowLabel(300)).toBe('5h limit')
    expect(sessionWindowLabel(60)).toBe('1h limit')
    expect(sessionWindowLabel(1440)).toBe('1d limit')
    expect(sessionWindowLabel(30)).toBe('30m limit')
    expect(sessionWindowLabel(0)).toBe('Session limit')
  })
  it('does not show a pinned goal strip for an empty objective', () => {
    expect(hasThreadGoal(null)).toBe(false)
    expect(hasThreadGoal({ objective: '  ' })).toBe(false)
    expect(hasThreadGoal({ objective: 'Fix chat' })).toBe(true)
  })
})
