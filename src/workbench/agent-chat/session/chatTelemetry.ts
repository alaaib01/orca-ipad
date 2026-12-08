import type { AgentSessionContextUsage } from '@/rpc'

/** Accept the direct journal shape and the options.current envelope, not guessed provider values. */
export function readContextUsage(raw: unknown): AgentSessionContextUsage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  const value = 'current' in obj ? obj.current : obj
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const result = { ...value } as AgentSessionContextUsage
  const numeric = ['usedTokens', 'windowTokens', 'percentage', 'autoCompactAtTokens', 'inputTokens', 'outputTokens', 'cachedTokens', 'cacheReadTokens']
  for (const key of numeric) {
    const n = result[key]
    if (typeof n !== 'number' || !Number.isFinite(n) || (key !== 'percentage' && n < 0) || ((key === 'windowTokens' || key === 'autoCompactAtTokens') && n === 0)) delete result[key]
  }
  const categories = Array.isArray(result.categories) ? result.categories.filter((entry) => entry && typeof entry.name === 'string' && typeof entry.tokens === 'number' && Number.isFinite(entry.tokens) && entry.tokens >= 0) : []
  if (categories.length) result.categories = categories
  else delete result.categories
  return numeric.some((key) => typeof result[key] === 'number') || categories.length ? result : null
}

/** Keep absent telemetry distinct from a real zero, in both the header and modal. */
export function contextPercentage(usage: {
  percentage?: number | null
  usedTokens?: number | null
  windowTokens?: number | null
} | null | undefined): number | null {
  const reported = usage?.percentage
  if (typeof reported === 'number' && Number.isFinite(reported)) {
    return Math.min(100, Math.max(0, Math.round(reported)))
  }
  const used = usage?.usedTokens
  const window = usage?.windowTokens
  if (typeof used !== 'number' || !Number.isFinite(used) || used < 0 ||
      typeof window !== 'number' || !Number.isFinite(window) || window <= 0) return null
  return Math.min(100, Math.round((used / window) * 100))
}

/** Providers do not all use a five-hour rolling window. */
export function sessionWindowLabel(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return 'Session limit'
  if (minutes % 1440 === 0) return `${minutes / 1440}d limit`
  if (minutes % 60 === 0) return `${minutes / 60}h limit`
  return `${minutes}m limit`
}

export function hasThreadGoal(goal: { objective: string } | null | undefined): boolean {
  return Boolean(goal?.objective?.trim())
}

export type ContextRefreshResult = 'reported' | 'missing' | 'failed'

/** Context snapshots are not cumulative billable token counts. Prefer real reported values. */
export function chooseContextReport(live: AgentSessionContextUsage | null | undefined, history: AgentSessionContextUsage | null | undefined, journal: AgentSessionContextUsage | null | undefined): { usage: AgentSessionContextUsage | null; historical: boolean } {
  const current = readContextUsage(live)
  if (current) return { usage: current, historical: false }
  const previous = readContextUsage(history) ?? readContextUsage(journal)
  return { usage: previous, historical: previous !== null }
}

export function formatContextTokens(tokens: number): string {
  if (tokens < 1000) return Math.round(tokens).toLocaleString('en-US')
  if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(tokens < 10000 ? 1 : 0).replace(/\.0$/, '')}k`
  return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, '')}m`
}
