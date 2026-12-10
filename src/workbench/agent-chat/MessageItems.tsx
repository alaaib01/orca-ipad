import React, { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Bot,
  Bookmark,
  Brain,
  MoreHorizontal,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  Copy,
  CornerUpLeft,
  ExternalLink,
  Reply,
  FileDiff,
  GitFork,
  History,
  Layers,
  ListChecks,
  Loader2,
  Minimize2,
  OctagonX,
  Pencil,
  RotateCcw,
  Shuffle,
  Square,
  Wrench,
  XCircle
} from 'lucide-react'
import { reasoningLabel, splitFailureText, userMessageFolds, foldedUserMessage } from './transcript/turns'
import { formatToolDuration } from './transcript/toolRuns'
import { ChatImages } from './transcript/ChatImages'
import { pacedMemoryKey } from './transcript/pacedText'
import { usePacedText } from './transcript/usePacedText'
import { setReplyTarget } from './composer/replyStore'
import type { AgentSessionBackgroundTask } from '@/rpc'
import { nativeBridge } from '@/native/bridge'
import { ProseWithVisuals } from './visuals/ProseWithVisuals'
import { withoutVisualDirectiveLines } from './visuals/visualDirective'
import { safeHttpUrl } from '@/components/safeUrl'
import { Badge, Button, StatusDot, cn } from '@/components/ui'
import type { ProjectedChangedFile, ProjectedTodoItem } from './journalProjection'
import type {
  EditPatch,
  ProjectedBackgroundTask,
  ProjectedDiff,
  ProjectedMessage,
  ProjectedStatus,
  ProjectedSubagentEntry,
  ProjectedToolCall
} from './types'

const formatDurationMs = formatToolDuration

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
              ? 'text-success-text bg-success/10 block px-1 -mx-1'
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

/** "Load full …" button: a failed load shows a short inline error and stays usable as Retry. */
function LoadFullButton({
  label,
  variant,
  load,
  onLoaded
}: {
  label: string
  variant: 'ghost' | 'secondary'
  load: () => Promise<string | null>
  onLoaded: (full: string) => void
}) {
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const run = async () => {
    setLoading(true)
    setFailed(false)
    try {
      const loaded = await load()
      if (loaded !== null && mounted.current) onLoaded(loaded)
      else if (loaded === null && mounted.current) setFailed(true)
    } catch {
      if (mounted.current) setFailed(true)
    } finally {
      if (mounted.current) setLoading(false)
    }
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      {failed && (
        <span role="alert" className="text-[10.5px] text-destructive font-sans">
          Couldn’t load.
        </span>
      )}
      <Button size="xs" variant={variant} loading={loading} onClick={() => void run()}>
        {failed ? 'Retry' : label}
      </Button>
    </span>
  )
}

/* ------------------------------ Tool Call Card ---------------------------- */

export function ToolCallItemCard({
  tool,
  onLoadFullOutput,
  bare = false
}: {
  tool: ProjectedToolCall
  onLoadFullOutput?: (itemId: string) => Promise<string | null>
  /** Render only the details body (no header row); used under a tool-run line that is the header. */
  bare?: boolean
}) {
  // Opens by itself when the tool fails (even later), until the user toggles it.
  const [userOpen, setUserOpen] = useState<boolean | null>(null)
  const open = userOpen ?? tool.state === 'failed'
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
    <div
      className={cn(
        'overflow-hidden text-xs',
        !bare && 'rounded-[10px] border border-border bg-surface/75'
      )}
    >
      {!bare && (
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setUserOpen(!open)}
        className="w-full flex items-center gap-2 px-3 py-2 pointer-coarse:min-h-11 hover-surface cursor-pointer text-left transition-colors"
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
                : 'text-ai-action animate-pulse motion-reduce:animate-none'
          )}
        />
        <span className="font-mono font-medium text-foreground truncate max-w-[45%] shrink-0">{tool.name}</span>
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
      )}

      {(bare || open) && (
        <div
          className={cn(
            'px-3.5 py-2.5 bg-card space-y-2.5 font-mono text-[11px] overflow-x-auto orca-scroll',
            !bare && 'border-t border-border/80'
          )}
        >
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
                    <LoadFullButton
                      label="Load full output"
                      variant="ghost"
                      load={() => onLoadFullOutput(tool.fullOutputItemId || tool.itemId)}
                      onLoaded={setFullOutput}
                    />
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
              {tool.webSearchResults.map((r, idx) => {
                const href = safeHttpUrl(r.url)
                return href ? (
                  <a
                    key={idx}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1.5 text-xs text-ai-action hover:underline truncate"
                  >
                    <ExternalLink className="w-3 h-3 shrink-0" />
                    <span className="truncate">{r.title || r.url}</span>
                  </a>
                ) : (
                  <div key={idx} className="flex items-center gap-1.5 text-xs text-muted-foreground truncate">
                    <ExternalLink className="w-3 h-3 shrink-0" />
                    <span className="truncate">{r.title || r.url}</span>
                  </div>
                )
              })}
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
  onLoadFull,
  reveal = false
}: {
  diff: ProjectedDiff
  onLoadFull?: (itemId: string) => Promise<string | null>
  reveal?: boolean
}) {
  const [open, setOpen] = useState(true)
  useEffect(() => { if (reveal) setOpen(true) }, [reveal])
  const [fullPatch, setFullPatch] = useState<string | null>(null)

  return (
    <div className="rounded-[10px] border border-border bg-surface/75 overflow-hidden text-xs">
      <button
        type="button"
        aria-expanded={open}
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
            <LoadFullButton
              label="Load full diff"
              variant="secondary"
              load={() => onLoadFull(diff.itemId)}
              onLoaded={setFullPatch}
            />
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
                  className="motion-reduce:animate-none"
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

/* -------------------------- Background Task Rows -------------------------- */

const ACTIVE_TASK_STATES = new Set(['working', 'monitoring', 'waiting', 'blocked'])

/** Inline `background-task` rows (label, state, summary, error), styled like the subagent roster rows. */
export function BackgroundTaskRows({ tasks }: { tasks: ProjectedBackgroundTask[] }) {
  return (
    <div className="space-y-1.5">
      {tasks.map((task) => {
        const active = ACTIVE_TASK_STATES.has(task.state)
        const failed = Boolean(task.error) || task.state === 'failed'
        return (
          <div
            key={task.taskId}
            data-background-task={task.taskId}
            className="rounded-[8px] border border-border bg-card px-2.5 py-2 text-xs flex items-start justify-between gap-2"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                <StatusDot
                  kind={failed ? 'error' : active ? 'working' : task.state === 'done' ? 'connected' : 'idle'}
                  pulse={active && !failed}
                  className="motion-reduce:animate-none"
                  size="xs"
                />
                <span className="font-medium text-foreground break-words min-w-0">{task.label}</span>
                <Badge variant="outline" className="font-mono text-[10px]">
                  {task.kind}
                </Badge>
              </div>
              {task.summary && (
                <div className="text-[11px] text-muted-foreground line-clamp-3 break-words">
                  {task.summary}
                </div>
              )}
              {task.error && (
                <div className="text-[11px] text-destructive line-clamp-3 break-words">{task.error}</div>
              )}
            </div>
            <Badge
              variant={failed ? 'danger' : task.state === 'done' ? 'success' : active ? 'ai' : 'neutral'}
            >
              {task.state}
            </Badge>
          </div>
        )
      })}
    </div>
  )
}

/* ----------------------------- Reasoning Row ------------------------------ */

function ReasoningItemRow({ msg }: { msg: ProjectedMessage }) {
  const isRunning = msg.state === 'running'
  // Like desktop: open while the thought streams, collapsed once it ends, unless the user toggled it.
  const [userOpen, setUserOpen] = useState<boolean | null>(null)
  const open = userOpen ?? isRunning
  const preview = msg.text.replace(/\s+/g, ' ').trim().slice(0, 90)

  return (
    <div className="rounded-[10px] border border-border/80 bg-surface/50 overflow-hidden text-xs">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setUserOpen(!open)}
        className="w-full flex items-center gap-2 px-3 py-1.5 pointer-coarse:min-h-11 hover-surface cursor-pointer text-left text-muted-foreground"
      >
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
        )}
        <Brain
          className={cn(
            'w-3.5 h-3.5 shrink-0',
            isRunning ? 'text-ai-action animate-pulse motion-reduce:animate-none' : ''
          )}
        />
        <span className="font-medium shrink-0">{reasoningLabel(msg)}</span>
        {!open && preview && (
          <span className="text-[11px] text-muted-foreground truncate flex-1">{preview}</span>
        )}
      </button>
      {open && (
        <div className="px-3.5 py-2.5 border-t border-border/70 text-xs text-muted-foreground whitespace-pre-wrap break-words leading-relaxed max-h-64 overflow-y-auto orca-scroll">
          {msg.text || (isRunning ? 'Reasoning…' : '')}
        </div>
      )}
    </div>
  )
}

/* ----------------------------- Status Divider ----------------------------- */

/** `live`: arrived after the opening history load, so it is announced; history stays silent. */
function FailureNotice({ text, live = false }: { text: string; live?: boolean }) {
  const [open, setOpen] = useState(false)
  const { summary, hasDetails } = splitFailureText(text)
  return (
    <div
      role={live ? 'alert' : undefined}
      className="rounded-[10px] border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <span className="break-words min-w-0 flex-1">{hasDetails && !open ? summary : text}</span>
        {hasDetails && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="shrink-0 inline-flex items-center gap-0.5 h-6 pointer-coarse:h-11 pointer-coarse:px-3 px-1.5 -my-0.5 rounded-[6px] font-medium cursor-pointer hover:bg-destructive/10"
          >
            {open ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
            )}
            Details
          </button>
        )}
      </div>
    </div>
  )
}

const DIVIDER_ICONS = {
  compaction: Minimize2,
  'context-clear': Square,
  'forked-from': GitFork,
  'harness-switch': Shuffle,
  stop: OctagonX
} as const

export function StatusDividerItem({ status, live = false }: { status: ProjectedStatus; live?: boolean }) {
  const isFailure = status.dividerKind === 'failure' || status.tone === 'error'
  if (isFailure) return <FailureNotice text={status.text} live={live} />
  const Icon =
    status.dividerKind && status.dividerKind in DIVIDER_ICONS
      ? DIVIDER_ICONS[status.dividerKind as keyof typeof DIVIDER_ICONS]
      : null
  return (
    <div role="separator" aria-label={status.text} className="flex items-center gap-3 py-1.5 select-none">
      <div className="h-px flex-1 bg-border" />
      <span
        className={cn(
          'inline-flex items-center gap-1.5 text-[10.5px] font-medium px-2.5 py-0.5 rounded-full bg-surface border border-border',
          status.dividerKind === 'stop' ? 'text-warning-text' : 'text-muted-foreground'
        )}
      >
        {Icon && <Icon className="w-3 h-3 shrink-0" aria-hidden />}
        <span className="text-center">{status.text}</span>
      </span>
      <div className="h-px flex-1 bg-border" />
    </div>
  )
}

/* ----------------------------- Message Bubble ----------------------------- */

export function MessageBubbleItem({
  msg,
  agentLabel = 'Assistant',
  agentColor,
  canRewind,
  canFork,
  searchHighlight,
  onRewind,
  onFork,
  onRegenerate,
  onEditResend,
  onQuote,
  onLoadFullOutput,
  onOpenFile,
  worktreeRoot,
  live = false,
  showActions = true,
  onResendFailed,
  onEditFailed,
  imageOwner,
  worktreeSelector,
  sessionId,
  bookmarked = false,
  onToggleBookmark,
  turnMeta
}: {
  msg: ProjectedMessage
  turnMeta?: string
  bookmarked?: boolean
  onToggleBookmark?: (id: string) => void
  /** The chat's session: scopes the reply target and the streamed-text memory to it. */
  sessionId?: string | null
  /** Names the chat pane whose full-screen image viewer the message's images open. */
  imageOwner?: string
  /** Host selector the message's images are read through. */
  worktreeSelector?: string
  agentLabel?: string
  agentColor?: string
  canRewind?: boolean
  canFork?: boolean
  searchHighlight?: boolean
  onRewind?: (itemId: string) => void
  onFork?: (itemId: string) => void
  onRegenerate?: () => void
  onEditResend?: (text: string, itemId: string) => void
  onQuote?: (text: string) => void
  onLoadFullOutput?: (itemId: string) => Promise<string | null>
  /** Opens a workspace file path found in assistant markdown in an editor tab. */
  onOpenFile?: (path: string, line?: number) => void
  /** Session worktree path; absolute file paths inside it link (workspace-relative). */
  worktreeRoot?: string | null
  /** Arrived after the opening history load: a send failure is announced; history stays silent. */
  live?: boolean
  /** Assistant messages show actions only at the end of a response and never while the turn works. */
  showActions?: boolean
  /** Failed optimistic bubbles: send again (by client message id). */
  onResendFailed?: (clientMessageId: string) => void
  /** Failed optimistic bubbles: pull the text back into the composer. */
  onEditFailed?: (clientMessageId: string) => void
}) {
  const [copied, setCopied] = useState(false)
  const [userExpanded, setUserExpanded] = useState(false)
  const [moreActions, setMoreActions] = useState(false)
  // Streamed assistant text is revealed word by word; history, settled and user text show whole.
  const shownText = usePacedText(
    pacedMemoryKey(sessionId, msg.itemId),
    msg.text,
    msg.role === 'assistant' && msg.state === 'running',
    live
  )

  const isUser = msg.role === 'user'
  const folds = isUser && userMessageFolds(msg.text)
  const isFailed = Boolean(msg.failed)
  const actionsVisible =
    !msg.optimistic && !isFailed && (isUser || (msg.role === 'assistant' && showActions))
  const timeLabel =
    msg.observedAt > 0
      ? new Date(msg.observedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : ''
  const actionBtn =
    'h-7 min-w-7 pointer-coarse:h-11 pointer-coarse:min-w-11 justify-center px-1.5 rounded-md text-[11px] text-muted-foreground hover:text-foreground hover-surface inline-flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/45'

  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (copyTimer.current !== null) clearTimeout(copyTimer.current)
    },
    []
  )
  const handleCopy = async () => {
    const ok = await nativeBridge.copyText(isUser ? msg.text : withoutVisualDirectiveLines(msg.text))
    if (ok) {
      nativeBridge.haptic('success')
      setCopied(true)
      if (copyTimer.current !== null) clearTimeout(copyTimer.current)
      copyTimer.current = setTimeout(() => {
        copyTimer.current = null
        setCopied(false)
      }, 1400)
    }
  }

  if (msg.role === 'reasoning') {
    return <div id={`chat-item-${msg.itemId}`}><ReasoningItemRow msg={msg} /></div>
  }

  return (
    <div
      id={`chat-item-${msg.itemId}`}
      className={cn(
        'orca-chat-reading-column group flex flex-col gap-0.5 min-w-0',
        isUser ? 'items-end' : 'items-start',
        searchHighlight && 'ring-2 ring-ai-action/60 rounded-[14px] p-1 -m-1'
      )}
    >
      <div
        className={cn(
          'min-w-0 text-inherit leading-[inherit]',
          isUser
            ? 'max-w-[94%] sm:max-w-[84%] rounded-2xl rounded-tr-md px-3.5 py-2 bg-surface text-foreground'
            : msg.role === 'system'
              ? 'max-w-[92%] rounded-[12px] px-3 py-2 bg-surface/60 border border-border/60 text-muted-foreground text-xs'
              : 'w-full px-0.5 py-0.5 text-foreground'
        )}
      >
        {!isUser && msg.role === 'assistant' && (
          <div className="flex items-center gap-1.5 mb-1.5 text-[11.5px] text-muted-foreground select-none">
            <Bot className="w-3.5 h-3.5 shrink-0" style={agentColor ? { color: agentColor } : undefined} />
            <span className="font-semibold text-foreground">{agentLabel}</span>
            {turnMeta && <span className="text-muted-foreground tabular-nums">{turnMeta}</span>}
            {msg.state === 'running' && (
              <span className="inline-flex items-center gap-1 text-[10.5px] text-ai-action">
                <span className="w-1.5 h-1.5 rounded-full bg-ai-action animate-pulse" />
                thinking
              </span>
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
          <ChatImages images={msg.images} owner={imageOwner} worktreeSelector={worktreeSelector} />
        )}

        {msg.text ? (
          isUser ? (
            <div>
              <div className="whitespace-pre-wrap break-words max-w-[85ch]">
                {folds && !userExpanded ? `${foldedUserMessage(msg.text)}…` : msg.text}
              </div>
              {folds && (
                <button
                  type="button"
                  aria-expanded={userExpanded}
                  onClick={() => setUserExpanded((v) => !v)}
                  className="mt-1.5 h-7 pointer-coarse:h-11 text-[11px] font-medium underline underline-offset-2 opacity-85 hover:opacity-100 cursor-pointer"
                >
                  {userExpanded ? 'Show less' : 'Show full message'}
                </button>
              )}
            </div>
          ) : (
            <div className="min-w-0">
              <ProseWithVisuals
                className="orca-chat-message-prose"
                text={shownText}
                streaming={msg.state === 'running'}
                sessionId={sessionId}
                onOpenFile={onOpenFile}
                worktreeRoot={worktreeRoot}
              />
              {msg.state === 'running' && (
                <span
                  aria-hidden
                  className="inline-block w-1.5 h-3.5 bg-ai-action/80 rounded-xs animate-pulse motion-reduce:animate-none align-middle ml-1"
                />
              )}
            </div>
          )
        ) : msg.state === 'running' ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground py-0.5">
            <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none text-ai-action" />
            <span>Generating response…</span>
          </div>
        ) : null}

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

        {msg.backgroundTasks && msg.backgroundTasks.length > 0 && (
          <div className="mt-2.5">
            <BackgroundTaskRows tasks={msg.backgroundTasks} />
          </div>
        )}
      </div>

      {/* Per-message modern action bar */}
      {isFailed && (
        <div
          role={live ? 'alert' : undefined}
          className="max-w-[92%] sm:max-w-[85%] rounded-[10px] border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive space-y-1.5"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden />
            <span className="break-words min-w-0">
              {msg.failureKind
                ? msg.failureReason
                : msg.failureReason
                  ? `Not sent: ${msg.failureReason}`
                  : 'Message not sent'}
            </span>
          </div>
          {msg.clientMessageId && (
            <div className="flex flex-wrap gap-1.5">
              {onResendFailed && (
                <button
                  type="button"
                  aria-label="Send message again"
                  title={
                    msg.failureKind === 'unconfirmed'
                      ? 'The first send may still have arrived; sending again may duplicate it.'
                      : undefined
                  }
                  onClick={() => onResendFailed(msg.clientMessageId!)}
                  className="h-9 pointer-coarse:h-11 px-3 rounded-[8px] border border-destructive/40 bg-card text-foreground text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer active:bg-surface"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden />
                  Send again
                </button>
              )}
              {onEditFailed && (
                <button
                  type="button"
                  aria-label="Edit message before sending again"
                  onClick={() => onEditFailed(msg.clientMessageId!)}
                  className="h-9 pointer-coarse:h-11 px-3 rounded-[8px] border border-border bg-card text-foreground text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer active:bg-surface"
                >
                  <Pencil className="w-3.5 h-3.5" aria-hidden />
                  Edit
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {actionsVisible && (
        <div className={cn('flex flex-col max-w-full gap-0.5', isUser ? 'items-end' : 'items-start')}>
          <div className="flex items-center flex-wrap gap-0.5 text-muted-foreground">
            {msg.text && <button type="button" aria-label={copied ? 'Copied' : 'Copy message'} title={copied ? 'Copied' : 'Copy'} onClick={() => void handleCopy()} className={actionBtn}>
              {copied ? <Check aria-hidden className="w-3.5 h-3.5 text-success-text" /> : <Copy aria-hidden className="w-3.5 h-3.5" />}
              <span className="sr-only" aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
            </button>}
            {msg.text && <button type="button" aria-label={isUser ? 'Reply to your message' : `Reply to ${agentLabel}`} title="Reply"
              onClick={() => setReplyTarget({ sessionId, tabId: imageOwner, itemId: msg.itemId, text: msg.text, author: isUser ? 'user' : 'agent' })} className={actionBtn}>
              <Reply className="w-3.5 h-3.5" aria-hidden />
            </button>}
            {isUser && msg.text && onEditResend && <button type="button" aria-label="Edit message" title="Edit" onClick={() => onEditResend(msg.text, msg.itemId)} className={actionBtn}>
              <Pencil className="w-3.5 h-3.5" aria-hidden />
            </button>}
            {bookmarked && onToggleBookmark && <button type="button" aria-label="Remove bookmark" title="Remove bookmark" onClick={() => onToggleBookmark(msg.itemId)} className={cn(actionBtn, 'text-ai-action')}>
              <Bookmark className="w-3.5 h-3.5 fill-current" aria-hidden />
            </button>}
            {(onQuote || onRegenerate || canRewind || canFork || onToggleBookmark) && (
              <button type="button" aria-label="More message actions" aria-expanded={moreActions} title="More actions" className={cn(actionBtn, moreActions && 'bg-surface')}
                onClick={() => setMoreActions((value) => !value)}>
                <MoreHorizontal className="w-4 h-4" aria-hidden />
              </button>
            )}
            {timeLabel && <time dateTime={new Date(msg.observedAt).toISOString()} className="px-1 text-[11px] text-muted-foreground tabular-nums">{timeLabel}</time>}
          </div>
          {moreActions && <div className="flex flex-wrap items-center gap-0.5 rounded-lg bg-surface/70 p-0.5">
            {msg.text && onQuote && <button type="button" onClick={() => { setMoreActions(false); onQuote(msg.text) }} className={actionBtn}><CornerUpLeft className="w-3.5 h-3.5" />Quote</button>}
            {!isUser && msg.role === 'assistant' && onRegenerate && <button type="button" onClick={() => { setMoreActions(false); onRegenerate() }} className={actionBtn}><RotateCcw className="w-3.5 h-3.5" />Retry</button>}
            {canRewind && isUser && onRewind && <button type="button" onClick={() => { setMoreActions(false); onRewind(msg.itemId) }} className={actionBtn}><History className="w-3.5 h-3.5" />Rewind</button>}
            {canFork && !isUser && msg.role === 'assistant' && onFork && <button type="button" onClick={() => { setMoreActions(false); onFork(msg.itemId) }} className={actionBtn}><GitFork className="w-3.5 h-3.5" />Fork</button>}
            {onToggleBookmark && !bookmarked && <button type="button" aria-label="Bookmark message" onClick={() => { setMoreActions(false); onToggleBookmark(msg.itemId) }} className={actionBtn}><Bookmark className="w-3.5 h-3.5" />Save</button>}
          </div>}
        </div>
      )}
    </div>
  )
}

/* --------------------------- Live Plan / Todo Dock ------------------------ */

export function TodoPlanChecklistDock({ todos }: { todos: ProjectedTodoItem[] }) {
  const [expanded, setExpanded] = useState(false)
  if (todos.length === 0) return null
  const completed = todos.filter((t) => t.status === 'completed').length
  const active = todos.find((t) => t.status === 'in_progress')

  return (
    <div className="px-3 sm:px-4 py-1.5 border-t border-border bg-surface/65 shrink-0">
      <div className="orca-chat-stream mx-auto">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((e) => !e)}
          className="w-full flex items-center justify-between gap-2 text-xs text-foreground cursor-pointer py-0.5 pointer-coarse:min-h-11"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <ListChecks className="w-3.5 h-3.5 text-ai-action shrink-0" />
            <span className="font-medium shrink-0">
              Plan · {completed}/{todos.length}
            </span>
            {active && (
              <span className="text-[11px] text-muted-foreground truncate">
                — {active.content}
              </span>
            )}
          </span>
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          )}
        </button>

        {expanded && (
          <div className="mt-1.5 pb-1 space-y-1 max-h-40 overflow-y-auto orca-scroll">
            {todos.map((t, idx) => (
              <div
                key={`${idx}-${t.content.slice(0, 20)}`}
                className="flex items-start gap-2 text-[11.5px] px-1"
              >
                {t.status === 'completed' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0 mt-0.5" />
                ) : t.status === 'in_progress' ? (
                  <Loader2 className="w-3.5 h-3.5 text-ai-action animate-spin motion-reduce:animate-none shrink-0 mt-0.5" />
                ) : (
                  <Circle className="w-3.5 h-3.5 text-muted-foreground/60 shrink-0 mt-0.5" />
                )}
                <span
                  className={cn(
                    'leading-snug',
                    t.status === 'completed'
                      ? 'line-through text-muted-foreground'
                      : t.status === 'in_progress'
                        ? 'text-foreground font-medium'
                        : 'text-foreground/85'
                  )}
                >
                  {t.content}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/* --------------------------- Changed Files Bar ---------------------------- */

export function ChangedFilesDock({
  files,
  onOpenFile
}: {
  files: ProjectedChangedFile[]
  onOpenFile?: (path: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  if (files.length === 0) return null
  const totalAdded = files.reduce((sum, f) => sum + f.added, 0)
  const totalRemoved = files.reduce((sum, f) => sum + f.removed, 0)

  return (
    <div className="px-3 sm:px-4 py-1.5 border-t border-border bg-surface/45 shrink-0">
      <div className="orca-chat-stream mx-auto">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((e) => !e)}
          className="w-full flex items-center justify-between gap-2 text-xs text-foreground cursor-pointer py-0.5 pointer-coarse:min-h-11"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <FileDiff className="w-3.5 h-3.5 text-ai-action shrink-0" />
            <span className="font-medium">
              {files.length} changed {files.length === 1 ? 'file' : 'files'}
            </span>
            <span className="font-mono text-[11px] inline-flex items-center gap-1.5">
              {totalAdded > 0 && <span className="text-success-text">+{totalAdded}</span>}
              {totalRemoved > 0 && <span className="text-destructive">-{totalRemoved}</span>}
            </span>
          </span>
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          )}
        </button>

        {expanded && (
          <div className="mt-1.5 pb-1 flex flex-wrap gap-1.5 max-h-28 overflow-y-auto orca-scroll">
            {files.map((f) => (
              <button
                key={f.path}
                type="button"
                onClick={() => onOpenFile?.(f.path)}
                className="inline-flex items-center gap-1.5 px-2 py-1 pointer-coarse:min-h-11 rounded-[7px] border border-border bg-card hover:bg-surface text-[11px] font-mono text-foreground cursor-pointer max-w-[260px]"
                title={f.path}
              >
                <span className="truncate">{f.path.split('/').slice(-2).join('/')}</span>
                {f.added > 0 && <span className="text-success-text shrink-0">+{f.added}</span>}
                {f.removed > 0 && <span className="text-destructive shrink-0">-{f.removed}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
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
          <Loader2 className="w-3.5 h-3.5 text-ai-action animate-spin motion-reduce:animate-none" />
          Background Tasks ({active.length})
        </span>
        {active.some((t) => t.stoppable !== false) && (
          <Button
            size="xs"
            variant="danger"
            className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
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
            <StatusDot kind="working" pulse size="xs" className="motion-reduce:animate-none" />
            <span className="font-medium text-foreground max-w-[180px] truncate">
              {task.label}
            </span>
            {task.stoppable !== false && (
              <button
                type="button"
                aria-label={`Stop ${task.label}`}
                onClick={() => onStopTask(task)}
                className="inline-flex items-center justify-center text-muted-foreground hover:text-destructive cursor-pointer pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:-my-2 pointer-coarse:-mr-2"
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
