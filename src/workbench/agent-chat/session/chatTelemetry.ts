import type { AgentSessionContextUsage } from '@/rpc'

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * The host writes context as facts (orca-new `agent-session-context-usage.ts`): `used` is a provider
 * `report`, a bare `percentage`, an `estimate` from the last response's token usage (measured against
 * `window`), or `unknown` after compaction/reset/model change. Mirrors the desktop summary
 * (`summarizeStructuredAgentContextFacts`). A live event may carry only one part, so `previous`
 * supplies the window an estimate needs.
 */
function summarizeContextFacts(
  facts: Record<string, unknown>,
  previous: AgentSessionContextUsage | null | undefined,
): AgentSessionContextUsage | null {
  const used = facts.used && typeof facts.used === 'object' ? (facts.used as Record<string, unknown>) : null
  const windowFact = facts.window && typeof facts.window === 'object' ? (facts.window as Record<string, unknown>) : null
  const windowTokens = finiteNumber(windowFact?.tokens) ?? previous?.windowTokens
  if (!used) {
    // Only the window changed: re-measure the last known count against it.
    if (!previous || windowTokens === undefined || windowTokens <= 0) return previous ?? null
    const prevUsed = previous.usedTokens
    return prevUsed === undefined
      ? previous
      : { ...previous, windowTokens, percentage: Math.round((prevUsed / windowTokens) * 100) }
  }
  if (used.kind === 'report') {
    return readFlatContextUsage({
      usedTokens: used.usedTokens,
      windowTokens: used.windowTokens,
      percentage: used.percentage,
      autoCompactAtTokens: used.autoCompactAtTokens,
      categories: used.categories,
    })
  }
  if (used.kind === 'percentage') {
    const percentage = finiteNumber(used.percentage)
    return percentage === undefined ? null : { percentage: Math.round(percentage) }
  }
  if (used.kind !== 'estimate' || !windowTokens || windowTokens <= 0) return null
  const usage = used.usage && typeof used.usage === 'object' ? (used.usage as Record<string, unknown>) : {}
  const inputTokens = finiteNumber(usage.inputTokens) ?? 0
  const cacheCreation = finiteNumber(usage.cacheCreationInputTokens) ?? 0
  const cacheRead = finiteNumber(usage.cacheReadInputTokens) ?? 0
  const usedTokens = inputTokens + cacheCreation + cacheRead
  return {
    usedTokens,
    windowTokens,
    percentage: Math.round((usedTokens / windowTokens) * 100),
    inputTokens,
    cacheReadTokens: cacheRead,
    outputTokens: finiteNumber(usage.outputTokens),
    estimated: true,
  }
}

/** Accept the host facts shape, the legacy flat shape and the options.current envelope, not guessed provider values. */
export function readContextUsage(
  raw: unknown,
  previous?: AgentSessionContextUsage | null,
): AgentSessionContextUsage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  const value = 'current' in obj ? obj.current : obj
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if ('used' in record || 'window' in record) return summarizeContextFacts(record, previous)
  return readFlatContextUsage(record)
}

function readFlatContextUsage(value: Record<string, unknown>): AgentSessionContextUsage | null {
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
