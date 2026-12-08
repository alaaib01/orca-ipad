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
