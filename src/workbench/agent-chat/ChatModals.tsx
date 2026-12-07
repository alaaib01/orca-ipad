import React, { useCallback, useEffect, useState } from 'react'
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

/* --------------------------- Context Usage Modal -------------------------- */

export function ContextUsageModal({
  open,
  onClose,
  usage,
  canCompact,
  onCompact
}: {
  open: boolean
  onClose: () => void
  usage: AgentSessionContextUsage | null
  canCompact: boolean
  onCompact: (instructions?: string) => void
}) {
  const [instructions, setInstructions] = useState('')
  const pct =
    typeof usage?.percentage === 'number'
      ? Math.min(100, Math.max(0, Math.round(usage.percentage)))
      : usage?.usedTokens && usage?.windowTokens
        ? Math.min(100, Math.round((usage.usedTokens / usage.windowTokens) * 100))
        : 0

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Context Window"
      maxWidthClass="max-w-md"
      footer={
        canCompact ? (
          <Button
            size="sm"
            variant="primary"
            icon={<Sparkles className="w-3.5 h-3.5" />}
            onClick={() => {
              onCompact(instructions.trim() || undefined)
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
        <div className="rounded-[12px] border border-border bg-card p-3.5 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">Utilization</span>
            <span className="font-mono font-semibold text-foreground">{pct}%</span>
          </div>
          <div className="h-2 rounded-full bg-surface overflow-hidden">
            <div
              className={cn(
                'h-full rounded-full transition-all',
                pct >= 85 ? 'bg-destructive' : pct >= 65 ? 'bg-warning' : 'bg-ai-action'
              )}
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono text-muted-foreground">
            <span>
              {usage?.usedTokens ? `${(usage.usedTokens / 1000).toFixed(1)}k used` : 'N/A'}
            </span>
            <span>
              {usage?.windowTokens ? `${(usage.windowTokens / 1000).toFixed(0)}k window` : ''}
            </span>
          </div>
          {usage?.autoCompactAtTokens && (
            <div className="text-[11px] text-muted-foreground">
              Auto-compacts at {(usage.autoCompactAtTokens / 1000).toFixed(0)}k tokens
            </div>
          )}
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
                  {(cat.tokens / 1000).toFixed(1)}k
                </span>
              </div>
            ))}
          </div>
        )}

        {canCompact && (
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">
              Compaction Focus (optional)
            </label>
            <input
              type="text"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="e.g. Preserve decisions about API schema and test failures"
              className="w-full h-9 px-3 rounded-[9px] bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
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

  const refresh = useCallback(async () => {
    if (!sessionId) return
    setLoading(true)
    setError(null)
    try {
      const res = await agentApi.mcp(sessionId, { action: 'status' })
      setStatus(res.status)
      setServers(Array.isArray(res.servers) ? res.servers : [])
      if (res.status === 'failed' && res.message) setError(res.message)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to inspect MCP servers')
    } finally {
      setLoading(false)
    }
  }, [sessionId])

  useEffect(() => {
    if (open && sessionId) void refresh()
  }, [open, sessionId, refresh])

  const runAction = async (
    op:
      | { action: 'reconnect'; server: string }
      | { action: 'toggle'; server: string; enabled: boolean }
      | { action: 'signIn'; server: string }
  ) => {
    if (!sessionId) return
    setLoading(true)
    setError(null)
    try {
      const res = await agentApi.mcp(sessionId, op)
      if (Array.isArray(res.servers)) setServers(res.servers)
      if (res.signIn?.url) {
        setSignInUrl({ server: res.signIn.server, url: res.signIn.url })
      }
      if (res.status === 'failed' && res.message) setError(res.message)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'MCP action failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="MCP Servers" maxWidthClass="max-w-lg">
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">
            {status === 'not-running'
              ? 'Send a message to start the agent runtime before inspecting live MCP tools.'
              : 'Connected MCP servers for this session'}
          </span>
          <IconButton label="Refresh MCP status" size="xs" onClick={() => void refresh()}>
            <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
          </IconButton>
        </div>

        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        {signInUrl && (
          <div className="rounded-[10px] border border-ai-action/40 bg-ai-action/10 p-3 flex items-center justify-between gap-2 text-xs">
            <span className="truncate">Sign in to {signInUrl.server}</span>
            <a
              href={signInUrl.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-ai-action shrink-0"
            >
              Open Auth <ExternalLink className="w-3 h-3" />
            </a>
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
                  className="rounded-[10px] border border-border bg-card p-3 flex items-center justify-between gap-2"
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
                        size="xs"
                        variant="primary"
                        onClick={() => void runAction({ action: 'signIn', server: srv.name })}
                      >
                        Sign in
                      </Button>
                    )}
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void runAction({ action: 'reconnect', server: srv.name })}
                    >
                      Reconnect
                    </Button>
                    {typeof srv.enabled === 'boolean' && (
                      <Button
                        size="xs"
                        variant="ghost"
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

  useEffect(() => {
    if (open) setDraft(goal?.objective ?? '')
  }, [open, goal])

  const submit = async (
    change:
      | { kind: 'set'; objective: string }
      | { kind: 'status'; status: 'active' | 'paused' }
      | { kind: 'clear' }
  ) => {
    setBusy(true)
    try {
      await onSave(change)
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Thread Goal"
      maxWidthClass="max-w-md"
      footer={
        <div className="flex items-center justify-between w-full gap-2">
          {goal ? (
            <div className="flex items-center gap-1.5">
              <Button
                size="xs"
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
                size="xs"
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
            size="sm"
            variant="primary"
            loading={busy}
            disabled={!draft.trim()}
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
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={3}
          placeholder="Describe the goal for this thread..."
          className="w-full px-3 py-2 rounded-[10px] bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 resize-none"
        />
      </div>
    </Modal>
  )
}

/* ----------------------------- Account Usage Modal ------------------------ */

export function AccountUsageModal({
  open,
  onClose,
  sessionId
}: {
  open: boolean
  onClose: () => void
  sessionId: string | null
}) {
  const [data, setData] = useState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open || !sessionId) return
    setLoading(true)
    setError(null)
    void agentApi
      .accountUsage(sessionId)
      .then((res) => setData(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load account usage'))
      .finally(() => setLoading(false))
  }, [open, sessionId])

  const account = (data?.account ?? null) as Record<string, unknown> | null
  const rateLimits = (data?.rateLimits ?? null) as Record<string, unknown> | null

  return (
    <Modal open={open} onClose={onClose} title="Session Account Usage" maxWidthClass="max-w-md">
      {loading ? (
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
            <div className="rounded-[10px] border border-border bg-card p-3 flex items-center justify-between">
              <span className="text-muted-foreground">Account</span>
              <span className="font-medium text-foreground">
                {String(account.displayName || account.email || account.kind || 'Active')}
              </span>
            </div>
          )}
          {rateLimits && (
            <pre className="p-3 rounded-[10px] border border-border bg-surface text-[11px] font-mono overflow-x-auto max-h-60 orca-scroll">
              {JSON.stringify(rateLimits, null, 2)}
            </pre>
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
      title="Rewind Conversation"
      maxWidthClass="max-w-sm"
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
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

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = query.trim()
        ? await agentApi.searchVaultSessions(query.trim(), cwd ? [cwd] : undefined)
        : await agentApi.listVaultSessions(cwd ? [cwd] : undefined, 30)
      const list = Array.isArray(res)
        ? res
        : Array.isArray((res as { sessions?: unknown[] })?.sessions)
          ? (res as { sessions: unknown[] }).sessions
          : Array.isArray((res as { results?: unknown[] })?.results)
            ? (res as { results: unknown[] }).results
            : []
      setRows(list as VaultSessionRow[])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load AI Vault')
      setRows([])
    } finally {
      setLoading(false)
    }
  }, [cwd, query])

  useEffect(() => {
    if (!open) return
    const t = setTimeout(() => void load(), query ? 220 : 0)
    return () => clearTimeout(t)
  }, [open, query, load])

  const handleSelect = async (row: VaultSessionRow) => {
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
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search past conversations..."
            className="w-full h-9 pl-9 pr-3 rounded-[9px] bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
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
                  disabled={busyId === id}
                  onClick={() => void handleSelect(row)}
                  className="w-full text-left px-3 py-2.5 rounded-[10px] border border-border bg-card hover:bg-surface cursor-pointer transition-colors flex items-center justify-between gap-2"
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
