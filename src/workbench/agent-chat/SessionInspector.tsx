import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Activity, Bookmark, ChevronRight, FileDiff, Gauge, ListChecks, PanelRight, Terminal, X } from 'lucide-react'
import { Button, IconButton, Modal, cn } from '@/components/ui'
import type { AgentChatSession } from './useAgentChatSession'
import { journalActivity, latestTurn, loadedExecutionLog, sessionActivityLabel } from './session/chatActivity'
import { contextPercentage } from './session/chatTelemetry'
import { nativeBridge } from '@/native/bridge'
import { formatAgentName } from './types'
import { toolLineLabel } from './transcript/toolRuns'
import { backgroundTaskId, backgroundTaskLabel, backgroundTaskStateWord, backgroundTaskStoppable } from './session/backgroundTasks'

type InspectorTab = 'overview' | 'activity' | 'context' | 'history'

function Section({ title, count, children, initialOpen = true }: { title: string; count?: number; children: ReactNode; initialOpen?: boolean }) {
  const [expanded, setExpanded] = useState(initialOpen)
  return <section className="border-b border-border/70 last:border-b-0">
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
      className="w-full flex items-center gap-1.5 px-1 py-2 pointer-coarse:min-h-11 text-left text-xs font-semibold text-foreground hover-surface rounded-md cursor-pointer">
      <ChevronRight aria-hidden className={cn('h-3.5 w-3.5 text-muted-foreground shrink-0', expanded && 'rotate-90')} />
      <span className="flex-1">{title}</span>
      {count !== undefined && count > 0 && <span className="text-[11px] tabular-nums font-normal text-muted-foreground">{count}</span>}
    </button>
    {expanded && <div className="pb-2 px-1 space-y-1">{children}</div>}
  </section>
}

const rowClass = 'w-full min-w-0 flex items-center justify-between gap-2 rounded-md px-2 py-1.5 pointer-coarse:min-h-11 text-left text-xs hover-surface cursor-pointer'
const noteClass = 'text-xs text-muted-foreground px-2 py-1 leading-relaxed'
const tabs: { id: InspectorTab; label: string }[] = [
  { id: 'overview', label: 'Overview' }, { id: 'activity', label: 'Activity' }, { id: 'context', label: 'Context' }, { id: 'history', label: 'History' }
]

export function SessionInspector({ open, onClose, session, bookmarkIds, onToggleBookmark, onJump, docked = false }: {
  open: boolean
  onClose: () => void
  session: AgentChatSession
  bookmarkIds: readonly string[]
  onToggleBookmark: (id: string) => void
  onJump: (id: string) => void
  docked?: boolean
}) {
  const activity = useMemo(() => open ? journalActivity(session.projection.items) : null, [open, session.projection.items])
  const [tab, setTab] = useState<InspectorTab>('overview')
  const [copiedLog, setCopiedLog] = useState(false)
  useEffect(() => {
    if (open) { setTab(session.streaming || session.projection.pendingApprovals.length || session.projection.pendingQuestions.length ? 'activity' : 'overview'); setCopiedLog(false) }
  }, [open, session.sessionId])
  if (!open || !activity) return null
  const { projection } = session
  const state = sessionActivityLabel({
    sessionId: session.sessionId, reconnecting: session.reconnecting, connected: session.connected, lastTurn: latestTurn(projection.items), loading: session.loading,
    streaming: session.streaming, approvals: projection.pendingApprovals.length,
    questions: projection.pendingQuestions.length, error: session.error
  })
  const jump = (id: string) => { if (!docked) onClose(); onJump(id) }
  const openOther = (setter: (value: boolean) => void) => { if (!docked) onClose(); setter(true) }
  const completedTodos = projection.todos.filter((t) => t.status === 'completed').length
  const loadedMessages = new Map(activity.messages.map((m) => [m.itemId, m]))
  const availableIds = new Set(projection.items.map((item) => item.itemId))
  const pending = projection.pendingApprovals.length + projection.pendingQuestions.length
  const tasks = activity.agents.length + session.backgroundTasks.length
  const changes = Math.max(projection.changedFiles.length, activity.diffs.length)
  const hasActivity = Boolean(pending || activity.tools.length || changes || projection.todos.length || tasks)
  const snapshots = projection.items.flatMap((item) => {
    if (item.kind !== 'turn' || !item.contextUsage) return []
    const percentage = contextPercentage(item.contextUsage)
    return percentage === null ? [] : [{ itemId: item.itemId, percentage, at: item.completedAt || item.observedAt }]
  }).slice(-12).reverse()
  const checkpoints = [...activity.messages].filter((message) => message.role === 'user' || (message.role === 'assistant' && message.state !== 'running' && Boolean(message.text))).slice(-20).reverse()
  const statusTone = pending || state === 'Interrupted' ? 'text-warning-text' : state === 'Error' || state === 'Disconnected' || state === 'Last turn failed' ? 'text-destructive' : session.streaming ? 'text-ai-action' : 'text-muted-foreground'
  const summaries = [
    { title: 'Requests', count: pending }, { title: 'Tool calls', count: activity.tools.length },
    { title: 'Changes', count: changes }, { title: 'Agents / tasks', count: tasks }, { title: 'Plan items', count: projection.todos.length }
  ].filter((item) => item.count > 0)
  const content = (
    <div className="text-xs space-y-3 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold truncate">{formatAgentName(session.agentId)}</p>
          <p className="text-[11px] text-muted-foreground truncate" title={session.model}>{session.model || 'Provider default'}</p>
        </div>
        <span className={cn('text-[11px] font-medium text-right shrink-0', statusTone)}>{state}</span>
      </div>
      <div className="flex gap-0.5 border-b border-border/70" aria-label="Inspector sections">
        {tabs.map((item) => <button key={item.id} type="button" aria-pressed={tab === item.id} onClick={() => setTab(item.id)}
          className={cn('flex-1 text-[11px] font-medium py-2 pointer-coarse:min-h-11 border-b-2 -mb-px cursor-pointer', tab === item.id ? 'border-ai-action text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
          {item.label}
        </button>)}
      </div>
      {tab === 'overview' && <>
        <div className="space-y-1 text-xs text-muted-foreground">
          <p>{session.activityLabel || 'Remote agent session'}</p>
          {session.permissionMode && <p>Permissions: {session.permissionMode}{session.effort ? ` · Effort: ${session.effort}` : ''}</p>}
        </div>
        {summaries.length > 0 ? <div className="grid grid-cols-2 gap-2">
          {summaries.map((item) => <button key={item.title} type="button" onClick={() => setTab('activity')} className="text-left rounded-lg bg-surface px-3 py-2 pointer-coarse:min-h-11 cursor-pointer hover-surface">
            <p className="text-xl font-semibold text-foreground tabular-nums">{item.count}</p>
            <p className="text-[11px] text-muted-foreground">{item.title}</p>
          </button>)}
        </div> : <p className="rounded-lg bg-surface px-3 py-2.5 text-xs text-muted-foreground leading-relaxed">No tool activity yet. Commands, file changes, requests and agents will appear here as the session works.</p>}
        <div className="space-y-0.5">
          <button type="button" className={rowClass} onClick={() => openOther(session.setContextModalOpen)}><Gauge className="w-4 h-4 shrink-0 text-muted-foreground" /><span className="flex-1">Context window</span><span className="text-muted-foreground">{session.contextPct === null ? 'Not reported' : `${session.contextPct}%`}</span></button>
          <button type="button" className={rowClass} onClick={() => openOther(session.setUsageModalOpen)}><Activity className="w-4 h-4 shrink-0 text-muted-foreground" /><span className="flex-1">Account usage</span><ChevronRight className="w-3.5 h-3.5 text-muted-foreground" /></button>
          <button type="button" className={rowClass} onClick={() => openOther(session.setMcpModalOpen)}><span>MCP servers</span><ChevronRight className="w-3.5 h-3.5 text-muted-foreground" /></button>
          <button type="button" className={rowClass} onClick={() => { if (!docked) onClose(); session.setSearchOpen(true) }}><span>Search conversation</span><ChevronRight className="w-3.5 h-3.5 text-muted-foreground" /></button>
        </div>
        {session.queuedMessages.length > 0 && <p className={noteClass}>{session.queuedMessages.length} queued follow-ups. Manage them above the composer.</p>}
        <div className="flex flex-wrap gap-1 border-t border-border pt-2">
          <Button size="xs" variant="ghost" className="pointer-coarse:min-h-11" onClick={() => { if (!docked) onClose(); void session.handleCopyTranscript() }}>Copy transcript</Button>
          <Button size="xs" variant="ghost" className="pointer-coarse:min-h-11" onClick={() => { onClose(); void session.handleContinueInTerminal() }}>Open Agent TUI</Button>
        </div>
      </>}
      {tab === 'activity' && <>
        {!hasActivity && <p className={noteClass}>No execution activity in the loaded conversation.</p>}
        {pending > 0 && <Section title="Needs your input" count={pending}>
          {projection.pendingApprovals.map((a) => <button key={a.itemId} type="button" className={rowClass} onClick={() => jump(a.itemId)}><span className="truncate">{a.title}</span><ChevronRight className="w-3.5 h-3.5 shrink-0" /></button>)}
          {projection.pendingQuestions.map((q) => <button key={q.itemId} type="button" className={rowClass} onClick={() => jump(q.itemId)}><span className="truncate">{q.question}</span><ChevronRight className="w-3.5 h-3.5 shrink-0" /></button>)}
        </Section>}
        {projection.todos.length > 0 && <Section title={`Plan · ${completedTodos}/${projection.todos.length} completed`}>
          {projection.todos.map((todo, i) => <div key={i} className="flex items-start gap-2 px-2 py-1"><ListChecks className="w-3.5 h-3.5 shrink-0 text-muted-foreground" /><span className="flex-1 min-w-0 break-words">{todo.content}</span><span className="text-muted-foreground shrink-0">{todo.status.replace('_', ' ')}</span></div>)}
        </Section>}
        {activity.tools.length > 0 && <Section title="Execution log" count={activity.tools.length} initialOpen>
          <Button size="xs" variant="ghost" className="pointer-coarse:min-h-11" onClick={async () => setCopiedLog(await nativeBridge.copyText(loadedExecutionLog(activity.tools)))}>{copiedLog ? 'Copied' : 'Copy loaded log'}</Button>
          {[...activity.tools].reverse().slice(0, 100).map((call) => {
            const { verb, target } = toolLineLabel(call)
            return <button type="button" key={call.itemId} className={rowClass} onClick={() => jump(call.itemId)}>
              <Terminal className="w-3.5 h-3.5 shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 truncate" title={target}>{verb} {target || call.name}</span>
              <span className={cn('shrink-0 text-[10px]', call.state === 'failed' ? 'text-destructive' : call.state === 'running' ? 'text-ai-action' : 'text-muted-foreground')}>{call.state}</span>
            </button>
          })}
          {activity.tools.length > 100 && <p className={noteClass}>Latest 100 calls. Search the transcript for earlier calls.</p>}
        </Section>}
        {changes > 0 && <Section title="Changes" count={changes}>
          {projection.changedFiles.map((file) => <div key={file.path} className="flex items-center gap-1">
            <button type="button" className={rowClass} onClick={() => { onClose(); session.handleOpenChangedFile(file.path) }} title={file.path}>
              <FileDiff className="w-3.5 h-3.5 shrink-0 text-muted-foreground" /><span className="truncate flex-1">{file.path}</span>
              <span className="text-success-text tabular-nums">+{file.added}</span><span className="text-destructive tabular-nums">−{file.removed}</span>
            </button>
            {availableIds.has(file.itemId) && <Button size="xs" variant="ghost" className="pointer-coarse:min-h-11 shrink-0" onClick={() => jump(file.itemId)}>Details</Button>}
          </div>)}
          {activity.diffs.map((diff) => <button key={diff.itemId} type="button" className={rowClass} onClick={() => jump(diff.itemId)}><span className="truncate">View diff · {diff.path}</span><ChevronRight className="w-3.5 h-3.5 shrink-0" /></button>)}
        </Section>}
        {tasks > 0 && <Section title="Agents & tasks" count={tasks}>
          {activity.agents.map(({ agent, itemId }) => <button key={agent.id} type="button" className={rowClass} onClick={() => jump(itemId)}>
            <span className="flex-1 min-w-0"><span className="block truncate font-medium">{agent.label}</span><span className="block truncate text-muted-foreground">{agent.lastMessage || agent.operation?.toolName || agent.model || ''}</span><span className="block text-muted-foreground">{[agent.model, agent.effort, typeof agent.tokens === 'number' ? `${agent.tokens.toLocaleString()} tokens reported` : ''].filter(Boolean).join(' · ')}</span></span>
            <span className="shrink-0 text-[10px]">{agent.state}</span>
          </button>)}
          {session.backgroundTasks.map((task, index) => <div key={backgroundTaskId(task) || `task-${index}`} className="flex gap-2 items-center px-2 py-1">
            <div className="flex-1 min-w-0"><p className="truncate">{backgroundTaskLabel(task)} · {backgroundTaskStateWord(task)}</p>{task.summary && <p className="text-muted-foreground break-words">{task.summary}</p>}{task.error && <p className="text-destructive break-words">{task.error}</p>}</div>
            {backgroundTaskStoppable(task) && <Button size="xs" variant="danger" disabled={!session.connected} className="pointer-coarse:min-h-11" onClick={() => void session.handleStopBackgroundTask(task)}>Stop</Button>}
          </div>)}
        </Section>}
      </>}
      {tab === 'context' && <>
        <button type="button" className="w-full text-left rounded-lg bg-surface p-3 space-y-2 cursor-pointer hover-surface" onClick={() => openOther(session.setContextModalOpen)}>
          <div className="flex items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{session.contextIsHistorical ? 'Last reported context' : 'Context window'}</span><span className="text-sm font-semibold tabular-nums">{session.contextPct === null ? 'Not reported' : `${session.contextPct}%`}</span></div>
          {session.contextPct !== null && <div className="h-1.5 rounded-full bg-border overflow-hidden"><div className="h-full rounded-full bg-ai-action" style={{width: `${session.contextPct}%`}} /></div>}
          <p className="text-[11px] text-muted-foreground">Inspect details and compaction</p>
        </button>
        {(activity.skills.length > 0 || session.attachedSkills.length > 0 || session.attachedImages.length > 0) && <Section title="Skills & attachments">
          {activity.skills.map((skill) => <div key={skill.path} className="px-2 py-1 break-words" title={skill.path}>{skill.name} <span className="text-muted-foreground">· referenced</span></div>)}
          {session.attachedSkills.length > 0 && <p className={noteClass}>Draft: {session.attachedSkills.map((skill) => skill.name).join(', ')}</p>}
          {session.attachedImages.length > 0 && <p className={noteClass}>{session.attachedImages.length} draft images</p>}
        </Section>}
        {snapshots.length > 0 && <Section title="Recent snapshots" count={snapshots.length}>
          {snapshots.map((snapshot) => <div key={snapshot.itemId} className="space-y-1 px-2 py-1"><div className="flex justify-between gap-2 text-[11px]"><span className="text-muted-foreground">{snapshot.at ? new Date(snapshot.at).toLocaleString() : 'Reported turn'}</span><span className="tabular-nums">{snapshot.percentage}% used</span></div><div className="h-1 bg-surface rounded-full overflow-hidden"><div className="h-full bg-ai-action rounded-full" style={{width: `${snapshot.percentage}%`}} /></div></div>)}
          <p className={noteClass}>Window readings, not cumulative session tokens.</p>
        </Section>}
        {activity.compactions.length > 0 && <Section title="Compactions" count={activity.compactions.length}>
          {[...activity.compactions].reverse().map((event) => <button key={event.itemId} type="button" className={rowClass} onClick={() => jump(event.itemId)}><span className="truncate flex-1">{event.text}</span></button>)}
        </Section>}
        {activity.skills.length === 0 && snapshots.length === 0 && activity.compactions.length === 0 && <p className={noteClass}>No additional context details reported. Automatically loaded skills and rules may not be exposed by the host.</p>}
      </>}
      {tab === 'history' && <>
        {bookmarkIds.length > 0 ? <Section title="Bookmarks" count={bookmarkIds.length}>
          {bookmarkIds.map((id) => {
            const message = loadedMessages.get(id)
            return <div key={id} className="flex items-center gap-1">
              <button type="button" disabled={!message} className={cn(rowClass, !message && 'opacity-60')} onClick={() => jump(id)}><Bookmark className="w-3.5 h-3.5 shrink-0 text-ai-action" /><span className="truncate flex-1">{message ? message.text || 'Image message' : 'Message not in loaded history'}</span></button>
              <Button size="xs" variant="ghost" className="pointer-coarse:min-h-11 shrink-0" onClick={() => onToggleBookmark(id)}>Remove</Button>
            </div>
          })}
        </Section> : <p className={noteClass}>No bookmarks. Use the message's More actions menu to save one.</p>}
        {checkpoints.length > 0 && <Section title="Conversation points">
          {checkpoints.map((message) => <div key={message.itemId} className="flex items-center gap-1 min-w-0">
            <button type="button" className={cn(rowClass, 'flex-1')} onClick={() => jump(message.itemId)}><span className="truncate">{message.role === 'user' ? 'You' : 'Agent'} · {message.text || 'Image message'}</span></button>
            {message.role === 'user' && session.canRewind && <Button size="xs" variant="ghost" disabled={!session.connected || session.streaming || session.busyAction} className="pointer-coarse:min-h-11" onClick={() => { onClose(); void session.handleOpenRewind(message.itemId) }}>Rewind…</Button>}
            {message.role === 'assistant' && session.canFork && <Button size="xs" variant="ghost" disabled={!session.connected || session.streaming || session.busyAction} className="pointer-coarse:min-h-11" onClick={() => { onClose(); void session.handleForkFromItem(message.itemId) }}>Fork</Button>}
          </div>)}
          <p className={noteClass}>Latest 20 loaded messages. The host verifies file restoration before rewind.</p>
        </Section>}
        {session.hasOlder && <Button size="xs" variant="secondary" loading={session.loadingOlder} className="pointer-coarse:min-h-11" onClick={() => void session.handleLoadOlder()}>Load earlier messages</Button>}
      </>}
      {session.hasOlder && tab !== 'history' && <p className="text-[10px] text-muted-foreground">Based on loaded history.</p>}
    </div>
  )
  if (!docked) return <Modal open={open} onClose={onClose} title="Session inspector" maxWidthClass="max-w-sm">{content}</Modal>
  return <aside aria-label="Session inspector" className="w-[19rem] shrink-0 flex flex-col min-h-0 border-l border-border bg-card"
    onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }}>
    <div className="flex items-center justify-between px-3 py-1.5 border-b border-border/70 shrink-0">
      <span className="flex items-center gap-2 text-xs font-semibold"><PanelRight className="w-4 h-4 text-muted-foreground" />Session inspector</span>
      <IconButton label="Close session inspector" size="xs" className="pointer-coarse:h-11 pointer-coarse:w-11" onClick={onClose}><X className="w-4 h-4" /></IconButton>
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto orca-scroll p-3">{content}</div>
  </aside>
}
