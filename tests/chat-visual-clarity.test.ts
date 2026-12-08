import { describe, expect, it } from 'vitest'
import { readContextUsage } from '../src/workbench/agent-chat/session/chatTelemetry'
import { mostConstrainedQuota, quotaRemaining, quotaResetLabel, type ChatQuotaWindow } from '../src/workbench/agent-chat/session/useChatAccountUsage'

describe('chat metric presentation', () => {
  it('accepts a direct context report or a current envelope without inventing values', () => {
    expect(readContextUsage({ current: { usedTokens: 10, windowTokens: 100 } })).toEqual({ usedTokens: 10, windowTokens: 100 })
    expect(readContextUsage({ percentage: 0 })).toEqual({ percentage: 0 })
    expect(readContextUsage({ current: null })).toBeNull()
    expect(readContextUsage({ unknown: 10 })).toBeNull()
  })
  it('surfaces the most constrained actual quota', () => {
    const windows: ChatQuotaWindow[] = [
      { key: 'session', label: '5h limit', window: { usedPercent: 1, windowMinutes: 300, resetsAt: null, resetDescription: null } },
      { key: 'weekly', label: 'Weekly', window: { usedPercent: 91, windowMinutes: 10080, resetsAt: null, resetDescription: null } }
    ]
    expect(mostConstrainedQuota(windows)?.key).toBe('weekly')
    expect(quotaRemaining(windows[1].window)).toBe(9)
    expect(mostConstrainedQuota([])).toBeNull()
  })
  it('prefers a real reset timestamp over provider-localized copy', () => {
    const window = { usedPercent: 1, windowMinutes: 300, resetsAt: 1796724000, resetDescription: 'provider text' }
    expect(quotaResetLabel(window)).not.toBe('provider text')
    expect(quotaResetLabel({ ...window, resetsAt: null })).toBe('provider text')
  })
})
