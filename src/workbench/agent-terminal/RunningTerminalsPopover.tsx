import React, { useCallback, useEffect, useState } from 'react'
import { Bot, GitBranch, RefreshCw, Terminal as TerminalIcon, Trash2 } from 'lucide-react'
import { terminalApi, type TerminalSessionInfo } from '@/rpc'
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
import { formatTuiAgentLabel } from './types'

export interface RunningTerminalsModalProps {
  open: boolean
  onClose: () => void
  worktreeSelector?: string
  currentHandle?: string | null
  onAttach: (term: TerminalSessionInfo) => void
}

export function RunningTerminalsModal({
  open,
  onClose,
  worktreeSelector,
  currentHandle,
  onAttach
}: RunningTerminalsModalProps) {
  const [scope, setScope] = useState<'workspace' | 'all'>(
    worktreeSelector ? 'workspace' : 'all'
  )
  const [terminals, setTerminals] = useState<TerminalSessionInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [killingHandle, setKillingHandle] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await terminalApi.list({
        ...(scope === 'workspace' && worktreeSelector ? { worktree: worktreeSelector } : {}),
        includePreview: true,
        includeAttention: true
      })
      setTerminals(list)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to list remote terminals')
      setTerminals([])
    } finally {
      setLoading(false)
    }
  }, [scope, worktreeSelector])

  useEffect(() => {
    if (open) {
      void refresh()
    }
  }, [open, refresh])

  const handleKill = async (handle: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setKillingHandle(handle)
    try {
      await terminalApi.close(handle)
      nativeBridge.haptic('warning')
      setTerminals((prev) => prev.filter((t) => (t.handle || t.id) !== handle))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to kill remote terminal')
    } finally {
      setKillingHandle(null)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Running Host Terminals" maxWidthClass="max-w-xl">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-[9px] border border-border bg-surface p-0.5 text-xs">
            {worktreeSelector && (
              <button
                type="button"
                onClick={() => setScope('workspace')}
                className={cn(
                  'px-2.5 py-1 rounded-[7px] cursor-pointer transition-colors',
                  scope === 'workspace'
                    ? 'bg-card text-foreground font-medium shadow-xs'
                    : 'text-muted-foreground'
                )}
              >
                This Workspace
              </button>
            )}
            <button
              type="button"
              onClick={() => setScope('all')}
              className={cn(
                'px-2.5 py-1 rounded-[7px] cursor-pointer transition-colors',
                scope === 'all'
                  ? 'bg-card text-foreground font-medium shadow-xs'
                  : 'text-muted-foreground'
              )}
            >
              All Workspaces
            </button>
          </div>

          <IconButton label="Refresh running terminals" size="xs" onClick={() => void refresh()}>
            <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
          </IconButton>
        </div>

        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        {loading && terminals.length === 0 ? (
          <LoadingState label="Listing remote host PTYs..." />
        ) : terminals.length === 0 ? (
          <EmptyState
            icon={<TerminalIcon className="w-5 h-5" />}
            title="No running terminals found"
            description="Launch a shell or agent terminal, or switch scope to All Workspaces."
          />
        ) : (
          <div className="space-y-2 max-h-[55vh] overflow-y-auto orca-scroll pr-0.5">
            {terminals.map((t) => {
              const handle = t.handle || t.id
              const isCurrent = Boolean(currentHandle && handle === currentHandle)
              const agent = t.launchAgent || t.agentId
              const previewLine = t.preview
                ? t.preview
                    .split('\n')
                    .map((l) => l.trim())
                    .filter(Boolean)
                    .slice(-2)
                    .join(' · ')
                : ''
              return (
                <div
                  key={handle}
                  onClick={() => {
                    nativeBridge.haptic('light')
                    onAttach(t)
                    onClose()
                  }}
                  className={cn(
                    'rounded-[12px] border p-3 cursor-pointer transition-colors flex items-start gap-3',
                    isCurrent
                      ? 'border-ai-action/50 bg-ai-action/8'
                      : 'border-border bg-card hover:bg-surface'
                  )}
                >
                  <div className="pt-1 shrink-0">
                    <StatusDot
                      kind={t.connected === false || t.exitCause ? 'idle' : 'connected'}
                      size="xs"
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {agent ? (
                        <Bot className="w-3.5 h-3.5 text-ai-action shrink-0" />
                      ) : (
                        <TerminalIcon className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      )}
                      <span className="text-xs font-semibold text-foreground truncate">
                        {t.paneTitle || t.title || (agent ? formatTuiAgentLabel(agent) : handle)}
                      </span>
                      {agent && <Badge variant="ai">{formatTuiAgentLabel(agent)}</Badge>}
                      {isCurrent && <Badge variant="success">Attached</Badge>}
                      {t.branch && (
                        <Badge variant="neutral" className="font-mono text-[10px]">
                          <GitBranch className="w-2.5 h-2.5" />
                          {t.branch}
                        </Badge>
                      )}
                    </div>
                    {previewLine && (
                      <div className="text-[11px] font-mono text-muted-foreground truncate">
                        {previewLine}
                      </div>
                    )}
                    <div className="text-[10px] font-mono text-muted-foreground/80 truncate">
                      {t.worktreePath || t.cwd || handle}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={(e) => {
                        e.stopPropagation()
                        nativeBridge.haptic('light')
                        onAttach(t)
                        onClose()
                      }}
                    >
                      Attach
                    </Button>
                    <IconButton
                      label="Kill remote PTY"
                      size="xs"
                      disabled={killingHandle === handle}
                      onClick={(e) => void handleKill(handle, e)}
                    >
                      <Trash2 className="w-3.5 h-3.5 text-destructive" />
                    </IconButton>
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
