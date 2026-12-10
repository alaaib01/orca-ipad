import React from 'react'
import { ChevronDown, ChevronUp, FileCode2, FileText, Loader2, ScrollText, Settings2, Sparkles, Trash2, X } from 'lucide-react'
import { Badge, Button, IconButton, cn } from '@/components/ui'
import { nativeBridge } from '@/native/bridge'
import { useAgentSetupStore } from './useAgentSetupStore'
import { formatBytes, type FileKind, type SetFile } from './types'

/** Seconds a running job has taken, ticking in its own leaf so the console does not re-render. */
function LiveSeconds({ since }: { since: number }) {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return <span className="tabular-nums">Running {Math.max(0, Math.round((now - since) / 1000))}s</span>
}

export const inputClass =
  'w-full h-9 px-3 rounded-xl bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40'
export const textareaClass =
  'w-full rounded-xl bg-input border border-border p-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 resize-y'
export const selectClass =
  'h-9 px-3 rounded-xl bg-surface border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 cursor-pointer'

export function Toggle({
  checked,
  onChange,
  disabled,
  label,
  size = 'md'
}: {
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  label: string
  size?: 'sm' | 'md'
}) {
  const sm = size === 'sm'
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
        sm ? 'h-4 w-7' : 'h-5 w-9',
        checked ? 'bg-primary' : 'bg-muted-foreground/30',
        disabled && 'opacity-50 cursor-not-allowed'
      )}
    >
      <span
        className={cn(
          'inline-block rounded-full bg-white shadow transition-transform',
          sm ? 'h-3 w-3' : 'h-4 w-4',
          checked ? (sm ? 'translate-x-3.5' : 'translate-x-[18px]') : 'translate-x-0.5'
        )}
      />
    </button>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
      {children}
      {hint ? <span className="block text-[11px] text-muted-foreground">{hint}</span> : null}
    </label>
  )
}

export function Card({
  title,
  icon,
  actions,
  children,
  className
}: {
  title?: React.ReactNode
  icon?: React.ReactNode
  actions?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={cn('rounded-2xl border border-border bg-card/60 p-4 space-y-3', className)}>
      {title || actions ? (
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-xs font-semibold text-foreground">
            {icon}
            {title}
          </h3>
          {actions ? <div className="flex items-center gap-1.5">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  )
}

export function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: 'warning' | 'success' }) {
  return (
    <div className="rounded-xl border border-border bg-surface/60 px-3 py-2">
      <div className="text-[10.5px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div
        className={cn(
          'text-base font-semibold',
          tone === 'warning' && 'text-warning-text',
          tone === 'success' && 'text-success-text'
        )}
      >
        {value}
      </div>
    </div>
  )
}

const KIND_ICON: Record<FileKind, React.ReactNode> = {
  doc: <FileText className="w-3.5 h-3.5" />,
  rule: <ScrollText className="w-3.5 h-3.5" />,
  skill: <Sparkles className="w-3.5 h-3.5" />,
  hook: <FileCode2 className="w-3.5 h-3.5" />,
  config: <Settings2 className="w-3.5 h-3.5" />,
  other: <FileText className="w-3.5 h-3.5" />
}

const KIND_LABEL: Record<FileKind, string> = {
  doc: 'Instruction docs',
  rule: 'Rule files (.ai/rules)',
  skill: 'Skill files',
  hook: 'Hooks',
  config: 'Configuration',
  other: 'Other files'
}

export function FileList({
  files,
  stripPrefix,
  onOpen,
  onDelete
}: {
  files: SetFile[]
  stripPrefix?: string
  onOpen: (path: string) => void
  onDelete?: (path: string) => void
}) {
  const groups = new Map<FileKind, SetFile[]>()
  for (const f of files) groups.set(f.kind, [...(groups.get(f.kind) ?? []), f])
  const order: FileKind[] = ['doc', 'rule', 'config', 'hook', 'skill', 'other']
  if (files.length === 0) return <p className="text-xs text-muted-foreground">No files yet.</p>
  return (
    <div className="space-y-3">
      {order
        .filter((k) => groups.has(k))
        .map((kind) => (
          <div key={kind} className="space-y-1">
            <div className="text-[10.5px] uppercase tracking-wide text-muted-foreground">
              {KIND_LABEL[kind]} · {groups.get(kind)!.length}
            </div>
            <ul className="divide-y divide-border/60 rounded-xl border border-border overflow-hidden">
              {groups.get(kind)!.map((f) => (
                <li key={f.path} className="flex items-center gap-2 px-3 py-1.5 bg-surface/40 hover:bg-surface">
                  <span className="text-muted-foreground">{KIND_ICON[kind]}</span>
                  <button
                    type="button"
                    className="flex-1 min-w-0 text-left text-xs text-foreground truncate hover:underline"
                    onClick={() => onOpen(f.path)}
                    title={f.path}
                  >
                    {stripPrefix && f.path.startsWith(stripPrefix) ? f.path.slice(stripPrefix.length) : f.path}
                  </button>
                  <span className="text-[10.5px] text-muted-foreground shrink-0">{formatBytes(f.size)}</span>
                  {onDelete ? (
                    <ArmedIconButton
                      label={`Delete ${f.path}`}
                      confirmLabel="Delete?"
                      onConfirm={() => onDelete(f.path)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </ArmedIconButton>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ))}
    </div>
  )
}

/** Bottom drawer with the output of installer and test runs (live while they run). */
export function JobConsole() {
  const jobs = useAgentSetupStore((s) => s.jobs)
  const open = useAgentSetupStore((s) => s.consoleOpen)
  const setOpen = useAgentSetupStore((s) => s.setConsoleOpen)
  const clearJobs = useAgentSetupStore((s) => s.clearJobs)
  const cancelJob = useAgentSetupStore((s) => s.cancelJob)
  const [selected, setSelected] = React.useState<number | null>(null)
  const logRef = React.useRef<HTMLPreElement>(null)
  const job = jobs.find((j) => j.id === selected) ?? jobs[0]
  React.useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [job?.log])
  if (jobs.length === 0) return null
  const running = jobs.filter((j) => j.running).length
  return (
    <div className="shrink-0 border-t border-border bg-sidebar/70">
      <div className="flex items-center gap-2 px-4 h-9">
        <button
          type="button"
          className="flex items-center gap-1.5 text-xs font-medium text-foreground"
          onClick={() => setOpen(!open)}
        >
          {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          Runs
          {running ? (
            <Badge variant="ai">
              <Loader2 className="w-3 h-3 animate-spin mr-1 inline" />
              {running} running
            </Badge>
          ) : null}
        </button>
        <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto">
          {jobs.map((j) => (
            <button
              key={j.id}
              type="button"
              onClick={() => {
                setSelected(j.id)
                setOpen(true)
              }}
              className={cn(
                'shrink-0 rounded-lg px-2 py-0.5 text-[11px] border',
                j.id === job?.id ? 'border-primary/60 bg-primary/10' : 'border-border',
                j.error || (j.result && j.result.code !== 0) ? 'text-destructive' : 'text-foreground'
              )}
            >
              {j.running ? '… ' : j.error || (j.result && j.result.code !== 0) ? '✕ ' : '✓ '}
              {j.title}
            </button>
          ))}
        </div>
        <IconButton label="Clear finished runs" size="xs" onClick={clearJobs}>
          <X className="w-3.5 h-3.5" />
        </IconButton>
      </div>
      {open && job ? (
        <div className="px-4 pb-3">
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground mb-1">
            <span className="min-w-0 flex-1">
            {job.running ? <LiveSeconds since={job.startedAt} /> : null}
            {job.result ? `${job.result.argv.join(' ')} · exit ${job.result.code} · ${(job.result.durationMs / 1000).toFixed(1)}s` : null}
            {job.result?.timedOut ? ' · timed out' : null}
            {job.error ? <span className="text-destructive">{job.error}</span> : null}
            </span>
            {job.running ? (
              <Button size="xs" variant="outline" onClick={() => cancelJob(job.id)}>
                Stop waiting
              </Button>
            ) : job.log || job.result?.output ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => void nativeBridge.copyText(job.log || job.result?.output || '')}
              >
                Copy output
              </Button>
            ) : null}
          </div>
          <pre
            ref={logRef}
            className="orca-scroll h-56 overflow-auto rounded-xl border border-border bg-editor-surface p-3 text-[11px] leading-relaxed font-mono text-foreground whitespace-pre-wrap"
          >
            {job.log || (job.running ? 'Waiting for output…' : '(no output)')}
          </pre>
        </div>
      ) : null}
    </div>
  )
}

/**
 * An icon action that needs a second tap within 4 s: an inline confirm that stays next to the
 * row, instead of a modal `window.confirm`.
 */
export function ArmedIconButton({
  label,
  confirmLabel,
  onConfirm,
  children
}: {
  label: string
  confirmLabel: string
  onConfirm: () => void
  children: React.ReactNode
}) {
  const [armed, setArmed] = React.useState(false)
  React.useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])
  if (armed) {
    return (
      <Button
        size="xs"
        variant="danger"
        aria-label={`Confirm: ${label}`}
        onClick={() => {
          setArmed(false)
          onConfirm()
        }}
      >
        {confirmLabel}
      </Button>
    )
  }
  return (
    <IconButton label={label} size="xs" onClick={() => setArmed(true)}>
      {children}
    </IconButton>
  )
}

export function ConfirmButton({
  label,
  confirmLabel = 'Confirm',
  onConfirm,
  variant = 'danger',
  size = 'xs',
  disabled
}: {
  label: React.ReactNode
  confirmLabel?: string
  onConfirm: () => void
  variant?: 'danger' | 'primary' | 'outline'
  size?: 'xs' | 'sm'
  disabled?: boolean
}) {
  const [armed, setArmed] = React.useState(false)
  React.useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])
  return (
    <Button
      size={size}
      variant={armed ? variant : 'outline'}
      disabled={disabled}
      onClick={() => {
        if (armed) {
          setArmed(false)
          onConfirm()
        } else setArmed(true)
      }}
    >
      {armed ? confirmLabel : label}
    </Button>
  )
}
