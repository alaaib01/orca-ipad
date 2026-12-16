import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { mergeHostModelCatalogs } from '@/state/effortDerivation'
import {
  getChatPermissionChoicesForProvider,
  getEffortsForModel,
  getProviderMeta,
  providerSupportsInteractionMode,
  resolveWorktreeSelector,
  useAiCatalog,
  useConnectionStore,
  useSeedAgentDefaults,
  useUiStore,
  useWorkbenchStore,
  useWorkspaceStore,
  type PaneTab
} from '@/state'
import {
  agentApi,
  agentLaunchApi,
  filesApi,
  orcaRpc,
  AgentSessionRefusalError,
  createTextAppendReader,
  agentSessionSendBodyFingerprint,
  generateAgentOperationId,
  generateAgentSessionId,
  type TextAppendReader,
  type AgentJournalCursor,
  type AgentJournalRenderItem,
  type AgentJournalThreadGoal,
  type AgentSendBlock,
  type AgentSendSkillRef,
  type AgentSessionBackgroundTask,
  type AgentSessionContextUsage,
  type AgentSessionHistoryPage,
  type AgentSessionModelOption,
  type AgentSessionOptionsResult,
  type AgentSessionQueuedMessage,
  type AgentSessionQueuePause,
  type AgentSessionQuestionAnswer,
  type AgentSessionSlashCommand
} from '@/rpc'
import { nativeBridge } from '@/native/bridge'
import { formatAgentName, type OptimisticSend } from './types'
import {
  createConnectedDeadlines,
  holdLostAckFlow,
  sendsHandedToQueue,
  type ConnectedDeadlines,
  type SendFailureKind
} from './composer/lostAck'
import { lineRequestMetadata } from './transcript/filePath'
import {
  createCurrentRequestsController,
  type CurrentRequestsController
} from './session/currentRequestsController'
import { useHostFind } from './session/useHostFind'
import { chooseContextReport, contextPercentage, readContextUsage, type ContextRefreshResult } from './session/chatTelemetry'
import { applyRefusedSend, requireAccepted } from './session/sendRefusal'
import { mergeRestoredImages, stashStaleRestore, takeStaleRestore } from './session/staleRefusal'
import { draftKey } from './composer/draftStorage'
import { mergeRefusedText } from './composer/refusedSend'
import { MESSAGE_IMAGE_MAX_COUNT } from './composer/attachmentRules'
import { hostTakesUsageContinuation, useSessionRecovery } from './session/useSessionRecovery'
import { useSessionStatus } from './session/useSessionStatus'
import { STOP_SETTLE_FALLBACK_MS, nextStopPressed, stopDisplayStatus } from './session/stopState'
import { backgroundTaskId } from './session/backgroundTasks'
import {
  markSendFailed,
  applyJournalItems,
  applySendReply,
  applySubmissionsToSends,
  retryWhileUnknown,
  createOptimisticSend,
  createReconnectBackoff,
  ingestQueuedMessages,
  isFinalStreamError,
  projectJournalItems,
  settleOptimisticSends
} from './journalProjection'

/** Host capability for `agentSession.sendRecorded` (orca-new AGENT_SESSION_SEND_RECORDED_RUNTIME_CAPABILITY). */
const SEND_RECORDED_CAPABILITY = 'agent-session.send-recorded.v1'
/**
 * A function with a permanent identity that always calls the latest `fn`, so memoized transcript
 * rows keep their props while the handler's closure follows state. Called only from events.
 */
function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn)
  useLayoutEffect(() => {
    ref.current = fn
  })
  return useCallback((...args: A) => ref.current(...args), [])
}

/** Retries of a send whose outcome is unknown (same operation id, `retryUnknown`). */
const SEND_SKILLS_CAPABILITY = 'agent-session.send-skills.v1'
/** Hosts before this advertise rewind.v1 but refuse agentSession.rewind from a phone. */
const PHONE_REWIND_CAPABILITY = 'agent-session.rewind.phone.v1'
/** Turn id the desktop sends for a background-task stop (orca-new use-structured-agent-session-stop.ts). */
const BACKGROUND_TASKS_TURN_ID = 'background-tasks'
const SEND_UNKNOWN_ATTEMPTS = 3
const SEND_RETRY_BASE_MS = 800
/** `agentSession.commands` re-poll while the host reports `commandsPending`. */
const COMMANDS_POLL_MS = 10_000
const COMMANDS_POLL_MAX_MS = 5 * 60_000
/** Host edit-hold lease is two minutes; renew at a quarter of it (orca-new). */
const EDIT_HOLD_RENEW_MS = 30_000

// Host refusals that leave a send's outcome unknown (orca-new agentSessionRefusalOperationState).
const UNKNOWN_OUTCOME_REFUSALS = new Set(['agent_session_operation_unknown'])
const UNKNOWN_OUTCOME_RPC_CODES = new Set([
  'timeout',
  'request_timeout',
  'not_connected',
  'connection_lost',
  'disconnected'
])

/** Whether a failed send may have reached the host (timeout, lost connection, unknown refusal). */
export function isUnknownSendOutcome(err: unknown): boolean {
  if (err instanceof AgentSessionRefusalError) return UNKNOWN_OUTCOME_REFUSALS.has(err.code)
  const code = (err as { code?: unknown } | null)?.code
  if (typeof code === 'string' && UNKNOWN_OUTCOME_RPC_CODES.has(code)) return true
  const message = err instanceof Error ? err.message : ''
  return /timed? ?out|connection (lost|closed)|not connected|socket/i.test(message)
}

/** Whether the host accepted a send that is queued or already recorded; null if the reply is unreadable. */
export function readSendReply(value: unknown): {
  clientMessageId?: string
  queued?: { messageId?: string; state?: string }
  submission?: Record<string, unknown>
} {
  if (typeof value !== 'object' || value === null) return {}
  const v = value as Record<string, unknown>
  return {
    ...(typeof v.clientMessageId === 'string' ? { clientMessageId: v.clientMessageId } : {}),
    ...(typeof v.queued === 'object' && v.queued !== null
      ? { queued: v.queued as { messageId?: string; state?: string } }
      : {}),
    ...(typeof v.submission === 'object' && v.submission !== null
      ? { submission: v.submission as Record<string, unknown> }
      : {})
  }
}
import { providerSessionKeyForAgent } from '../agent-terminal'

const BUILTIN_SLASH_COMMANDS: AgentSessionSlashCommand[] = [
  { name: 'clear', kind: 'command', description: 'Clear conversation context', builtin: true },
  {
    name: 'compact',
    kind: 'command',
    description: 'Compact conversation context',
    argumentHint: '[focus instructions]',
    builtin: true
  },
  { name: 'mcp', kind: 'command', description: 'Inspect & manage MCP servers', builtin: true },
  { name: 'usage', kind: 'command', description: 'Check session account rate limits', builtin: true },
  { name: 'goal', kind: 'command', description: 'Set or edit thread goal', builtin: true },
  { name: 'resume', kind: 'command', description: 'Resume a session from AI Vault', builtin: true }
]

function extractFullTextFromItem(item: Record<string, unknown> | null): string | null {
  if (!item) return null
  const body =
    typeof item.body === 'object' && item.body !== null
      ? (item.body as Record<string, unknown>)
      : item
  if (typeof body.output === 'object' && body.output !== null) {
    const head = (body.output as { head?: unknown }).head
    if (typeof head === 'string') return head
  }
  if (typeof body.patch === 'object' && body.patch !== null) {
    const head = (body.patch as { head?: unknown }).head
    if (typeof head === 'string') return head
  }
  if (typeof body.output === 'string') return body.output
  if (typeof body.patch === 'string') return body.patch
  if (typeof body.text === 'string') return body.text
  return null
}

export interface AgentChatRewindTarget {
  itemId: string
  canRestoreFiles: boolean
  reason?: string
}

export interface UseAgentChatSessionArgs {
  paneId: string
  tab: PaneTab
}

/** All session state, subscription/hydration effects, projection and actions for one chat pane. */
function asRecordLoose(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

export function useAgentChatSession({ paneId, tab }: UseAgentChatSessionArgs) {
  const connStatus = useConnectionStore((s) => s.status)
  const updateTab = useWorkbenchStore((s) => s.updateTab)
  const openTab = useWorkbenchStore((s) => s.openTab)
  const defaultAgent = useUiStore((s) => s.defaultAgent || 'claude')

  const worktreeTarget = resolveWorktreeSelector({
    worktreeId: tab.worktreeId,
    cwd: tab.cwd
  })

  // Provider catalog & session options (default-populated from host & device settings)
  // Absolute host path of the session's worktree: only absolute file paths inside it become links.
  const worktreeRoot = useWorkspaceStore(
    (s) => (tab.worktreeId ? s.worktrees.find((w) => w.id === tab.worktreeId)?.path : undefined) ?? null
  )
  const [agentId, setAgentId] = useState(tab.agentId || defaultAgent || 'claude')
  const [sessionId, setSessionId] = useState<string | null>(tab.sessionId ?? null)
  const [sessionOpts, setSessionOpts] = useState<AgentSessionOptionsResult | null>(null)
  const [catalogModels, setCatalogModels] = useState<AgentSessionModelOption[]>([])
  const [model, setModel] = useState<string>(() =>
    typeof tab.metadata?.model === 'string' ? tab.metadata.model : ''
  )
  const [effort, setEffort] = useState<string>(() =>
    typeof tab.metadata?.effort === 'string' && tab.metadata.effort ? tab.metadata.effort : 'medium'
  )
  // A brand-new chat starts from the agent's saved default model/effort (host `agentChoices.defaults`).
  const seedDefaults = useSeedAgentDefaults(
    agentId,
    'chat',
    (d) => {
      if (d.model) setModel(d.model)
      if (d.effort) setEffort(d.effort)
    },
    !tab.sessionId && !tab.metadata?.model
  )
  const [interactionMode, setInteractionMode] = useState<'default' | 'plan'>(() =>
    tab.metadata?.permissionMode === 'plan' ? 'plan' : 'default'
  )
  const [permissionMode, setPermissionMode] = useState<string>(() => {
    const pm = typeof tab.metadata?.permissionMode === 'string' ? tab.metadata.permissionMode : ''
    return pm && pm !== 'plan' && pm !== 'default' ? pm : 'own'
  })
  const [fastMode, setFastMode] = useState<boolean>(false)
  const [hostPermDefaults, setHostPermDefaults] = useState<{
    globalDefault?: string
    overrides?: Record<string, string>
  }>({})
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false)
  const [transcriptCopied, setTranscriptCopied] = useState(false)
  const sessionMenuRef = useRef<HTMLDivElement>(null)
  const defaultsAppliedRef = useRef<boolean>(Boolean(tab.sessionId || tab.metadata?.permissionMode))

  const aiCatalog = useAiCatalog({
    activeProvider: agentId,
    selectedModel: model || undefined,
    sessionId: sessionId ?? undefined,
    worktreeSelector: worktreeTarget,
    worktreeId: tab.worktreeId,
    enabled: connStatus === 'connected'
  })

  // Live journal & session state
  const [journalVersion, setJournalVersion] = useState(0)
  const [optimisticSends, setOptimisticSends] = useState<OptimisticSend[]>([])
  const [reconnecting, setReconnecting] = useState(false)
  const [serverWorking, setServerWorking] = useState<boolean | null>(null)
  const [hasOlder, setHasOlder] = useState(false)
  const [oldestCursor, setOldestCursor] = useState<AgentJournalCursor | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [queuedMessages, setQueuedMessages] = useState<AgentSessionQueuedMessage[]>([])
  const [queuePause, setQueuePause] = useState<AgentSessionQueuePause | null>(null)
  const [backgroundTasks, setBackgroundTasks] = useState<AgentSessionBackgroundTask[]>([])
  const [liveContextUsage, setLiveContextUsage] = useState<AgentSessionContextUsage | null | undefined>(undefined)
  const contextEventRevision = useRef(0)
  const [historyContextReport, setHistoryContextReport] = useState<{ observedAt: number; usage: AgentSessionContextUsage } | null>(null)
  const [promptSuggestion, setPromptSuggestion] = useState<{ id: string; text: string } | null>(
    null
  )
  const [threadGoal, setThreadGoal] = useState<AgentJournalThreadGoal | null>(null)
  const [activityLabel, setActivityLabel] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [busyAction, setBusyAction] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Composer state
  // An auto-submitted prompt (Run plan) is sent, not drafted: seeding it would save it as this tab's draft.
  const [input, setInput] = useState<string>(() =>
    typeof tab.metadata?.initialPrompt === 'string' && tab.metadata.autoSubmitPrompt !== true
      ? tab.metadata.initialPrompt
      : ''
  )
  const [attachedSkills, setAttachedSkills] = useState<AgentSendSkillRef[]>([])
  const [attachedImages, setAttachedImages] = useState<
    Array<{ path: string; name: string }>
  >([])
  const attachedImagesRef = useRef(attachedImages)
  attachedImagesRef.current = attachedImages
  const [uploadingImage, setUploadingImage] = useState(false)
  // A send refused after the pane left its session: what it held comes back once this session shows again.
  const staleKey = draftKey(sessionId, tab.id)
  useEffect(() => {
    const restore = takeStaleRestore<AgentSendSkillRef>(staleKey)
    if (!restore) return
    // Only into empty fields, decided against the latest state of each.
    if (restore.text) setInput((cur) => (cur.trim() ? cur : (restore.text ?? cur)))
    if (restore.skills?.length) setAttachedSkills((cur) => (cur.length > 0 ? cur : (restore.skills ?? cur)))
    if (restore.images?.length) setAttachedImages((cur) => mergeRestoredImages(cur, restore.images ?? []).images)
  }, [staleKey])

  // Autocomplete popovers
  const [slashCommands, setSlashCommands] = useState<AgentSessionSlashCommand[]>(
    BUILTIN_SLASH_COMMANDS
  )
  const [slashOpen, setSlashOpen] = useState(false)
  const [mentionOpen, setMentionOpen] = useState(false)
  const [refinerOpen, setRefinerOpen] = useState(false)
  const [mentionQuery, setMentionQuery] = useState('')
  const [mentionFiles, setMentionFiles] = useState<string[]>([])

  // Transcript search
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchIdx, setSearchIdx] = useState(0)

  // Modals
  const [contextModalOpen, setContextModalOpen] = useState(false)
  const [mcpModalOpen, setMcpModalOpen] = useState(false)
  const [usageModalOpen, setUsageModalOpen] = useState(false)
  const [goalModalOpen, setGoalModalOpen] = useState(false)
  const [vaultModalOpen, setVaultModalOpen] = useState(false)
  const [renameModalOpen, setRenameModalOpen] = useState(false)
  const [renameDraft, setRenameDraft] = useState(tab.title)
  const [rewindTarget, setRewindTarget] = useState<AgentChatRewindTarget | null>(null)

  // Refs
  const scrollRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const slashMenuRef = useRef<HTMLDivElement>(null)
  const mentionMenuRef = useRef<HTMLDivElement>(null)
  const fenceRef = useRef<number>(1)
  const epochRef = useRef<string>('')
  const journalMapRef = useRef<Map<string, AgentJournalRenderItem | Record<string, unknown>>>(
    new Map()
  )
  const stickToBottomRef = useRef<boolean>(true)
  /** The session every async result is checked against; set synchronously by switch/adopt. */
  const sessionIdRef = useRef<string | null>(tab.sessionId ?? null)
  /** Id reserved for a not-yet-created session so attachments can upload before the first send. */
  const draftSessionRef = useRef<{ tabId: string; id: string } | null>(null)
  const draftSessionId = () => {
    const cur = draftSessionRef.current
    if (cur && cur.tabId === tab.id) return cur.id
    const next = { tabId: tab.id, id: generateAgentSessionId() }
    draftSessionRef.current = next
    return next.id
  }
  /** Session for which appends were refused after a reader mismatch (until the session changes). */
  const appendsOffRef = useRef<string | null>(null)
  /** A typed built-in slash command is running: a second Enter must not run it again. */
  const slashRunningRef = useRef(false)
  /**
   * The chat's first send is creating its session. A message sent before the create answers waits
   * for it and then goes to the created session (queued behind the first turn) instead of making
   * a second, hidden session.
   */
  const creatingRef = useRef<Promise<void> | null>(null)
  const cursorRef = useRef<AgentJournalCursor | null>(null)
  const submissionsRef = useRef<Map<string, Record<string, unknown>>>(new Map())
  const editHoldsRef = useRef<Map<string, () => void>>(new Map())
  /** Sends whose acknowledgement was lost: connected-time deadlines to ask the host or give up. */
  const lostAckRef = useRef<ConnectedDeadlines<string>>(
    createConnectedDeadlines<string>(useConnectionStore.getState().status === 'connected')
  )
  const optimisticSendsRef = useRef<OptimisticSend[]>([])
  /** Complete pending approval/question set (`agent-session.current-requests.v1`), per session. */
  const requestsRef = useRef<{ sid: string; controller: CurrentRequestsController } | null>(null)
  const oldestCursorRef = useRef<AgentJournalCursor | null>(null)

  const scrollToBottom = useCallback((force = false) => {
    if (!force && !stickToBottomRef.current) return
    requestAnimationFrame(() => {
      if (!force && !stickToBottomRef.current) return
      const el = scrollRef.current
      if (el) {
        el.scrollTop = el.scrollHeight
      }
    })
  }, [])

  const applySubmissions = useCallback((subs: unknown) => {
    if (!Array.isArray(subs) || subs.length === 0) return
    const rows = subs.filter(
      (s): s is Record<string, unknown> => typeof s === 'object' && s !== null
    )
    for (const s of rows) {
      if (typeof s.clientMessageId === 'string') submissionsRef.current.set(s.clientMessageId, s)
    }
    setOptimisticSends((prev) => applySubmissionsToSends(prev, rows))
  }, [])

  const noteCursor = useCallback((c: AgentJournalCursor | null | undefined) => {
    if (!c || typeof c.epoch !== 'string' || typeof c.sequence !== 'number') return
    const cur = cursorRef.current
    if (!cur || cur.epoch !== c.epoch || c.sequence >= cur.sequence) cursorRef.current = c
  }, [])

  const applyPageState = useCallback(
    (
      page: AgentSessionHistoryPage | undefined,
      mode: 'replace' | 'prepend' | 'merge'
    ) => {
      if (!page) return
      if (typeof page.fence === 'number' && page.fence >= 1) {
        fenceRef.current = page.fence
      }
      if (typeof page.epoch === 'string' && page.epoch) {
        epochRef.current = page.epoch
      }
      if (mode === 'replace') {
        journalMapRef.current.clear()
        submissionsRef.current.clear()
        cursorRef.current = null
      }
      applyJournalItems(journalMapRef.current, page.items, page.removedItemIds, mode === 'merge')
      if (mode !== 'prepend') {
        applySubmissions(page.submissions)
        noteCursor(page.liveCursor ?? page.window?.newest)
      }
      if (mode === 'replace' || mode === 'prepend') {
        setHasOlder(Boolean(page.hasOlder))
        setOldestCursor(page.window?.oldest ?? null)
        oldestCursorRef.current = page.window?.oldest ?? null
      }
      if (mode === 'replace' || mode === 'merge') {
        if (page.queuedMessages !== undefined) {
          setQueuedMessages(ingestQueuedMessages(page.queuedMessages))
        }
        if (page.queuePause !== undefined) {
          setQueuePause(page.queuePause ?? null)
        }
        if (page.backgroundTasks !== undefined) {
          setBackgroundTasks(
            Array.isArray(page.backgroundTasks?.tasks) ? page.backgroundTasks!.tasks! : []
          )
        }
        const latestTurnState = page.latestTurn
        if (latestTurnState !== undefined || mode === 'replace') {
          const usage = readContextUsage(latestTurnState?.turn?.contextUsage)
          setHistoryContextReport(usage && latestTurnState ? { observedAt: latestTurnState.observedAt, usage } : null)
        }
        if (typeof page.working === 'boolean') {
          setServerWorking(page.working)
        } else if (latestTurnState?.turn?.state) {
          setServerWorking(latestTurnState.turn.state === 'running')
        }
      }
      setJournalVersion((v) => v + 1)
      if (mode === 'replace' || mode === 'merge') scrollToBottom()
    },
    [scrollToBottom, applySubmissions, noteCursor]
  )

  const refreshOptions = useCallback(async (sid: string): Promise<boolean> => {
    const contextRevision = contextEventRevision.current
    try {
      const opts = await agentApi.options(sid)
      if (sessionIdRef.current !== sid) return false
      setSessionOpts(opts)
      if (opts.current?.model) setModel(opts.current.model)
      if (opts.current?.effort) setEffort(opts.current.effort)
      if (opts.current?.interactionMode) setInteractionMode(opts.current.interactionMode)
      if (opts.current?.permissionMode) setPermissionMode(opts.current.permissionMode)
      if (typeof opts.current?.fastMode === 'boolean') setFastMode(opts.current.fastMode)
      const context = readContextUsage(opts.contextUsage)
      if (context && contextRevision === contextEventRevision.current) setLiveContextUsage(context)
      if (opts.threadGoal !== undefined) {
        setThreadGoal(opts.threadGoal.current ?? null)
      } else if (opts.reportedThreadGoal !== undefined) {
        setThreadGoal(opts.reportedThreadGoal ?? null)
      }
      return true
    } catch {
      // Optional live options refresh
      return false
    }
  }, [])

  const handleRefreshContext = useCallback(async (): Promise<ContextRefreshResult> => {
    const sid = sessionIdRef.current
    if (!sid) return 'failed'
    const contextRevision = contextEventRevision.current
    try {
      const options = await agentApi.options(sid)
      if (sessionIdRef.current !== sid) return 'failed'
      const usage = readContextUsage(options.contextUsage)
      if (contextRevision === contextEventRevision.current) setLiveContextUsage(usage)
      return usage ? 'reported' : 'missing'
    } catch {
      return 'failed'
    }
  }, [])

  /** Reads the command list; resolves true while the host still reports `commandsPending`. */
  const refreshCommands = useCallback(async (sid: string): Promise<boolean> => {
    try {
      const res = await agentApi.commands(sid)
      if (sessionIdRef.current !== sid) return false
      const dynamic = Array.isArray(res?.commands) ? res.commands : []
      const merged = new Map<string, AgentSessionSlashCommand>()
      for (const b of BUILTIN_SLASH_COMMANDS) merged.set(b.name, b)
      for (const c of dynamic) {
        if (c?.name) merged.set(c.name.replace(/^\//, ''), c)
      }
      setSlashCommands(Array.from(merged.values()))
      return res?.commandsPending === true
    } catch {
      // Keep built-in commands
      return false
    }
  }, [])

  // Re-poll commands about every 10 s (up to ~5 min) while the host reports `commandsPending`.
  const commandsPollRef = useRef<{ sid: string; timer: number | null; startedAt: number } | null>(
    null
  )
  const stopCommandsPoll = useCallback(() => {
    const poll = commandsPollRef.current
    if (poll?.timer != null) window.clearTimeout(poll.timer)
    commandsPollRef.current = null
  }, [])
  const loadCommands = useCallback(
    (sid: string) => {
      stopCommandsPoll()
      const poll = { sid, timer: null as number | null, startedAt: Date.now() }
      commandsPollRef.current = poll
      const tick = async (): Promise<void> => {
        const pending = await refreshCommands(sid)
        if (commandsPollRef.current !== poll || sessionIdRef.current !== sid) return
        if (!pending || Date.now() - poll.startedAt >= COMMANDS_POLL_MAX_MS) return
        poll.timer = window.setTimeout(() => void tick(), COMMANDS_POLL_MS)
      }
      void tick()
    },
    [refreshCommands, stopCommandsPoll]
  )
  useEffect(() => stopCommandsPoll, [stopCommandsPoll])

  // Sends retire by clientMessageId against the journal, never by text equality.
  const visibleOptimistic = useMemo(() => {
    void journalVersion
    const itemIds = new Set(journalMapRef.current.keys())
    return settleOptimisticSends(optimisticSends, { itemIds, cursor: cursorRef.current })
  }, [journalVersion, optimisticSends])
  useEffect(() => {
    if (visibleOptimistic.length !== optimisticSends.length) setOptimisticSends(visibleOptimistic)
  }, [visibleOptimistic, optimisticSends.length])
  const optimisticMessages = useMemo(
    () => visibleOptimistic.map((s) => s.message),
    [visibleOptimistic]
  )

  // Project live timeline from journalMapRef. The map is mutated in place, so journalVersion
  // is the recompute trigger; it is read here so the dependency list is exhaustive.
  const projection = useMemo(() => {
    void journalVersion
    return projectJournalItems(journalMapRef.current.values(), {
      serverWorking,
      optimisticMessages,
      sessionId: sessionId ?? undefined
    })
  }, [journalVersion, serverWorking, optimisticMessages, sessionId])

  const streaming = projection.streaming
  // Host status stream row: `stopping` (a Stop still ending the turn) and `usageLimitContinue`.
  const sessionStatus = useSessionStatus(sessionId, connStatus === 'connected')
  // Stop stays "stopping" from the press until the turn really ends, or the host's `stopping`
  // flag clears (a settled no-op Stop); a failed Stop request clears it at once.
  const [stopPressed, setStopPressed] = useState(false)
  const hostStoppingWasRef = useRef(false)
  useEffect(() => {
    hostStoppingWasRef.current = false
    setStopPressed(false)
  }, [sessionId])
  useEffect(() => {
    const was = hostStoppingWasRef.current
    hostStoppingWasRef.current = sessionStatus.stopping
    setStopPressed((pressed) =>
      nextStopPressed({
        pressed,
        working: streaming,
        hostStoppingWas: was,
        hostStopping: sessionStatus.stopping
      })
    )
  }, [streaming, sessionStatus.stopping])
  useEffect(() => {
    if (!stopPressed) return
    const id = setTimeout(() => setStopPressed(false), STOP_SETTLE_FALLBACK_MS)
    return () => clearTimeout(id)
  }, [stopPressed])
  const stopping =
    stopDisplayStatus({
      working: streaming,
      hostStopping: sessionStatus.stopping,
      stopPressed
    }) === 'stopping'
  const previousContextTurn = useRef({ sessionId, streaming })
  useEffect(() => {
    const previous = previousContextTurn.current
    previousContextTurn.current = { sessionId, streaming }
    if (sessionId && previous.sessionId === sessionId && previous.streaming && !streaming && connStatus === 'connected') {
      void handleRefreshContext()
    }
  }, [sessionId, streaming, connStatus, handleRefreshContext])
  // A history page may expose the latest turn outside its loaded item window.
  // Never prefer an older page snapshot over a newer journal report or reset.
  const latestContextBoundary = useMemo(() => {
    for (let n = projection.items.length - 1; n >= 0; n--) {
      const item = projection.items[n]
      if ((item.kind === 'status' && (item.dividerKind === 'context-clear' || item.dividerKind === 'harness-switch')) ||
          (item.kind === 'turn' && item.contextUsage)) return item.observedAt
    }
    return 0
  }, [projection.items])
  const pageContext = historyContextReport && historyContextReport.observedAt > latestContextBoundary ? historyContextReport.usage : null
  const { usage: activeContextUsage, historical: contextIsHistorical } = chooseContextReport(liveContextUsage, pageContext, projection.latestContextUsage)

  /** Drops every per-session value so nothing from the previous session shows or leaks forward. */
  const resetSessionState = useCallback(() => {
    journalMapRef.current.clear()
    submissionsRef.current.clear()
    cursorRef.current = null
    epochRef.current = ''
    fenceRef.current = 1
    for (const release of editHoldsRef.current.values()) release()
    editHoldsRef.current.clear()
    requestsRef.current?.controller.dispose()
    requestsRef.current = null
    stopCommandsPoll()
    // A reader who scrolled away in the previous session must not leave the new one unpinned.
    stickToBottomRef.current = true
    setOptimisticSends([])
    setQueuedMessages([])
    setQueuePause(null)
    setBackgroundTasks([])
    setThreadGoal(null)
    setPromptSuggestion(null)
    contextEventRevision.current += 1
    setLiveContextUsage(undefined)
    setHistoryContextReport(null)
    setActivityLabel(null)
    setHasOlder(false)
    setOldestCursor(null)
    setLoadingOlder(false)
    setServerWorking(null)
    setError(null)
    setRewindTarget(null)
    setSessionOpts(null)
    setReconnecting(false)
    setSlashCommands(BUILTIN_SLASH_COMMANDS)
    setJournalVersion((v) => v + 1)
  }, [stopCommandsPoll])

  /** Moves to another session (vault open, /clear, tab sync, import): resets state, then switches. */
  const switchSession = useCallback(
    (next: string | null) => {
      if (sessionIdRef.current === next) return
      const previous = sessionIdRef.current
      // The composer belongs to the session it was typed in. Its text is saved under that
      // session's draft key (the draft hook flushes it on the key change); its image chips wait
      // in the stale-restore stash for that session. The new session's own draft then loads.
      if (attachedImagesRef.current.length > 0) {
        stashStaleRestore(draftKey(previous, tab.id), { images: attachedImagesRef.current })
      }
      setInput('')
      setAttachedSkills([])
      setAttachedImages([])
      creatingRef.current = null
      sessionIdRef.current = next
      appendsOffRef.current = null
      resetSessionState()
      setSessionId(next)
    },
    [resetSessionState, tab.id]
  )

  /** The chat's own first send created its session: keep the state already applied from the reply. */
  const adoptCreatedSession = useCallback((id: string) => {
    sessionIdRef.current = id
    appendsOffRef.current = null
    setSessionId(id)
  }, [])

  // Lost-ack deadlines run only while connected, stop when the session changes or the pane unmounts,
  // and drop a send once the stream settled, accepted or failed it.
  useEffect(() => {
    lostAckRef.current.setConnected(connStatus === 'connected')
  }, [connStatus])
  useEffect(() => {
    const deadlines = lostAckRef.current
    return () => deadlines.clear()
  }, [sessionId])
  useEffect(() => {
    optimisticSendsRef.current = optimisticSends
    const deadlines = lostAckRef.current
    for (const id of deadlines.keys()) {
      if (!optimisticSends.some((s) => s.clientMessageId === id && s.status === 'pending')) {
        deadlines.cancel(id)
      }
    }
  }, [optimisticSends])

  // A send the host queued shows as a card in the queue rail (card id = the send's clientMessageId),
  // so its optimistic bubble hands over instead of staying pending beside it.
  useEffect(() => {
    setOptimisticSends((prev) => sendsHandedToQueue(prev, queuedMessages))
  }, [queuedMessages])

  // Sync sessionId if tab.sessionId is updated externally (e.g. hostSessionSync)
  useEffect(() => {
    if (tab.sessionId && tab.sessionId !== sessionIdRef.current) {
      switchSession(tab.sessionId)
    }
  }, [tab.sessionId, switchSession])

  // Load host launch defaults (default agent & permission modes) to pre-populate fresh chats
  useEffect(() => {
    if (connStatus !== 'connected' || sessionId) return
    let cancelled = false
    void agentLaunchApi
      .getAgentLaunchSettings()
      .then((res) => {
        if (cancelled || !res?.settings) return
        const s = res.settings as Record<string, unknown>
        const globalDefault =
          typeof s.agentPermissionDefault === 'string' ? s.agentPermissionDefault : undefined
        const overrides =
          s.agentPermissionOverrides && typeof s.agentPermissionOverrides === 'object'
            ? (s.agentPermissionOverrides as Record<string, string>)
            : undefined
        setHostPermDefaults({ globalDefault, overrides })

        if (!defaultsAppliedRef.current) {
          defaultsAppliedRef.current = true
          const preferredAgent =
            tab.agentId ||
            (typeof s.defaultTuiAgent === 'string' && s.defaultTuiAgent
              ? s.defaultTuiAgent
              : defaultAgent || 'claude')
          setAgentId(preferredAgent)
          const perAgentPerm = overrides?.[preferredAgent] ?? globalDefault
          if (perAgentPerm && perAgentPerm !== 'default') {
            setPermissionMode(perAgentPerm)
          }
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [connStatus, sessionId, tab.agentId, defaultAgent])

  // Sync live catalogModels from shared aiCatalogStore (fetched with waitForListing: true)
  useEffect(() => {
    const live = aiCatalog.modelsByProvider[agentId] ?? []
    setCatalogModels(live)
    if (!sessionId && live.length > 0) {
      const def = live.find((m) => m.isDefault) ?? live[0]!
      setModel((prev) => (prev && live.some((m) => m.id === prev) ? prev : def.id))
    }
  }, [aiCatalog.modelsByProvider, agentId, sessionId])

  // Keep stable refs to callbacks so subscription useEffect NEVER restarts on re-renders
  const applyPageRef = useRef(applyPageState)
  applyPageRef.current = applyPageState
  const refreshOptionsRef = useRef(refreshOptions)
  refreshOptionsRef.current = refreshOptions
  const refreshCommandsRef = useRef(refreshCommands)
  refreshCommandsRef.current = refreshCommands
  const scrollToBottomRef = useRef(scrollToBottom)
  scrollToBottomRef.current = scrollToBottom
  const loadCommandsRef = useRef(loadCommands)
  loadCommandsRef.current = loadCommands
  const applySubmissionsRef = useRef(applySubmissions)
  applySubmissionsRef.current = applySubmissions
  const noteCursorRef = useRef(noteCursor)
  noteCursorRef.current = noteCursor

  const autoSubmittedPromptRef = useRef<string | null>(null)

  // Focus composer (or auto-submit when launched from Plans/Orchestra) if tab opened with an initialPrompt handoff
  useEffect(() => {
    const prompt =
      typeof tab.metadata?.initialPrompt === 'string' ? tab.metadata.initialPrompt.trim() : ''
    if (!prompt) return
    const key = `${tab.id}:${prompt}`
    // Handled once per tab+prompt: clearing autoSubmitPrompt below re-runs this effect, and
    // without this guard the already-sent prompt would be put back into the composer.
    if (autoSubmittedPromptRef.current === key) return
    if (tab.metadata?.autoSubmitPrompt === true) {
      if (connStatus !== 'connected') return
      autoSubmittedPromptRef.current = key
      updateTab(paneId, tab.id, {
        metadata: {
          ...(tab.metadata ?? {}),
          autoSubmitPrompt: false
        }
      })
      void handleSend(prompt)
      return
    }
    autoSubmittedPromptRef.current = key
    setInput(prompt)
    requestAnimationFrame(() => composerRef.current?.focus())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.metadata?.initialPrompt, tab.metadata?.autoSubmitPrompt, connStatus, tab.id, paneId])

  // Subscribe & hydrate journal when sessionId is active (single live source of truth)
  useEffect(() => {
    if (connStatus !== 'connected' || !sessionId) return
    let cancelled = false
    let receivedSnapshot = false
    let sub: { id: string; unsubscribe: () => void } | null = null
    let reconnectTimer: number | null = null
    // One generation per opened stream; frames from an older stream are ignored.
    let streamGen = 0
    /** The next frame is the first of a (re)opened stream: it asserts current-requests support. */
    let opensStream = true
    const backoff = createReconnectBackoff()
    const viewerId = `nexora-${sessionId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16)}-${Math.random().toString(36).slice(2, 10)}`
    // Tell the host when this chat is off screen (app backgrounded) so it stops sending live text deltas;
    // the journal still catches up when it is shown again.
    let liveTextShown = document.visibilityState !== 'hidden'
    let liveTextSeq = 0
    const reportLiveTextShown = () => {
      const shown = document.visibilityState !== 'hidden'
      if (shown === liveTextShown) return
      liveTextShown = shown
      liveTextSeq += 1
      if (!orcaRpc.hasServerCapability('agent-session.live-text-viewer.v1')) return
      void agentApi.liveTextShown(sessionId, viewerId, shown, liveTextSeq).catch(() => {})
    }
    document.addEventListener('visibilitychange', reportLiveTextShown)

    setLoading(journalMapRef.current.size === 0)
    setError(null)

    void refreshOptionsRef.current(sessionId)
    loadCommandsRef.current(sessionId)

    const closeStream = () => {
      const current = sub
      sub = null
      if (!current) return
      current.unsubscribe()
      if (current.id) void agentApi.unsubscribe(sessionId, current.id).catch(() => {})
    }

    /** Reopens after a stream end/error/close; the transcript stays up behind a quiet banner. */
    const scheduleReconnect = () => {
      if (cancelled || reconnectTimer !== null) return
      streamGen += 1
      closeStream()
      setReconnecting(true)
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null
        if (!cancelled) openStream()
      }, backoff.nextDelay())
    }

    const openStream = () => {
      if (cancelled) return
      const gen = ++streamGen
      opensStream = true
      const useAppends = appendsOffRef.current !== sessionId
      // One reader per stream; a new stream starts from whole items again.
      const reader: TextAppendReader | null = useAppends
        ? createTextAppendReader({
            toolOutputAppend:
              orcaRpc.hasServerCapability('agent-session.text-append.v1') &&
              orcaRpc.hasServerCapability('agent-session.tool-output-append.v1')
          })
        : null
      // Resume from the last applied cursor when a journal is already on screen.
      const cursor =
        journalMapRef.current.size > 0 && cursorRef.current ? cursorRef.current : undefined
      const handle = agentApi.subscribe(
        sessionId,
        {
          onData: (evt) => {
            if (cancelled || gen !== streamGen || !evt || typeof evt !== 'object') return
            let frame = evt as Record<string, unknown>
            if (reader) {
              const read = reader.read(frame as { type: string })
              if (!read.ok) {
                // Delta mismatch: drop this stream and reopen it without appends for this session.
                appendsOffRef.current = sessionId
                streamGen += 1
                closeStream()
                openStream()
                return
              }
              frame = read.frame as Record<string, unknown>
            }
            backoff.noteDelivered()
            setReconnecting(false)
            handleFrame(frame)
          },
          onError: (err) => {
            if (cancelled || gen !== streamGen) return
            if (isFinalStreamError(err)) {
              setServerWorking(false)
              setLoading(false)
              setReconnecting(false)
              setError(err.message)
              return
            }
            setLoading(false)
            scheduleReconnect()
          },
          onClose: () => {
            if (cancelled || gen !== streamGen) return
            scheduleReconnect()
          }
        },
        {
          ...(cursor ? { cursor } : {}),
          liveTextViewerId: viewerId,
          liveTextShown,
          liveTextSeq,
          appends: useAppends
        }
      )
      sub = handle
    }

    const handleFrame = (e: Record<string, unknown>) => {
          const type = String(e.type ?? '')

          if (typeof e.fence === 'number' && e.fence >= 1) {
            fenceRef.current = e.fence
          }

          // Pending prompts come from the host's current-requests read, not from frames.
          if (type === 'snapshot' || type === 'reset' || type === 'batch') {
            if (requestsRef.current?.sid !== sessionId) {
              requestsRef.current?.controller.dispose()
              requestsRef.current = {
                sid: sessionId,
                controller: createCurrentRequestsController({
                  sessionId,
                  map: journalMapRef.current,
                  onChange: () => setJournalVersion((v) => v + 1)
                })
              }
            }
            requestsRef.current.controller.onFrame(e, opensStream)
            opensStream = false
          }

          if (Array.isArray(e.commands)) {
            const merged = new Map<string, AgentSessionSlashCommand>()
            for (const b of BUILTIN_SLASH_COMMANDS) merged.set(b.name, b)
            for (const c of e.commands as AgentSessionSlashCommand[]) {
              if (c?.name) merged.set(c.name.replace(/^\//, ''), c)
            }
            setSlashCommands(Array.from(merged.values()))
          }

          if (type === 'snapshot' || type === 'reset') {
            receivedSnapshot = true
            const page = e.page as AgentSessionHistoryPage | undefined
            applyPageRef.current(page, 'replace')
            requestsRef.current?.controller.reapply()
            if (e.queuedMessages !== undefined) {
              setQueuedMessages(ingestQueuedMessages(e.queuedMessages))
            }
            if (e.queuePause !== undefined) {
              setQueuePause((e.queuePause as AgentSessionQueuePause | null) ?? null)
            }
            if (e.backgroundTasks !== undefined) {
              const bt = e.backgroundTasks as { tasks?: AgentSessionBackgroundTask[] } | null
              setBackgroundTasks(Array.isArray(bt?.tasks) ? bt!.tasks! : [])
            }
            if (e.commandsChanged) loadCommandsRef.current(sessionId)
            setLoading(false)
            return
          }

          if (type === 'batch') {
            receivedSnapshot = true
            const batch = (e.batch ?? {}) as {
              items?: AgentJournalRenderItem[]
              removedItemIds?: string[]
              submissions?: unknown
              cursor?: AgentJournalCursor
            }
            // The frame already went through the text-append reader, so items are whole.
            applyJournalItems(journalMapRef.current, batch.items, batch.removedItemIds, false)
            applySubmissionsRef.current(batch.submissions)
            noteCursorRef.current(batch.cursor)
            const latestTurn = e.latestTurn as { turn?: { state?: string } } | null | undefined
            if (typeof e.working === 'boolean') {
              setServerWorking(e.working)
            } else if (latestTurn?.turn?.state) {
              setServerWorking(latestTurn.turn.state === 'running')
            }
            if (e.queuedMessages !== undefined) {
              setQueuedMessages(ingestQueuedMessages(e.queuedMessages))
            }
            if (e.queuePause !== undefined) {
              setQueuePause((e.queuePause as AgentSessionQueuePause | null) ?? null)
            }
            if (e.backgroundTasks !== undefined) {
              const bt = e.backgroundTasks as { tasks?: AgentSessionBackgroundTask[] } | null
              setBackgroundTasks(Array.isArray(bt?.tasks) ? bt!.tasks! : [])
            }
            if (e.promptSuggestion !== undefined) {
              setPromptSuggestion(
                (e.promptSuggestion as { id: string; text: string } | null) ?? null
              )
            }
            if (e.contextUsage !== undefined) {
              contextEventRevision.current += 1
              setLiveContextUsage((prev) => readContextUsage(e.contextUsage, prev))
            }
            if (e.activity !== undefined) {
              const act = e.activity as Record<string, unknown> | null
              if (!act) setActivityLabel(null)
              else if (typeof act.label === 'string') setActivityLabel(act.label)
              else if (typeof act.kind === 'string') setActivityLabel(act.kind)
            }
            if (e.commandsChanged) loadCommandsRef.current(sessionId)

            setLoading(false)
            setJournalVersion((v) => v + 1)
            scrollToBottomRef.current()
            return
          }

          if (type === 'end') {
            // The host closed the stream; whether a turn still runs is re-read on reconnect.
            setServerWorking(null)
            setActivityLabel(null)
            setLoading(false)
          }
    }

    openStream()

    // Safe fallback hydration ONLY if the host doesn't emit an opening snapshot within 1.4s
    const fallbackTimer = window.setTimeout(() => {
      if (cancelled || receivedSnapshot || journalMapRef.current.size > 0) return
      void agentApi
        .history(sessionId, 'tail', undefined, 75)
        .then((res) => {
          if (cancelled) return
          if (typeof res?.fence === 'number' && res.fence >= 1) {
            fenceRef.current = res.fence
          }
          if (res?.page) {
            applyPageRef.current(res.page, receivedSnapshot ? 'merge' : 'replace')
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }, 1400)

    return () => {
      cancelled = true
      streamGen += 1
      window.clearTimeout(fallbackTimer)
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer)
      document.removeEventListener('visibilitychange', reportLiveTextShown)
      closeStream()
      // Reads and retry timers of the closed stream stop; held prompts stay until the next stream.
      requestsRef.current?.controller.suspend()
    }
  }, [connStatus, sessionId])
  // The pane closing disposes the controller: nothing keeps reading for a chat nobody sees.
  useEffect(
    () => () => {
      requestsRef.current?.controller.dispose()
      requestsRef.current = null
    },
    []
  )

  // Dismiss autocomplete & session menus on outside click
  useEffect(() => {
    if (!slashOpen && !mentionOpen && !sessionMenuOpen) return
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (slashOpen && !slashMenuRef.current?.contains(target)) setSlashOpen(false)
      if (mentionOpen && !mentionMenuRef.current?.contains(target)) setMentionOpen(false)
      if (sessionMenuOpen && !sessionMenuRef.current?.contains(target)) setSessionMenuOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [slashOpen, mentionOpen, sessionMenuOpen])

  // File search for `@` mention popover
  useEffect(() => {
    if (!mentionOpen || !worktreeTarget || connStatus !== 'connected') {
      setMentionFiles([])
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      void filesApi
        .searchPaths(worktreeTarget, mentionQuery)
        .then((paths) => {
          if (!cancelled) setMentionFiles(paths.slice(0, 15))
        })
        .catch(() => {
          if (!cancelled) setMentionFiles([])
        })
    }, 140)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [mentionOpen, mentionQuery, worktreeTarget, connStatus])

  // Available models from orca-new (filtering out fast-mode model variants)
  const availableModels = useMemo(() => {
    // Session options usually list only the live model; merge with the host's full catalog.
    const list = mergeHostModelCatalogs(agentId, catalogModels, sessionOpts?.models ?? [])
    return list.filter(
      (m) =>
        m?.id &&
        !/(^|[-_:\s/])fast($|[\s)\]])/i.test(m.id) &&
        !/\bfast\b/i.test(m.label || '')
    )
  }, [agentId, sessionOpts?.models, catalogModels])

  const selectedModelObj = useMemo(
    () => availableModels.find((m) => m.id === model),
    [availableModels, model]
  )

  // Exact orca-new efforts for the selected model in structured chat (empty [] if model has no efforts)
  const effortChoices = useMemo(
    () => getEffortsForModel(selectedModelObj, 'chat'),
    [selectedModelObj]
  )

  // Clamp effort & permissionMode whenever selected model or provider changes so invalid values are never sent
  useEffect(() => {
    if (!selectedModelObj) return
    if (effortChoices.length === 0) {
      if (effort) setEffort('')
      return
    }
    if (!effortChoices.some((e) => e.id === effort)) {
      const nextEffort =
        (selectedModelObj.defaultEffort &&
        effortChoices.some((e) => e.id === selectedModelObj.defaultEffort)
          ? selectedModelObj.defaultEffort
          : selectedModelObj.declaredDefaultEffort &&
              effortChoices.some((e) => e.id === selectedModelObj.declaredDefaultEffort)
            ? selectedModelObj.declaredDefaultEffort
            : effortChoices.find((e) => e.id === 'medium')?.id ?? effortChoices[0]!.id) || ''
      setEffort(nextEffort)
    }
  }, [selectedModelObj, effortChoices, effort])

  useEffect(() => {
    const allowed = getChatPermissionChoicesForProvider(agentId, {
      supportsAutoMode: selectedModelObj?.supportsAutoMode
    })
    if (allowed && !allowed.includes(permissionMode as never)) {
      setPermissionMode('own')
    }
    if (!providerSupportsInteractionMode(agentId) && interactionMode !== 'default') {
      setInteractionMode('default')
    }
  }, [agentId, selectedModelObj?.supportsAutoMode, permissionMode, interactionMode])

  const activeProviderMeta = useMemo(() => getProviderMeta(agentId), [agentId])
  // Upstream removed agentSession.switchProvider; provider is fixed once a session is created
  const canSwitchProviderLive = false
  const visibleTimelineItems = useMemo(
    () => projection.items.filter((it) => it.kind !== 'turn'),
    [projection.items]
  )

  // Transcript search matches
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return [] as string[]
    return projection.items
      .filter((it) => {
        if (it.kind === 'message') return it.text.toLowerCase().includes(q)
        if (it.kind === 'tool-call') {
          return (
            it.name.toLowerCase().includes(q) ||
            (it.outputHead?.toLowerCase().includes(q) ?? false)
          )
        }
        return false
      })
      .map((it) => it.itemId)
  }, [projection.items, searchQuery])

  /** Loads older history until the host's match row is held (bounded). */
  const ensureMatchLoaded = useCallback(
    async (hit: { itemId: string; sequence: number }): Promise<boolean> => {
      const sid = sessionIdRef.current
      for (let i = 0; sid && i < 12 && !journalMapRef.current.has(hit.itemId); i += 1) {
        const cursor = oldestCursorRef.current
        if (!cursor) return false
        const from = hit.sequence - 20
        try {
          const res = await agentApi.history(
            sid,
            'before',
            cursor,
            75,
            i === 0 && from > 0 && from < cursor.sequence ? from : undefined
          )
          if (sessionIdRef.current !== sid || !res?.page) return false
          applyPageState(res.page, 'prepend')
        } catch {
          return false
        }
      }
      return journalMapRef.current.has(hit.itemId)
    },
    [applyPageState]
  )
  const findNav = useHostFind({
    sessionId,
    connected: connStatus === 'connected',
    open: searchOpen,
    query: searchQuery,
    localMatches: searchMatches,
    localIdx: searchIdx,
    setLocalIdx: setSearchIdx,
    ensureLoaded: ensureMatchLoaded
  })
  const activeSearchMatchId = findNav.activeId

  // The active match is scrolled into view by ChatTranscript once its fold has expanded.

  /* ------------------------------- Actions -------------------------------- */

  const handleLoadOlder = async () => {
    const sid = sessionIdRef.current
    if (!sid || !oldestCursor || loadingOlder) return
    setLoadingOlder(true)
    try {
      const res = await agentApi.history(sid, 'before', oldestCursor, 75)
      if (sessionIdRef.current !== sid) return
      if (res?.page) applyPageState(res.page, 'prepend')
    } catch (err) {
      if (sessionIdRef.current !== sid) return
      setError(err instanceof Error ? err.message : 'Failed to load earlier messages')
    } finally {
      if (sessionIdRef.current === sid) setLoadingOlder(false)
    }
  }

  const handleOptionChange = async (key: string, value: string) => {
    if (key === 'model' || key === 'effort') seedDefaults.markTouched()
    if (key === 'model') setModel(value)
    if (key === 'effort') setEffort(value)
    if (key === 'interactionMode') setInteractionMode(value as 'default' | 'plan')
    if (key === 'permissionMode') setPermissionMode(value)
    if (key === 'fastMode') setFastMode(value === 'true')

    const sid = sessionIdRef.current
    if (!sid) return
    try {
      const res = await agentApi.setOption(sid, key, value, fenceRef.current)
      if (sessionIdRef.current !== sid) return
      fenceRef.current = res.fence
      void refreshOptions(sid)
    } catch (err) {
      if (sessionIdRef.current !== sid) return
      setError(err instanceof Error ? err.message : `Failed to set ${key}`)
    }
  }

  const handleProviderChange = async (nextAgent: string) => {
    if (nextAgent === agentId) return
    if (!sessionId) {
      setAgentId(nextAgent)
      setModel('')
      const perAgentPerm = hostPermDefaults.overrides?.[nextAgent] ?? hostPermDefaults.globalDefault
      if (perAgentPerm && perAgentPerm !== 'default') {
        setPermissionMode(perAgentPerm)
      }
      return
    }
    // Live provider switching was removed upstream; ignore on active sessions
  }

  const handleStartNewChat = () => {
    nativeBridge.haptic('light')
    openTab({
      kind: 'agent-session',
      title: `${formatAgentName(defaultAgent)} · chat`,
      agentId: defaultAgent || 'claude',
      worktreeId: tab.worktreeId,
      cwd: tab.cwd
    })
  }

  const handleCopyTranscript = async () => {
    const mdLines: string[] = []
    for (const it of visibleTimelineItems) {
      if (it.kind === 'message') {
        if (it.role === 'reasoning') continue
        const who = it.role === 'user' ? 'User' : activeProviderMeta.label
        mdLines.push(`### ${who}\n\n${it.text}\n`)
      }
    }
    if (mdLines.length === 0) return
    const ok = await nativeBridge.copyText(mdLines.join('\n---\n\n'))
    if (ok) {
      nativeBridge.haptic('success')
      setTranscriptCopied(true)
      window.setTimeout(() => setTranscriptCopied(false), 1600)
    }
  }

  const handleQuoteMessage = (text: string) => {
    const quoted = text
      .split('\n')
      .slice(0, 6)
      .map((l) => `> ${l}`)
      .join('\n')
    setInput((prev) => (prev.trim() ? `${prev}\n\n${quoted}\n\n` : `${quoted}\n\n`))
    composerRef.current?.focus()
  }

  const handleEditResend = (text: string, itemId: string) => {
    setInput(text)
    composerRef.current?.focus()
    if (canRewind) {
      void handleOpenRewind(itemId)
    }
  }

  const handleRegenerateForIndex = (assistantIndex: number) => {
    for (let i = assistantIndex - 1; i >= 0; i--) {
      const candidate = visibleTimelineItems[i]
      if (candidate?.kind === 'message' && candidate.role === 'user' && candidate.text.trim()) {
        void handleSend(candidate.text)
        return
      }
    }
  }

  // `filePath` is workspace-relative (the host's files.read is confined to the worktree); `line`
  // rides along in tab metadata for editors that can jump to it.
  const handleOpenChangedFile = (filePath: string, line?: number) => {
    nativeBridge.haptic('light')
    const selector =
      connStatus === 'connected'
        ? resolveWorktreeSelector({ worktreeId: tab.worktreeId, cwd: tab.cwd })
        : null
    if (!selector) {
      openChangedFileTab(filePath, line)
      return
    }
    // A file the agent deleted or moved would only open an error tab: ask the host first
    // (`files.pathsExist`). Only a definite "missing" blocks; a slow, refused or failed check opens as before.
    void (async () => {
      const exists = await Promise.race([
        filesApi.pathsExist(selector, [filePath]).then((r) => r[0] ?? null, () => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500))
      ])
      if (exists === false) {
        setError(`${filePath} no longer exists in this workspace.`)
        return
      }
      openChangedFileTab(filePath, line)
    })()
  }

  const openChangedFileTab = (filePath: string, line?: number) => {
    const id = openTab({
      kind: 'editor',
      title: filePath.split('/').pop() || filePath,
      filePath,
      worktreeId: tab.worktreeId,
      cwd: tab.cwd,
      ...(line ? { metadata: lineRequestMetadata(undefined, line) } : {})
    })
    // An already-open tab is only focused by openTab: hand it the new line request too.
    if (line) {
      const store = useWorkbenchStore.getState()
      for (const [paneId, tabs] of Object.entries(store.panes)) {
        const existing = tabs.find((t) => t.id === id)
        if (existing) {
          store.updateTab(paneId, id, { metadata: lineRequestMetadata(existing.metadata, line) })
          break
        }
      }
    }
  }

  const handleComposerPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? [])
    const imgFiles: File[] = []
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile()
        if (f) imgFiles.push(f)
      }
    }
    if (imgFiles.length > 0) {
      e.preventDefault()
      const dt = new DataTransfer()
      for (const f of imgFiles) dt.items.add(f)
      void handleUploadFiles(dt.files)
    }
  }

  /** `true` handled, `'failed'` handled but the command failed (keep the draft), `false` not a command. */
  const runSlashAction = async (rawLine: string): Promise<boolean | 'failed'> => {
    const sid = sessionIdRef.current
    const trimmed = rawLine.trim()
    if (!trimmed.startsWith('/')) return false
    const [cmdRaw, ...rest] = trimmed.slice(1).split(/\s+/)
    const cmd = (cmdRaw ?? '').toLowerCase()
    const argText = rest.join(' ').trim()

    if (cmd === 'mcp') {
      setMcpModalOpen(true)
      return true
    }
    if (cmd === 'usage') {
      setUsageModalOpen(true)
      return true
    }
    if (cmd === 'goal') {
      setGoalModalOpen(true)
      return true
    }
    if (cmd === 'resume') {
      setVaultModalOpen(true)
      return true
    }
    if ((cmd === 'clear' || cmd === 'compact') && sid) {
      setError(null)
      try {
        const res = await agentApi.conversationCommand({
          sessionId: sid,
          command: cmd,
          ...(cmd === 'compact' && argText ? { instructions: argText } : {}),
          ...(cmd === 'compact' &&
          streaming &&
          orcaRpc.hasServerCapability('agent-session.queued-commands.v1')
            ? { delivery: 'queue-if-active' }
            : {}),
          expectedRuntimeFence: fenceRef.current
        })
        if (sessionIdRef.current !== sid) return true
        fenceRef.current = res.fence
        const replacement = (res.value as { replacementSessionId?: string })?.replacementSessionId
        if (cmd === 'clear' && replacement) {
          switchSession(replacement)
          updateTab(paneId, tab.id, { sessionId: replacement })
        }
      } catch (err) {
        if (sessionIdRef.current !== sid) return true
        setError(err instanceof Error ? err.message : `/${cmd} failed`)
        return 'failed'
      }
      return true
    }
    return false
  }

  const buildDraftOptions = (): Record<string, string> => {
    const opts: Record<string, string> = {}
    if (model) opts.model = model
    if (effort) opts.effort = effort
    if (interactionMode !== 'default') opts.interactionMode = interactionMode
    if (permissionMode && permissionMode !== 'own') opts.permissionMode = permissionMode
    if (fastMode) opts.fastMode = 'true'
    return opts
  }

  const handleSend = async (
    overrideText?: string,
    options?: {
      steer?: boolean
      restoreInput?: boolean
      onRefused?: (stale?: boolean) => void
      composerAttachments?: boolean
    }
  ) => {
    const text = (overrideText ?? input).trim()
    // Canned prompts (Regenerate, starter cards, auto-submit) never spend the chips attached for
    // the next message; the composer's own text and the reply path do.
    const takeAttachments = options?.composerAttachments ?? overrideText === undefined
    const images = takeAttachments ? attachedImages : []
    if (connStatus !== 'connected') {
      setError('Remote host disconnected. Reconnect before sending; your draft is preserved.')
      return
    }
    if (!text && images.length === 0) return

    setSlashOpen(false)
    setMentionOpen(false)

    // Handle built-in slash commands before sending as chat message. The line clears at once so a
    // second Enter cannot run the command twice; a failed command gives the line back (the error
    // banner explains) unless the user typed something new meanwhile.
    if (!overrideText && text.startsWith('/') && attachedImages.length === 0) {
      if (slashRunningRef.current) return
      slashRunningRef.current = true
      setInput('')
      let handled: boolean | 'failed'
      try {
        handled = await runSlashAction(text)
      } catch {
        handled = 'failed'
      } finally {
        slashRunningRef.current = false
      }
      if (handled === 'failed') {
        setInput((cur) => (cur.trim() ? cur : text))
        return
      }
      if (handled) return
    }

    setPromptSuggestion(null)
    setError(null)
    if (!overrideText) setInput('')
    const sendSkills = takeAttachments ? [...attachedSkills] : []
    const sendImages = [...images]
    if (takeAttachments) {
      setAttachedSkills([])
      setAttachedImages([])
    }
    nativeBridge.haptic('light')
    await dispatchSend({
      text,
      skills: sendSkills,
      images: sendImages,
      restoreInput: options?.restoreInput ?? !overrideText,
      steer: options?.steer === true,
      onRefused: options?.onRefused
    })
  }

  /**
   * A send ended with an unknown outcome after its retries. After connected time, ask the host
   * whether it recorded the send (when it can answer); recorded sends wait for the stream, the rest
   * turn into a failed bubble. Without the capability the bubble can only say it is unconfirmed.
   * `sid` is null for a chat's first message, which the host cannot be asked about yet.
   */
  const holdLostAck = (clientMessageId: string, sid: string | null) => {
    const canAsk = sid !== null && orcaRpc.hasServerCapability(SEND_RECORDED_CAPABILITY)
    const settle = (kind: SendFailureKind) =>
      setOptimisticSends((prev) => markSendFailed(prev, clientMessageId, kind))
    holdLostAckFlow({
      deadlines: lostAckRef.current,
      clientMessageId,
      canAsk,
      isCurrent: () => sessionIdRef.current === sid,
      isPending: () =>
        optimisticSendsRef.current.some(
          (s) => s.clientMessageId === clientMessageId && s.status === 'pending'
        ),
      isConnected: () => useConnectionStore.getState().status === 'connected',
      // canAsk implies sid !== null.
      ask: () => agentApi.sendRecorded(sid as string, clientMessageId),
      isTransportError: isUnknownSendOutcome,
      settle
    })
  }

  /** One user send: one operation id, optimistic bubble keyed by it, bounded unknown-outcome retry. */
  const dispatchSend = async (args: DispatchSendArgs): Promise<boolean> => {
    // A message sent while the chat's first send is still creating the session waits for it, then
    // goes to that session queued behind the first turn: never a second create (a hidden session).
    const pendingCreate = creatingRef.current
    if (!sessionIdRef.current && pendingCreate) {
      const tabSession = sessionIdRef.current
      await pendingCreate.catch(() => undefined)
      if (sessionIdRef.current && sessionIdRef.current !== tabSession) {
        return dispatchSendNow({ ...args, afterCreate: true })
      }
    }
    return dispatchSendNow(args)
  }

  type DispatchSendArgs = Parameters<typeof dispatchSendNow>[0]

  const dispatchSendNow = async ({
    text,
    skills: sendSkills,
    images: sendImages,
    restoreInput,
    steer,
    usageLimitContinuationOfTurnItemId,
    onRefused,
    afterCreate
  }: {
    /** Sent right after the chat's first send created the session: queue behind its turn. */
    afterCreate?: boolean
    /**
     * Called when the host refuses the send (see `applyRefusedSend`). It gets `true` when the pane
     * already moved to another session: it must then not write into the composer, which belongs to
     * that other session (the typed words and images wait in `staleRefusal` for their own session).
     */
    onRefused?: (stale?: boolean) => void
    /** Send into the running turn instead of queueing behind it. */
    steer?: boolean
    text: string
    skills: AgentSendSkillRef[]
    images: Array<{ path: string; name: string }>
    restoreInput: boolean
    /** A usage-limit Continue: the stopped turn this send continues. */
    usageLimitContinuationOfTurnItemId?: string
  }): Promise<boolean> => {
    // False only when the host refused the send; an unknown outcome may still land, so it is not a failure.
    const blocks: AgentSendBlock[] = []
    if (text) blocks.push({ type: 'text', text })
    for (const img of sendImages) {
      blocks.push({ type: 'image-ref', path: img.path, alt: img.name })
    }

    const sid = sessionIdRef.current
    const clientMessageId = generateAgentOperationId()
    // Late results of a previous session (or a chat that moved on) must not touch state.
    let liveSid = sid
    const isCurrent = () => sessionIdRef.current === liveSid
    // `streaming` is this render's value; right after a create the first turn is running even
    // though no frame said so yet, so such a send queues (the host delivers it at once when idle).
    const shouldQueue = Boolean(sid && (streaming || afterCreate)) && !steer
    if (!shouldQueue) {
      const send = createOptimisticSend({
        clientMessageId,
        sessionId: sid,
        text,
        images: sendImages,
        skills: sendSkills
      })
      setOptimisticSends((prev) => [...prev, send])
      setServerWorking(true)
      stickToBottomRef.current = true
      scrollToBottom(true)
    }
    const dropBubble = () =>
      setOptimisticSends((prev) => prev.filter((s) => s.clientMessageId !== clientMessageId))

    try {
      const options = buildDraftOptions()
      // Strict older hosts refuse the whole send over `skills`; the desktop drops it the same way.
      const skillsArg =
        sendSkills.length > 0 && orcaRpc.hasServerCapability(SEND_SKILLS_CAPABILITY)
          ? sendSkills
          : undefined
      const canRetry = () => isCurrent() && useConnectionStore.getState().status === 'connected'
      if (!sid) {
        if (!worktreeTarget) {
          throw new Error('Select a project or worktree in the sidebar before starting a chat.')
        }
        // A retry must reuse both ids or the host sees a different create.
        const newSessionId = draftSessionId()
        const creation = retryWhileUnknown({
          attempt: () =>
            agentApi.create({
              worktree: worktreeTarget,
              agent: agentId,
              blocks,
              skills: skillsArg,
              options,
              clientOperationId: clientMessageId,
              sessionId: newSessionId
            }),
          isUnknown: isUnknownSendOutcome,
          canRetry,
          attempts: SEND_UNKNOWN_ATTEMPTS,
          baseDelayMs: SEND_RETRY_BASE_MS
        })
        // Later sends wait until the session is adopted below (or the create failed).
        let releaseCreating: () => void = () => undefined
        const creatingGate = new Promise<void>((resolve) => {
          releaseCreating = resolve
        })
        creatingRef.current = creatingGate
        let created: Awaited<typeof creation>
        try {
          created = await creation
        } catch (err) {
          if (creatingRef.current === creatingGate) creatingRef.current = null
          releaseCreating()
          throw err
        }
        if (!isCurrent()) {
          if (creatingRef.current === creatingGate) creatingRef.current = null
          releaseCreating()
          return true
        }
        fenceRef.current = created.fence ?? 1
        if (created.page) {
          applyPageState(created.page, 'replace')
        }
        liveSid = created.id
        adoptCreatedSession(created.id)
        if (creatingRef.current === creatingGate) creatingRef.current = null
        releaseCreating()
        updateTab(paneId, tab.id, {
          sessionId: created.id,
          agentId,
          title: created.title || `${formatAgentName(agentId)} · chat`
        })
      } else {
        const res = await retryWhileUnknown({
          attempt: (n) =>
            agentApi.send({
              sessionId: sid,
              blocks,
              skills: skillsArg,
              ...(shouldQueue ? { delivery: 'queue-if-active' as const } : {}),
              expectedRuntimeFence: fenceRef.current,
              clientOperationId: clientMessageId,
              ...(usageLimitContinuationOfTurnItemId ? { usageLimitContinuationOfTurnItemId } : {}),
              ...(n > 0 ? { retryUnknown: true as const } : {})
            }),
          isUnknown: isUnknownSendOutcome,
          canRetry,
          attempts: SEND_UNKNOWN_ATTEMPTS,
          baseDelayMs: SEND_RETRY_BASE_MS
        })
        if (!isCurrent()) return true
        fenceRef.current = res.fence
        noteCursor(res.cursor)
        const reply = readSendReply(res.value)
        setOptimisticSends((prev) =>
          applySendReply(prev, clientMessageId, reply, res.cursor)
        )
        if (reply.queued) setServerWorking(null)
      }
      return true
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to send message'
      if (!isCurrent()) {
        // The pane shows another session now. A refusal gives the words and images back to the
        // session they were typed in, for when the user returns; nothing is written here.
        if (!isUnknownSendOutcome(err)) {
          stashStaleRestore(draftKey(sid, tab.id), {
            text: onRefused || !restoreInput ? undefined : text,
            skills: sendSkills,
            images: sendImages
          })
          onRefused?.(true)
        }
        return !!isUnknownSendOutcome(err)
      }
      if (isUnknownSendOutcome(err)) {
        // Delivery could not be confirmed: the message may still land, so keep the bubble (the
        // stream settles or rejects it) and never restore the text, which could double-send.
        // The bubble does not stay pending forever: the lost-ack hold resolves it.
        if (!shouldQueue) holdLostAck(clientMessageId, sid)
        setError(`Could not confirm delivery (${message}). The message may still arrive.`)
        return true
      }
      if (!shouldQueue) {
        dropBubble()
        setServerWorking(null)
      }
      applyRefusedSend({
        restoreInput,
        onRefused,
        // Never drop the refused words: anything typed meanwhile stays, after them.
        restoreText: () => setInput((cur) => mergeRefusedText(cur, text)),
        restoreAttachments: () => {
          setAttachedSkills((cur) => (cur.length > 0 ? cur : sendSkills))
          // Images the user attached meanwhile stay; the refused ones join them within the cap.
          setAttachedImages((cur) => mergeRestoredImages(cur, sendImages).images)
        }
      })
      const dropped = mergeRestoredImages(attachedImagesRef.current, sendImages).dropped
      setError(
        dropped > 0
          ? `${message} ${dropped} image${dropped === 1 ? '' : 's'} could not be restored (limit ${MESSAGE_IMAGE_MAX_COUNT}).`
          : message
      )
      return false
    }
  }

  /** Resend a failed bubble as a brand-new send (a new operation id). */
  const handleResendOptimistic = (clientMessageId: string) => {
    const failed = optimisticSends.find(
      (s) => s.clientMessageId === clientMessageId && s.status === 'failed'
    )
    if (!failed) return
    setOptimisticSends((prev) => prev.filter((s) => s.clientMessageId !== clientMessageId))
    setError(null)
    void dispatchSend({
      text: failed.message.text,
      skills: failed.message.skills ?? [],
      images: (failed.message.images ?? []).flatMap((i) =>
        i.path ? [{ path: i.path, name: i.alt ?? '' }] : []
      ),
      restoreInput: true
    })
  }

  /** Pull a failed bubble back into the composer to edit and send again. */
  const handleEditOptimistic = (clientMessageId: string) => {
    const failed = optimisticSends.find(
      (s) => s.clientMessageId === clientMessageId && s.status === 'failed'
    )
    if (!failed) return
    setOptimisticSends((prev) => prev.filter((s) => s.clientMessageId !== clientMessageId))
    // A draft in progress is kept: the failed words go first, the draft after them; chips merge.
    setInput((cur) => mergeRefusedText(cur, failed.message.text))
    const skills = failed.message.skills ?? []
    setAttachedSkills((cur) => [...cur, ...skills.filter((s) => !cur.some((c) => c.name === s.name))])
    setAttachedImages((cur) =>
      mergeRestoredImages(
        cur,
        (failed.message.images ?? []).flatMap((i) =>
          i.path ? [{ path: i.path, name: i.alt ?? '' }] : []
        )
      ).images
    )
    composerRef.current?.focus()
  }

  const handleCancel = async () => {
    const sid = sessionIdRef.current
    if (!sid) return
    if (stopping) return
    nativeBridge.haptic('medium')
    setStopPressed(true)
    try {
      const res = await agentApi.cancel(sid, fenceRef.current)
      if (sessionIdRef.current !== sid) return
      fenceRef.current = res.fence
      // Working ends when the turn does (stream frame or host `stopping` clearing), not here.
    } catch (err) {
      // The turn may still be running: leave the working state to the stream and say so.
      if (sessionIdRef.current !== sid) return
      setStopPressed(false)
      setError(err instanceof Error ? err.message : 'Failed to stop turn')
    }
  }

  /**
   * Runs a fenced mutation for `sid`: stores the reply's fence, and on failure shows the error
   * banner (unless the session changed) and rethrows so callers can unlock their UI.
   */
  const runMutation = async <T extends { fence?: number }>(
    sid: string,
    call: () => Promise<T>,
    fallbackMessage: string
  ): Promise<T> => {
    try {
      const res = await call()
      if (sessionIdRef.current === sid && typeof res.fence === 'number') {
        fenceRef.current = res.fence
      }
      return res
    } catch (err) {
      if (sessionIdRef.current === sid) {
        setError(err instanceof Error ? err.message : fallbackMessage)
      }
      throw err
    }
  }

  const handleApprovalRespond = async (
    itemId: string,
    revision: number,
    optionId: string,
    feedback?: string
  ) => {
    const sid = sessionIdRef.current
    if (!sid) return
    setBusyAction(true)
    setError(null)
    try {
      await runMutation(
        sid,
        () =>
          agentApi.respondToApproval({
            sessionId: sid,
            itemId,
            expectedRevision: revision,
            optionId,
            feedback,
            expectedRuntimeFence: fenceRef.current
          }),
        'Failed to respond to approval'
      )
    } finally {
      setBusyAction(false)
    }
  }

  /**
   * Cancel a single pending approval prompt (card "Cancel"). Rejects after setting the error
   * banner so the card can unlock.
   */
  const handleCancelPrompt = async (sid: string, itemId: string, revision: number) => {
    await runMutation(
      sid,
      () =>
        agentApi.cancel(sid, fenceRef.current, {
          prompt: { itemId, expectedRevision: revision }
        }),
      'Failed to cancel the prompt'
    )
  }

  /** Skip all async questions on a question card. Rejects after setting the error banner. */
  const handleSkipAsyncQuestions = async (sid: string, itemId: string) => {
    try {
      await agentApi.skipAsyncQuestions(sid, itemId)
    } catch (err) {
      if (sessionIdRef.current === sid) {
        setError(err instanceof Error ? err.message : 'Failed to skip questions')
      }
      throw err
    }
  }

  const handleQuestionRespond = async (
    itemId: string,
    revision: number,
    payload: { optionId?: string; answers?: AgentSessionQuestionAnswer[] }
  ) => {
    const sid = sessionIdRef.current
    if (!sid) return
    setBusyAction(true)
    setError(null)
    try {
      await runMutation(
        sid,
        () =>
          agentApi.respondToQuestion({
            sessionId: sid,
            itemId,
            expectedRevision: revision,
            ...payload,
            expectedRuntimeFence: fenceRef.current
          }),
        'Failed to answer question'
      )
    } finally {
      setBusyAction(false)
    }
  }

  const handleLoadFullOutput = useCallback(
    async (itemId: string): Promise<string | null> => {
      if (!sessionId) return null
      try {
        const res = await agentApi.item(sessionId, itemId)
        if (sessionIdRef.current !== sessionId) return null
        return extractFullTextFromItem(res?.item ?? null)
      } catch {
        return null
      }
    },
    [sessionId]
  )

  const handleOpenRewind = async (itemId: string) => {
    const sid = sessionIdRef.current
    if (!sid) return
    try {
      const check = await agentApi.rewindCheckpoint(sid, itemId)
      if (sessionIdRef.current !== sid) return
      setRewindTarget({
        itemId,
        canRestoreFiles: Boolean(check?.canRestoreFiles),
        reason: check?.reason
      })
    } catch {
      if (sessionIdRef.current !== sid) return
      setRewindTarget({ itemId, canRestoreFiles: false })
    }
  }

  const handleConfirmRewind = async (restoreFiles: boolean) => {
    const sid = sessionIdRef.current
    if (!sid || !rewindTarget) return
    setBusyAction(true)
    setError(null)
    try {
      const res = await agentApi.rewind({
        sessionId: sid,
        itemId: rewindTarget.itemId,
        expectedEpoch: epochRef.current || '0',
        restoreFiles,
        expectedRuntimeFence: fenceRef.current
      })
      if (sessionIdRef.current !== sid) return
      fenceRef.current = res.fence
      setRewindTarget(null)
      nativeBridge.haptic('success')
    } catch (err) {
      if (sessionIdRef.current !== sid) return
      setError(err instanceof Error ? err.message : 'Rewind failed')
    } finally {
      setBusyAction(false)
    }
  }

  const handleForkFromItem = async (throughItemId: string) => {
    if (!sessionId || !worktreeTarget) return
    setBusyAction(true)
    setError(null)
    try {
      const forked = await agentApi.create({
        worktree: worktreeTarget,
        agent: agentId,
        forkFrom: { sessionId, throughItemId }
      })
      // The fork opens in its own tab; only the banner state below depends on the session.
      nativeBridge.haptic('success')
      openTab(
        {
          kind: 'agent-session',
          sessionId: forked.id,
          agentId,
          title: `${tab.title} (fork)`,
          worktreeId: tab.worktreeId,
          cwd: tab.cwd
        },
        paneId
      )
    } catch (err) {
      if (sessionIdRef.current !== sessionId) return
      setError(err instanceof Error ? err.message : 'Failed to fork conversation')
    } finally {
      setBusyAction(false)
    }
  }

  const handleContinueInTerminal = async () => {
    nativeBridge.haptic('light')
    if (sessionId && tab.worktreeId) {
      try {
        const prep = await agentApi.prepareSessionResume({
          sourceChat: { sessionId, workspaceId: tab.worktreeId },
          fork: true
        })
        // The host replies with the saved copy under `cliForkSource` (or `forkedSession`); the
        // provider session id is never top-level.
        const src = asRecordLoose(prep?.cliForkSource)
        const copy = asRecordLoose(prep?.forkedSession)
        const providerId =
          (typeof src?.sessionId === 'string' && src.sessionId) ||
          (typeof copy?.sessionId === 'string' && copy.sessionId) ||
          ''
        const filePath =
          (typeof src?.filePath === 'string' && src.filePath) ||
          (typeof copy?.filePath === 'string' && copy.filePath) ||
          ''
        const launchAgent = (typeof src?.agent === 'string' ? src.agent : agentId) as typeof agentId
        if (providerId) {
          openTab(
            {
              kind: 'terminal',
              title: `${formatAgentName(launchAgent)} · CLI`,
              agentId: launchAgent,
              worktreeId: tab.worktreeId,
              cwd: (typeof src?.cwd === 'string' && src.cwd) || tab.cwd,
              metadata: {
                resumeProviderSession: {
                  key: providerSessionKeyForAgent(launchAgent),
                  id: providerId,
                  ...(filePath && (launchAgent === 'pi' || launchAgent === 'prime-agent')
                    ? { transcriptPath: filePath }
                    : {})
                }
              }
            },
            paneId
          )
          return
        }
        setError('The host returned no saved conversation to continue.')
        return
      } catch (err) {
        // Never open an unrelated fresh TUI: the user asked for this conversation.
        setError(err instanceof Error ? err.message : 'Could not continue this chat in the Agent TUI')
        return
      }
    }
    openTab(
      {
        kind: 'terminal',
        title: `${formatAgentName(agentId)} · TUI`,
        agentId,
        worktreeId: tab.worktreeId,
        cwd: tab.cwd
      },
      paneId
    )
  }

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const sid = sessionId ?? draftSessionId()
    setUploadingImage(true)
    setError(null)
    try {
      for (const file of Array.from(files)) {
        const buf = new Uint8Array(await file.arrayBuffer())
        const uploaded = await agentApi.uploadAttachment(sid, {
          name: file.name,
          bytes: buf
        })
        // An attachment uploaded for a previous session must not join this one's composer.
        // A draft id (no session yet) stays valid until another session takes the tab.
        if (sessionIdRef.current && sessionIdRef.current !== sid) return
        setAttachedImages((prev) => [...prev, uploaded])
      }
      nativeBridge.haptic('success')
    } catch (err) {
      if (sessionIdRef.current && sessionIdRef.current !== sid) return
      setError(err instanceof Error ? err.message : 'Failed to upload attachment')
    } finally {
      setUploadingImage(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleInputChange = (val: string) => {
    setInput(val)
    if (val.startsWith('/') && !val.includes(' ')) {
      setSlashOpen(true)
      setMentionOpen(false)
      return
    }
    setSlashOpen(false)

    const atMatch = val.match(/(?:^|\s)@([^\s]*)$/)
    if (atMatch) {
      setMentionQuery(atMatch[1] ?? '')
      setMentionOpen(true)
    } else {
      setMentionOpen(false)
    }
  }

  const insertFileMention = (filePath: string) => {
    const replaced = input.replace(/(^|\s)@([^\s]*)$/, `$1@${filePath} `)
    setInput(replaced)
    setMentionOpen(false)
    composerRef.current?.focus()
  }

  const selectSlashCommand = (cmd: AgentSessionSlashCommand) => {
    if (cmd.kind === 'skill' && cmd.path) {
      setAttachedSkills((prev) =>
        prev.some((s) => s.path === cmd.path) ? prev : [...prev, { name: cmd.name, path: cmd.path! }]
      )
      setInput('')
    } else {
      setInput(`/${cmd.name} `)
    }
    setSlashOpen(false)
    composerRef.current?.focus()
  }

  const filteredSlashCommands = useMemo(() => {
    const q = input.startsWith('/') ? input.slice(1).toLowerCase() : ''
    return slashCommands.filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        (c.description?.toLowerCase().includes(q) ?? false)
    )
  }, [slashCommands, input])

  /** Start of the running turn; the working line counts up from it in its own component. */
  const activeTurnStartedAt = projection.activeTurn?.startedAt ?? null

  const contextPct = contextPercentage(activeContextUsage)

  const canRewind = Boolean(
    sessionId && sessionOpts?.rewind?.supported && orcaRpc.hasServerCapability(PHONE_REWIND_CAPABILITY),
  )
  const canFork = Boolean(sessionId && sessionOpts?.forkSupport !== 'unsupported')
  const structuredCapabilities = aiCatalog.providers.find((provider) => provider.id === agentId)?.structuredCapabilities
  const contextCapability = structuredCapabilities?.contextUsage
  const canCompact = Boolean(sessionId && (sessionOpts?.conversationCommands
    ? sessionOpts.conversationCommands.includes('compact')
    : structuredCapabilities?.compact === true))

  /* ----------------- Dock, modal and queued-message actions ----------------- */

  const handleStopBackgroundTask = (task: AgentSessionBackgroundTask) => {
    const sid = sessionIdRef.current
    // The roster row's `id`; a stop with no task id would stop every background task instead of this one.
    const taskId = backgroundTaskId(task)
    if (!sid || !taskId) return
    // A task can outlive its turn; the host only echoes turnId for this scope, so use the desktop's literal.
    const turnId = task.turnId || projection.activeTurn?.turnId || BACKGROUND_TASKS_TURN_ID
    void runMutation(
      sid,
      () =>
        agentApi.cancel(sid, fenceRef.current, {
          turnId,
          scope: 'background-tasks',
          taskId
        }),
      'Failed to stop the task'
    ).catch(() => {})
  }

  const handleStopAllBackgroundTasks = () => {
    const sid = sessionIdRef.current
    const turnId = projection.activeTurn?.turnId || BACKGROUND_TASKS_TURN_ID
    if (!sid) return
    void runMutation(
      sid,
      () => agentApi.cancel(sid, fenceRef.current, { turnId, scope: 'background-tasks' }),
      'Failed to stop background tasks'
    ).catch(() => {})
  }

  const handleQueuedSendNow = (messageId: string) => {
    const sid = sessionIdRef.current
    if (!sid) return
    void runMutation(
      sid,
      () => agentApi.queuedMessageSend(sid, messageId, fenceRef.current),
      'Send failed'
    ).catch(() => {})
  }

  const handleQueuedDelete = (messageId: string) => {
    const sid = sessionIdRef.current
    if (!sid) return
    void runMutation(
      sid,
      () => agentApi.queuedMessageDelete(sid, messageId, fenceRef.current),
      'Delete failed'
    ).catch(() => {})
  }

  const handleQueuedMove = (messageId: string, dir: 'up' | 'down') => {
    const sid = sessionIdRef.current
    if (!sid) return
    const idx = queuedMessages.findIndex((m) => m.messageId === messageId)
    if (idx < 0) return
    const targetIdx = dir === 'up' ? idx - 1 : idx + 1
    const target = queuedMessages[targetIdx]
    if (!target) return
    void runMutation(
      sid,
      () =>
        agentApi.queuedMessageMove({
          sessionId: sid,
          messageId,
          ...(dir === 'up'
            ? { beforeMessageId: target.messageId }
            : { afterMessageId: target.messageId }),
          expectedRuntimeFence: fenceRef.current
        }),
      'Move failed'
    ).catch(() => {})
  }

  const handleQueuedEditSave = async (msg: AgentSessionQueuedMessage, nextText: string) => {
    const sid = sessionIdRef.current
    if (!sid) throw new Error('No active session')
    if (!msg.body) throw new Error('This queued message cannot be edited')
    const fp = await agentSessionSendBodyFingerprint(sid, msg.body)
    // Throws on failure; the rail shows it inline and keeps edit mode open.
    await runMutation(
      sid,
      () =>
        agentApi.queuedMessageUpdate({
          sessionId: sid,
          messageId: msg.messageId,
          expectedBodyFingerprint: fp,
          text: nextText,
          expectedRuntimeFence: fenceRef.current
        }),
      'Failed to save the queued message'
    )
  }

  /** Acquires the host edit hold (renewed every 30 s of its 2-minute lease) when editing starts. */
  const handleQueuedEditStart = async (msg: AgentSessionQueuedMessage) => {
    const sid = sessionIdRef.current
    if (!sid || !msg.body) throw new Error('This queued message cannot be edited')
    handleQueuedEditEnd(msg.messageId)
    const fp = await agentSessionSendBodyFingerprint(sid, msg.body)
    const editId = `edit-${generateAgentOperationId()}`
    const hold = (action: 'acquire' | 'renew' | 'release') =>
      agentApi.queuedMessageEditHold({
        sessionId: sid,
        messageId: msg.messageId,
        editId,
        action,
        ...(action === 'acquire' ? { expectedBodyFingerprint: fp } : {})
      })
    const answer = await hold('acquire')
    const status = typeof answer?.status === 'string' ? answer.status : 'held'
    if (status !== 'held') {
      throw new Error(
        status === 'gone'
          ? 'This message was already sent or removed.'
          : 'This message changed and can no longer be edited.'
      )
    }
    let timer: number | null = null
    let ended = false
    let held = true
    const renew = () => {
      timer = window.setTimeout(() => {
        if (ended) return
        void hold(held ? 'renew' : 'acquire')
          .then((a) => {
            held = a?.status === 'held'
          })
          .catch(() => {})
          .finally(() => {
            if (!ended) renew()
          })
      }, EDIT_HOLD_RENEW_MS)
    }
    renew()
    editHoldsRef.current.set(msg.messageId, () => {
      ended = true
      if (timer !== null) window.clearTimeout(timer)
      void hold('release').catch(() => {})
    })
  }

  /** Releases the edit hold (cancel, save, unmount). Safe to call without a hold. */
  const handleQueuedEditEnd = (messageId: string) => {
    const release = editHoldsRef.current.get(messageId)
    if (!release) return
    editHoldsRef.current.delete(messageId)
    release()
  }
  useEffect(() => {
    const holds = editHoldsRef.current
    return () => {
      for (const release of holds.values()) release()
      holds.clear()
    }
  }, [])

  const handleResumeQueue = () => {
    const sid = sessionIdRef.current
    if (!sid) return
    void runMutation(
      sid,
      () => agentApi.queuedMessagesResume(sid, fenceRef.current),
      'Failed to resume the queue'
    ).catch(() => {})
  }

  const handleCompactFromModal = async (instructions?: string): Promise<boolean> => {
    const sid = sessionIdRef.current
    if (!sid || !canCompact || connStatus !== 'connected' || streaming || busyAction || projection.pendingApprovals.length || projection.pendingQuestions.length) return false
    setBusyAction(true)
    try {
      await runMutation(
        sid,
        () => agentApi.conversationCommand({
          sessionId: sid,
          command: 'compact',
          instructions,
          expectedRuntimeFence: fenceRef.current
        }),
        'Compact failed'
      )
      if (sessionIdRef.current === sid) void handleRefreshContext()
      return true
    } catch {
      return false
    } finally {
      if (sessionIdRef.current === sid) setBusyAction(false)
    }
  }

  const handleSaveThreadGoal = async (
    change: Parameters<typeof agentApi.threadGoal>[0]['change']
  ) => {
    const sid = sessionIdRef.current
    if (!sid) return
    const res = await agentApi.threadGoal({
      sessionId: sid,
      change,
      expectedRuntimeFence: fenceRef.current
    })
    if (sessionIdRef.current !== sid) return
    fenceRef.current = res.fence
    void refreshOptions(sid)
  }

  const handleOpenOwnedSession = (id: string, title: string, nextAgent: string) => {
    setAgentId(nextAgent)
    switchSession(id)
    updateTab(paneId, tab.id, { sessionId: id, agentId: nextAgent, title })
  }

  const handleImportCliSession = async (
    providerSessionId: string,
    nextAgent: string,
    title: string
  ) => {
    if (!worktreeTarget) return
    const support = await agentApi.createSupport({
      worktree: worktreeTarget,
      agent: nextAgent,
      resumeFrom: { providerSessionId }
    })
    if (!support.supported) {
      throw new Error(
        `Host cannot import ${nextAgent} session into chat (${support.reason || 'unsupported'}).`
      )
    }
    const created = await agentApi.create({
      worktree: worktreeTarget,
      agent: nextAgent,
      resumeFrom: { providerSessionId },
      userConversationName: title
    })
    // Reset the previous session first, then apply the imported session's page.
    setAgentId(nextAgent)
    switchSession(created.id)
    fenceRef.current = created.fence ?? 1
    if (created.page) applyPageState(created.page, 'replace')
    updateTab(paneId, tab.id, { sessionId: created.id, agentId: nextAgent, title })
  }

  /** Apply a new title to the tab and (when a session exists) the host; host errors are ignored. */
  const handleRenameChat = async (next: string) => {
    updateTab(paneId, tab.id, { title: next })
    if (sessionId) {
      await agentApi.rename(sessionId, next).catch(() => {})
    }
  }

  // Handlers the memoized transcript rows receive: permanent identities over the latest closures.
  const stableApprovalRespond = useStableCallback(handleApprovalRespond)
  const stableCancelPrompt = useStableCallback(handleCancelPrompt)
  const stableSkipAsyncQuestions = useStableCallback(handleSkipAsyncQuestions)
  const stableQuestionRespond = useStableCallback(handleQuestionRespond)
  const stableOpenRewind = useStableCallback(handleOpenRewind)
  const stableOpenChangedFile = useStableCallback(handleOpenChangedFile)
  const stableForkFromItem = useStableCallback(handleForkFromItem)
  const stableRegenerateForIndex = useStableCallback(handleRegenerateForIndex)
  const stableEditResend = useStableCallback(handleEditResend)
  const stableQuoteMessage = useStableCallback(handleQuoteMessage)
  const stableResendOptimistic = useStableCallback(handleResendOptimistic)
  const stableEditOptimistic = useStableCallback(handleEditOptimistic)

  // Continue / resume affordances (Orca-stop, usage limit, host restart).
  const readJournal = useCallback(() => journalMapRef.current.values(), [])
  const readSubmissions = useCallback(() => submissionsRef.current.values(), [])
  const sendContinue = useStableCallback(async (text: string, turnItemId: string) => {
    const accepted = await dispatchSend({
      text,
      skills: [],
      images: [],
      restoreInput: false,
      ...(hostTakesUsageContinuation() ? { usageLimitContinuationOfTurnItemId: turnItemId } : {})
    })
    requireAccepted(accepted, 'Continue')
  })
  const recovery = useSessionRecovery({
    sessionId,
    connected: connStatus === 'connected',
    journalVersion,
    readJournal,
    readSubmissions,
    working: streaming || serverWorking === true,
    sendPending: optimisticSends.some((s) => s.status === 'pending'),
    sendContinue,
    usageLimitContinue: sessionStatus.usageLimitContinue
  })

  const keepRunningOnClose = sessionStatus.keepRunningOnClose

  return {
    keepRunningOnClose,
    findNav,
    recovery,
    // identity & options
    agentId,
    sessionId,
    sessionOpts,
    model,
    effort,
    interactionMode,
    permissionMode,
    worktreeTarget,
    worktreeRoot,
    aiCatalog,
    availableModels,
    selectedModelObj,
    effortChoices,
    activeProviderMeta,
    canSwitchProviderLive,
    // journal & live state
    connected: connStatus === 'connected',
    handleRefreshContext,
    projection,
    /** The raw journal behind `projection`; `journalVersion` changes whenever `readJournal()` does (subagent views project their own rows from it). */
    journalVersion,
    readJournal,
    visibleTimelineItems,
    streaming,
    /** A Stop is pressed or the host is still ending one; the turn has not ended yet. */
    stopping,
    hasOlder,
    loadingOlder,
    loading,
    busyAction,
    error,
    setError,
    queuedMessages,
    queuePause,
    backgroundTasks,
    activeContextUsage,
    contextIsHistorical,
    contextCapability,
    contextPct,
    promptSuggestion,
    threadGoal,
    activityLabel,
    activeTurnStartedAt,
    canRewind,
    canFork,
    canCompact,
    // composer
    input,
    setInput,
    attachedSkills,
    setAttachedSkills,
    attachedImages,
    setAttachedImages,
    uploadingImage,
    filteredSlashCommands,
    /** Built-ins merged with the host's commands, unfiltered. */
    slashCommands,
    reconnecting,
    slashOpen,
    setSlashOpen,
    mentionOpen,
    setMentionOpen,
    refinerOpen,
    setRefinerOpen,
    mentionQuery,
    setMentionQuery,
    mentionFiles,
    // search
    searchOpen,
    setSearchOpen,
    searchQuery,
    setSearchQuery,
    searchIdx,
    setSearchIdx,
    searchMatches,
    activeSearchMatchId,
    // menus & modals
    sessionMenuOpen,
    setSessionMenuOpen,
    transcriptCopied,
    contextModalOpen,
    setContextModalOpen,
    mcpModalOpen,
    setMcpModalOpen,
    usageModalOpen,
    setUsageModalOpen,
    goalModalOpen,
    setGoalModalOpen,
    vaultModalOpen,
    setVaultModalOpen,
    renameModalOpen,
    setRenameModalOpen,
    renameDraft,
    setRenameDraft,
    rewindTarget,
    setRewindTarget,
    // refs
    scrollRef,
    composerRef,
    fileInputRef,
    slashMenuRef,
    mentionMenuRef,
    sessionMenuRef,
    fenceRef,
    stickToBottomRef,
    scrollToBottom,
    // actions
    handleLoadOlder,
    handleOptionChange,
    handleProviderChange,
    handleStartNewChat,
    handleCopyTranscript,
    handleQuoteMessage: stableQuoteMessage,
    handleEditResend: stableEditResend,
    handleRegenerateForIndex: stableRegenerateForIndex,
    handleOpenChangedFile: stableOpenChangedFile,
    handleComposerPaste,
    handleSend,
    /** `handleSend(text?, { steer?, restoreInput? })` takes options. */
    supportsSendOptions: true as const,
    handleResendOptimistic: stableResendOptimistic,
    handleEditOptimistic: stableEditOptimistic,
    handleQueuedEditStart,
    handleQueuedEditEnd,
    handleCancel,
    handleApprovalRespond: stableApprovalRespond,
    handleCancelPrompt: stableCancelPrompt,
    handleSkipAsyncQuestions: stableSkipAsyncQuestions,
    handleQuestionRespond: stableQuestionRespond,
    handleLoadFullOutput,
    handleOpenRewind: stableOpenRewind,
    handleConfirmRewind,
    handleForkFromItem: stableForkFromItem,
    handleContinueInTerminal,
    handleUploadFiles,
    draftSessionId,
    handleInputChange,
    insertFileMention,
    selectSlashCommand,
    handleStopBackgroundTask,
    handleStopAllBackgroundTasks,
    handleQueuedSendNow,
    handleQueuedDelete,
    handleQueuedMove,
    handleQueuedEditSave,
    handleResumeQueue,
    handleCompactFromModal,
    handleSaveThreadGoal,
    handleOpenOwnedSession,
    handleImportCliSession,
    handleRenameChat
  }
}

export type AgentChatSession = ReturnType<typeof useAgentChatSession>
