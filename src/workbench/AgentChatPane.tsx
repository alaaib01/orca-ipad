import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  AtSign,
  Bot,
  Check,
  Clock,
  Copy,
  Gauge,
  History,
  ImagePlus,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Send,
  Slash,
  Sparkles,
  Square,
  Target,
  Terminal,
  Wand2,
  X,
  Zap
} from 'lucide-react'
import {
  getChatPermissionChoicesForProvider,
  getEffortsForModel,
  getProviderMeta,
  providerSupportsInteractionMode,
  resolveWorktreeSelector,
  useAiCatalog,
  useConnectionStore,
  useUiStore,
  useWorkbenchStore,
  type PaneTab
} from '@/state'
import {
  agentApi,
  agentLaunchApi,
  filesApi,
  orcaRpc,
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
import { PromptRefinerPopover } from '@/components/PromptRefinerPopover'
import {
  AiEffortSlider,
  AiModeDropdown,
  AiProviderModelPicker
} from '@/components/AiRunConfigPicker'
import {
  AccountUsageModal,
  ApprovalCard,
  BackgroundTasksDock,
  ChangedFilesDock,
  ChatVaultModal,
  ContextUsageModal,
  DiffItemCard,
  formatAgentName,
  McpServersModal,
  mergeJournalItem,
  MessageBubbleItem,
  projectJournalItems,
  QuestionCard,
  QueuedMessagesRail,
  RewindConfirmModal,
  StatusDividerItem,
  ThreadGoalModal,
  TodoPlanChecklistDock,
  ToolCallItemCard,
  type ProjectedMessage
} from './agent-chat'
import { providerSessionKeyForAgent } from './agent-terminal'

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

const STARTER_PROMPTS = [
  'Summarize the current repository structure and recent changes.',
  'Review my unstaged git changes for bugs or regressions.',
  'Help me plan the implementation for a new feature step by step.'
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

export interface AgentChatPaneProps {
  paneId: string
  tab: PaneTab
}

export function AgentChatPane({ paneId, tab }: AgentChatPaneProps) {
  const connStatus = useConnectionStore((s) => s.status)
  const updateTab = useWorkbenchStore((s) => s.updateTab)
  const openTab = useWorkbenchStore((s) => s.openTab)
  const defaultAgent = useUiStore((s) => s.defaultAgent || 'claude')

  const worktreeTarget = resolveWorktreeSelector({
    worktreeId: tab.worktreeId,
    cwd: tab.cwd
  })

  // Provider catalog & session options (default-populated from host & device settings)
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
  const [dragOverComposer, setDragOverComposer] = useState(false)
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
  const [optimisticMessages, setOptimisticMessages] = useState<ProjectedMessage[]>([])
  const [serverWorking, setServerWorking] = useState<boolean | null>(null)
  const [hasOlder, setHasOlder] = useState(false)
  const [oldestCursor, setOldestCursor] = useState<AgentJournalCursor | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [queuedMessages, setQueuedMessages] = useState<AgentSessionQueuedMessage[]>([])
  const [queuePause, setQueuePause] = useState<AgentSessionQueuePause | null>(null)
  const [backgroundTasks, setBackgroundTasks] = useState<AgentSessionBackgroundTask[]>([])
  const [liveContextUsage, setLiveContextUsage] = useState<AgentSessionContextUsage | null>(null)
  const [promptSuggestion, setPromptSuggestion] = useState<{ id: string; text: string } | null>(
    null
  )
  const [threadGoal, setThreadGoal] = useState<AgentJournalThreadGoal | null>(null)
  const [activityLabel, setActivityLabel] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [busyAction, setBusyAction] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Composer state
  const [input, setInput] = useState<string>(() =>
    typeof tab.metadata?.initialPrompt === 'string' ? tab.metadata.initialPrompt : ''
  )
  const [attachedSkills, setAttachedSkills] = useState<AgentSendSkillRef[]>([])
  const [attachedImages, setAttachedImages] = useState<
    Array<{ path: string; name: string }>
  >([])
  const [uploadingImage, setUploadingImage] = useState(false)

  // Autocomplete popovers
  const [slashCommands, setSlashCommands] = useState<AgentSessionSlashCommand[]>(
    BUILTIN_SLASH_COMMANDS
  )
  const [slashOpen, setSlashOpen] = useState(false)
  const [mentionOpen, setMentionOpen] = useState(false)
  const [refinerOpen, setRefinerOpen] = useState(false)
  const chatMatchTerminal = useUiStore((s) => s.appearanceSettings.chatMatchTerminal)
  const [mentionQuery, setMentionQuery] = useState('')
  const [mentionFiles, setMentionFiles] = useState<string[]>([])

  // Transcript search & scroll
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchIdx, setSearchIdx] = useState(0)
  const [showJumpToLatest, setShowJumpToLatest] = useState(false)

  // Modals
  const [contextModalOpen, setContextModalOpen] = useState(false)
  const [mcpModalOpen, setMcpModalOpen] = useState(false)
  const [usageModalOpen, setUsageModalOpen] = useState(false)
  const [goalModalOpen, setGoalModalOpen] = useState(false)
  const [vaultModalOpen, setVaultModalOpen] = useState(false)
  const [renameModalOpen, setRenameModalOpen] = useState(false)
  const [renameDraft, setRenameDraft] = useState(tab.title)
  const [rewindTarget, setRewindTarget] = useState<{
    itemId: string
    canRestoreFiles: boolean
    reason?: string
  } | null>(null)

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
  const [elapsedTick, setElapsedTick] = useState(0)

  const scrollToBottom = useCallback((force = false) => {
    if (!force && !stickToBottomRef.current) return
    requestAnimationFrame(() => {
      const el = scrollRef.current
      if (el) {
        el.scrollTop = el.scrollHeight
      }
    })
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
      }
      if (Array.isArray(page.items)) {
        for (const item of page.items) {
          const key = String(item.itemId ?? (item as { id?: unknown }).id ?? '')
          if (!key) continue
          const prev = journalMapRef.current.get(key)
          journalMapRef.current.set(key, mergeJournalItem(prev, item, mode === 'merge'))
        }
      }
      if (Array.isArray(page.removedItemIds)) {
        for (const rid of page.removedItemIds) {
          journalMapRef.current.delete(rid)
        }
      }
      if (mode === 'replace' || mode === 'prepend') {
        setHasOlder(Boolean(page.hasOlder))
        setOldestCursor(page.window?.oldest ?? null)
      }
      if (mode === 'replace' || mode === 'merge') {
        if (page.queuedMessages !== undefined) {
          setQueuedMessages(Array.isArray(page.queuedMessages) ? page.queuedMessages : [])
        }
        if (page.queuePause !== undefined) {
          setQueuePause(page.queuePause ?? null)
        }
        if (page.backgroundTasks !== undefined) {
          setBackgroundTasks(
            Array.isArray(page.backgroundTasks?.tasks) ? page.backgroundTasks!.tasks! : []
          )
        }
        const latestTurnState = (page as Record<string, unknown>).latestTurn as
          | { turn?: { state?: string } }
          | null
          | undefined
        if (typeof page.working === 'boolean') {
          setServerWorking(page.working)
        } else if (latestTurnState?.turn?.state) {
          setServerWorking(latestTurnState.turn.state === 'running')
        }
        if (Array.isArray(page.items) && page.items.length > 0) {
          setOptimisticMessages([])
        }
      }
      setJournalVersion((v) => v + 1)
      if (mode === 'replace' || mode === 'merge') scrollToBottom()
    },
    [scrollToBottom]
  )

  const refreshOptions = useCallback(async (sid: string) => {
    try {
      const opts = await agentApi.options(sid)
      setSessionOpts(opts)
      if (opts.current?.model) setModel(opts.current.model)
      if (opts.current?.effort) setEffort(opts.current.effort)
      if (opts.current?.interactionMode) setInteractionMode(opts.current.interactionMode)
      if (opts.current?.permissionMode) setPermissionMode(opts.current.permissionMode)
      if (typeof opts.current?.fastMode === 'boolean') setFastMode(opts.current.fastMode)
      if (opts.contextUsage?.current) setLiveContextUsage(opts.contextUsage.current)
      if (opts.threadGoal !== undefined) {
        setThreadGoal(opts.threadGoal.current ?? null)
      } else if (opts.reportedThreadGoal !== undefined) {
        setThreadGoal(opts.reportedThreadGoal ?? null)
      }
    } catch {
      // Optional live options refresh
    }
  }, [])

  const refreshCommands = useCallback(async (sid: string) => {
    try {
      const res = await agentApi.commands(sid)
      const dynamic = Array.isArray(res?.commands) ? res.commands : []
      const merged = new Map<string, AgentSessionSlashCommand>()
      for (const b of BUILTIN_SLASH_COMMANDS) merged.set(b.name, b)
      for (const c of dynamic) {
        if (c?.name) merged.set(c.name.replace(/^\//, ''), c)
      }
      setSlashCommands(Array.from(merged.values()))
    } catch {
      // Keep built-in commands
    }
  }, [])

  // Project live timeline from journalMapRef
  const projection = useMemo(
    () =>
      projectJournalItems(journalMapRef.current.values(), {
        serverWorking,
        optimisticMessages
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [journalVersion, serverWorking, optimisticMessages]
  )

  const streaming = projection.streaming
  const activeContextUsage = liveContextUsage ?? projection.latestContextUsage

  // Tick elapsed timer once per second while a turn is running
  useEffect(() => {
    if (!streaming || !projection.activeTurn?.startedAt) return
    const t = setInterval(() => setElapsedTick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [streaming, projection.activeTurn?.startedAt])

  // Sync sessionId if tab.sessionId is updated externally (e.g. hostSessionSync)
  useEffect(() => {
    if (tab.sessionId && tab.sessionId !== sessionId) {
      journalMapRef.current.clear()
      setSessionId(tab.sessionId)
    }
  }, [tab.sessionId, sessionId])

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

  // Focus composer if tab opened with an initialPrompt handoff
  useEffect(() => {
    if (typeof tab.metadata?.initialPrompt === 'string' && tab.metadata.initialPrompt.trim()) {
      setInput(tab.metadata.initialPrompt)
      requestAnimationFrame(() => composerRef.current?.focus())
    }
  }, [tab.metadata?.initialPrompt])

  // Subscribe & hydrate journal when sessionId is active (single live source of truth)
  useEffect(() => {
    if (connStatus !== 'connected' || !sessionId) return
    let cancelled = false
    let receivedSnapshot = false
    const viewerId = `nexora-${sessionId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16)}-${Math.random().toString(36).slice(2, 10)}`

    setLoading(journalMapRef.current.size === 0)
    setError(null)

    void refreshOptionsRef.current(sessionId)
    void refreshCommandsRef.current(sessionId)

    const sub = agentApi.subscribe(
      sessionId,
      {
        onData: (evt) => {
          if (cancelled || !evt || typeof evt !== 'object') return
          const e = evt as Record<string, unknown>
          const type = String(e.type ?? '')

          if (typeof e.fence === 'number' && e.fence >= 1) {
            fenceRef.current = e.fence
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
            if (e.queuedMessages !== undefined) {
              setQueuedMessages(
                Array.isArray(e.queuedMessages)
                  ? (e.queuedMessages as AgentSessionQueuedMessage[])
                  : []
              )
            }
            if (e.queuePause !== undefined) {
              setQueuePause((e.queuePause as AgentSessionQueuePause | null) ?? null)
            }
            if (e.backgroundTasks !== undefined) {
              const bt = e.backgroundTasks as { tasks?: AgentSessionBackgroundTask[] } | null
              setBackgroundTasks(Array.isArray(bt?.tasks) ? bt!.tasks! : [])
            }
            if (e.commandsChanged) void refreshCommandsRef.current(sessionId)
            setLoading(false)
            return
          }

          if (type === 'batch') {
            receivedSnapshot = true
            const batch = (e.batch ?? {}) as {
              items?: AgentJournalRenderItem[]
              removedItemIds?: string[]
            }
            if (Array.isArray(batch.removedItemIds)) {
              for (const rid of batch.removedItemIds) {
                journalMapRef.current.delete(rid)
              }
            }
            let sawMessageItem = false
            if (Array.isArray(batch.items)) {
              for (const item of batch.items) {
                const key = String(item.itemId ?? (item as { id?: unknown }).id ?? '')
                if (!key) continue
                const prev = journalMapRef.current.get(key)
                const merged = mergeJournalItem(prev, item, false)
                journalMapRef.current.set(key, merged)
                const b = (merged as { body?: { kind?: unknown } }).body
                if (b?.kind === 'message') sawMessageItem = true
              }
            }
            const latestTurn = e.latestTurn as { turn?: { state?: string } } | null | undefined
            if (typeof e.working === 'boolean') {
              setServerWorking(e.working)
            } else if (latestTurn?.turn?.state) {
              setServerWorking(latestTurn.turn.state === 'running')
            }
            if (e.queuedMessages !== undefined) {
              setQueuedMessages(
                Array.isArray(e.queuedMessages)
                  ? (e.queuedMessages as AgentSessionQueuedMessage[])
                  : []
              )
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
              setLiveContextUsage((e.contextUsage as AgentSessionContextUsage | null) ?? null)
            }
            if (e.activity !== undefined) {
              const act = e.activity as Record<string, unknown> | null
              if (!act) setActivityLabel(null)
              else if (typeof act.label === 'string') setActivityLabel(act.label)
              else if (typeof act.kind === 'string') setActivityLabel(act.kind)
            }
            if (e.commandsChanged) void refreshCommandsRef.current(sessionId)

            if (sawMessageItem) {
              setOptimisticMessages([])
            }
            setLoading(false)
            setJournalVersion((v) => v + 1)
            scrollToBottomRef.current()
            return
          }

          if (type === 'end') {
            setServerWorking(false)
            setActivityLabel(null)
            setLoading(false)
          }
        },
        onError: (err) => {
          if (!cancelled) {
            setServerWorking(false)
            setLoading(false)
            setError(err.message)
          }
        }
      },
      {
        liveTextViewerId: viewerId,
        liveTextShown: true
      }
    )

    // Safe fallback hydration ONLY if the host doesn't emit an opening snapshot within 1.4s
    const fallbackTimer = window.setTimeout(() => {
      if (cancelled || receivedSnapshot) return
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
      window.clearTimeout(fallbackTimer)
      sub.unsubscribe()
      if (sub.id) {
        void agentApi.unsubscribe(sessionId, sub.id).catch(() => {})
      }
    }
  }, [connStatus, sessionId])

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

  // Available models & effort choices (honoring model ceiling: never auto-select high)
  const availableModels = useMemo(() => {
    const list = sessionOpts?.models && sessionOpts.models.length > 0 ? sessionOpts.models : catalogModels
    return list
  }, [sessionOpts?.models, catalogModels])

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
  const canSwitchProviderLive = Boolean(
    sessionId && orcaRpc.hasServerCapability('agent-session.switch-provider.v1')
  )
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

  const activeSearchMatchId =
    searchMatches.length > 0 ? searchMatches[searchIdx % searchMatches.length] : null

  useEffect(() => {
    if (!activeSearchMatchId) return
    const el = document.getElementById(`chat-item-${activeSearchMatchId}`)
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [activeSearchMatchId])

  /* ------------------------------- Actions -------------------------------- */

  const handleLoadOlder = async () => {
    if (!sessionId || !oldestCursor || loadingOlder) return
    setLoadingOlder(true)
    try {
      const res = await agentApi.history(sessionId, 'before', oldestCursor, 75)
      if (res?.page) applyPageState(res.page, 'prepend')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load earlier messages')
    } finally {
      setLoadingOlder(false)
    }
  }

  const handleOptionChange = async (key: string, value: string) => {
    if (key === 'model') setModel(value)
    if (key === 'effort') setEffort(value)
    if (key === 'interactionMode') setInteractionMode(value as 'default' | 'plan')
    if (key === 'permissionMode') setPermissionMode(value)
    if (key === 'fastMode') setFastMode(value === 'true')

    if (!sessionId) return
    try {
      const res = await agentApi.setOption(sessionId, key, value, fenceRef.current)
      fenceRef.current = res.fence
      void refreshOptions(sessionId)
    } catch (err) {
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
    if (!canSwitchProviderLive) return
    try {
      setError(null)
      const res = await agentApi.switchProvider({
        sessionId,
        agent: nextAgent,
        ...(permissionMode && permissionMode !== 'own' ? { permissionMode } : {}),
        expectedRuntimeFence: fenceRef.current
      })
      fenceRef.current = res.fence
      setAgentId(nextAgent)
      setModel('')
      updateTab(paneId, tab.id, { agentId: nextAgent })
      void refreshOptions(sessionId)
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to switch provider to ${nextAgent}`)
    }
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

  const handleOpenChangedFile = (filePath: string) => {
    nativeBridge.haptic('light')
    openTab({
      kind: 'editor',
      title: filePath.split('/').pop() || filePath,
      filePath,
      worktreeId: tab.worktreeId,
      cwd: tab.cwd
    })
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

  const runSlashAction = async (rawLine: string): Promise<boolean> => {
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
    if ((cmd === 'clear' || cmd === 'compact') && sessionId) {
      setError(null)
      try {
        const res = await agentApi.conversationCommand({
          sessionId,
          command: cmd,
          ...(cmd === 'compact' && argText ? { instructions: argText } : {}),
          ...(cmd === 'compact' &&
          streaming &&
          orcaRpc.hasServerCapability('agent-session.queued-commands.v1')
            ? { delivery: 'queue-if-active' }
            : {}),
          expectedRuntimeFence: fenceRef.current
        })
        fenceRef.current = res.fence
        const replacement = (res.value as { replacementSessionId?: string })?.replacementSessionId
        if (cmd === 'clear' && replacement) {
          journalMapRef.current.clear()
          setSessionId(replacement)
          updateTab(paneId, tab.id, { sessionId: replacement })
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : `/${cmd} failed`)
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

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim()
    if (!text && attachedImages.length === 0) return

    setSlashOpen(false)
    setMentionOpen(false)
    setPromptSuggestion(null)

    // Handle built-in slash commands before sending as chat message
    if (!overrideText && text.startsWith('/') && attachedImages.length === 0) {
      const handled = await runSlashAction(text)
      if (handled) {
        setInput('')
        return
      }
    }

    setError(null)
    if (!overrideText) setInput('')
    const sendSkills = [...attachedSkills]
    const sendImages = [...attachedImages]
    setAttachedSkills([])
    setAttachedImages([])
    nativeBridge.haptic('light')

    const blocks: AgentSendBlock[] = []
    if (text) blocks.push({ type: 'text', text })
    for (const img of sendImages) {
      blocks.push({ type: 'image-ref', path: img.path, alt: img.name })
    }

    const shouldQueue = Boolean(sessionId && streaming)
    if (!shouldQueue) {
      const optMsg: ProjectedMessage = {
        kind: 'message',
        itemId: `opt-${Date.now()}`,
        sequence: Number.MAX_SAFE_INTEGER - 1,
        observedAt: Date.now(),
        role: 'user',
        text,
        images: sendImages.map((i) => ({ path: i.path, alt: i.name })),
        skills: sendSkills.length > 0 ? sendSkills : undefined,
        optimistic: true
      }
      setOptimisticMessages((prev) => [...prev, optMsg])
      setServerWorking(true)
      stickToBottomRef.current = true
      scrollToBottom(true)
    }

    try {
      const options = buildDraftOptions()
      if (!sessionId) {
        if (!worktreeTarget) {
          throw new Error('Select a project or worktree in the sidebar before starting a chat.')
        }
        const created = await agentApi.create({
          worktree: worktreeTarget,
          agent: agentId,
          blocks,
          skills: sendSkills.length > 0 ? sendSkills : undefined,
          options
        })
        fenceRef.current = created.fence ?? 1
        if (created.page) {
          applyPageState(created.page, 'replace')
        }
        setSessionId(created.id)
        updateTab(paneId, tab.id, {
          sessionId: created.id,
          agentId,
          title: created.title || `${formatAgentName(agentId)} · chat`
        })
      } else {
        const res = await agentApi.send({
          sessionId,
          blocks,
          skills: sendSkills.length > 0 ? sendSkills : undefined,
          ...(shouldQueue ? { delivery: 'queue-if-active' as const } : {}),
          expectedRuntimeFence: fenceRef.current
        })
        fenceRef.current = res.fence
      }
    } catch (err) {
      if (!shouldQueue) {
        setOptimisticMessages([])
        setServerWorking(false)
      }
      if (!overrideText) setInput(text)
      setError(err instanceof Error ? err.message : 'Failed to send message')
    }
  }

  const handleCancel = async () => {
    if (!sessionId) return
    nativeBridge.haptic('medium')
    try {
      const res = await agentApi.cancel(sessionId, fenceRef.current)
      fenceRef.current = res.fence
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to stop turn')
    } finally {
      setServerWorking(false)
    }
  }

  const handleApprovalRespond = async (
    itemId: string,
    revision: number,
    optionId: string,
    feedback?: string
  ) => {
    if (!sessionId) return
    setBusyAction(true)
    setError(null)
    try {
      const res = await agentApi.respondToApproval({
        sessionId,
        itemId,
        expectedRevision: revision,
        optionId,
        feedback,
        expectedRuntimeFence: fenceRef.current
      })
      fenceRef.current = res.fence
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to respond to approval')
    } finally {
      setBusyAction(false)
    }
  }

  const handleQuestionRespond = async (
    itemId: string,
    revision: number,
    payload: { optionId?: string; answers?: AgentSessionQuestionAnswer[] }
  ) => {
    if (!sessionId) return
    setBusyAction(true)
    setError(null)
    try {
      const res = await agentApi.respondToQuestion({
        sessionId,
        itemId,
        expectedRevision: revision,
        ...payload,
        expectedRuntimeFence: fenceRef.current
      })
      fenceRef.current = res.fence
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to answer question')
    } finally {
      setBusyAction(false)
    }
  }

  const handleLoadFullOutput = useCallback(
    async (itemId: string): Promise<string | null> => {
      if (!sessionId) return null
      try {
        const res = await agentApi.item(sessionId, itemId)
        return extractFullTextFromItem(res?.item ?? null)
      } catch {
        return null
      }
    },
    [sessionId]
  )

  const handleOpenRewind = async (itemId: string) => {
    if (!sessionId) return
    try {
      const check = await agentApi.rewindCheckpoint(sessionId, itemId)
      setRewindTarget({
        itemId,
        canRestoreFiles: Boolean(check?.canRestoreFiles),
        reason: check?.reason
      })
    } catch {
      setRewindTarget({ itemId, canRestoreFiles: false })
    }
  }

  const handleConfirmRewind = async (restoreFiles: boolean) => {
    if (!sessionId || !rewindTarget) return
    setBusyAction(true)
    setError(null)
    try {
      const res = await agentApi.rewind({
        sessionId,
        itemId: rewindTarget.itemId,
        expectedEpoch: epochRef.current || '0',
        restoreFiles,
        expectedRuntimeFence: fenceRef.current
      })
      fenceRef.current = res.fence
      setRewindTarget(null)
      nativeBridge.haptic('success')
    } catch (err) {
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
        const providerId = typeof prep?.sessionId === 'string' ? prep.sessionId : ''
        if (providerId) {
          openTab(
            {
              kind: 'terminal',
              title: `${formatAgentName(agentId)} · CLI`,
              agentId,
              worktreeId: tab.worktreeId,
              cwd: tab.cwd,
              metadata: {
                resumeProviderSession: {
                  key: providerSessionKeyForAgent(agentId),
                  id: providerId,
                  ...(typeof prep.filePath === 'string' &&
                  (agentId === 'pi' || agentId === 'prime-agent')
                    ? { transcriptPath: prep.filePath }
                    : {})
                }
              }
            },
            paneId
          )
          return
        }
      } catch {
        // Fall through to launching fresh Agent Terminal in this worktree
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
    if (!sessionId) {
      setError('Send a first message or open a session before uploading image attachments.')
      return
    }
    setUploadingImage(true)
    setError(null)
    try {
      for (const file of Array.from(files)) {
        const buf = new Uint8Array(await file.arrayBuffer())
        const uploaded = await agentApi.uploadAttachment(sessionId, {
          name: file.name,
          bytes: buf
        })
        setAttachedImages((prev) => [...prev, uploaded])
      }
      nativeBridge.haptic('success')
    } catch (err) {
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

  const elapsedSeconds = useMemo(() => {
    void elapsedTick
    if (!streaming || !projection.activeTurn?.startedAt) return null
    return Math.max(0, Math.floor((Date.now() - projection.activeTurn.startedAt) / 1000))
  }, [streaming, projection.activeTurn?.startedAt, elapsedTick])

  const contextPct =
    typeof activeContextUsage?.percentage === 'number'
      ? Math.min(100, Math.round(activeContextUsage.percentage))
      : activeContextUsage?.usedTokens && activeContextUsage?.windowTokens
        ? Math.min(100, Math.round((activeContextUsage.usedTokens / activeContextUsage.windowTokens) * 100))
        : null

  const canRewind = Boolean(sessionId && sessionOpts?.rewind?.supported)
  const canFork = Boolean(sessionId && sessionOpts?.forkSupport !== 'unsupported')
  const canCompact = Boolean(
    sessionId &&
      (!sessionOpts?.conversationCommands ||
        sessionOpts.conversationCommands.includes('compact'))
  )

  return (
    <div className="flex flex-col h-full w-full min-h-0 bg-editor-surface overflow-hidden relative">
      {/* Top Controls Bar — Clean, Non-Cramped Agent Chat Header */}
      <div className="flex items-center justify-between gap-2 px-3 h-10 border-b border-border bg-sidebar/90 shrink-0 select-none">
        <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto orca-scroll">
          {/* Unified Connected Provider + Live Model Popover */}
          <AiProviderModelPicker
            variant="toolbar"
            providerId={agentId}
            providerLocked={Boolean(sessionId && !canSwitchProviderLive)}
            onProviderChange={(nextAgent) => void handleProviderChange(nextAgent)}
            model={model}
            onModelChange={(nextModel) => void handleOptionChange('model', nextModel)}
            allowHostDefaultModel={false}
            modelsOverride={availableModels.length > 0 ? availableModels : undefined}
            sessionId={sessionId ?? undefined}
            worktreeSelector={worktreeTarget}
            worktreeId={tab.worktreeId}
          />

          {/* Tactile Reasoning Effort Slider */}
          <AiEffortSlider
            variant="toolbar"
            value={effort}
            onChange={(nextEffort) => void handleOptionChange('effort', nextEffort)}
            choices={effortChoices}
          />

          {/* Unified Workflow & Permission Mode Dropdown */}
          <AiModeDropdown
            variant="toolbar"
            providerId={agentId}
            surface="chat"
            supportsAutoMode={selectedModelObj?.supportsAutoMode}
            supportsInteractionMode={
              sessionOpts?.current?.interactionMode !== undefined
                ? true
                : providerSupportsInteractionMode(agentId)
            }
            interactionMode={interactionMode}
            onInteractionModeChange={(next) => void handleOptionChange('interactionMode', next)}
            permissionMode={permissionMode}
            onPermissionModeChange={(next) => void handleOptionChange('permissionMode', next)}
          />

          {/* Fast Mode Toggle when supported */}
          {(selectedModelObj?.supportsFastMode || sessionOpts?.fastModeSupport?.supported) && (
            <button
              type="button"
              onClick={() => void handleOptionChange('fastMode', fastMode ? 'false' : 'true')}
              className={cn(
                'h-7 px-2 rounded-[8px] border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors shrink-0',
                fastMode
                  ? 'bg-warning/16 border-warning/45 text-warning'
                  : 'bg-card border-border text-muted-foreground hover:text-foreground'
              )}
              title="Toggle Fast Mode"
            >
              <Zap className="w-3 h-3" />
              <span>Fast</span>
            </button>
          )}
        </div>

        {/* Right Session Actions — Focused Primary Controls + Overflow Session Menu */}
        <div className="flex items-center gap-1 shrink-0 pl-1.5 border-l border-border/60">
          {contextPct !== null && (
            <button
              type="button"
              onClick={() => setContextModalOpen(true)}
              className={cn(
                'h-7 px-2 rounded-[8px] border text-[11px] font-mono inline-flex items-center gap-1 cursor-pointer',
                contextPct >= 85
                  ? 'border-destructive/40 bg-destructive/10 text-destructive'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
              )}
              title="Context window usage & /compact"
            >
              <Gauge className="w-3 h-3" />
              <span>{contextPct}%</span>
            </button>
          )}

          <IconButton label="New Agent Chat" size="xs" onClick={handleStartNewChat}>
            <Plus className="w-3.5 h-3.5" />
          </IconButton>

          <IconButton
            label="Search transcript"
            size="xs"
            active={searchOpen}
            onClick={() => setSearchOpen((o) => !o)}
          >
            <Search className="w-3.5 h-3.5" />
          </IconButton>

          <Button
            size="xs"
            variant="ghost"
            icon={<Terminal className="w-3 h-3" />}
            onClick={() => void handleContinueInTerminal()}
            title="Continue this conversation in Agent TUI Terminal"
          >
            CLI
          </Button>

          <div className="relative" ref={sessionMenuRef}>
            <IconButton
              label="Session tools"
              size="xs"
              active={sessionMenuOpen}
              onClick={() => {
                nativeBridge.haptic('light')
                setSessionMenuOpen((o) => !o)
              }}
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </IconButton>

            {sessionMenuOpen && (
              <div className="absolute right-0 top-8 w-56 rounded-[12px] orca-popover p-1.5 z-40 animate-orca-in space-y-0.5">
                {sessionId && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setSessionMenuOpen(false)
                        setGoalModalOpen(true)
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-[8px] text-xs text-foreground hover-surface cursor-pointer flex items-center gap-2"
                    >
                      <Target className="w-3.5 h-3.5 text-ai-action shrink-0" />
                      <span>Thread Goal</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSessionMenuOpen(false)
                        setMcpModalOpen(true)
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-[8px] text-xs text-foreground hover-surface cursor-pointer flex items-center gap-2"
                    >
                      <Plug className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      <span>MCP Servers</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSessionMenuOpen(false)
                        setUsageModalOpen(true)
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-[8px] text-xs text-foreground hover-surface cursor-pointer flex items-center gap-2"
                    >
                      <Gauge className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      <span>Account Usage</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSessionMenuOpen(false)
                        setRenameDraft(tab.title)
                        setRenameModalOpen(true)
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-[8px] text-xs text-foreground hover-surface cursor-pointer flex items-center gap-2"
                    >
                      <Pencil className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      <span>Rename Chat</span>
                    </button>
                    <div className="border-t border-border/70 my-1" />
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSessionMenuOpen(false)
                    setVaultModalOpen(true)
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[8px] text-xs text-foreground hover-surface cursor-pointer flex items-center gap-2"
                >
                  <History className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <span>Resume from AI Vault…</span>
                </button>
                {visibleTimelineItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSessionMenuOpen(false)
                      void handleCopyTranscript()
                    }}
                    className="w-full text-left px-2.5 py-2 rounded-[8px] text-xs text-foreground hover-surface cursor-pointer flex items-center gap-2"
                  >
                    {transcriptCopied ? (
                      <Check className="w-3.5 h-3.5 text-success shrink-0" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                    )}
                    <span>{transcriptCopied ? 'Copied Transcript' : 'Copy Transcript (Markdown)'}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Pinned Thread Goal Banner */}
      {threadGoal && (
        <div className="px-3.5 py-1.5 border-b border-border bg-ai-action/8 flex items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Target className="w-3.5 h-3.5 text-ai-action shrink-0" />
            <span className="font-medium text-foreground truncate">{threadGoal.objective}</span>
            {threadGoal.status === 'paused' && <Badge variant="warning">Paused</Badge>}
          </div>
          <Button size="xs" variant="ghost" onClick={() => setGoalModalOpen(true)}>
            Edit
          </Button>
        </div>
      )}

      {/* Inline Transcript Search Bar */}
      {searchOpen && (
        <div className="px-3 py-1.5 border-b border-border bg-card flex items-center gap-2 text-xs shrink-0">
          <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value)
              setSearchIdx(0)
            }}
            placeholder="Find in conversation..."
            className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
            autoFocus
          />
          {searchQuery.trim() && (
            <span className="font-mono text-[11px] text-muted-foreground shrink-0">
              {searchMatches.length > 0
                ? `${(searchIdx % searchMatches.length) + 1} / ${searchMatches.length}`
                : '0 matches'}
            </span>
          )}
          {searchMatches.length > 1 && (
            <>
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  setSearchIdx((i) => (i - 1 + searchMatches.length) % searchMatches.length)
                }
              >
                Prev
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setSearchIdx((i) => (i + 1) % searchMatches.length)}
              >
                Next
              </Button>
            </>
          )}
          <IconButton
            label="Close search"
            size="xs"
            onClick={() => {
              setSearchOpen(false)
              setSearchQuery('')
            }}
          >
            <X className="w-3.5 h-3.5" />
          </IconButton>
        </div>
      )}

      {error && (
        <div className="px-3 pt-2 shrink-0">
          <ErrorBanner message={error} onDismiss={() => setError(null)} />
        </div>
      )}

      {/* Message Timeline */}
      <div
        ref={scrollRef}
        onScroll={() => {
          const el = scrollRef.current
          if (!el) return
          const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
          const nearBottom = distFromBottom < 80
          stickToBottomRef.current = nearBottom
          setShowJumpToLatest(!nearBottom && projection.items.length > 0)
        }}
        className="flex-1 min-h-0 overflow-y-auto orca-scroll px-3 sm:px-5 py-4"
      >
        <div className={cn('orca-chat-stream mx-auto space-y-3.5', chatMatchTerminal && 'font-mono')}>
          {hasOlder && (
            <div className="flex justify-center">
              <Button
                size="xs"
                variant="secondary"
                loading={loadingOlder}
                onClick={() => void handleLoadOlder()}
              >
                Load earlier messages
              </Button>
            </div>
          )}

          {loading && visibleTimelineItems.length === 0 ? (
            <LoadingState label="Loading agent session..." />
          ) : visibleTimelineItems.length === 0 && !streaming ? (
            /* Default-populated New Chat Setup Experience */
            <div className="py-5 sm:py-8 space-y-5 max-w-2xl mx-auto">
              <div className="text-center space-y-1.5">
                <div
                  className="w-11 h-11 rounded-[14px] mx-auto border border-border bg-card flex items-center justify-center shadow-sm"
                  style={{ color: activeProviderMeta.color }}
                >
                  <Bot className="w-5 h-5" />
                </div>
                <h2 className="text-sm font-semibold tracking-tight text-foreground">
                  New {activeProviderMeta.label} Chat
                </h2>
                <p className="text-xs text-muted-foreground">
                  {worktreeTarget
                    ? `Pre-configured from your settings for ${tab.cwd ? tab.cwd.split('/').slice(-2).join('/') : worktreeTarget}`
                    : 'Select a project or worktree in the sidebar, then start chatting.'}
                </p>
              </div>

              {/* Pre-populated Provider / Model / Effort / Mode Setup Card */}
              <div className="rounded-[16px] orca-card p-4 space-y-4">
                {/* 1. Connected AI Providers */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      1. Connected AI Provider
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void aiCatalog.refreshProviders({
                          forceRefresh: true,
                          worktreeId: tab.worktreeId
                        })
                      }
                      className="inline-flex items-center gap-1 text-[10.5px] text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <RefreshCw
                        className={cn('w-3 h-3', aiCatalog.loadingProviders && 'animate-spin')}
                      />
                      <span>Refresh</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {aiCatalog.providers.map((p) => {
                      const active = p.id === agentId
                      return (
                        <button
                          key={p.id}
                          type="button"
                          disabled={p.disabled}
                          onClick={() => {
                            nativeBridge.haptic('light')
                            void handleProviderChange(p.id)
                          }}
                          className={cn(
                            'flex items-center gap-2 px-2.5 py-2 rounded-[10px] border text-left transition-all cursor-pointer',
                            active
                              ? 'border-ai-action bg-ai-action/12 ring-1 ring-ai-action/35 text-foreground'
                              : 'border-border bg-surface/50 hover:bg-surface text-foreground',
                            p.disabled && 'opacity-40 cursor-not-allowed'
                          )}
                        >
                          <span
                            className="w-6 h-6 rounded-[7px] border border-border/70 bg-card flex items-center justify-center shrink-0 relative"
                            style={{ color: p.color }}
                          >
                            <Bot className="w-3.5 h-3.5" />
                            {(p.connected || p.installed) && !p.disabled && (
                              <span
                                className={cn(
                                  'absolute -right-0.5 -bottom-0.5 w-2 h-2 rounded-full border border-card',
                                  p.connected ? 'bg-success' : 'bg-sky-500'
                                )}
                              />
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1">
                              <span className="text-xs font-medium truncate">{p.label}</span>
                              {p.plan && (
                                <span className="text-[9px] font-semibold uppercase px-1 rounded bg-card border border-border text-muted-foreground shrink-0">
                                  {p.plan}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-muted-foreground truncate">
                              {p.accountLabel ||
                                (p.connected
                                  ? 'Connected'
                                  : p.installed
                                    ? 'CLI Ready'
                                    : 'Available')}
                            </div>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* 2. Model & Mode */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      2. Model
                    </label>
                    <AiProviderModelPicker
                      variant="field"
                      providerId={agentId}
                      showProviderList={false}
                      showModelPicker={true}
                      model={model}
                      onModelChange={(m) => void handleOptionChange('model', m)}
                      allowHostDefaultModel={true}
                      modelsOverride={availableModels.length > 0 ? availableModels : undefined}
                      worktreeSelector={worktreeTarget}
                      worktreeId={tab.worktreeId}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      3. Workflow &amp; Approval Mode
                    </label>
                    <AiModeDropdown
                      variant="field"
                      providerId={agentId}
                      surface="chat"
                      supportsAutoMode={selectedModelObj?.supportsAutoMode}
                      interactionMode={interactionMode}
                      onInteractionModeChange={(next) =>
                        void handleOptionChange('interactionMode', next)
                      }
                      permissionMode={permissionMode}
                      onPermissionModeChange={(next) =>
                        void handleOptionChange('permissionMode', next)
                      }
                    />
                  </div>
                </div>

                {/* 4. Reasoning Effort Slider */}
                <div className="space-y-1">
                  <AiEffortSlider
                    variant="inline"
                    label="4. Reasoning Effort"
                    value={effort}
                    onChange={(nextEffort) => void handleOptionChange('effort', nextEffort)}
                    choices={effortChoices}
                  />
                </div>
              </div>

              {/* Starter Prompt Chips */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {STARTER_PROMPTS.map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => void handleSend(sp)}
                    className="text-left p-3 rounded-[12px] border border-border bg-card hover:bg-surface cursor-pointer transition-colors text-xs text-foreground/90 leading-snug"
                  >
                    {sp}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            visibleTimelineItems.map((item, idx) => {
              if (item.kind === 'status') {
                return <StatusDividerItem key={item.itemId} status={item} />
              }
              if (item.kind === 'tool-call') {
                return (
                  <ToolCallItemCard
                    key={item.itemId}
                    tool={item}
                    onLoadFullOutput={handleLoadFullOutput}
                  />
                )
              }
              if (item.kind === 'diff') {
                return (
                  <DiffItemCard
                    key={item.itemId}
                    diff={item}
                    onLoadFull={handleLoadFullOutput}
                  />
                )
              }
              if (item.kind === 'approval') {
                return (
                  <ApprovalCard
                    key={item.itemId}
                    approval={item}
                    busy={busyAction}
                    onRespond={(optionId, feedback) =>
                      void handleApprovalRespond(item.itemId, item.revision, optionId, feedback)
                    }
                    onCancel={
                      sessionId
                        ? () =>
                            void agentApi
                              .cancel(sessionId, fenceRef.current, {
                                prompt: { itemId: item.itemId, expectedRevision: item.revision }
                              })
                              .catch(() => {})
                        : undefined
                    }
                  />
                )
              }
              if (item.kind === 'question') {
                return (
                  <QuestionCard
                    key={item.itemId}
                    question={item}
                    busy={busyAction}
                    supportsStructuredAnswers={orcaRpc.hasServerCapability(
                      'agent-session.question-answers.v1'
                    )}
                    onRespond={(payload) =>
                      void handleQuestionRespond(item.itemId, item.revision, payload)
                    }
                    onSkipAsync={
                      sessionId &&
                      orcaRpc.hasServerCapability('agent-session.skip-async-questions.v1')
                        ? () =>
                            void agentApi
                              .skipAsyncQuestions(sessionId, item.itemId)
                              .catch(() => {})
                        : undefined
                    }
                  />
                )
              }
              return (
                <MessageBubbleItem
                  key={item.itemId}
                  msg={item}
                  agentLabel={activeProviderMeta.label}
                  agentColor={activeProviderMeta.color}
                  canRewind={canRewind}
                  canFork={canFork}
                  searchHighlight={activeSearchMatchId === item.itemId}
                  onRewind={(id) => void handleOpenRewind(id)}
                  onFork={(id) => void handleForkFromItem(id)}
                  onRegenerate={() => handleRegenerateForIndex(idx)}
                  onEditResend={handleEditResend}
                  onQuote={handleQuoteMessage}
                  onLoadFullOutput={handleLoadFullOutput}
                />
              )
            })
          )}

          {/* Live Streaming Activity Indicator */}
          {streaming && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground pl-1 py-1">
              <StatusDot kind="working" pulse size="xs" />
              <span>{activityLabel || `${formatAgentName(agentId)} is working...`}</span>
              {elapsedSeconds !== null && (
                <span className="font-mono text-[11px] opacity-75 inline-flex items-center gap-0.5">
                  <Clock className="w-3 h-3" />
                  {elapsedSeconds}s
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Floating Jump-to-Latest Pill */}
      {showJumpToLatest && (
        <button
          type="button"
          onClick={() => {
            stickToBottomRef.current = true
            setShowJumpToLatest(false)
            scrollToBottom(true)
          }}
          className="absolute right-4 bottom-28 z-20 h-8 px-3 rounded-full orca-popover border border-border text-xs font-medium text-foreground inline-flex items-center gap-1.5 cursor-pointer shadow-md"
        >
          <ArrowDown className="w-3.5 h-3.5" />
          <span>Latest</span>
        </button>
      )}

      {/* Live Plan / Todo Checklist Dock */}
      <TodoPlanChecklistDock todos={projection.todos} />

      {/* Changed Files Summary Dock */}
      <ChangedFilesDock files={projection.changedFiles} onOpenFile={handleOpenChangedFile} />

      {/* Background Tasks Dock */}
      <BackgroundTasksDock
        tasks={backgroundTasks}
        onStopTask={(task) => {
          if (!sessionId) return
          const turnId = task.turnId || projection.activeTurn?.turnId
          if (!turnId) return
          void agentApi
            .cancel(sessionId, fenceRef.current, {
              turnId,
              scope: 'background-tasks',
              taskId: task.taskId
            })
            .catch(() => {})
        }}
        onStopAll={() => {
          if (!sessionId || !projection.activeTurn?.turnId) return
          void agentApi
            .cancel(sessionId, fenceRef.current, {
              turnId: projection.activeTurn.turnId,
              scope: 'background-tasks'
            })
            .catch(() => {})
        }}
      />

      {/* Queued Messages Rail */}
      <QueuedMessagesRail
        messages={queuedMessages}
        queuePause={queuePause}
        busy={busyAction}
        onSendNow={(messageId) => {
          if (!sessionId) return
          void agentApi
            .queuedMessageSend(sessionId, messageId, fenceRef.current)
            .then((r) => {
              fenceRef.current = r.fence
            })
            .catch((err) => setError(err instanceof Error ? err.message : 'Send failed'))
        }}
        onDelete={(messageId) => {
          if (!sessionId) return
          void agentApi
            .queuedMessageDelete(sessionId, messageId, fenceRef.current)
            .then((r) => {
              fenceRef.current = r.fence
            })
            .catch((err) => setError(err instanceof Error ? err.message : 'Delete failed'))
        }}
        onMove={(messageId, dir) => {
          if (!sessionId) return
          const idx = queuedMessages.findIndex((m) => m.messageId === messageId)
          if (idx < 0) return
          const targetIdx = dir === 'up' ? idx - 1 : idx + 1
          const target = queuedMessages[targetIdx]
          if (!target) return
          void agentApi
            .queuedMessageMove({
              sessionId,
              messageId,
              ...(dir === 'up'
                ? { beforeMessageId: target.messageId }
                : { afterMessageId: target.messageId }),
              expectedRuntimeFence: fenceRef.current
            })
            .then((r) => {
              fenceRef.current = r.fence
            })
            .catch(() => {})
        }}
        onEditSave={async (msg, nextText) => {
          if (!sessionId) return
          const fp = msg.fingerprint || msg.bodyFingerprint
          if (!fp) return
          const editId = `edit-${Date.now()}`
          await agentApi
            .queuedMessageEditHold({
              sessionId,
              messageId: msg.messageId,
              editId,
              action: 'acquire',
              expectedBodyFingerprint: fp
            })
            .catch(() => {})
          try {
            const res = await agentApi.queuedMessageUpdate({
              sessionId,
              messageId: msg.messageId,
              expectedBodyFingerprint: fp,
              text: nextText,
              expectedRuntimeFence: fenceRef.current
            })
            fenceRef.current = res.fence
          } finally {
            await agentApi
              .queuedMessageEditHold({
                sessionId,
                messageId: msg.messageId,
                editId,
                action: 'release'
              })
              .catch(() => {})
          }
        }}
        onResumeQueue={() => {
          if (!sessionId) return
          void agentApi
            .queuedMessagesResume(sessionId, fenceRef.current)
            .then((r) => {
              fenceRef.current = r.fence
            })
            .catch(() => {})
        }}
      />

      {/* Composer */}
      <div className="border-t border-border bg-sidebar/85 px-3 sm:px-4 py-2.5 shrink-0 relative">
        {/* Prompt Suggestion Chip */}
        {promptSuggestion && !streaming && (
          <div className="max-w-3xl mx-auto mb-2 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleSend(promptSuggestion.text)}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-ai-action/35 bg-ai-action/10 text-xs text-ai-action hover:bg-ai-action/18 cursor-pointer max-w-full truncate"
            >
              <Sparkles className="w-3 h-3 shrink-0" />
              <span className="truncate">{promptSuggestion.text}</span>
            </button>
          </div>
        )}

        {/* Slash Commands Popover */}
        {slashOpen && filteredSlashCommands.length > 0 && (
          <div
            ref={slashMenuRef}
            className="absolute left-4 bottom-full mb-2 w-72 max-h-64 overflow-y-auto orca-scroll rounded-[12px] orca-popover p-1.5 z-30 animate-orca-in space-y-0.5"
          >
            {filteredSlashCommands.map((cmd) => (
              <button
                key={`${cmd.kind ?? 'cmd'}-${cmd.name}`}
                type="button"
                onClick={() => selectSlashCommand(cmd)}
                className="w-full text-left px-2.5 py-2 rounded-[8px] hover-surface cursor-pointer flex items-start justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-mono font-medium text-foreground">
                    /{cmd.name}
                    {cmd.argumentHint && (
                      <span className="text-muted-foreground font-normal">
                        {' '}
                        {cmd.argumentHint}
                      </span>
                    )}
                  </div>
                  {cmd.description && (
                    <div className="text-[11px] text-muted-foreground truncate">
                      {cmd.description}
                    </div>
                  )}
                </div>
                {cmd.kind === 'skill' && <Badge variant="ai">skill</Badge>}
              </button>
            ))}
          </div>
        )}

        {/* `@` File Mention Popover */}
        {mentionOpen && (
          <div
            ref={mentionMenuRef}
            className="absolute left-4 bottom-full mb-2 w-80 max-h-60 overflow-y-auto orca-scroll rounded-[12px] orca-popover p-1.5 z-30 animate-orca-in space-y-0.5"
          >
            <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Workspace Files {mentionQuery ? `· "${mentionQuery}"` : ''}
            </div>
            {mentionFiles.length === 0 ? (
              <div className="px-2.5 py-2 text-xs text-muted-foreground">No matching files</div>
            ) : (
              mentionFiles.map((fp) => (
                <button
                  key={fp}
                  type="button"
                  onClick={() => insertFileMention(fp)}
                  className="w-full text-left px-2.5 py-1.5 rounded-[8px] text-xs font-mono text-foreground hover-surface cursor-pointer truncate"
                >
                  {fp}
                </button>
              ))
            )}
          </div>
        )}

        {/* Prompt Refiner Popover */}
        <div className="orca-chat-stream mx-auto relative">
          <PromptRefinerPopover
            open={refinerOpen}
            onClose={() => setRefinerOpen(false)}
            cwd={tab.cwd}
            initialPrompt={input}
            defaultTargetAgent={agentId}
            placement="above"
            insertLabel="Insert in Chat"
            onInsert={(refined) => {
              setInput(refined)
              composerRef.current?.focus()
            }}
          />
        </div>

        <div className="orca-chat-stream mx-auto space-y-1.5">
          {/* Attached Skills & Images Chips */}
          {(attachedSkills.length > 0 || attachedImages.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {attachedSkills.map((sk) => (
                <span
                  key={sk.path}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-ai-action/15 text-ai-action text-[11px] font-medium"
                >
                  ${sk.name}
                  <button
                    type="button"
                    onClick={() =>
                      setAttachedSkills((prev) => prev.filter((x) => x.path !== sk.path))
                    }
                    className="cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
              {attachedImages.map((img) => (
                <span
                  key={img.path}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-card border border-border text-foreground text-[11px] font-mono"
                >
                  {img.name}
                  <button
                    type="button"
                    onClick={() =>
                      setAttachedImages((prev) => prev.filter((x) => x.path !== img.path))
                    }
                    className="cursor-pointer text-muted-foreground hover:text-foreground"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {/* Input Box + Actions (supports clipboard image paste & drag-and-drop) */}
          <div
            onDragOver={(e) => {
              if (e.dataTransfer?.types?.includes('Files')) {
                e.preventDefault()
                setDragOverComposer(true)
              }
            }}
            onDragLeave={() => setDragOverComposer(false)}
            onDrop={(e) => {
              setDragOverComposer(false)
              if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
                e.preventDefault()
                void handleUploadFiles(e.dataTransfer.files)
              }
            }}
            className={cn(
              'rounded-[12px] border bg-card focus-within:ring-2 focus-within:ring-ring/35 transition-all flex flex-col',
              dragOverComposer ? 'border-ai-action ring-2 ring-ai-action/40' : 'border-border'
            )}
          >
            <textarea
              ref={composerRef}
              value={input}
              onChange={(e) => handleInputChange(e.target.value)}
              onPaste={handleComposerPaste}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void handleSend()
                }
              }}
              rows={2}
              placeholder={
                streaming
                  ? 'Type a follow-up to queue while the agent is working…'
                  : `Message ${activeProviderMeta.label}… (/ commands, @ files, paste or drop images)`
              }
              className="w-full bg-transparent px-3 pt-2.5 pb-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none resize-none max-h-40 orca-scroll"
            />
            <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-0.5">
              <div className="flex items-center gap-1">
                <IconButton
                  label="Slash commands"
                  size="xs"
                  active={slashOpen}
                  onClick={() => {
                    setMentionOpen(false)
                    setSlashOpen((o) => !o)
                  }}
                >
                  <Slash className="w-3.5 h-3.5" />
                </IconButton>
                <IconButton
                  label="Mention workspace file (@)"
                  size="xs"
                  active={mentionOpen}
                  onClick={() => {
                    setSlashOpen(false)
                    if (!input.endsWith('@')) setInput((v) => (v ? `${v} @` : '@'))
                    setMentionQuery('')
                    setMentionOpen(true)
                    composerRef.current?.focus()
                  }}
                >
                  <AtSign className="w-3.5 h-3.5" />
                </IconButton>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleUploadFiles(e.target.files)}
                />
                <IconButton
                  label="Attach image"
                  size="xs"
                  disabled={uploadingImage}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {uploadingImage ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ImagePlus className="w-3.5 h-3.5" />
                  )}
                </IconButton>
                <IconButton
                  label="Refine prompt & copy to clipboard"
                  size="xs"
                  active={refinerOpen}
                  onClick={() => {
                    setSlashOpen(false)
                    setMentionOpen(false)
                    setRefinerOpen((o) => !o)
                  }}
                >
                  <Wand2 className="w-3.5 h-3.5 text-ai-action" />
                </IconButton>
              </div>

              <div className="flex items-center gap-1.5">
                {streaming && (
                  <Button
                    size="xs"
                    variant="danger"
                    icon={<Square className="w-3 h-3" />}
                    onClick={() => void handleCancel()}
                  >
                    Stop
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="primary"
                  disabled={!input.trim() && attachedImages.length === 0}
                  icon={<Send className="w-3 h-3" />}
                  onClick={() => void handleSend()}
                >
                  {streaming ? 'Queue' : 'Send'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Modals */}
      <ContextUsageModal
        open={contextModalOpen}
        onClose={() => setContextModalOpen(false)}
        usage={activeContextUsage}
        canCompact={canCompact}
        onCompact={(instructions) => {
          if (!sessionId) return
          void agentApi
            .conversationCommand({
              sessionId,
              command: 'compact',
              instructions,
              expectedRuntimeFence: fenceRef.current
            })
            .then((r) => {
              fenceRef.current = r.fence
            })
            .catch((err) => setError(err instanceof Error ? err.message : 'Compact failed'))
        }}
      />

      <McpServersModal
        open={mcpModalOpen}
        onClose={() => setMcpModalOpen(false)}
        sessionId={sessionId}
      />

      <AccountUsageModal
        open={usageModalOpen}
        onClose={() => setUsageModalOpen(false)}
        sessionId={sessionId}
      />

      <ThreadGoalModal
        open={goalModalOpen}
        onClose={() => setGoalModalOpen(false)}
        goal={threadGoal}
        onSave={async (change) => {
          if (!sessionId) return
          const res = await agentApi.threadGoal({
            sessionId,
            change,
            expectedRuntimeFence: fenceRef.current
          })
          fenceRef.current = res.fence
          void refreshOptions(sessionId)
        }}
      />

      <RewindConfirmModal
        open={Boolean(rewindTarget)}
        onClose={() => setRewindTarget(null)}
        canRestoreFiles={Boolean(rewindTarget?.canRestoreFiles)}
        reason={rewindTarget?.reason}
        busy={busyAction}
        onConfirm={(restoreFiles) => void handleConfirmRewind(restoreFiles)}
      />

      <ChatVaultModal
        open={vaultModalOpen}
        onClose={() => setVaultModalOpen(false)}
        cwd={tab.cwd}
        worktreeSelector={worktreeTarget}
        onOpenOwnedSession={(id, title, nextAgent) => {
          journalMapRef.current.clear()
          setAgentId(nextAgent)
          setSessionId(id)
          updateTab(paneId, tab.id, { sessionId: id, agentId: nextAgent, title })
        }}
        onImportCliSession={async (providerSessionId, nextAgent, title) => {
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
          fenceRef.current = created.fence ?? 1
          if (created.page) applyPageState(created.page, 'replace')
          setAgentId(nextAgent)
          setSessionId(created.id)
          updateTab(paneId, tab.id, { sessionId: created.id, agentId: nextAgent, title })
        }}
      />

      <Modal
        open={renameModalOpen}
        onClose={() => setRenameModalOpen(false)}
        title="Rename Chat"
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setRenameModalOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon={<Check className="w-3.5 h-3.5" />}
              onClick={async () => {
                const next = renameDraft.trim()
                setRenameModalOpen(false)
                if (!next) return
                updateTab(paneId, tab.id, { title: next })
                if (sessionId) {
                  await agentApi.rename(sessionId, next).catch(() => {})
                }
              }}
            >
              Save
            </Button>
          </>
        }
      >
        <input
          type="text"
          value={renameDraft}
          onChange={(e) => setRenameDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && renameDraft.trim()) {
              const next = renameDraft.trim()
              setRenameModalOpen(false)
              updateTab(paneId, tab.id, { title: next })
              if (sessionId) void agentApi.rename(sessionId, next).catch(() => {})
            }
          }}
          placeholder="Conversation title"
          className="w-full h-10 px-3 rounded-[9px] bg-card border border-border text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
          autoFocus
        />
      </Modal>
    </div>
  )
}
