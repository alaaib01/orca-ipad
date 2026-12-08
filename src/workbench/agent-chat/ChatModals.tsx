import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Bot,
  ExternalLink,
  Gauge,
  History,
  Pause,
  Play,
  Plug,
  RefreshCw,
  Search,
  Sparkles,
  Target,
  Trash2
} from 'lucide-react'
import {
  agentApi,
  type AgentJournalThreadGoal,
  type AgentSessionContextUsage,
  type AgentSessionMcpServer
} from '@/rpc'
import { nativeBridge } from '@/native/bridge'
import { safeHttpUrl } from '@/components/safeUrl'
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  IconButton,
  LoadingState,
  Modal,
  StatusDot,
  cn
} from '@/components/ui'
import { formatAgentName } from './types'
import { contextPercentage, sessionWindowLabel } from './session/chatTelemetry'
import {
  normalizeProviderLimits,
  type RateLimitWindow
} from '@/pages/fork/usage/types'

/** Matches AGENT_SESSION_THREAD_GOAL_OBJECTIVE_MAX_LENGTH in the host wire contract. */
const THREAD_GOAL_OBJECTIVE_MAX_LENGTH = 4000

const MODAL_INPUT_CLASS =
  'w-full min-h-[44px] px-3 rounded-[10px] bg-card border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40'

/* --------------------------- Context Usage Modal -------------------------- */

export function ContextUsageModal({
  open,
  onClose,
  usage,
  canCompact,
  onCompact,
  onRefresh,
  compactBlocked = false,
  supportsInstructions = true
}: {
  open: boolean
  onClose: () => void
  usage: AgentSessionContextUsage | null
  canCompact: boolean
  onCompact: (instructions?: string) => void
  onRefresh?: () => Promise<boolean>
  compactBlocked?: boolean
  supportsInstructions?: boolean
}) {
  const [refreshing, setRefreshing] = useState(false)
  const [refreshFailed, setRefreshFailed] = useState(false)
  const [instructions, setInstructions] = useState('')
  useEffect(() => {
    if (open) {
      setInstructions('')
      setRefreshFailed(false)
    }
  }, [open])
  const used = typeof usage?.usedTokens === 'number' ? usage.usedTokens : null
  const windowTokens = typeof usage?.windowTokens === 'number' ? usage.windowTokens : null
  const remainingTokens =
    used !== null && windowTokens !== null && windowTokens > 0
      ? Math.max(0, windowTokens - used)
      : null
  const usageRaw = usage as Record<string, unknown> | null
  const inputTokens = typeof usageRaw?.inputTokens === 'number' ? usageRaw.inputTokens : null
  const outputTokens = typeof usageRaw?.outputTokens === 'number' ? usageRaw.outputTokens : null
  const cachedTokens =
    typeof usageRaw?.cachedTokens === 'number'
      ? usageRaw.cachedTokens
      : typeof usageRaw?.cacheReadTokens === 'number'
        ? usageRaw.cacheReadTokens
        : null
  const autoCompactAt =
    typeof usage?.autoCompactAtTokens === 'number' && usage.autoCompactAtTokens > 0
      ? usage.autoCompactAtTokens
      : null
  const pct = contextPercentage(usage)
  const remainingPct = pct === null ? null : 100 - pct

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Context Window"
      maxWidthClass="max-w-md"
      footer={
        canCompact ? (
          <Button
            size="touch"
            variant="primary"
            icon={<Sparkles className="w-3.5 h-3.5" />}
            disabled={compactBlocked}
            onClick={() => {
              onCompact(supportsInstructions ? instructions.trim() || undefined : undefined)
              setInstructions('')
              onClose()
            }}
          >
            Compact Context
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">Latest reported context window; not lifetime token usage.</span>
          {onRefresh && <Button size="xs" variant="secondary" loading={refreshing} className="pointer-coarse:min-h-11 shrink-0" icon={<RefreshCw className="w-3.5 h-3.5" />} onClick={async () => {
            setRefreshing(true)
            setRefreshFailed(false)
            try { setRefreshFailed(!(await onRefresh())) } catch { setRefreshFailed(true) } finally { setRefreshing(false) }
          }}>Refresh</Button>}
        </div>
        {refreshFailed && <p role="status" className="text-xs text-warning-text">Could not refresh remote context. Any visible values are the last reported snapshot.</p>}
        <div className="rounded-[12px] border border-border bg-card p-3.5 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">Context Window Utilization</span>
            <span className="font-mono font-semibold text-foreground tabular-nums">
              {pct === null ? 'Unavailable' : `${pct}% used · ${remainingPct}% left`}
            </span>
          </div>
          {pct === null ? (
            <p className="text-xs text-muted-foreground">
              The remote session has not reported context utilization. It may become available
              after a response, or may not be supported by this provider.
            </p>
          ) : (
            <div className="h-2 rounded-full bg-surface overflow-hidden">
              <div
                className={cn(
                  'h-full rounded-full transition-all',
                  pct >= 85 ? 'bg-destructive' : pct >= 65 ? 'bg-warning' : 'bg-ai-action'
                )}
                style={{ width: `${pct}%` }}
              />
            </div>
          )}
          <div className="flex items-center justify-between text-[11px] font-mono text-muted-foreground tabular-nums">
            <span>{used !== null ? `${(used / 1000).toFixed(1)}k used` : 'N/A'}</span>
            <span>
              {remainingTokens !== null
                ? `${(remainingTokens / 1000).toFixed(1)}k free`
                : ''}
              {windowTokens !== null && windowTokens > 0
                ? `${remainingTokens !== null ? ' / ' : ''}${(windowTokens / 1000).toFixed(0)}k window`
                : ''}
            </span>
          </div>
          {(inputTokens !== null || outputTokens !== null || cachedTokens !== null) && (
            <div className="grid grid-cols-3 gap-1.5 pt-1.5 border-t border-border/60 text-[11px] font-mono tabular-nums">
              {inputTokens !== null && (
                <div className="rounded-[7px] bg-surface/70 px-2 py-1">
                  <div className="text-[9.5px] uppercase text-muted-foreground">Input</div>
                  <div className="text-foreground">{(inputTokens / 1000).toFixed(1)}k</div>
                </div>
              )}
              {outputTokens !== null && (
                <div className="rounded-[7px] bg-surface/70 px-2 py-1">
                  <div className="text-[9.5px] uppercase text-muted-foreground">Output</div>
                  <div className="text-foreground">{(outputTokens / 1000).toFixed(1)}k</div>
                </div>
              )}
              {cachedTokens !== null && (
                <div className="rounded-[7px] bg-surface/70 px-2 py-1">
                  <div className="text-[9.5px] uppercase text-muted-foreground">Cached</div>
                  <div className="text-foreground">{(cachedTokens / 1000).toFixed(1)}k</div>
                </div>
              )}
            </div>
          )}
          {autoCompactAt !== null ? (
            <div className="text-[11px] text-muted-foreground">
              Auto-compacts at {(autoCompactAt / 1000).toFixed(0)}k tokens
            </div>
          ) : null}
        </div>

        {usage?.categories && usage.categories.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Breakdown
            </div>
            {usage.categories.map((cat) => (
              <div
                key={cat.name}
                className="flex items-center justify-between px-3 py-1.5 rounded-[8px] bg-surface text-xs"
              >
                <span className="text-foreground">{cat.label || cat.name}</span>
                <span className="font-mono text-muted-foreground">
                  {(cat.tokens / 1000).toFixed(1)}k{typeof cat.percentage === 'number' && Number.isFinite(cat.percentage) ? ` · ${Math.round(cat.percentage)}%` : ''}
                </span>
              </div>
            ))}
          </div>
        )}

        {canCompact && compactBlocked && <p className="text-xs text-muted-foreground">Compaction is available when the host is connected and the agent is idle.</p>}
        {canCompact && supportsInstructions && (
          <div className="space-y-1">
            <label
              htmlFor="context-compaction-focus"
              className="text-[11px] font-medium text-muted-foreground"
            >
              Compaction Focus (optional)
            </label>
            <input
              id="context-compaction-focus"
              type="text"
              aria-label="Compaction focus"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="e.g. Preserve decisions about API schema and test failures"
              className={MODAL_INPUT_CLASS}
            />
          </div>
        )}
      </div>
    </Modal>
  )
}

/* ----------------------------- MCP Servers Modal -------------------------- */

export function McpServersModal({
  open,
  onClose,
  sessionId
}: {
  open: boolean
  onClose: () => void
  sessionId: string | null
}) {
  const [servers, setServers] = useState<AgentSessionMcpServer[]>([])
  const [status, setStatus] = useState<string>('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [signInUrl, setSignInUrl] = useState<{ server: string; url: string } | null>(null)

  // Monotonic request id: a response applies only if it is still the latest request.
  const seqRef = useRef(0)

  const refresh = useCallback(async (keepError = false) => {
    if (!sessionId) return
    const seq = ++seqRef.current
    setLoading(true)
    if (!keepError) setError(null)
    try {
      const res = await agentApi.mcp(sessionId, { action: 'status' })
      if (seq !== seqRef.current) return
      setStatus(res.status)
      setServers(Array.isArray(res.servers) ? res.servers : [])
      if (res.status === 'failed' && res.message) setError(res.message)
    } catch (err) {
      if (seq !== seqRef.current) return
      setError(err instanceof Error ? err.message : 'Failed to inspect MCP servers')
    } finally {
      if (seq === seqRef.current) setLoading(false)
    }
  }, [sessionId])

  useEffect(() => {
    // Reset per-session state whenever the modal opens or the session changes.
    seqRef.current++
    setServers([])
    setStatus('')
    setError(null)
    setSignInUrl(null)
    setLoading(false)
    if (open && sessionId) void refresh()
    return () => {
      seqRef.current++
    }
  }, [open, sessionId, refresh])

  const runAction = async (
    op:
      | { action: 'reconnect'; server: string }
      | { action: 'toggle'; server: string; enabled: boolean }
      | { action: 'signIn'; server: string }
  ) => {
    if (!sessionId || loading) return
    const seq = ++seqRef.current
    setLoading(true)
    setError(null)
    try {
      const res = await agentApi.mcp(sessionId, op)
      if (seq !== seqRef.current) return
      if (Array.isArray(res.servers)) setServers(res.servers)
      if (res.signIn?.url) {
        setSignInUrl({ server: res.signIn.server, url: res.signIn.url })
      }
      if (res.status === 'failed' && res.message) setError(res.message)
    } catch (err) {
      if (seq !== seqRef.current) return
      setError(err instanceof Error ? err.message : 'MCP action failed')
    }
    if (seq !== seqRef.current) return
    // Re-read live status so the list reflects the action's effect (keeps an action error visible).
    await refresh(true)
  }

  const signInHref = safeHttpUrl(signInUrl?.url)

  return (
    <Modal open={open} onClose={onClose} title="MCP Servers" maxWidthClass="max-w-lg">
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">
            {status === 'not-running'
              ? 'Send a message to start the agent runtime before inspecting live MCP tools.'
              : 'Connected MCP servers for this session'}
          </span>
          <IconButton
            label="Refresh MCP status"
            size="touch"
            disabled={loading}
            onClick={() => void refresh()}
          >
            <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
          </IconButton>
        </div>

        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        {signInUrl && (
          <div className="rounded-[10px] border border-ai-action/40 bg-ai-action/10 p-3 flex items-center justify-between gap-2 text-xs">
            <span className="truncate">Sign in to {signInUrl.server}</span>
            {signInHref ? (
              <a
                href={signInHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 min-h-[44px] font-medium text-ai-action shrink-0"
              >
                Open Auth <ExternalLink className="w-3 h-3" />
              </a>
            ) : (
              <span className="truncate text-muted-foreground">{signInUrl.url}</span>
            )}
          </div>
        )}

        {loading && servers.length === 0 ? (
          <LoadingState label="Querying MCP servers..." />
        ) : servers.length === 0 ? (
          <EmptyState
            icon={<Plug className="w-5 h-5" />}
            title="No MCP servers reported"
            description="Configured MCP servers for this project will appear here."
          />
        ) : (
          <div className="space-y-2 max-h-[50vh] overflow-y-auto orca-scroll">
            {servers.map((srv) => {
              const connected = srv.status === 'connected' || srv.status === 'ready'
              return (
                <div
                  key={srv.name}
                  className="rounded-[10px] border border-border bg-card p-3 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <StatusDot
                        kind={connected ? 'connected' : srv.error ? 'error' : 'idle'}
                        size="xs"
                      />
                      <span className="text-xs font-medium text-foreground truncate">
                        {srv.name}
                      </span>
                      {srv.status && <Badge variant="neutral">{srv.status}</Badge>}
                    </div>
                    {srv.error && (
                      <div className="text-[11px] text-destructive mt-0.5 truncate">
                        {srv.error}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {srv.needsAuth && (
                      <Button
                        size="touch"
                        variant="primary"
                        disabled={loading}
                        onClick={() => void runAction({ action: 'signIn', server: srv.name })}
                      >
                        Sign in
                      </Button>
                    )}
                    <Button
                      size="touch"
                      variant="secondary"
                      disabled={loading}
                      onClick={() => void runAction({ action: 'reconnect', server: srv.name })}
                    >
                      Reconnect
                    </Button>
                    {typeof srv.enabled === 'boolean' && (
                      <Button
                        size="touch"
                        variant="ghost"
                        disabled={loading}
                        onClick={() =>
                          void runAction({
                            action: 'toggle',
                            server: srv.name,
                            enabled: !srv.enabled
                          })
                        }
                      >
                        {srv.enabled ? 'Disable' : 'Enable'}
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Modal>
  )
}

/* ----------------------------- Thread Goal Modal -------------------------- */

export function ThreadGoalModal({
  open,
  onClose,
  goal,
  onSave
}: {
  open: boolean
  onClose: () => void
  goal: AgentJournalThreadGoal | null
  onSave: (
    change:
      | { kind: 'set'; objective: string }
      | { kind: 'status'; status: 'active' | 'paused' }
      | { kind: 'clear' }
  ) => Promise<void>
}) {
  const [draft, setDraft] = useState(goal?.objective ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const goalRef = useRef(goal)
  goalRef.current = goal

  // Reset the draft only when the modal opens, not when the goal object identity changes.
  useEffect(() => {
    if (!open) return
    setDraft(goalRef.current?.objective ?? '')
    setError(null)
    setBusy(false)
  }, [open])

  const submit = async (
    change:
      | { kind: 'set'; objective: string }
      | { kind: 'status'; status: 'active' | 'paused' }
      | { kind: 'clear' }
  ) => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await onSave(change)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save thread goal')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      blockClose={busy}
      title="Thread Goal"
      maxWidthClass="max-w-md"
      footer={
        <div className="flex items-center justify-between w-full gap-2">
          {goal ? (
            <div className="flex items-center gap-1.5">
              <Button
                size="touch"
                variant="secondary"
                disabled={busy}
                icon={
                  goal.status === 'active' ? (
                    <Pause className="w-3 h-3" />
                  ) : (
                    <Play className="w-3 h-3" />
                  )
                }
                onClick={() =>
                  void submit({
                    kind: 'status',
                    status: goal.status === 'active' ? 'paused' : 'active'
                  })
                }
              >
                {goal.status === 'active' ? 'Pause' : 'Resume'}
              </Button>
              <Button
                size="touch"
                variant="danger"
                disabled={busy}
                icon={<Trash2 className="w-3 h-3" />}
                onClick={() => void submit({ kind: 'clear' })}
              >
                Clear
              </Button>
            </div>
          ) : (
            <span />
          )}
          <Button
            size="touch"
            variant="primary"
            loading={busy}
            disabled={busy || !draft.trim()}
            icon={<Target className="w-3.5 h-3.5" />}
            onClick={() => void submit({ kind: 'set', objective: draft.trim() })}
          >
            Set Goal
          </Button>
        </div>
      }
    >
      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">
          Pin a persistent objective so the agent stays aligned across turns and compactions.
        </p>
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
        <textarea
          aria-label="Thread goal"
          value={draft}
          maxLength={THREAD_GOAL_OBJECTIVE_MAX_LENGTH}
          onChange={(e) => setDraft(e.target.value)}
          rows={3}
          placeholder="Describe the goal for this thread..."
          className="w-full px-3 py-2 rounded-[10px] bg-card border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 resize-none"
        />
      </div>
    </Modal>
  )
}

/* ----------------------------- Account Usage Modal ------------------------ */

export function AccountUsageModal({
  open,
  onClose,
  sessionId,
  providerId
}: {
  open: boolean
  onClose: () => void
  sessionId: string | null
  providerId: string
}) {
  const [data, setData] = useState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // False until the first response (or failure) for this open: avoids flashing "unavailable".
  const [loaded, setLoaded] = useState(false)
  const [refreshIndex, setRefreshIndex] = useState(0)

  useEffect(() => {
    // Reset per-session state on open / session change; ignore replies from superseded requests.
    setData(null)
    setError(null)
    setLoading(false)
    setLoaded(false)
    if (!open || !sessionId) return
    let current = true
    setLoading(true)
    void agentApi
      .accountUsage(sessionId)
      .then((res) => {
        if (current) setData(res)
      })
      .catch((err) => {
        if (current) setError(err instanceof Error ? err.message : 'Failed to load account usage')
      })
      .finally(() => {
        if (current) {
          setLoading(false)
          setLoaded(true)
        }
      })
    return () => {
      current = false
    }
  }, [open, sessionId, providerId, refreshIndex])

  const account = (data?.account ?? null) as Record<string, unknown> | null
  const rateLimits = (data?.rateLimits ?? null) as Record<string, unknown> | null
  const [displayMode, setDisplayMode] = useState<'remaining' | 'used'>('remaining')
  const normalizedLimits = rateLimits
    ? normalizeProviderLimits(rateLimits, providerId)
    : null

  const windows: { label: string; window: RateLimitWindow }[] = []
  if (normalizedLimits?.session) windows.push({
    label: sessionWindowLabel(normalizedLimits.session.windowMinutes),
    window: normalizedLimits.session
  })
  if (normalizedLimits?.weekly) windows.push({ label: 'Weekly limit', window: normalizedLimits.weekly })
  if (normalizedLimits?.monthly) windows.push({ label: 'Monthly limit', window: normalizedLimits.monthly })
  if (normalizedLimits?.fableWeekly) windows.push({ label: 'Fable weekly limit', window: normalizedLimits.fableWeekly })
  for (const bucket of normalizedLimits?.buckets ?? []) {
    windows.push({ label: bucket.name, window: bucket })
  }

  const renderWindowBar = (label: string, win: RateLimitWindow, index: number) => {
    const usedPct = Math.max(0, Math.min(100, Math.round(win.usedPercent)))
    const shownPct = displayMode === 'remaining' ? Math.max(0, 100 - usedPct) : usedPct
    const resetText = win.resetDescription
      ? win.resetDescription
      : win.resetsAt
        ? new Date(win.resetsAt > 1e12 ? win.resetsAt : win.resetsAt * 1000).toLocaleString([], {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
          })
        : null
    return (
      <div key={`${label}-${index}`} className="space-y-1">
        <div className="flex items-center justify-between text-[11.5px]">
          <span className="text-muted-foreground">
            {label}
            {resetText ? ` · resets ${resetText}` : ''}
          </span>
          <span className="font-mono font-semibold text-foreground tabular-nums">
            {shownPct}% {displayMode}
          </span>
        </div>
        <div className="h-2 rounded-full bg-surface overflow-hidden">
          <div
            className={cn(
              'h-full rounded-full transition-all',
              usedPct >= 90 ? 'bg-destructive' : usedPct >= 70 ? 'bg-warning' : 'bg-ai-action'
            )}
            style={{ width: `${shownPct}%` }}
          />
        </div>
      </div>
    )
  }

  return (
    <Modal open={open} onClose={onClose} title="Session Account Usage" maxWidthClass="max-w-md"
      footer={<Button size="sm" variant="secondary" disabled={loading || !sessionId} className="pointer-coarse:min-h-11" icon={<RefreshCw className="w-3.5 h-3.5" />} onClick={() => setRefreshIndex((n) => n + 1)}>Refresh usage</Button>}>
      {loading || (Boolean(sessionId) && !loaded) ? (
        <LoadingState label="Checking session rate limits..." />
      ) : error ? (
        <ErrorBanner message={error} />
      ) : data?.status !== 'ok' ? (
        <EmptyState
          icon={<Gauge className="w-5 h-5" />}
          title="Usage unavailable for this session"
          description={String(data?.reason || 'Live session usage is supported on managed accounts.')}
        />
      ) : (
        <div className="space-y-3 text-xs">
          {account && (
            <div className="rounded-[10px] border border-border bg-card p-3 flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Account</span>
              <span className="font-medium text-foreground truncate">
                {String(account.displayName || account.email || account.kind || 'Active')}
              </span>
            </div>
          )}
          {windows.length > 0 ? (
            <div className="rounded-[10px] border border-border bg-card p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Subscription Limits
                </span>
                <div className="inline-flex rounded-[7px] border border-border bg-surface p-0.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => setDisplayMode('remaining')}
                    className={cn(
                      'px-2 py-0.5 rounded-[5px] cursor-pointer transition-colors',
                      displayMode === 'remaining'
                        ? 'bg-card text-foreground font-medium'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    Remaining
                  </button>
                  <button
                    type="button"
                    onClick={() => setDisplayMode('used')}
                    className={cn(
                      'px-2 py-0.5 rounded-[5px] cursor-pointer transition-colors',
                      displayMode === 'used'
                        ? 'bg-card text-foreground font-medium'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    Used
                  </button>
                </div>
              </div>
              {windows.map(({ label, window }, index) => renderWindowBar(label, window, index))}
            </div>
          ) : (
            <EmptyState
              icon={<Gauge className="w-5 h-5" />}
              title="No quota windows reported"
              description="The provider has not returned supported subscription quota data for this session."
            />
          )}
        </div>
      )}
    </Modal>
  )
}

/* ------------------------------ Rewind Modal ------------------------------ */

export function RewindConfirmModal({
  open,
  onClose,
  canRestoreFiles,
  reason,
  busy,
  onConfirm
}: {
  open: boolean
  onClose: () => void
  canRestoreFiles: boolean
  reason?: string
  busy?: boolean
  onConfirm: (restoreFiles: boolean) => void
}) {
  const [restoreFiles, setRestoreFiles] = useState(false)

  useEffect(() => {
    if (open) setRestoreFiles(false)
  }, [open])

  return (
    <Modal
      open={open}
      onClose={onClose}
      blockClose={Boolean(busy)}
      title="Rewind Conversation"
      maxWidthClass="max-w-sm"
      footer={
        <>
          <Button size="touch" variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="touch"
            disabled={busy}
            variant="danger"
            loading={busy}
            icon={<History className="w-3.5 h-3.5" />}
            onClick={() => onConfirm(canRestoreFiles && restoreFiles)}
          >
            Rewind
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        <p className="text-muted-foreground leading-relaxed">
          Rewind the conversation back to this message. Later messages in this branch will be
          discarded.
        </p>
        {canRestoreFiles ? (
          <label className="flex items-start gap-2.5 p-2.5 rounded-[9px] border border-border bg-card cursor-pointer">
            <input
              type="checkbox"
              checked={restoreFiles}
              onChange={(e) => setRestoreFiles(e.target.checked)}
              className="mt-0.5"
            />
            <div>
              <div className="font-medium text-foreground">Restore workspace files too</div>
              <div className="text-[11px] text-muted-foreground">
                Roll back file edits made after this checkpoint.
              </div>
            </div>
          </label>
        ) : (
          reason && <div className="text-[11px] text-muted-foreground">Files: {reason}</div>
        )}
      </div>
    </Modal>
  )
}

/* ----------------------------- AI Vault Modal ----------------------------- */

interface VaultSessionRow {
  id: string
  sessionId?: string
  providerSessionId?: string
  title?: string
  agent?: string
  agentId?: string
  owned?: boolean
  isStructured?: boolean
  updatedAt?: string | number
}

export function ChatVaultModal({
  open,
  onClose,
  cwd,
  worktreeSelector,
  onOpenOwnedSession,
  onImportCliSession
}: {
  open: boolean
  onClose: () => void
  cwd?: string
  worktreeSelector?: string
  onOpenOwnedSession: (sessionId: string, title: string, agentId: string) => void
  onImportCliSession: (providerSessionId: string, agentId: string, title: string) => Promise<void>
}) {
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<VaultSessionRow[]>([])
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const loadSeqRef = useRef(0)

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current
    setLoading(true)
    setError(null)
    try {
      const res = query.trim()
        ? await agentApi.searchVaultSessions(query.trim(), cwd ? [cwd] : undefined)
        : await agentApi.listVaultSessions(cwd ? [cwd] : undefined, 30)
      if (seq !== loadSeqRef.current) return
      const list = Array.isArray(res)
        ? res
        : Array.isArray((res as { sessions?: unknown[] })?.sessions)
          ? (res as { sessions: unknown[] }).sessions
          : Array.isArray((res as { results?: unknown[] })?.results)
            ? (res as { results: unknown[] }).results
            : []
      setRows(list as VaultSessionRow[])
    } catch (err) {
      if (seq !== loadSeqRef.current) return
      setError(err instanceof Error ? err.message : 'Failed to load AI Vault')
      setRows([])
    } finally {
      if (seq === loadSeqRef.current) setLoading(false)
    }
  }, [cwd, query])

  useEffect(() => {
    if (!open) {
      // Closing resets the search and drops any in-flight response.
      loadSeqRef.current++
      setQuery('')
      setRows([])
      setLoading(false)
      setError(null)
      return
    }
    const t = setTimeout(() => void load(), query ? 220 : 0)
    return () => {
      clearTimeout(t)
      // Invalidate a pending response when the query changes or the modal closes.
      loadSeqRef.current++
    }
  }, [open, query, load])

  const handleSelect = async (row: VaultSessionRow) => {
    if (busyId) return
    const id = row.sessionId || row.id
    const providerId = row.providerSessionId || id
    const agent = (row.agent || row.agentId || 'claude').toLowerCase()
    const title = row.title || `${formatAgentName(agent)} · resumed`
    if (!id) return

    setBusyId(id)
    setError(null)
    try {
      if (row.owned || row.isStructured) {
        await agentApi.reveal(id).catch(() => {})
        nativeBridge.haptic('light')
        onOpenOwnedSession(id, title, agent)
        onClose()
      } else {
        if (!worktreeSelector) {
          throw new Error('Select a workspace in the sidebar before importing a CLI session.')
        }
        await onImportCliSession(providerId, agent, title)
        nativeBridge.haptic('success')
        onClose()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resume session')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Resume from AI Vault" maxWidthClass="max-w-lg">
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            aria-label="Search past conversations"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search past conversations..."
            className={cn(MODAL_INPUT_CLASS, 'pl-9')}
          />
        </div>

        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        {loading ? (
          <LoadingState label="Loading AI Vault sessions..." />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<History className="w-5 h-5" />}
            title="No saved sessions found"
            description="Your structured chats and CLI agent sessions appear here."
          />
        ) : (
          <div className="space-y-1.5 max-h-[52vh] overflow-y-auto orca-scroll pr-0.5">
            {rows.map((row) => {
              const id = row.sessionId || row.id
              const agent = (row.agent || row.agentId || 'claude').toLowerCase()
              return (
                <button
                  key={`${agent}-${id}`}
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => void handleSelect(row)}
                  aria-label={`Resume ${row.title || id}`}
                  className="w-full min-h-[44px] text-left px-3 py-2.5 rounded-[10px] border border-border bg-card hover:bg-surface cursor-pointer transition-colors flex items-center justify-between gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <Bot className="w-3.5 h-3.5 text-ai-action shrink-0" />
                      <span className="text-xs font-medium text-foreground truncate">
                        {row.title || id}
                      </span>
                    </div>
                    <div className="text-[10.5px] font-mono text-muted-foreground truncate mt-0.5">
                      {id}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {row.owned || row.isStructured ? (
                      <Badge variant="success">Chat</Badge>
                    ) : (
                      <Badge variant="outline">Import</Badge>
                    )}
                    <Badge variant="ai">{formatAgentName(agent)}</Badge>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </Modal>
  )
}
