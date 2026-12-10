import { describe, expect, it } from 'vitest'
import { chooseContextReport, formatContextTokens, readContextUsage } from '../src/workbench/agent-chat/session/chatTelemetry'
import { mostConstrainedQuota, quotaRemaining, quotaResetLabel, type ChatQuotaWindow } from '../src/workbench/agent-chat/session/useChatAccountUsage'

describe('chat metric presentation', () => {
  it('accepts a direct context report or a current envelope without inventing values', () => {
    expect(readContextUsage({ current: { usedTokens: 10, windowTokens: 100 } })).toEqual({ usedTokens: 10, windowTokens: 100 })
    expect(readContextUsage({ percentage: 0 })).toEqual({ percentage: 0 })
    expect(readContextUsage({ current: null })).toBeNull()
    expect(readContextUsage({ unknown: 10 })).toBeNull()
  })
  it('reads the host context facts shape like the desktop summary', () => {
    const report = { kind: 'report', model: 'm', usedTokens: 50_000, windowTokens: 200_000, percentage: 25, categories: [], capturedAt: 1 }
    expect(readContextUsage({ current: { used: report } })).toEqual({ usedTokens: 50_000, windowTokens: 200_000, percentage: 25 })
    expect(readContextUsage({ used: { kind: 'percentage', percentage: 41.6, capturedAt: 1 } })).toEqual({ percentage: 42 })
    const estimate = { kind: 'estimate', capturedAt: 2, usage: { inputTokens: 1_000, cacheCreationInputTokens: 9_000, cacheReadInputTokens: 10_000, outputTokens: 500 } }
    expect(readContextUsage({ used: estimate, window: { tokens: 200_000, capturedAt: 1 } })).toMatchObject({ usedTokens: 20_000, windowTokens: 200_000, percentage: 10, estimated: true })
    // An estimate with no window anywhere cannot be measured.
    expect(readContextUsage({ used: estimate })).toBeNull()
    // A live event carrying only `used` keeps the window from the previous value.
    expect(readContextUsage({ used: estimate }, { windowTokens: 100_000 })).toMatchObject({ percentage: 20 })
    // A window-only event re-measures the previous count.
    expect(readContextUsage({ window: { tokens: 400_000, capturedAt: 3 } }, { usedTokens: 20_000, windowTokens: 200_000, percentage: 10 })).toMatchObject({ windowTokens: 400_000, percentage: 5 })
    // Compaction / reset: unknown until restated.
    expect(readContextUsage({ used: { kind: 'unknown', capturedAt: 4 } })).toBeNull()
  })
  it('labels historical reports without merging stale token counts into live reports', () => {
    expect(chooseContextReport(null, { percentage: 12 }, { percentage: 8 })).toEqual({ usage: { percentage: 12 }, historical: true })
    expect(chooseContextReport({ inputTokens: 3 }, { percentage: 80 }, null)).toEqual({ usage: { inputTokens: 3 }, historical: false })
    expect(chooseContextReport(null, null, null)).toEqual({ usage: null, historical: false })
    expect(readContextUsage({ usedTokens: -2, windowTokens: 0, categories: [null, { name: 'valid', tokens: 12 }] })).toEqual({ categories: [{name: 'valid', tokens: 12}] })
    expect(formatContextTokens(41)).toBe('41')
    expect(formatContextTokens(12000)).toBe('12k')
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
