import { useEffect, useMemo, useRef, useState } from 'react'
import { agentApi } from '@/rpc'
import { normalizeProviderLimits, getProviderWindowSections, type RateLimitWindow } from '@/pages/fork/usage/types'
import { sessionWindowLabel } from './chatTelemetry'

export interface ChatQuotaWindow {
  key: string
  label: string
  window: RateLimitWindow
}

export function chatQuotaWindows(raw: unknown, providerId: string): ChatQuotaWindow[] {
  const limits = normalizeProviderLimits(raw, providerId)
  if (!limits) return []
  return getProviderWindowSections(limits).filter((section) => Number.isFinite(section.window.usedPercent)).map((section) => ({
    key: section.key,
    label: section.key === 'session' ? sessionWindowLabel(section.window.windowMinutes) : section.label,
    window: section.window
  }))
}

export function quotaRemaining(window: RateLimitWindow): number {
  return Math.max(0, Math.min(100, 100 - Math.round(window.usedPercent)))
}

export function mostConstrainedQuota(windows: readonly ChatQuotaWindow[]): ChatQuotaWindow | null {
  return windows.reduce<ChatQuotaWindow | null>((worst, next) =>
    worst === null || quotaRemaining(next.window) < quotaRemaining(worst.window) ? next : worst, null)
}

/** Prefer the structured timestamp to a provider-localized description. */
export function quotaResetLabel(window: RateLimitWindow): string | null {
  const timestamp = window.resetsAt
  if (typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0) {
    const date = new Date(timestamp > 1e12 ? timestamp : timestamp * 1000)
    if (Number.isFinite(date.getTime())) {
      return new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(date)
    }
  }
  return window.resetDescription?.trim() || null
}

interface UsageState {
  key: string
  data: Record<string, unknown> | null
  error: string | null
  loading: boolean
  loaded: boolean
}

export function useChatAccountUsage({ sessionId, providerId, connected, streaming = false, enabled = true }: {
  sessionId: string | null
  providerId: string
  connected: boolean
  streaming?: boolean
  enabled?: boolean
}) {
  const key = sessionId ? `${providerId}:${sessionId}` : null
  const [state, setState] = useState<UsageState | null>(null)
  const [revision, setRevision] = useState(0)
  const previous = useRef({ key, streaming })
  const refresh = () => setRevision((n) => n + 1)

  useEffect(() => {
    const before = previous.current
    previous.current = { key, streaming }
    if (enabled && connected && key && before.key === key && before.streaming && !streaming) setRevision((n) => n + 1)
  }, [key, streaming, enabled, connected])

  useEffect(() => {
    if (!enabled || !connected || !key || !sessionId) return
    let current = true
    setState((old) => ({ key, data: old?.key === key ? old.data : null, error: null, loading: true, loaded: old?.key === key && old.loaded }))
    void agentApi.accountUsage(sessionId).then((data) => {
      if (current) setState({ key, data, error: null, loading: false, loaded: true })
    }).catch((err) => {
      if (current) setState({ key, data: null, error: err instanceof Error ? err.message : 'Failed to load account usage', loading: false, loaded: true })
    })
    return () => { current = false }
  }, [key, sessionId, connected, enabled, revision])

  const current = enabled && connected && state?.key === key ? state : null
  const data = current?.data ?? null
  const windows = useMemo(() => chatQuotaWindows(data?.status === 'ok' ? data.rateLimits : null, providerId), [data, providerId])
  return {
    data, windows, connected,
    loading: Boolean(enabled && connected && sessionId && (!current || current.loading)),
    loaded: current?.loaded ?? false,
    error: current?.error ?? null,
    refresh
  }
}
export type ChatAccountUsage = ReturnType<typeof useChatAccountUsage>
