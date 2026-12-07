import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  AtSign,
  Bot,
  Check,
  Clock,
  Gauge,
  History,
  ImagePlus,
  Loader2,
  Pencil,
  Plug,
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
  resolveWorktreeSelector,
  useConnectionStore,
  useUiStore,
  useWorkbenchStore,
  type PaneTab
} from '@/state'
import {
  agentApi,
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
  type AgentSessionSlashCommand,
  type RegisteredStructuredAgent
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
  AccountUsageModal,
  ApprovalCard,
  BackgroundTasksDock,
  ChatVaultModal,
  ContextUsageModal,
  DiffItemCard,
  FALLBACK_CHAT_AGENTS,
  formatAgentName,
  McpServersModal,
  MessageBubbleItem,
  PERMISSION_MODES,
  projectJournalItems,
  QuestionCard,
  QueuedMessagesRail,
  RewindConfirmModal,
  StatusDividerItem,
  ThreadGoalModal,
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

  // Registered agents & options
  const [registeredAgents, setRegisteredAgents] = useState<RegisteredStructuredAgent[]>([])
  const [agentId, setAgentId] = useState(tab.agentId || defaultAgent || 'claude')
  const [sessionId, setSessionId] = useState<string | null>(tab.sessionId ?? null)
  const [sessionOpts, setSessionOpts] = useState<AgentSessionOptionsResult | null>(null)
  const [catalogModels, setCatalogModels] = useState<AgentSessionModelOption[]>([])
  const [model, setModel] = useState<string>('')
  const [effort, setEffort] = useState<string>('medium')
  const [interactionMode, setInteractionMode] = useState<'default' | 'plan'>('default')
  const [permissionMode, setPermissionMode] = useState<string>('own')
  const [fastMode, setFastMode] = useState<boolean>(false)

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
    (page: AgentSessionHistoryPage | undefined, mode: 'replace' | 'prepend') => {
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
          if (key) journalMapRef.current.set(key, item)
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
      if (mode === 'replace') {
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
        if (typeof page.working === 'boolean') {
          setServerWorking(page.working)
        }
        setOptimisticMessages([])
      }
      setJournalVersion((v) => v + 1)
      if (mode === 'replace') scrollToBottom()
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

  // Load registered structured agents on connect
  useEffect(() => {
    if (connStatus !== 'connected') return
    let cancelled = false
    void agentApi
      .listRegisteredAgents()
      .then((list) => {
        if (!cancelled && list.length > 0) {
          setRegisteredAgents(list)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [connStatus])

  // Load model catalog for drafting / pre-session picker
  useEffect(() => {
    if (connStatus !== 'connected') return
    let cancelled = false
    void agentApi
      .modelCatalog(agentId, sessionId ?? undefined, worktreeTarget)
      .then((res) => {
        if (cancelled || !res || typeof res !== 'object') return
        const rawList = Array.isArray((res as { models?: unknown[] }).models)
          ? ((res as { models: unknown[] }).models as AgentSessionModelOption[])
          : []
        const valid = rawList.filter((m) => m && typeof m.id === 'string' && m.id)
        setCatalogModels(valid)
        if (!sessionId && valid.length > 0) {
          const def = valid.find((m) => m.isDefault) ?? valid[0]!
          setModel((prev) => (prev && valid.some((m) => m.id === prev) ? prev : def.id))
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [agentId, sessionId, worktreeTarget, connStatus])

  // Focus composer if tab opened with an initialPrompt handoff
  useEffect(() => {
    if (typeof tab.metadata?.initialPrompt === 'string' && tab.metadata.initialPrompt.trim()) {
      setInput(tab.metadata.initialPrompt)
      requestAnimationFrame(() => composerRef.current?.focus())
    }
  }, [tab.metadata?.initialPrompt])

  // Subscribe & hydrate journal when sessionId is active
  useEffect(() => {
    if (connStatus !== 'connected' || !sessionId) return
    let cancelled = false

    setLoading(journalMapRef.current.size === 0)
    setError(null)

    void refreshOptions(sessionId)
    void refreshCommands(sessionId)

    void agentApi
      .history(sessionId, 'tail', undefined, 75)
      .then((res) => {
        if (cancelled) return
        if (typeof res?.fence === 'number' && res.fence >= 1) {
          fenceRef.current = res.fence
        }
        if (res?.page) {
          applyPageState(res.page, 'replace')
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load conversation history')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    const sub = agentApi.subscribe(sessionId, {
      onData: (evt) => {
        if (cancelled || !evt || typeof evt !== 'object') return
        const e = evt as Record<string, unknown>
        const type = String(e.type ?? '')

        if (typeof e.fence === 'number' && e.fence >= 1) {
          fenceRef.current = e.fence
        }

        if (type === 'snapshot' || type === 'reset') {
          const page = e.page as AgentSessionHistoryPage | undefined
          applyPageState(page, 'replace')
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
          if (e.commandsChanged) void refreshCommands(sessionId)
          setLoading(false)
          return
        }

        if (type === 'batch') {
          const batch = (e.batch ?? {}) as {
            items?: AgentJournalRenderItem[]
            removedItemIds?: string[]
          }
          if (Array.isArray(batch.removedItemIds)) {
            for (const rid of batch.removedItemIds) {
              journalMapRef.current.delete(rid)
            }
          }
          if (Array.isArray(batch.items)) {
            for (const item of batch.items) {
              const key = String(item.itemId ?? (item as { id?: unknown }).id ?? '')
              if (key) journalMapRef.current.set(key, item)
            }
          }
          if (typeof e.working === 'boolean') {
            setServerWorking(e.working)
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
          if (e.commandsChanged) void refreshCommands(sessionId)

          setOptimisticMessages([])
          setJournalVersion((v) => v + 1)
          scrollToBottom()
          return
        }

        if (type === 'end') {
          setServerWorking(false)
          setActivityLabel(null)
        }
      },
      onError: (err) => {
        if (!cancelled) {
          setServerWorking(false)
          setError(err.message)
        }
      }
    })

    return () => {
      cancelled = true
      sub.unsubscribe()
      void agentApi.unsubscribe(sessionId).catch(() => {})
    }
  }, [connStatus, sessionId, applyPageState, refreshCommands, refreshOptions, scrollToBottom])

  // Dismiss autocomplete popovers on outside click
  useEffect(() => {
    if (!slashOpen && !mentionOpen) return
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (slashOpen && !slashMenuRef.current?.contains(target)) setSlashOpen(false)
      if (mentionOpen && !mentionMenuRef.current?.contains(target)) setMentionOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [slashOpen, mentionOpen])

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

  const effortChoices = useMemo(() => {
    const raw = selectedModelObj?.chatEfforts ?? selectedModelObj?.efforts ?? []
    const allowed = raw.filter((e) => e.id === 'low' || e.id === 'medium')
    if (allowed.length > 0) return allowed
    return [
      { id: 'low', label: 'Low' },
      { id: 'medium', label: 'Medium' }
    ]
  }, [selectedModelObj])

  const agentOptions = useMemo(() => {
    if (registeredAgents.length > 0) {
      return registeredAgents.map((a) => ({ id: a.agent, label: formatAgentName(a.agent) }))
    }
    return [...FALLBACK_CHAT_AGENTS]
  }, [registeredAgents])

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
      {/* Top Controls Bar */}
      <div className="flex items-center justify-between gap-2 px-3 h-10 border-b border-border bg-sidebar/85 shrink-0 overflow-x-auto orca-scroll select-none">
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="w-6 h-6 rounded-[7px] bg-ai-action/15 border border-ai-action/30 flex items-center justify-center text-ai-action shrink-0">
            <Bot className="w-3.5 h-3.5" />
          </div>

          {/* Agent Picker (editable before first send) */}
          <select
            aria-label="Select AI Agent"
            value={agentId}
            disabled={Boolean(sessionId)}
            onChange={(e) => {
              setAgentId(e.target.value)
              setModel('')
            }}
            className="h-7 px-2 rounded-[8px] bg-card border border-border text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 disabled:opacity-75"
          >
            {agentOptions.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>

          {/* Dynamic Model Picker */}
          {availableModels.length > 0 && (
            <select
              aria-label="Select Model"
              value={model}
              onChange={(e) => void handleOptionChange('model', e.target.value)}
              className="h-7 px-2 rounded-[8px] bg-card border border-border text-xs font-mono text-foreground max-w-[165px] focus:outline-none focus:ring-2 focus:ring-ring/40"
            >
              {availableModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label || m.id}
                </option>
              ))}
            </select>
          )}

          {/* Effort Picker */}
          <select
            aria-label="Reasoning effort"
            value={effort}
            onChange={(e) => void handleOptionChange('effort', e.target.value)}
            className="h-7 px-2 rounded-[8px] bg-card border border-border text-xs text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
          >
            {effortChoices.map((ef) => (
              <option key={ef.id} value={ef.id}>
                {ef.label || ef.id}
              </option>
            ))}
          </select>

          {/* Build / Plan Mode Pill */}
          <button
            type="button"
            onClick={() =>
              void handleOptionChange(
                'interactionMode',
                interactionMode === 'plan' ? 'default' : 'plan'
              )
            }
            className={cn(
              'h-7 px-2 rounded-[8px] border text-[11px] font-medium cursor-pointer transition-colors',
              interactionMode === 'plan'
                ? 'bg-ai-action/16 border-ai-action/45 text-ai-action'
                : 'bg-card border-border text-muted-foreground hover:text-foreground'
            )}
            title="Toggle Build / Plan mode"
          >
            {interactionMode === 'plan' ? 'Plan' : 'Build'}
          </button>

          {/* Permission Mode Picker */}
          <select
            aria-label="Permission mode"
            value={permissionMode}
            onChange={(e) => void handleOptionChange('permissionMode', e.target.value)}
            className="h-7 px-2 rounded-[8px] bg-card border border-border text-[11px] text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
          >
            {PERMISSION_MODES.map((pm) => (
              <option key={pm.id} value={pm.id}>
                {pm.label}
              </option>
            ))}
          </select>

          {/* Fast Mode Toggle when supported */}
          {(selectedModelObj?.supportsFastMode || sessionOpts?.fastModeSupport?.supported) && (
            <button
              type="button"
              onClick={() => void handleOptionChange('fastMode', fastMode ? 'false' : 'true')}
              className={cn(
                'h-7 px-2 rounded-[8px] border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors',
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

        {/* Right Session Actions */}
        <div className="flex items-center gap-1 shrink-0">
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
              title="Context window usage"
            >
              <Gauge className="w-3 h-3" />
              <span>{contextPct}%</span>
            </button>
          )}

          {sessionId && (
            <>
              <IconButton
                label="Thread Goal"
                size="xs"
                active={Boolean(threadGoal)}
                onClick={() => setGoalModalOpen(true)}
              >
                <Target className="w-3.5 h-3.5" />
              </IconButton>
              <IconButton
                label="MCP Servers"
                size="xs"
                onClick={() => setMcpModalOpen(true)}
              >
                <Plug className="w-3.5 h-3.5" />
              </IconButton>
              <IconButton
                label="Rename chat"
                size="xs"
                onClick={() => {
                  setRenameDraft(tab.title)
                  setRenameModalOpen(true)
                }}
              >
                <Pencil className="w-3.5 h-3.5" />
              </IconButton>
            </>
          )}

          <IconButton
            label="Search transcript"
            size="xs"
            active={searchOpen}
            onClick={() => setSearchOpen((o) => !o)}
          >
            <Search className="w-3.5 h-3.5" />
          </IconButton>

          <IconButton
            label="Resume from AI Vault"
            size="xs"
            onClick={() => setVaultModalOpen(true)}
          >
            <History className="w-3.5 h-3.5" />
          </IconButton>

          <Button
            size="xs"
            variant="ghost"
            icon={<Terminal className="w-3 h-3" />}
            onClick={() => void handleContinueInTerminal()}
          >
            CLI
          </Button>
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

          {loading && projection.items.length === 0 ? (
            <LoadingState label="Loading agent session..." />
          ) : projection.items.length === 0 ? (
            <div className="py-10 space-y-6">
              <EmptyState
                icon={<Bot className="w-6 h-6 text-ai-action" />}
                title={`Start a ${formatAgentName(agentId)} session`}
                description={
                  worktreeTarget
                    ? `Structured AI chat in ${tab.cwd || worktreeTarget} with streaming tools, diffs, approvals, and checkpoints.`
                    : 'Select a project or worktree in the sidebar, then type a prompt below.'
                }
              />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 max-w-2xl mx-auto">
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
            projection.items.map((item) => {
              if (item.kind === 'turn') {
                return null
              }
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
                  canRewind={canRewind}
                  canFork={canFork}
                  searchHighlight={activeSearchMatchId === item.itemId}
                  onRewind={(id) => void handleOpenRewind(id)}
                  onFork={(id) => void handleForkFromItem(id)}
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

          {/* Input Box + Actions */}
          <div className="rounded-[12px] border border-border bg-card focus-within:ring-2 focus-within:ring-ring/35 transition-shadow flex flex-col">
            <textarea
              ref={composerRef}
              value={input}
              onChange={(e) => handleInputChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void handleSend()
                }
              }}
              rows={2}
              placeholder={
                streaming
                  ? 'Type a follow-up to queue while the agent is working...'
                  : `Message ${formatAgentName(agentId)}... (/ commands, @ files)`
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
