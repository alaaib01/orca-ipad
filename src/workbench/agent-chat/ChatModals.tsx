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
import { contextPercentage, formatContextTokens, readContextUsage, type ContextRefreshResult } from './session/chatTelemetry'
import { ChatDetailSurface } from './ChatDetailSurface'
import { quotaRemaining, quotaResetLabel, useChatAccountUsage, type ChatAccountUsage, type ChatQuotaWindow } from './session/useChatAccountUsage'

/** Matches AGENT_SESSION_THREAD_GOAL_OBJECTIVE_MAX_LENGTH in the host wire contract. */
const THREAD_GOAL_OBJECTIVE_MAX_LENGTH = 4000

const MODAL_INPUT_CLASS =
  'w-full min-h-[44px] px-3 rounded-[10px] bg-card border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40'

/* --------------------------- Context Usage Modal -------------------------- */

export function ContextUsageModal({
  open, onClose, usage: rawUsage, canCompact, onCompact, onRefresh,
  compactBlocked = false, supportsInstructions = false, historical = false,
  capability, connected = true, anchorRef
}: {
  open: boolean
  onClose: () => void
  usage: AgentSessionContextUsage | null
  canCompact: boolean
  onCompact: (instructions?: string) => Promise<boolean> | void
  onRefresh?: () => Promise<ContextRefreshResult>
  compactBlocked?: boolean
  supportsInstructions?: boolean
  historical?: boolean
  capability?: boolean
  connected?: boolean
  anchorRef?: React.RefObject<HTMLButtonElement | null>
}) {
  const [refreshing, setRefreshing] = useState(false)
  const [refreshResult, setRefreshResult] = useState<ContextRefreshResult | null>(null)
  const [compactOpen, setCompactOpen] = useState(false)
  const [compacting, setCompacting] = useState(false)
  const [compactFailed, setCompactFailed] = useState(false)
  const [instructions, setInstructions] = useState('')
  useEffect(() => {
    if (open) { setInstructions(''); setRefreshResult(null); setCompactOpen(false); setCompactFailed(false) }
  }, [open])
  const usage = readContextUsage(rawUsage)
  const used = usage?.usedTokens ?? null
  const capacity = usage?.windowTokens ?? null
  const remaining = used !== null && capacity !== null ? Math.max(0, capacity - used) : null
  const pct = contextPercentage(usage)
  const threshold = usage?.autoCompactAtTokens
  const thresholdPct = capacity && threshold ? Math.min(100, 100 * threshold / capacity) : null
  const stats = [
    { label: 'Input', value: usage?.inputTokens }, { label: 'Output', value: usage?.outputTokens },
    { label: 'Cached', value: usage?.cachedTokens ?? usage?.cacheReadTokens }
  ].filter((entry): entry is { label: string; value: number } => typeof entry.value === 'number')
  const hasDetails = !!usage && (pct !== null || used !== null || capacity !== null || stats.length > 0 || !!usage.categories?.length || typeof threshold === 'number')
  const stateLabel = !connected ? 'Remote host offline' : capability === false ? 'Not supported by this host' : 'Not reported yet'
  const stateHint = !connected ? 'Reconnect to request context statistics.' : capability === false
    ? 'The provider has not advertised context telemetry support.'
    : 'The host has not returned context statistics for this session.'
  return (
    <ChatDetailSurface open={open} onClose={onClose} title="Context window" anchorRef={anchorRef} maxWidthClass="max-w-md">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-muted-foreground">{hasDetails ? historical || !connected ? 'Last reported · historical' : 'Last reported by host' : 'Conversation context'}</span>
          {onRefresh && capability !== false && <IconButton label="Refresh context statistics" size="sm" className="pointer-coarse:h-11 pointer-coarse:w-11" disabled={refreshing} onClick={async () => {
            setRefreshing(true); setRefreshResult(null)
            try { setRefreshResult(await onRefresh()) } catch { setRefreshResult('failed') } finally { setRefreshing(false) }
          }}><RefreshCw className={cn('w-3.5 h-3.5', refreshing && 'animate-spin motion-reduce:animate-none')} /></IconButton>}
        </div>
        {hasDetails ? <>
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-2xl font-semibold tracking-tight tabular-nums">{pct !== null ? `${pct}%` : used !== null ? formatContextTokens(used) : 'Partial data'}{(pct !== null || used !== null) && <span className="ml-1 text-xs text-muted-foreground font-normal">used</span>}</span>
              {pct !== null && <span className="text-xs text-muted-foreground tabular-nums">{100 - pct}% free</span>}
            </div>
            {pct !== null && <div role="progressbar" aria-label="Context used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="relative h-2 rounded-full bg-surface">
              <div className={cn('h-full rounded-full', pct >= 85 ? 'bg-destructive' : pct >= 65 ? 'bg-warning' : 'bg-ai-action')} style={{width: `${pct}%`}} />
              {thresholdPct !== null && thresholdPct < 100 && <span aria-hidden className="absolute -top-0.5 -bottom-0.5 w-0.5 rounded bg-foreground/70" style={{left: `${thresholdPct}%`}} />}
            </div>}
            {(used !== null || capacity !== null) && <div className="flex justify-between gap-2 text-[11px] text-muted-foreground tabular-nums">
              <span>{used !== null ? `${formatContextTokens(used)} tokens used` : ''}{capacity !== null ? `${used !== null ? ' / ' : ''}${formatContextTokens(capacity)} window` : ''}</span>
              {remaining !== null && <span>{formatContextTokens(remaining)} free</span>}
            </div>}
            {typeof threshold === 'number' && <p className="text-[11px] text-muted-foreground">Auto-compaction at {formatContextTokens(threshold)} tokens</p>}
          </div>
          {stats.length > 0 && <div className="flex flex-wrap gap-x-5 gap-y-2 py-2 border-t border-border/70">
            {stats.map((stat) => <div key={stat.label}><p className="text-[11px] text-muted-foreground">{stat.label}</p><p className="text-sm font-medium tabular-nums">{formatContextTokens(stat.value)}</p></div>)}
          </div>}
          {usage?.categories && usage.categories.length > 0 && <details className="border-t border-border/70 pt-2">
            <summary className="cursor-pointer text-xs font-medium pointer-coarse:min-h-11">Reported breakdown</summary>
            <div className="space-y-1 mt-2">
              {usage.categories.map((cat, index) => <div key={`${cat.name}:${index}`} className="flex items-center justify-between gap-2 text-xs py-0.5"><span className="min-w-0 truncate" title={cat.label || cat.name}>{cat.label || cat.name}</span><span className="shrink-0 tabular-nums text-muted-foreground">{formatContextTokens(cat.tokens)}</span></div>)}
            </div>
          </details>}
        </> : <div className="rounded-lg bg-surface/70 p-3 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-medium"><Gauge className="w-4 h-4 text-muted-foreground shrink-0" /><span>{stateLabel}</span></div>
          <p className="text-xs text-muted-foreground leading-relaxed">{stateHint}</p>
        </div>}
        {refreshResult === 'failed' && <p role="status" className="text-xs text-warning-text">Refresh failed. Existing readings are unchanged.</p>}
        {refreshResult === 'missing' && <p role="status" className="text-xs text-muted-foreground">Refresh completed; no new statistics were reported.</p>}
        {canCompact && <div className="pt-2 border-t border-border/70 space-y-2">
          {!compactOpen ? <button type="button" disabled={compactBlocked || compacting} className="w-full flex items-center gap-2 px-1 py-1.5 rounded-md hover-surface disabled:opacity-50 disabled:cursor-default cursor-pointer text-xs font-medium pointer-coarse:min-h-11" onClick={() => setCompactOpen(true)}>
            <Sparkles className="w-3.5 h-3.5 text-muted-foreground" />Compact context…<span className="ml-auto text-[11px] text-muted-foreground">Optional</span>
          </button> : <>
            <p className="text-xs text-muted-foreground leading-relaxed">Summarize older conversation content to free space. Some detail may be lost.</p>
            {supportsInstructions && <textarea aria-label="Compaction focus" value={instructions} onChange={(event) => setInstructions(event.target.value)} rows={2} placeholder="What should the agent preserve? (optional)" className="w-full rounded-md border border-border px-2 py-1.5 text-xs bg-card resize-y focus:outline-none focus:ring-2 focus:ring-ring/40" />}
            {compactFailed && <p role="status" className="text-xs text-warning-text">The host could not start compaction.</p>}
            <div className="flex justify-end gap-1">
              <Button size="xs" variant="ghost" className="pointer-coarse:min-h-11" disabled={compacting} onClick={() => setCompactOpen(false)}>Cancel</Button>
              <Button size="xs" variant="outline" className="pointer-coarse:min-h-11" disabled={compactBlocked} loading={compacting} onClick={async () => {
                setCompacting(true); setCompactFailed(false)
                try {
                  const accepted = await onCompact(supportsInstructions ? instructions.trim() || undefined : undefined)
                  if (accepted === false) setCompactFailed(true)
                  else { setCompactOpen(false); setInstructions(''); onClose() }
                } catch { setCompactFailed(true) } finally { setCompacting(false) }
              }}>Compact</Button>
            </div>
          </>}
          {compactBlocked && <p className="text-[11px] text-muted-foreground">Available when connected and idle.</p>}
        </div>}
      </div>
    </ChatDetailSurface>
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

export function AccountUsageModal({ open, onClose, sessionId, providerId, quota, anchorRef }: {
  open: boolean
  onClose: () => void
  sessionId: string | null
  providerId: string
  quota?: ChatAccountUsage
  anchorRef?: React.RefObject<HTMLButtonElement | null>
}) {
  const localQuota = useChatAccountUsage({ sessionId, providerId, connected: true, enabled: open && !quota })
  const usage = quota ?? localQuota
  const [displayMode, setDisplayMode] = useState<'remaining' | 'used'>('remaining')
  const account = usage.data?.account as Record<string, unknown> | null | undefined
  const identity = account?.displayName || account?.email || (account?.kind === 'system' ? 'System account' : account?.kind)
  const renderWindow = ({ key, label, window }: ChatQuotaWindow) => {
    const remaining = quotaRemaining(window)
    const shown = displayMode === 'remaining' ? remaining : 100 - remaining
    const reset = quotaResetLabel(window)
    return (
      <div key={key} className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-xs font-medium text-foreground">{label}</span>
          <span className={cn('text-sm font-semibold tabular-nums whitespace-nowrap', remaining <= 10 ? 'text-destructive' : remaining <= 30 ? 'text-warning-text' : 'text-foreground')}>
            {shown}% <span className="text-[11px] font-normal text-muted-foreground">{displayMode === 'remaining' ? 'left' : 'used'}</span>
          </span>
        </div>
        <div className="h-1.5 rounded-full bg-surface overflow-hidden" role="progressbar" aria-label={`${label} ${displayMode}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={shown}>
          <div className={cn('h-full rounded-full transition-all', remaining <= 10 ? 'bg-destructive' : remaining <= 30 ? 'bg-warning' : 'bg-success')} style={{ width: `${shown}%` }} />
        </div>
        {reset && <p className="text-[11px] text-muted-foreground">Reset: <bdi>{reset}</bdi></p>}
      </div>
    )
  }
  return (
    <ChatDetailSurface open={open} onClose={onClose} title="Account usage" anchorRef={anchorRef} maxWidthClass="max-w-md"
      footer={<Button size="xs" variant="ghost" disabled={!usage.connected || usage.loading || !sessionId} loading={usage.loading} className="pointer-coarse:min-h-11" icon={<RefreshCw className="w-3.5 h-3.5" />} onClick={usage.refresh}>Refresh</Button>}>
      {!usage.connected ? <p className="text-xs text-muted-foreground">Reconnect to retrieve current account usage.</p> : usage.loading && !usage.loaded ? (
        <LoadingState label="Checking account limits…" />
      ) : usage.error ? (
        <ErrorBanner message={usage.error} />
      ) : usage.data?.status !== 'ok' ? (
        <p className="text-xs text-muted-foreground">{String(usage.data?.reason || 'No account usage reported for this session.')}</p>
      ) : (
        <div className="space-y-3.5">
          {typeof identity === 'string' && identity.trim() && <p className="text-xs text-muted-foreground truncate" title={identity}>{identity}</p>}
          {usage.windows.length ? <>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">Subscription limits</span>
              <div className="inline-flex rounded-md bg-surface p-0.5" aria-label="Quota display">
                {(['remaining', 'used'] as const).map((mode) => (
                  <button key={mode} type="button" aria-pressed={displayMode === mode} onClick={() => setDisplayMode(mode)}
                    className={cn('px-2 py-1 rounded text-[11px] pointer-coarse:min-h-11 cursor-pointer', displayMode === mode ? 'bg-card font-medium text-foreground' : 'text-muted-foreground')}>
                    {mode === 'remaining' ? 'Left' : 'Used'}
                  </button>
                ))}
              </div>
            </div>
            {usage.windows.map(renderWindow)}
          </> : <p className="text-xs text-muted-foreground">No quota windows reported by this provider.</p>}
        </div>
      )}
    </ChatDetailSurface>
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
