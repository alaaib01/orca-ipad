import React, { useState } from 'react'
import {
  AlertTriangle,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  FileDiff,
  GitFork,
  History,
  Image as ImageIcon,
  Layers,
  Loader2,
  Square,
  Wrench,
  XCircle
} from 'lucide-react'
import type { AgentSessionBackgroundTask } from '@/rpc'
import { nativeBridge } from '@/native/bridge'
import { MarkdownView } from '@/components/MarkdownView'
import { Badge, Button, StatusDot, cn } from '@/components/ui'
import type {
  EditPatch,
  ProjectedDiff,
  ProjectedMessage,
  ProjectedStatus,
  ProjectedSubagentEntry,
  ProjectedToolCall
} from './types'

function formatDurationMs(ms?: number): string {
  if (!ms || ms < 0) return ''
  if (ms < 1000) return `${Math.round(ms)}ms`
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(1)}s`
  const min = Math.floor(sec / 60)
  const rem = Math.round(sec % 60)
  return `${min}m ${rem}s`
}

function summarizeToolInput(input: unknown): string {
  if (!input) return ''
  if (typeof input === 'string') return input.slice(0, 80)
  if (typeof input === 'object' && input !== null) {
    const o = input as Record<string, unknown>
    for (const key of ['command', 'cmd', 'file_path', 'path', 'filePath', 'pattern', 'query', 'url', 'description']) {
      if (typeof o[key] === 'string' && o[key]) {
        return String(o[key]).slice(0, 90)
      }
    }
  }
  return ''
}

/* ----------------------------- Colored Diff Block ------------------------- */

export function UnifiedDiffLines({ patch }: { patch: string }) {
  const lines = patch.split('\n')
  return (
    <pre className="font-mono text-[11px] leading-[1.45] overflow-x-auto max-h-72 overflow-y-auto orca-scroll bg-card rounded-[8px] border border-border p-2">
      {lines.map((line, i) => {
        const cls = line.startsWith('+++') || line.startsWith('---')
          ? 'text-muted-foreground font-semibold'
          : line.startsWith('@@')
            ? 'text-ai-action bg-ai-action/8 block px-1 -mx-1'
            : line.startsWith('+')
              ? 'text-success bg-success/10 block px-1 -mx-1'
              : line.startsWith('-')
                ? 'text-destructive bg-destructive/10 block px-1 -mx-1'
                : 'text-foreground/85'
        return (
          <span key={i} className={cls}>
            {line}
            {'\n'}
          </span>
        )
      })}
    </pre>
  )
}

function EditPatchView({ editPatch }: { editPatch: EditPatch }) {
  const text = editPatch.hunks
    .map(
      (h) =>
        `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@\n${h.lines.join('\n')}`
    )
    .join('\n')
  return (
    <div className="space-y-1">
      {editPatch.filePath && (
        <div className="text-[10.5px] font-mono text-muted-foreground">{editPatch.filePath}</div>
      )}
      <UnifiedDiffLines patch={text} />
    </div>
  )
}

/* ------------------------------ Tool Call Card ---------------------------- */

export function ToolCallItemCard({
  tool,
  onLoadFullOutput
}: {
  tool: ProjectedToolCall
  onLoadFullOutput?: (itemId: string) => Promise<string | null>
}) {
  const [open, setOpen] = useState(tool.state === 'failed')
  const [loadingFull, setLoadingFull] = useState(false)
  const [fullOutput, setFullOutput] = useState<string | null>(null)

  const summary = summarizeToolInput(tool.input)
  const badgeVariant =
    tool.state === 'completed' ? 'success' : tool.state === 'failed' ? 'danger' : 'ai'

  const StatusIcon =
    tool.state === 'completed'
      ? CheckCircle2
      : tool.state === 'failed'
        ? XCircle
        : tool.state === 'running'
          ? Clock
          : Wrench

  const displayedOutput = fullOutput ?? tool.outputHead

  return (
    <div className="rounded-[10px] border border-border bg-surface/75 overflow-hidden text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-2 px-3 py-2 hover-surface cursor-pointer text-left transition-colors"
      >
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        )}
        <StatusIcon
          className={cn(
            'w-3.5 h-3.5 shrink-0',
            tool.state === 'completed'
              ? 'text-success'
              : tool.state === 'failed'
                ? 'text-destructive'
                : 'text-ai-action animate-pulse'
          )}
        />
        <span className="font-mono font-medium text-foreground shrink-0">{tool.name}</span>
        {tool.mcpIdentity && (
          <Badge variant="outline" className="text-[10px] font-mono shrink-0">
            mcp:{tool.mcpIdentity.server}
          </Badge>
        )}
        {summary && (
          <span className="font-mono text-[11px] text-muted-foreground truncate flex-1">
            {summary}
          </span>
        )}
        {!summary && <span className="flex-1" />}
        {tool.exitCode !== undefined && tool.exitCode !== 0 && (
          <Badge variant="danger" className="font-mono text-[10px]">
            exit {tool.exitCode}
          </Badge>
        )}
        {tool.durationMs !== undefined && (
          <span className="font-mono text-[10px] text-muted-foreground shrink-0">
            {formatDurationMs(tool.durationMs)}
          </span>
        )}
        <Badge variant={badgeVariant}>{tool.state}</Badge>
      </button>

      {open && (
        <div className="px-3.5 py-2.5 border-t border-border/80 bg-card space-y-2.5 font-mono text-[11px] overflow-x-auto orca-scroll">
          {tool.input !== undefined && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
                Input
              </div>
              <pre className="whitespace-pre-wrap break-words text-foreground/90 max-h-48 overflow-y-auto orca-scroll">
                {typeof tool.input === 'string'
                  ? tool.input
                  : JSON.stringify(tool.input, null, 2)}
              </pre>
            </div>
          )}

          {tool.editPatch && <EditPatchView editPatch={tool.editPatch} />}

          {displayedOutput !== undefined && displayedOutput !== '' && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  Output
                  {tool.outputByteLength ? ` (${(tool.outputByteLength / 1024).toFixed(1)} KB)` : ''}
                </span>
                {(tool.outputTruncated || tool.shortened) &&
                  !fullOutput &&
                  onLoadFullOutput && (
                    <Button
                      size="xs"
                      variant="ghost"
                      loading={loadingFull}
                      onClick={async () => {
                        setLoadingFull(true)
                        try {
                          const loaded = await onLoadFullOutput(
                            tool.fullOutputItemId || tool.itemId
                          )
                          if (loaded !== null) setFullOutput(loaded)
                        } finally {
                          setLoadingFull(false)
                        }
                      }}
                    >
                      Load full output
                    </Button>
                  )}
              </div>
              <pre className="whitespace-pre-wrap break-words text-foreground/90 max-h-64 overflow-y-auto orca-scroll">
                {displayedOutput}
              </pre>
            </div>
          )}

          {tool.webSearchResults && tool.webSearchResults.length > 0 && (
            <div className="space-y-1 font-sans">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Sources
              </div>
              {tool.webSearchResults.map((r, idx) => (
                <a
                  key={idx}
                  href={r.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 text-xs text-ai-action hover:underline truncate"
                >
                  <ExternalLink className="w-3 h-3 shrink-0" />
                  <span className="truncate">{r.title || r.url}</span>
                </a>
              ))}
            </div>
          )}

          {tool.error && (
            <div className="text-destructive whitespace-pre-wrap break-words">{tool.error}</div>
          )}
        </div>
      )}
    </div>
  )
}

/* ------------------------------- Diff Card -------------------------------- */

export function DiffItemCard({
  diff,
  onLoadFull
}: {
  diff: ProjectedDiff
  onLoadFull?: (itemId: string) => Promise<string | null>
}) {
  const [open, setOpen] = useState(true)
  const [fullPatch, setFullPatch] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  return (
    <div className="rounded-[10px] border border-border bg-surface/75 overflow-hidden text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-2 px-3 py-2 hover-surface cursor-pointer text-left"
      >
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        )}
        <FileDiff className="w-3.5 h-3.5 text-warning shrink-0" />
        <span className="font-mono font-medium text-foreground truncate flex-1">
          {diff.path}
        </span>
        {diff.paths && diff.paths.length > 1 && (
          <Badge variant="neutral">+{diff.paths.length - 1} files</Badge>
        )}
      </button>
      {open && (
        <div className="p-2.5 border-t border-border/80 space-y-2">
          <UnifiedDiffLines patch={fullPatch ?? diff.patchHead} />
          {(diff.truncated || diff.shortened) && !fullPatch && onLoadFull && (
            <Button
              size="xs"
              variant="secondary"
              loading={loading}
              onClick={async () => {
                setLoading(true)
                try {
                  const res = await onLoadFull(diff.itemId)
                  if (res !== null) setFullPatch(res)
                } finally {
                  setLoading(false)
                }
              }}
            >
              Load full diff
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

/* ----------------------------- Subagent Card ------------------------------ */

function SubagentRosterCard({ agents }: { agents: ProjectedSubagentEntry[] }) {
  return (
    <div className="rounded-[10px] border border-border bg-surface/75 p-2.5 space-y-1.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
        <Layers className="w-3.5 h-3.5 text-ai-action" />
        <span>Subagents ({agents.length})</span>
      </div>
      <div className="space-y-1.5">
        {agents.map((ag) => (
          <div
            key={ag.id}
            className="rounded-[8px] border border-border bg-card px-2.5 py-2 text-xs flex items-start justify-between gap-2"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                <StatusDot
                  kind={
                    ag.state === 'working'
                      ? 'working'
                      : ag.state === 'failed'
                        ? 'error'
                        : ag.state === 'completed'
                          ? 'connected'
                          : 'idle'
                  }
                  pulse={ag.state === 'working'}
                  size="xs"
                />
                <span className="font-medium text-foreground">{ag.label}</span>
                {ag.model && (
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {ag.model}
                  </Badge>
                )}
              </div>
              {ag.operation?.toolName && (
                <div className="text-[11px] font-mono text-muted-foreground truncate">
                  {ag.operation.toolName}
                </div>
              )}
              {ag.lastMessage && (
                <div className="text-[11px] text-muted-foreground line-clamp-2">
                  {ag.lastMessage}
                </div>
              )}
            </div>
            <Badge
              variant={
                ag.state === 'completed'
                  ? 'success'
                  : ag.state === 'failed'
                    ? 'danger'
                    : ag.state === 'working'
                      ? 'ai'
                      : 'neutral'
              }
            >
              {ag.state}
            </Badge>
          </div>
        ))}
      </div>
    </div>
  )
}

/* ----------------------------- Reasoning Row ------------------------------ */

function ReasoningItemRow({ msg }: { msg: ProjectedMessage }) {
  const isRunning = msg.state === 'running'
  const [open, setOpen] = useState(false)
  const duration =
    msg.completedAt && msg.observedAt ? formatDurationMs(msg.completedAt - msg.observedAt) : ''

  return (
    <div className="rounded-[10px] border border-border/80 bg-surface/50 overflow-hidden text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-2 px-3 py-1.5 hover-surface cursor-pointer text-left text-muted-foreground"
      >
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
        )}
        <Brain
          className={cn('w-3.5 h-3.5 shrink-0', isRunning ? 'text-ai-action animate-pulse' : '')}
        />
        <span className="font-medium">
          {isRunning ? 'Thinking...' : 'Thought process'}
        </span>
        {duration && <span className="font-mono text-[10.5px] opacity-75">{duration}</span>}
      </button>
      {open && (
        <div className="px-3.5 py-2.5 border-t border-border/70 text-xs text-muted-foreground whitespace-pre-wrap break-words leading-relaxed max-h-64 overflow-y-auto orca-scroll">
          {msg.text}
        </div>
      )}
    </div>
  )
}

/* ----------------------------- Status Divider ----------------------------- */

export function StatusDividerItem({ status }: { status: ProjectedStatus }) {
  const isFailure = status.dividerKind === 'failure' || status.tone === 'error'
  if (isFailure) {
    return (
      <div className="rounded-[10px] border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-start gap-2">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <span className="break-words">{status.text}</span>
      </div>
    )
  }
  return (
    <div className="flex items-center gap-3 py-1 select-none">
      <div className="h-px flex-1 bg-border" />
      <span className="text-[10.5px] font-medium text-muted-foreground px-2 py-0.5 rounded-full bg-surface border border-border">
        {status.text}
      </span>
      <div className="h-px flex-1 bg-border" />
    </div>
  )
}

/* ----------------------------- Message Bubble ----------------------------- */

export function MessageBubbleItem({
  msg,
  canRewind,
  canFork,
  searchHighlight,
  onRewind,
  onFork,
  onLoadFullOutput
}: {
  msg: ProjectedMessage
  canRewind?: boolean
  canFork?: boolean
  searchHighlight?: boolean
  onRewind?: (itemId: string) => void
  onFork?: (itemId: string) => void
  onLoadFullOutput?: (itemId: string) => Promise<string | null>
}) {
  const [copied, setCopied] = useState(false)

  if (msg.role === 'reasoning') {
    return <ReasoningItemRow msg={msg} />
  }

  const isUser = msg.role === 'user'

  const handleCopy = async () => {
    const ok = await nativeBridge.copyText(msg.text)
    if (ok) {
      nativeBridge.haptic('success')
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    }
  }

  return (
    <div
      id={`chat-item-${msg.itemId}`}
      className={cn(
        'group flex flex-col gap-1.5',
        isUser ? 'items-end' : 'items-start',
        searchHighlight && 'ring-2 ring-ai-action/60 rounded-[14px] p-1 -m-1'
      )}
    >
      <div
        className={cn(
          'max-w-[92%] sm:max-w-[85%] rounded-[14px] px-3.5 py-2.5 text-sm',
          isUser
            ? 'bg-primary text-primary-foreground rounded-br-[4px] shadow-sm'
            : msg.role === 'system'
              ? 'bg-surface border border-border text-muted-foreground text-xs'
              : 'bg-card border border-border text-foreground rounded-bl-[4px] [box-shadow:var(--shadow-card)] w-full'
        )}
      >
        {!isUser && msg.role === 'assistant' && (
          <div className="flex items-center gap-1.5 mb-1.5 text-[11px] text-muted-foreground">
            <Bot className="w-3.5 h-3.5 text-ai-action" />
            <span className="font-medium text-foreground/80">Assistant</span>
            {msg.state === 'running' && (
              <Badge variant="ai" className="text-[10px]">
                streaming
              </Badge>
            )}
          </div>
        )}

        {msg.skills && msg.skills.length > 0 && (
          <div className="flex flex-wrap gap-1 mb-1.5">
            {msg.skills.map((s) => (
              <Badge key={s.path} variant="ai" className="text-[10px]">
                ${s.name}
              </Badge>
            ))}
          </div>
        )}

        {msg.images && msg.images.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-2">
            {msg.images.map((img, idx) => (
              <div
                key={idx}
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[7px] bg-surface/80 border border-border text-[11px] font-mono text-foreground"
              >
                <ImageIcon className="w-3 h-3 text-ai-action" />
                <span className="truncate max-w-[180px]">
                  {img.alt || img.path?.split('/').pop() || 'image'}
                </span>
              </div>
            ))}
          </div>
        )}

        {msg.text && (
          isUser ? (
            <div className="whitespace-pre-wrap break-words leading-relaxed">{msg.text}</div>
          ) : (
            <MarkdownView content={msg.text} />
          )
        )}

        {msg.inlineTools && msg.inlineTools.length > 0 && (
          <div className="mt-2.5 space-y-1.5">
            {msg.inlineTools.map((tc) => (
              <ToolCallItemCard
                key={tc.itemId}
                tool={tc}
                onLoadFullOutput={onLoadFullOutput}
              />
            ))}
          </div>
        )}

        {msg.subagents && msg.subagents.length > 0 && (
          <div className="mt-2.5">
            <SubagentRosterCard agents={msg.subagents} />
          </div>
        )}
      </div>

      {/* Per-message subtle action row */}
      {!msg.optimistic && (
        <div className="flex items-center gap-1 px-1 opacity-70 hover:opacity-100 transition-opacity">
          {msg.text && (
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="h-6 px-2 rounded-[6px] text-[10.5px] text-muted-foreground hover:text-foreground hover-surface inline-flex items-center gap-1 cursor-pointer"
            >
              {copied ? <Check className="w-3 h-3 text-success" /> : <Copy className="w-3 h-3" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          )}
          {canRewind && isUser && onRewind && (
            <button
              type="button"
              onClick={() => onRewind(msg.itemId)}
              className="h-6 px-2 rounded-[6px] text-[10.5px] text-muted-foreground hover:text-foreground hover-surface inline-flex items-center gap-1 cursor-pointer"
            >
              <History className="w-3 h-3" />
              <span>Rewind</span>
            </button>
          )}
          {canFork && !isUser && msg.role === 'assistant' && onFork && (
            <button
              type="button"
              onClick={() => onFork(msg.itemId)}
              className="h-6 px-2 rounded-[6px] text-[10.5px] text-muted-foreground hover:text-foreground hover-surface inline-flex items-center gap-1 cursor-pointer"
            >
              <GitFork className="w-3 h-3" />
              <span>Fork</span>
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/* --------------------------- Background Task Dock ------------------------- */

export function BackgroundTasksDock({
  tasks,
  onStopTask,
  onStopAll
}: {
  tasks: AgentSessionBackgroundTask[]
  onStopTask: (task: AgentSessionBackgroundTask) => void
  onStopAll: () => void
}) {
  const active = tasks.filter(
    (t) => t.state === 'working' || t.state === 'monitoring' || t.state === 'waiting' || t.state === 'blocked'
  )
  if (active.length === 0) return null

  return (
    <div className="px-3 sm:px-4 py-2 border-t border-border bg-surface/65 space-y-1.5 shrink-0">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-foreground">
          <Loader2 className="w-3.5 h-3.5 text-ai-action animate-spin" />
          Background Tasks ({active.length})
        </span>
        {active.some((t) => t.stoppable !== false) && (
          <Button
            size="xs"
            variant="danger"
            icon={<Square className="w-3 h-3" />}
            onClick={onStopAll}
          >
            Stop All
          </Button>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {active.map((task) => (
          <div
            key={task.taskId}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] border border-border bg-card text-[11px]"
          >
            <StatusDot kind="working" pulse size="xs" />
            <span className="font-medium text-foreground max-w-[180px] truncate">
              {task.label}
            </span>
            {task.stoppable !== false && (
              <button
                type="button"
                aria-label={`Stop ${task.label}`}
                onClick={() => onStopTask(task)}
                className="text-muted-foreground hover:text-destructive cursor-pointer"
              >
                <Square className="w-3 h-3" />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
