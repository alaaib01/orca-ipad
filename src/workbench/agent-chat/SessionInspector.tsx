import { useMemo, useState, type ReactNode } from 'react'
import { Bookmark, ChevronRight, FileDiff, Gauge, ListChecks, Terminal } from 'lucide-react'
import { Button, Modal, cn } from '@/components/ui'
import type { AgentChatSession } from './useAgentChatSession'
import { journalActivity, latestTurn, loadedExecutionLog, sessionActivityLabel } from './session/chatActivity'
import { contextPercentage } from './session/chatTelemetry'
import { nativeBridge } from '@/native/bridge'
import { formatAgentName } from './types'
import { toolLineLabel } from './transcript/toolRuns'

function Section({ title, count, children, initialOpen = false }: { title: string; count?: number; children: ReactNode; initialOpen?: boolean }) {
  const [expanded, setExpanded] = useState(initialOpen)
  return (
    <section className="border-b border-border last:border-b-0">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center gap-2 px-1 py-2.5 pointer-coarse:min-h-11 text-left text-xs font-medium text-foreground hover-surface cursor-pointer">
        <ChevronRight aria-hidden className={cn('h-3.5 w-3.5 text-muted-foreground shrink-0', expanded && 'rotate-90')} />
        <span className="flex-1">{title}</span>
        {count !== undefined && <span className="font-mono text-muted-foreground">{count}</span>}
      </button>
      {expanded && <div className="pb-3 px-1 space-y-2">{children}</div>}
    </section>
  )
}

const rowClass = 'w-full min-w-0 flex items-center justify-between gap-2 rounded-md px-2 py-1.5 pointer-coarse:min-h-11 text-left text-xs hover-surface cursor-pointer'
const noteClass = 'text-xs text-muted-foreground px-2 py-1'
function empty(text: string) { return <p className={noteClass}>{text}</p> }

export function SessionInspector({ open, onClose, session, bookmarkIds, onToggleBookmark, onJump }: {
  open: boolean
  onClose: () => void
  session: AgentChatSession
  bookmarkIds: readonly string[]
  onToggleBookmark: (id: string) => void
  onJump: (id: string) => void
}) {
  const activity = useMemo(() => open ? journalActivity(session.projection.items) : null, [open, session.projection.items])
  const [copiedLog, setCopiedLog] = useState(false)
  if (!open || !activity) return null
  const { projection } = session
  const state = sessionActivityLabel({
    sessionId: session.sessionId, reconnecting: session.reconnecting, connected: session.connected, lastTurn: latestTurn(session.projection.items), loading: session.loading,
    streaming: session.streaming, approvals: projection.pendingApprovals.length,
    questions: projection.pendingQuestions.length, error: session.error
  })
  const jump = (id: string) => { onClose(); onJump(id) }
  const openOther = (setter: (value: boolean) => void) => { onClose(); setter(true) }
  const completedTodos = projection.todos.filter((t) => t.status === 'completed').length
  const loadedMessages = new Map(activity.messages.map((m) => [m.itemId, m]))
  const availableIds = new Set(projection.items.map((item) => item.itemId))
  const pending = projection.pendingApprovals.length + projection.pendingQuestions.length
  const snapshots = projection.items.flatMap((item) => {
    if (item.kind !== 'turn' || !item.contextUsage) return []
    const percentage = contextPercentage(item.contextUsage)
    return percentage === null ? [] : [{ itemId: item.itemId, percentage, at: item.completedAt || item.observedAt }]
  }).slice(-12).reverse()
  const checkpoints = [...activity.messages].filter((message) => message.role === 'user' || (message.role === 'assistant' && message.state !== 'running' && Boolean(message.text))).slice(-20).reverse()
  return (
    <Modal open={open} onClose={onClose} title="Session inspector" maxWidthClass="max-w-lg">
      <div className="space-y-3 text-xs">
        <div className="rounded-lg bg-surface p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{formatAgentName(session.agentId)} · {session.model || 'Provider default'}</span>
            <span className={cn('shrink-0 font-medium', pending ? 'text-warning-text' : state === 'Error' || state === 'Disconnected' || state === 'Last turn failed' ? 'text-destructive' : session.streaming ? 'text-ai-action' : 'text-muted-foreground')}>{state}</span>
          </div>
          <div className="text-muted-foreground break-words">
            {session.activityLabel || 'Remote agent session'} · {session.permissionMode || 'Default permissions'}{session.effort ? ` · ${session.effort}` : ''}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button size="xs" variant="secondary" className="pointer-coarse:min-h-11" icon={<Gauge className="w-3.5 h-3.5" />} onClick={() => openOther(session.setContextModalOpen)}>
              Context {session.contextPct === null ? '—' : `${session.contextPct}%`}
            </Button>
            <Button size="xs" variant="secondary" className="pointer-coarse:min-h-11" onClick={() => openOther(session.setUsageModalOpen)}>Account usage</Button>
            <Button size="xs" variant="secondary" className="pointer-coarse:min-h-11" onClick={() => openOther(session.setMcpModalOpen)}>MCP servers</Button>
            <Button size="xs" variant="secondary" className="pointer-coarse:min-h-11" onClick={() => { onClose(); session.setSearchOpen(true) }}>Search chat</Button>
          </div>
        </div>
        <p className="text-muted-foreground">{session.hasOlder ? 'Showing loaded history only. Load earlier messages for more events.' : 'Showing events reported by the remote session.'} Context snapshots are not cumulative token totals.</p>
        {pending > 0 && <Section title="Waiting for your input" count={pending} initialOpen>
          {projection.pendingApprovals.map((a) => <button key={a.itemId} type="button" className={rowClass} onClick={() => jump(a.itemId)}><span className="truncate">{a.title}</span><ChevronRight className="w-3 h-3 shrink-0" /></button>)}
          {projection.pendingQuestions.map((q) => <button key={q.itemId} type="button" className={rowClass} onClick={() => jump(q.itemId)}><span className="truncate">{q.question}</span><ChevronRight className="w-3 h-3 shrink-0" /></button>)}
        </Section>}
        <Section title="Execution log" count={activity.tools.length} initialOpen={session.streaming}>
          {activity.tools.length > 0 && <Button size="xs" variant="secondary" className="pointer-coarse:min-h-11" onClick={async () => {
            setCopiedLog(await nativeBridge.copyText(loadedExecutionLog(activity.tools)))
          }}>{copiedLog ? 'Log copied' : 'Copy loaded execution log'}</Button>}
          {activity.tools.length === 0 ? empty('No tool calls reported in loaded history.') : [...activity.tools].reverse().slice(0, 100).map((call) => {
            const { verb, target } = toolLineLabel(call)
            return <button type="button" key={call.itemId} className={rowClass} onClick={() => jump(call.itemId)}>
              <Terminal className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate" title={target}>{verb} {target || call.name}</span>
              <span className={cn('shrink-0', call.state === 'failed' ? 'text-destructive' : call.state === 'running' ? 'text-ai-action' : 'text-muted-foreground')}>{call.state}</span>
              <ChevronRight className="w-3 h-3 shrink-0" />
            </button>
          })}
          {activity.tools.length > 100 && empty('Showing the latest 100 calls. Search the conversation for earlier calls.')}
        </Section>
        <Section title="Changed files" count={projection.changedFiles.length}>
          {projection.changedFiles.length === 0 && empty('No changed files reported.')}
          {projection.changedFiles.map((file) => <div key={file.path} className="flex items-center gap-1.5 text-xs">
            <button type="button" className={rowClass} onClick={() => { onClose(); session.handleOpenChangedFile(file.path) }} title={file.path}>
              <FileDiff className="w-3.5 h-3.5 shrink-0" /><span className="truncate flex-1">{file.path}</span>
              <span className="text-success-text">+{file.added}</span><span className="text-destructive">−{file.removed}</span>
            </button>
            {availableIds.has(file.itemId) && <Button size="xs" variant="ghost" className="pointer-coarse:min-h-11 shrink-0" onClick={() => jump(file.itemId)}>Details</Button>}
          </div>)}
          {activity.diffs.map((diff) => <button key={diff.itemId} type="button" className={rowClass} onClick={() => jump(diff.itemId)}><span className="truncate">View diff · {diff.path}</span><ChevronRight className="w-3 h-3 shrink-0" /></button>)}
        </Section>
        <Section title={`Plan · ${completedTodos}/${projection.todos.length} completed`}>
          {projection.todos.length === 0 ? empty('No plan reported.') : projection.todos.map((todo, i) => <div key={i} className="flex items-start gap-2 px-2 text-xs">
            <ListChecks className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
            <span className="flex-1">{todo.content}</span><span className="text-muted-foreground">{todo.status.replace('_', ' ')}</span>
          </div>)}
        </Section>
        <Section title="Subagents & background tasks" count={activity.agents.length + session.backgroundTasks.length}>
          {activity.agents.length === 0 && session.backgroundTasks.length === 0 && empty('No agents or background tasks reported.')}
          {activity.agents.map(({ agent, itemId }) => <button key={agent.id} type="button" className={rowClass} onClick={() => jump(itemId)}>
            <span className="flex-1 min-w-0"><span className="block truncate font-medium">{agent.label}</span><span className="block truncate text-muted-foreground">{agent.lastMessage || agent.operation?.toolName || agent.model || ''}</span><span className="block text-muted-foreground">{[agent.model, agent.effort, typeof agent.tokens === 'number' ? `${agent.tokens.toLocaleString()} reported tokens` : ''].filter(Boolean).join(' · ')}</span></span>
            <span className="shrink-0">{agent.state}</span><ChevronRight className="w-3 h-3 shrink-0" />
          </button>)}
          {session.backgroundTasks.map((task) => <div key={task.taskId} className="flex gap-2 items-center px-2">
            <div className="flex-1 min-w-0"><p className="truncate">{task.label} · {task.state}</p>{task.summary && <p className="text-muted-foreground break-words">{task.summary}</p>}{task.error && <p className="text-destructive break-words">{task.error}</p>}</div>
            {task.stoppable && <Button size="xs" variant="danger" disabled={!session.connected} className="pointer-coarse:min-h-11" onClick={() => void session.handleStopBackgroundTask(task)}>Stop</Button>}
          </div>)}
        </Section>
        <Section title="Skills & context" count={activity.skills.length}>
          {activity.skills.length ? activity.skills.map((skill) => <div key={skill.path} className="px-2 break-words" title={skill.path}>{skill.name} <span className="text-muted-foreground">· referenced in conversation</span></div>) : empty('No explicit skill references in loaded history. Automatically loaded skills/rules may not be reported.')}
          {session.attachedSkills.length > 0 && <p className={noteClass}>Draft skills: {session.attachedSkills.map((s) => s.name).join(', ')}</p>}
          {session.attachedImages.length > 0 && <p className={noteClass}>{session.attachedImages.length} draft image attachments</p>}
          <Button size="xs" variant="secondary" className="pointer-coarse:min-h-11" onClick={() => openOther(session.setContextModalOpen)}>Inspect current context</Button>
        </Section>
        <Section title="Context snapshots" count={snapshots.length}>
          {snapshots.length === 0 && empty('The host has not reported context snapshots in loaded turns.')}
          {snapshots.map((snapshot) => <div key={snapshot.itemId} className="space-y-1 px-2">
            <div className="flex justify-between gap-2 text-xs"><span className="text-muted-foreground">{snapshot.at ? new Date(snapshot.at).toLocaleString() : 'Reported turn'}</span><span className="font-mono">{snapshot.percentage}% used</span></div>
            <div className="h-1.5 bg-surface rounded-full overflow-hidden"><div className="h-full bg-ai-action rounded-full" style={{ width: `${snapshot.percentage}%` }} /></div>
          </div>)}
          {empty('Recent context-window readings, not cumulative session tokens.')}
        </Section>
        <Section title="Context compaction history" count={activity.compactions.length}>
          {activity.compactions.length === 0 ? empty('No compaction events in loaded history.') : [...activity.compactions].reverse().map((event) => <button key={event.itemId} type="button" className={rowClass} onClick={() => jump(event.itemId)}>
            <span className="truncate flex-1">{event.text}</span><span className="text-muted-foreground shrink-0">{event.observedAt ? new Date(event.observedAt).toLocaleString() : ''}</span>
          </button>)}
        </Section>
        <Section title="Bookmarks" count={bookmarkIds.length}>
          {bookmarkIds.length === 0 && empty('Use Save on a message to bookmark it on this device.')}
          {bookmarkIds.map((id) => {
            const msg = loadedMessages.get(id)
            return <div key={id} className="flex items-center gap-1">
              <button type="button" disabled={!msg} className={cn(rowClass, !msg && 'opacity-60 cursor-default')} onClick={() => jump(id)}>
                <Bookmark className="w-3.5 h-3.5 shrink-0 text-ai-action" /><span className="truncate flex-1">{msg ? msg.text || 'Image message' : 'Message not in loaded history'}</span>
              </button>
              <Button size="xs" variant="ghost" className="pointer-coarse:min-h-11 shrink-0" onClick={() => onToggleBookmark(id)}>Remove</Button>
            </div>
          })}
        </Section>
        <Section title="Checkpoints & branches" count={checkpoints.length}>
          {checkpoints.length === 0 && empty('No completed messages in loaded history.')}
          {checkpoints.map((message) => <div key={message.itemId} className="flex flex-wrap items-center gap-1">
            <button type="button" className={cn(rowClass, 'flex-1')} onClick={() => jump(message.itemId)}><span className="truncate">{message.role === 'user' ? 'You' : 'Agent'} · {message.text || 'Image message'}</span></button>
            {message.role === 'user' && session.canRewind && <Button size="xs" variant="ghost" disabled={!session.connected || session.streaming || session.busyAction} className="pointer-coarse:min-h-11" onClick={() => { onClose(); void session.handleOpenRewind(message.itemId) }}>Rewind…</Button>}
            {message.role === 'assistant' && session.canFork && <Button size="xs" variant="ghost" disabled={!session.connected || session.streaming || session.busyAction} className="pointer-coarse:min-h-11" onClick={() => { onClose(); void session.handleForkFromItem(message.itemId) }}>Fork</Button>}
          </div>)}
          {empty('Latest 20 loaded messages. Rewind availability and file restoration are checked by the host.')}
        </Section>
        <Section title="Session controls">
          <p className={noteClass}>Queued messages: {session.queuedMessages.length}. Use the queue controls above the composer.</p>
          <p className={noteClass}>Rewind: {session.canRewind ? 'available on user messages' : 'not reported as supported'}. Fork: {session.canFork ? 'available on assistant messages' : 'not supported'}.</p>
          <div className="flex flex-wrap gap-1.5">
            <Button size="xs" variant="secondary" className="pointer-coarse:min-h-11" onClick={() => { onClose(); void session.handleCopyTranscript() }}>Copy loaded transcript</Button>
            <Button size="xs" variant="secondary" className="pointer-coarse:min-h-11" onClick={() => { onClose(); void session.handleContinueInTerminal() }}>Open Agent TUI</Button>
            {session.hasOlder && <Button size="xs" variant="secondary" loading={session.loadingOlder} className="pointer-coarse:min-h-11" onClick={() => void session.handleLoadOlder()}>Load earlier messages</Button>}
          </div>
        </Section>
      </div>
    </Modal>
  )
}
