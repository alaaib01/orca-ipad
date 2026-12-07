import React, { useCallback, useEffect, useState } from 'react'
import { Bot, History, Search } from 'lucide-react'
import { agentApi } from '@/rpc'
import { nativeBridge } from '@/native/bridge'
import {
  Badge,
  EmptyState,
  ErrorBanner,
  LoadingState,
  Modal
} from '@/components/ui'
import {
  formatTuiAgentLabel,
  providerSessionKeyForAgent,
  type ResumeProviderSession
} from './types'

interface VaultRow {
  id: string
  sessionId?: string
  providerSessionId?: string
  title?: string
  agent?: string
  agentId?: string
  filePath?: string
  transcriptPath?: string
  codexHome?: string
  updatedAt?: string | number
  cwd?: string
}

export interface TerminalVaultModalProps {
  open: boolean
  onClose: () => void
  cwd?: string
  onResume: (params: {
    agentId: string
    title: string
    providerSession: ResumeProviderSession
  }) => void
}

export function TerminalVaultModal({
  open,
  onClose,
  cwd,
  onResume
}: TerminalVaultModalProps) {
  const [query, setQuery] = useState('')
  const [sessions, setSessions] = useState<VaultRow[]>([])
  const [loading, setLoading] = useState(false)
  const [preparingId, setPreparingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadSessions = useCallback(async () => {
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
      setSessions(list as VaultRow[])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load AI Vault sessions')
      setSessions([])
    } finally {
      setLoading(false)
    }
  }, [cwd, query])

  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => {
      void loadSessions()
    }, query ? 220 : 0)
    return () => clearTimeout(timer)
  }, [open, query, loadSessions])

  const handleSelect = async (row: VaultRow) => {
    const agentId = (row.agent || row.agentId || 'claude').toLowerCase()
    const rawId = row.providerSessionId || row.sessionId || row.id
    if (!rawId) return
    setPreparingId(rawId)
    setError(null)
    try {
      let resolvedId = rawId
      let transcriptPath = row.transcriptPath || row.filePath
      if (row.filePath) {
        try {
          const prep = await agentApi.prepareSessionResume({
            agent: agentId,
            sessionId: rawId,
            filePath: row.filePath,
            ...(row.codexHome ? { codexHome: row.codexHome } : {})
          })
          if (typeof prep?.sessionId === 'string' && prep.sessionId) {
            resolvedId = prep.sessionId
          }
          if (typeof prep?.filePath === 'string' && prep.filePath) {
            transcriptPath = prep.filePath
          }
        } catch {
          // Fall back to direct provider session ID when prepare isn't needed
        }
      }
      nativeBridge.haptic('light')
      onResume({
        agentId,
        title: row.title || `${formatTuiAgentLabel(agentId)} · resume`,
        providerSession: {
          key: providerSessionKeyForAgent(agentId),
          id: resolvedId,
          ...(transcriptPath && (agentId === 'pi' || agentId === 'prime-agent')
            ? { transcriptPath }
            : {}),
          ...(transcriptPath && agentId === 'omp' ? { ompResumeFilePath: transcriptPath } : {})
        }
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to prepare session resume')
    } finally {
      setPreparingId(null)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Resume Session in Agent Terminal" maxWidthClass="max-w-lg">
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search AI Vault sessions..."
            className="w-full h-9 pl-9 pr-3 rounded-[9px] bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
          />
        </div>

        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        {loading ? (
          <LoadingState label="Searching AI Vault..." />
        ) : sessions.length === 0 ? (
          <EmptyState
            icon={<History className="w-5 h-5" />}
            title="No resumable sessions found"
            description="Past Claude, Codex, Gemini, and OpenCode sessions appear here."
          />
        ) : (
          <div className="space-y-1.5 max-h-[52vh] overflow-y-auto orca-scroll pr-0.5">
            {sessions.map((s) => {
              const agent = (s.agent || s.agentId || 'claude').toLowerCase()
              const id = s.providerSessionId || s.sessionId || s.id
              return (
                <button
                  key={`${agent}-${id}`}
                  type="button"
                  disabled={preparingId === id}
                  onClick={() => void handleSelect(s)}
                  className="w-full text-left px-3 py-2.5 rounded-[10px] border border-border bg-card hover:bg-surface cursor-pointer transition-colors flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <Bot className="w-3.5 h-3.5 text-ai-action shrink-0" />
                      <span className="text-xs font-medium text-foreground truncate">
                        {s.title || id}
                      </span>
                    </div>
                    <div className="text-[10.5px] font-mono text-muted-foreground truncate mt-0.5">
                      {id}
                    </div>
                  </div>
                  <Badge variant="ai">{formatTuiAgentLabel(agent)}</Badge>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </Modal>
  )
}
