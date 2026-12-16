import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Layers, X } from 'lucide-react'
import { orcaRpc } from '@/rpc'
import type { RpcSubscriptionHandle } from '@/protocol/rpc-client'
import { Badge, StatusDot } from '@/components/ui'
import { WorkerOutputViewer } from '@/pages/fork/orchestra/WorkersOutputTab'

/**
 * Workers this chat delegated to through Orca orchestration, shown like subagents above the composer.
 * The host keeps a per-chat "worker dock" (`orchestration.workerDock*`, read-only for paired clients);
 * a worker is a separate agent session, so opening one shows its live output (`orchestration.workerRead`).
 */

export interface WorkerDockRow {
  id: string
  dispatchId: string
  name: string
  title: string
  agent?: string | null
  model?: string | null
  state: string
  reason?: string | null
  progressNote?: string
}

const WORKING = new Set(['starting', 'running', 'waiting', 'saving', 'stopping', 'needs-you'])

function asRows(value: unknown): WorkerDockRow[] {
  const rows = (value as { rows?: unknown } | null)?.rows
  if (!Array.isArray(rows)) return []
  const out: WorkerDockRow[] = []
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    if (typeof o.dispatchId !== 'string' || typeof o.id !== 'string') continue
    if (o.kind && o.kind !== 'worker') continue
    out.push({
      id: o.id,
      dispatchId: o.dispatchId,
      name: typeof o.name === 'string' ? o.name : '',
      title: typeof o.title === 'string' ? o.title : '',
      agent: typeof o.agent === 'string' ? o.agent : null,
      model: typeof o.model === 'string' ? o.model : null,
      state: typeof o.state === 'string' ? o.state : 'idle',
      reason: typeof o.reason === 'string' ? o.reason : null,
      progressNote: typeof o.progressNote === 'string' ? o.progressNote : undefined,
    })
  }
  return out
}

/** The chat's current workers: a host subscription, with a slow poll as the fallback when it fails. */
export function useWorkerDock(sessionId: string | null | undefined): WorkerDockRow[] {
  const [rows, setRows] = useState<WorkerDockRow[]>([])
  useEffect(() => {
    setRows([])
    if (!sessionId) return
    const party = `orca_session_id:${sessionId}`
    const params = { party, currentOnly: true }
    let stopped = false
    let handle: RpcSubscriptionHandle | null = null
    let timer: ReturnType<typeof setInterval> | undefined
    const poll = () => {
      if (timer) return
      const read = () =>
        orcaRpc
          .call<unknown>('orchestration.workerDockRead', { ...params, direction: 'around' })
          .then((v) => !stopped && setRows(asRows(v)))
          .catch(() => {})
      void read()
      timer = setInterval(() => void read(), 5000)
    }
    try {
      handle = orcaRpc.subscribe('orchestration.workerDockSubscribe', { ...params, includeRows: true }, {
        onData: (v) => {
          if (!stopped) setRows(asRows(v))
        },
        onError: poll,
        onClose: () => {
          if (!stopped) poll()
        },
      })
    } catch {
      poll()
    }
    return () => {
      stopped = true
      handle?.unsubscribe()
      if (timer) clearInterval(timer)
    }
  }, [sessionId])
  return rows
}

function dotKind(state: string): 'working' | 'error' | 'connected' | 'idle' {
  if (WORKING.has(state)) return 'working'
  if (state === 'failed' || state === 'unexpected') return 'error'
  return 'idle'
}

function badgeVariant(state: string): 'ai' | 'danger' | 'neutral' {
  if (WORKING.has(state)) return 'ai'
  if (state === 'failed' || state === 'unexpected') return 'danger'
  return 'neutral'
}

function label(row: WorkerDockRow): string {
  return row.title || row.name || row.dispatchId
}

export function WorkerDock({ rows, onOpen, bare }: { rows: WorkerDockRow[]; onOpen: (row: WorkerDockRow) => void; bare?: boolean }) {
  const [open, setOpen] = useState(true)
  if (rows.length === 0) return null
  const active = rows.filter((r) => WORKING.has(r.state)).length
  return (
    <div className={bare ? 'mb-1.5 shrink-0' : 'px-3 sm:px-5 mb-1.5 shrink-0'}>
      <div data-worker-dock className="orca-chat-reading-column rounded-xl border border-border/80 bg-surface/65 text-[11px] overflow-hidden">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="w-full min-h-8 pointer-coarse:min-h-11 flex items-center gap-1.5 px-2.5 text-left cursor-pointer hover-surface"
        >
          {open ? <ChevronDown className="w-3 h-3 text-muted-foreground shrink-0" aria-hidden /> : <ChevronRight className="w-3 h-3 text-muted-foreground shrink-0" aria-hidden />}
          <Layers className="w-3.5 h-3.5 text-ai-action shrink-0" aria-hidden />
          <span className="font-medium text-foreground shrink-0">Subagents</span>
          <span className="text-muted-foreground tabular-nums shrink-0">
            ({rows.length}
            {active > 0 && active !== rows.length ? `, ${active} running` : ''})
          </span>
          {!open && <span className="text-muted-foreground truncate min-w-0">{label(rows[0])}</span>}
        </button>
        {open && (
          <ul className="max-h-36 overflow-y-auto border-t border-border/70 divide-y divide-border/60">
            {rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  aria-label={`Open subagent ${label(row)}`}
                  onClick={() => onOpen(row)}
                  className="w-full px-2.5 py-1.5 pointer-coarse:min-h-11 flex items-center justify-between gap-2 text-left cursor-pointer hover-surface"
                >
                  <span className="min-w-0 flex items-center gap-1.5">
                    <StatusDot kind={dotKind(row.state)} pulse={WORKING.has(row.state)} size="xs" className="motion-reduce:animate-none shrink-0" />
                    <span className="min-w-0">
                      <span className="block text-xs text-foreground truncate">{label(row)}</span>
                      {(row.progressNote || row.reason) && (
                        <span className="block text-muted-foreground truncate">{row.progressNote || row.reason}</span>
                      )}
                    </span>
                  </span>
                  <span className="flex items-center gap-1 shrink-0">
                    {(row.agent || row.model) && (
                      <Badge variant="outline" className="font-mono text-[10px] hidden min-[480px]:inline-flex">
                        {row.agent || row.model}
                      </Badge>
                    )}
                    <Badge variant={badgeVariant(row.state)}>{row.state}</Badge>
                    <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" aria-hidden />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/** A worker's live output over the chat. */
export function WorkerSheet({ row, onClose }: { row: WorkerDockRow; onClose: () => void }) {
  const live = WORKING.has(row.state)
  const text = useMemo(() => label(row), [row])
  return (
    <div role="dialog" aria-label={`Subagent ${text}`} data-subagent-sheet className="absolute inset-0 z-30 flex flex-col bg-editor-surface">
      <div className="flex items-center gap-1 px-1.5 min-h-11 border-b border-border bg-surface/80 shrink-0">
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to chat"
          className="h-9 pointer-coarse:h-11 px-2 inline-flex items-center gap-0.5 rounded-md text-xs font-medium text-muted-foreground hover:text-foreground hover-surface cursor-pointer shrink-0"
        >
          <ChevronLeft className="w-4 h-4" aria-hidden />
          Back
        </button>
        <div className="flex-1 min-w-0 flex items-center gap-1.5 px-1">
          <StatusDot kind={dotKind(row.state)} pulse={live} size="xs" className="motion-reduce:animate-none shrink-0" />
          <span className="text-sm font-medium text-foreground truncate" title={text}>{text}</span>
          <Badge variant={badgeVariant(row.state)}>{row.state}</Badge>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close subagent"
          className="h-9 w-9 pointer-coarse:h-11 pointer-coarse:w-11 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover-surface cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" aria-hidden />
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain orca-scroll px-3.5 sm:px-5 py-4">
        <div className="orca-chat-stream mx-auto">
          <WorkerOutputViewer dispatchId={row.dispatchId} live={live} />
        </div>
      </div>
    </div>
  )
}
