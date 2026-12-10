import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { Badge, StatusDot } from '@/components/ui'
import type { PaneTab } from '@/state'
import { projectJournalItems } from './journalProjection'
import { subagentEntries, subagentPrompt, scopeJournalToSubagent } from './session/subagents'
import { formatTaskTokens } from './session/backgroundTasks'
import { TranscriptChild, childActiveId } from './transcript/TranscriptChild'
import { TurnBlock } from './transcript/TurnBlock'
import { useChildContext } from './transcript/useChildContext'
import { buildTranscript, type TranscriptRow } from './transcript/turns'
import type { AgentChatSession } from './useAgentChatSession'

/**
 * One subagent's transcript, opened over the chat. The host has no separate subagent session: its
 * rows ride the chat's journal tagged with the subagent's id, so the sheet projects just those
 * rows (orca-new draws the same scope in its subagent sheet). Back returns to the spawning
 * subagent, else to the chat.
 */
export function SubagentSheet({
  session,
  tab,
  agentId,
  subagentByCall,
  onOpen,
  onClose
}: {
  session: AgentChatSession
  tab: PaneTab
  agentId: string
  subagentByCall: ReadonlyMap<string, string>
  /** Switches the sheet to another subagent (one this subagent spawned, or its spawner). */
  onOpen: (agentId: string) => void
  onClose: () => void
}) {
  const { journalVersion, readJournal, projection, sessionId } = session
  const raw = useMemo(() => {
    void journalVersion
    return Array.from(readJournal() as Iterable<Record<string, unknown>>)
  }, [journalVersion, readJournal])
  const entry = useMemo(() => subagentEntries(projection.items).get(agentId), [projection.items, agentId])
  const prompt = useMemo(() => subagentPrompt(raw, agentId), [raw, agentId])
  const items = useMemo(
    () => projectJournalItems(scopeJournalToSubagent(raw, agentId), { sessionId: sessionId ? `${sessionId}:${agentId}` : undefined }).items,
    [raw, agentId, sessionId]
  )
  const rows = useMemo<TranscriptRow[]>(() => buildTranscript(items).rows, [items])
  const ctx = useChildContext(session, tab, { onOpenSubagent: onOpen, subagentByCall, readOnly: true })

  const label = entry?.label ?? 'Subagent'
  const state = entry?.state
  const parentId = entry?.parentId
  const back = () => (parentId ? onOpen(parentId) : onClose())
  const working = state === 'working'

  // Esc goes back a level, as on desktop.
  const backRef = useRef(back)
  backRef.current = back
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) backRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Follow the live tail while the reader is at the bottom.
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)
  useEffect(() => {
    const el = scrollRef.current
    if (el && stickRef.current) el.scrollTop = el.scrollHeight
  }, [rows, prompt])

  const [promptOpen, setPromptOpen] = useState(false)
  const facts = [
    entry?.agentType,
    entry?.effort,
    typeof entry?.tokens === 'number' && entry.tokens > 0 ? `${formatTaskTokens(entry.tokens)} tokens` : ''
  ].filter(Boolean)

  return (
    <div role="dialog" aria-label={`Subagent ${label}`} data-subagent-sheet className="absolute inset-0 z-30 flex flex-col bg-editor-surface">
      <div className="flex items-center gap-1 px-1.5 min-h-11 border-b border-border bg-surface/80 shrink-0">
        <button
          type="button"
          onClick={back}
          aria-label={parentId ? 'Back to parent subagent' : 'Back to chat'}
          className="h-9 pointer-coarse:h-11 px-2 inline-flex items-center gap-0.5 rounded-md text-xs font-medium text-muted-foreground hover:text-foreground hover-surface cursor-pointer shrink-0"
        >
          <ChevronLeft className="w-4 h-4" aria-hidden />
          Back
        </button>
        <div className="flex-1 min-w-0 flex items-center gap-1.5 px-1">
          <StatusDot
            kind={working ? 'working' : state === 'failed' ? 'error' : state === 'completed' ? 'connected' : 'idle'}
            pulse={working}
            size="xs"
            className="motion-reduce:animate-none shrink-0"
          />
          <span className="text-sm font-medium text-foreground truncate" title={label}>
            {label}
          </span>
          {state && (
            <Badge variant={state === 'completed' ? 'success' : state === 'failed' ? 'danger' : working ? 'ai' : 'neutral'}>{state}</Badge>
          )}
          {entry?.model && (
            <Badge variant="outline" className="font-mono text-[10px] hidden min-[480px]:inline-flex">
              {entry.model}
            </Badge>
          )}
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

      <div
        ref={scrollRef}
        onScroll={(event) => {
          const el = event.currentTarget
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
        }}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain orca-scroll px-3.5 sm:px-5 py-4"
      >
        <div className="orca-chat-stream mx-auto space-y-3">
          {facts.length > 0 && <p className="text-[11px] text-muted-foreground">{facts.join(' · ')}</p>}
          {prompt && (
            <div className="rounded-[10px] border border-border bg-surface/70 text-xs overflow-hidden">
              <button
                type="button"
                aria-expanded={promptOpen}
                onClick={() => setPromptOpen(!promptOpen)}
                className="w-full min-h-9 pointer-coarse:min-h-11 flex items-center gap-1.5 px-3 text-left font-medium text-foreground hover-surface cursor-pointer"
              >
                {promptOpen ? <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" aria-hidden /> : <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" aria-hidden />}
                Prompt from the main agent
              </button>
              {promptOpen ? (
                <p className="px-3 pb-3 whitespace-pre-wrap break-words text-foreground/90 max-h-72 overflow-y-auto">{prompt}</p>
              ) : (
                <p className="px-3 pb-2.5 text-muted-foreground line-clamp-2 break-words">{prompt}</p>
              )}
            </div>
          )}

          {rows.map((row) => (
            <div key={row.key} data-row-id={row.key}>
              {row.kind === 'turn' ? (
                <TurnBlock row={row} ctx={ctx} revealKey={null} />
              ) : (
                <TranscriptChild child={row} ctx={ctx} activeId={childActiveId(row, null)} />
              )}
            </div>
          ))}

          {rows.length === 0 && (
            <div className="rounded-[10px] border border-border bg-card px-3 py-2.5 text-xs space-y-1">
              <p className="text-muted-foreground">
                {working ? 'No steps yet. This subagent is still starting.' : 'No steps were recorded for this subagent.'}
              </p>
              {entry?.operation?.toolName && <p className="font-mono text-muted-foreground">{entry.operation.toolName}</p>}
              {entry?.lastMessage && <p className="whitespace-pre-wrap break-words text-foreground">{entry.lastMessage}</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
