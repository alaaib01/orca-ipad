import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Loader2 } from 'lucide-react'
import { cn } from '@/components/ui'
import { McpAppPlaceholder, ToolCallItemCard } from '../MessageItems'
import type { ProjectedToolCall } from '../types'
import { toolRunOpen } from './disclosure'
import {
  formatToolDuration,
  summarizeToolRun,
  toolLineLabel,
  toolRunOutcomeText
} from './toolRuns'

function ToolLine({
  call,
  onLoadFullOutput,
  revealId,
  onOpenSubagent,
  subagentByCall
}: {
  call: ProjectedToolCall
  onLoadFullOutput?: (itemId: string) => Promise<string | null>
  revealId?: string | null
  onOpenSubagent?: (agentId: string) => void
  subagentByCall?: ReadonlyMap<string, string>
}) {
  // The call that spawned a subagent opens that subagent's transcript.
  const subagentId = call.callId ? subagentByCall?.get(call.callId) : undefined
  const isReveal = revealId === call.itemId
  const [userOpen, setUserOpen] = useState<boolean | null>(null)
  const open = userOpen ?? (call.state === 'failed' || isReveal)
  useEffect(() => {
    if (isReveal) setUserOpen(true)
  }, [isReveal])
  const { verb, target } = toolLineLabel(call)
  const duration = formatToolDuration(call.durationMs)
  const failed = call.state === 'failed'
  return (
    <div id={`chat-item-${call.itemId}`} className="border-t border-border/50 first:border-t-0">
      <div className="flex items-stretch">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setUserOpen(!open)}
        className="flex-1 min-w-0 min-h-8 pointer-coarse:min-h-11 flex items-center gap-2 px-3 py-1.5 hover-surface cursor-pointer text-left transition-colors motion-reduce:transition-none"
      >
        {open ? (
          <ChevronDown className="w-3 h-3 text-muted-foreground shrink-0" />
        ) : (
          <ChevronRight className="w-3 h-3 text-muted-foreground shrink-0" />
        )}
        <span className={cn('shrink-0 font-medium', failed ? 'text-destructive' : 'text-foreground')}>
          {verb}
          {failed && <span className="sr-only"> (failed)</span>}
        </span>
        {target && (
          <span className="font-mono text-[11px] text-muted-foreground truncate min-w-0 flex-1">
            {target}
          </span>
        )}
        {!target && <span className="flex-1" />}
        {call.exitCode !== undefined && call.exitCode !== 0 && (
          <span className="font-mono text-[10px] text-destructive shrink-0">
            exit {call.exitCode}
          </span>
        )}
        {call.mcpIdentity && (
          <span className="font-mono text-[10px] text-muted-foreground shrink-0">
            mcp:{call.mcpIdentity.server}
          </span>
        )}
        {duration && (
          <span className="font-mono text-[10px] text-muted-foreground shrink-0">{duration}</span>
        )}
        {call.state === 'running' && (
          <Loader2
            role="img"
            aria-label="Running"
            className="w-3 h-3 text-ai-action animate-spin motion-reduce:animate-none shrink-0"
          />
        )}
      </button>
      {subagentId && onOpenSubagent && (
        <button
          type="button"
          aria-label="Open subagent"
          onClick={() => onOpenSubagent(subagentId)}
          className="shrink-0 min-h-8 pointer-coarse:min-h-11 px-3 flex items-center gap-1 text-[11px] font-medium text-ai-action hover-surface cursor-pointer"
        >
          Open
          <ChevronRight className="w-3 h-3" aria-hidden />
        </button>
      )}
      </div>
      {open && (
        <div className="border-t border-border/60">
          <ToolCallItemCard tool={call} bare onLoadFullOutput={onLoadFullOutput} />
        </div>
      )}
    </div>
  )
}

/** One collapsible row for consecutive tool calls: summary sentence header, one line per call inside. */
export function ToolRunRow({
  calls,
  onLoadFullOutput,
  revealId,
  onOpenSubagent,
  subagentByCall
}: {
  calls: ProjectedToolCall[]
  onLoadFullOutput?: (itemId: string) => Promise<string | null>
  /** A call id (the active search match) that must be visible: opens the run. */
  revealId?: string | null
  onOpenSubagent?: (agentId: string) => void
  subagentByCall?: ReadonlyMap<string, string>
}) {
  const summary = summarizeToolRun(calls)
  const hasReveal = Boolean(revealId && calls.some((c) => c.itemId === revealId))
  const [userOpen, setUserOpen] = useState<boolean | null>(null)
  // Stable while calls stream in or settle; the header carries the live preview and failure count.
  const open = toolRunOpen(userOpen, hasReveal)
  useEffect(() => {
    if (hasReveal) setUserOpen(true)
  }, [hasReveal, revealId])
  const outcome = toolRunOutcomeText(summary)
  const totalMs = calls.reduce((sum, c) => sum + (c.durationMs ?? 0), 0)
  const duration = summary.live || totalMs <= 0 ? '' : formatToolDuration(totalMs)
  const latestRunning = summary.live ? [...calls].reverse().find((c) => c.state === 'running') : null
  const preview = latestRunning ? toolLineLabel(latestRunning).target : ''
  return (
    <div className="orca-chat-reading-column rounded-xl border border-border/80 bg-surface/55 overflow-hidden text-xs">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setUserOpen(!open)}
        className="w-full min-h-9 pointer-coarse:min-h-11 flex items-center gap-2 px-3 py-1.5 hover-surface cursor-pointer text-left transition-colors motion-reduce:transition-none"
      >
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        )}
        {summary.live && (
          <span
            aria-hidden
            className="w-1.5 h-1.5 rounded-full bg-ai-action animate-pulse motion-reduce:animate-none shrink-0"
          />
        )}
        <span
          title={summary.sentence}
          className="font-medium text-foreground flex-1 min-w-0 truncate"
        >
          {summary.sentence}
        </span>
        {!open && preview && (
          <span className="font-mono text-[11px] text-muted-foreground truncate min-w-0 max-w-[40%] hidden min-[480px]:block">
            {preview}
          </span>
        )}
        {outcome && (
          <span
            className={cn(
              'text-[11px] shrink-0',
              summary.failed > 0 ? 'text-destructive' : 'text-warning-text'
            )}
          >
            {outcome}
          </span>
        )}
        {duration && (
          <span className="font-mono text-[10px] text-muted-foreground tabular-nums shrink-0">{duration}</span>
        )}
      </button>
      {calls
        .filter((call) => call.mcpApp)
        .map((call) => (
          <div key={`mcp-app-${call.itemId}`} className="border-t border-border/60">
            <McpAppPlaceholder app={call.mcpApp!} />
          </div>
        ))}
      {open && (
        <div className="border-t border-border/60 bg-card/85">
          {calls.map((call) => (
            <ToolLine
              key={call.itemId}
              call={call}
              onLoadFullOutput={onLoadFullOutput}
              revealId={revealId}
              onOpenSubagent={onOpenSubagent}
              subagentByCall={subagentByCall}
            />
          ))}
        </div>
      )}
    </div>
  )
}
