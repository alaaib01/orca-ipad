import React, { useEffect, useRef } from 'react'
import {
  Activity,
  PanelRight,
  Check,
  Copy,
  Gauge,
  History,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plug,
  Plus,
  Search,
  Target,
  Terminal,
  X
} from 'lucide-react'
import { providerSupportsInteractionMode, type PaneTab } from '@/state'
import { nativeBridge } from '@/native/bridge'
import { Badge, Button, IconButton, cn } from '@/components/ui'
import { setPendingReturnFocus } from '@/components/modalStack'
import { AiModeDropdown, AiProviderModelPicker } from '@/components/AiRunConfigPicker'
import type { AgentChatSession } from './useAgentChatSession'
import { hasThreadGoal } from './session/chatTelemetry'
import { latestTurn, sessionActivityLabel } from './session/chatActivity'

const TOUCH_ICON = 'pointer-coarse:h-11 pointer-coarse:w-11'
const TOUCH_BUTTON = 'pointer-coarse:min-h-11 pointer-coarse:min-w-11'
const MENU_ITEM =
  'w-full text-left px-2.5 py-2 pointer-coarse:min-h-11 rounded-[8px] text-xs text-foreground hover-surface cursor-pointer flex items-center gap-2'

/** Descriptive accessible name for the context-usage chip. */
export function contextChipLabel(pct: number | null): string {
  return pct === null
    ? 'Context usage unavailable. Open context details'
    : `Context ${pct}% used. Open context details`
}

interface ChatHeaderProps {
  session: AgentChatSession
  tab: PaneTab
  onOpenInspector?: () => void
}

/** Top controls bar, session tools menu, pinned thread-goal banner and transcript search bar. */
export function ChatHeader({ session, tab, onOpenInspector }: ChatHeaderProps) {
  const {
    agentId,
    sessionId,
    sessionOpts,
    model,
    effort,
    interactionMode,
    permissionMode,
    worktreeTarget,
    availableModels,
    selectedModelObj,
    effortChoices,
    canSwitchProviderLive,
    contextPct,
    reconnecting,
    threadGoal,
    visibleTimelineItems,
    transcriptCopied,
    sessionMenuOpen,
    setSessionMenuOpen,
    sessionMenuRef,
    searchOpen,
    setSearchOpen,
    searchQuery,
    setSearchQuery,
    setSearchIdx,
    findNav,
    setContextModalOpen,
    setMcpModalOpen,
    setUsageModalOpen,
    setGoalModalOpen,
    setVaultModalOpen,
    setRenameModalOpen,
    setRenameDraft,
    handleProviderChange,
    handleOptionChange,
    handleStartNewChat,
    handleContinueInTerminal,
    handleCopyTranscript
  } = session

  const status = sessionActivityLabel({
    sessionId, reconnecting, connected: session.connected, lastTurn: latestTurn(session.projection.items), loading: session.loading, streaming: session.streaming,
    approvals: session.projection.pendingApprovals.length,
    questions: session.projection.pendingQuestions.length, error: session.error
  })
  const menuTriggerRef = useRef<HTMLButtonElement>(null)
  const menuPanelRef = useRef<HTMLDivElement>(null)
  const wasMenuOpen = useRef(false)
  const refocusTrigger = useRef(false)

  // Focus the first item on open. On close, return focus to the trigger only after Escape or a
  // chosen item; an outside tap (e.g. the composer) must keep its own focus and keyboard.
  useEffect(() => {
    if (sessionMenuOpen) {
      menuPanelRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    } else if (wasMenuOpen.current && refocusTrigger.current) {
      menuTriggerRef.current?.focus()
    }
    if (!sessionMenuOpen) refocusTrigger.current = false
    wasMenuOpen.current = sessionMenuOpen
  }, [sessionMenuOpen])

  const closeMenuAndRefocus = () => {
    refocusTrigger.current = true
    setSessionMenuOpen(false)
  }

  // A menu item that opens a modal: capture the trigger now (the menu and its focused item are
  // about to unmount) and let the Modal return focus to it on close; refocusing it here would race
  // the modal's own focus.
  const openModalFromMenu = () => {
    setPendingReturnFocus(menuTriggerRef.current)
    refocusTrigger.current = false
    setSessionMenuOpen(false)
  }

  const closeSearch = () => {
    setSearchOpen(false)
    setSearchQuery('')
  }

  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      closeMenuAndRefocus()
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const items = Array.from(
      menuPanelRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []
    )
    if (items.length === 0) return
    e.preventDefault()
    const i = items.indexOf(document.activeElement as HTMLElement)
    const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length
    items[next].focus()
  }

  return (
    <>
      {reconnecting && (
        <div
          role="status"
          className="animate-orca-fade flex items-center gap-1.5 px-3 py-1 pointer-coarse:py-1.5 text-xs text-warning-text bg-warning/10 border-b border-warning/25 shrink-0 select-none"
        >
          <Loader2 aria-hidden className="w-3 h-3 shrink-0 animate-spin motion-reduce:animate-none" />
          Reconnecting…
        </div>
      )}
      {/* Top Controls Bar — Clean, Non-Cramped Agent Chat Header */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 sm:px-4 min-h-10 pointer-coarse:min-h-12 py-1 border-b border-border/60 bg-editor-surface/90 backdrop-blur-md shrink-0 select-none">
        <div className="flex items-center gap-1.5 min-w-0 max-w-full overflow-x-auto orca-scroll">
          {/* Unified Connected Provider + Live Model + Reasoning Effort Popover */}
          <AiProviderModelPicker
            variant="toolbar"
            providerId={agentId}
            providerLocked={Boolean(sessionId && !canSwitchProviderLive)}
            onProviderChange={(nextAgent) => void handleProviderChange(nextAgent)}
            model={model}
            onModelChange={(nextModel) => void handleOptionChange('model', nextModel)}
            effort={effort}
            onEffortChange={(nextEffort) => void handleOptionChange('effort', nextEffort)}
            effortChoices={effortChoices}
            surface="chat"
            allowHostDefaultModel={false}
            modelsOverride={availableModels.length > 0 ? availableModels : undefined}
            sessionId={sessionId ?? undefined}
            worktreeSelector={worktreeTarget}
            worktreeId={tab.worktreeId}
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
        </div>

        {/* Right Session Actions — Focused Primary Controls + Overflow Session Menu */}
        <div className="flex flex-wrap items-center gap-1 min-w-0 max-w-full ml-auto">
          {sessionId && (
            <button
              type="button"
              onClick={() => setContextModalOpen(true)}
              className={cn(
                'h-7 px-2 rounded-[8px] border text-[11px] font-mono inline-flex items-center gap-1 cursor-pointer',
                TOUCH_BUTTON,
                contextPct !== null && contextPct >= 85
                  ? 'border-destructive/40 bg-destructive/10 text-destructive'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
              )}
              aria-label={contextChipLabel(contextPct)}
              title={contextChipLabel(contextPct)}
            >
              <Gauge className="w-3 h-3 shrink-0" aria-hidden />
              <span className="hidden lg:inline">Context</span>
              <span>{contextPct === null ? '—' : `${contextPct}%`}</span>
            </button>
          )}

          {sessionId && (
            <button
              type="button"
              aria-label="Account usage"
              title="Account usage"
              className={cn(
                'h-7 px-2 rounded-[8px] border border-border bg-card text-[11px] inline-flex items-center gap-1 text-muted-foreground hover:text-foreground cursor-pointer',
                TOUCH_BUTTON
              )}
              onClick={() => setUsageModalOpen(true)}
            >
              <Activity className="w-3 h-3 shrink-0" aria-hidden />
              <span className="hidden lg:inline">Usage</span>
            </button>
          )}

          {sessionId && onOpenInspector && (
            <button
              type="button"
              title={`Session inspector · ${status}`}
              aria-label={`Session inspector · ${status}`}
              onClick={onOpenInspector}
              className={cn('h-7 px-2 rounded-[8px] border border-border bg-card text-[11px] inline-flex items-center gap-1 text-muted-foreground hover:text-foreground cursor-pointer', TOUCH_BUTTON)}
            >
              <PanelRight className="w-3.5 h-3.5 shrink-0" aria-hidden />
              <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', status === 'Error' || status === 'Last turn failed' || status === 'Disconnected' ? 'bg-destructive' : status.endsWith('needed') || reconnecting || status === 'Interrupted' ? 'bg-warning' : session.streaming ? 'bg-ai-action animate-pulse motion-reduce:animate-none' : 'bg-muted-foreground')} aria-hidden />
              <span className="hidden xl:inline">{status}</span>
              {(status === 'Disconnected' || status.endsWith('needed')) && <span className="xl:hidden">{status === 'Disconnected' ? 'Offline' : 'Action needed'}</span>}
            </button>
          )}
          <IconButton
            label="New Agent Chat"
            size="xs"
            className={TOUCH_ICON}
            onClick={handleStartNewChat}
          >
            <Plus className="w-3.5 h-3.5" />
          </IconButton>

          <IconButton
            label="Search transcript"
            size="xs"
            className={TOUCH_ICON}
            active={searchOpen}
            onClick={() => setSearchOpen((o) => !o)}
          >
            <Search className="w-3.5 h-3.5" />
          </IconButton>

          <Button
            size="xs"
            variant="ghost"
            className={TOUCH_BUTTON}
            icon={<Terminal className="w-3 h-3" />}
            onClick={() => void handleContinueInTerminal()}
            title="Continue this conversation in Agent TUI Terminal"
          >
            CLI
          </Button>

          <div className="relative" ref={sessionMenuRef}>
            <IconButton
              ref={menuTriggerRef}
              label="Session tools"
              size="xs"
              className={TOUCH_ICON}
              aria-haspopup="menu"
              aria-expanded={sessionMenuOpen}
              active={sessionMenuOpen}
              onClick={() => {
                nativeBridge.haptic('light')
                setSessionMenuOpen((o) => !o)
              }}
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </IconButton>

            {sessionMenuOpen && (
              <div
                ref={menuPanelRef}
                role="menu"
                aria-label="Session tools"
                onKeyDown={onMenuKeyDown}
                className="absolute right-0 top-8 pointer-coarse:top-11 w-56 rounded-[12px] orca-popover p-1.5 z-40 animate-orca-in space-y-0.5"
              >
                {sessionId && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        openModalFromMenu()
                        setGoalModalOpen(true)
                      }}
                      role="menuitem"
                      className={MENU_ITEM}
                    >
                      <Target className="w-3.5 h-3.5 text-ai-action shrink-0" />
                      <span>Thread Goal</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        openModalFromMenu()
                        setMcpModalOpen(true)
                      }}
                      role="menuitem"
                      className={MENU_ITEM}
                    >
                      <Plug className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      <span>MCP Servers</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        openModalFromMenu()
                        setUsageModalOpen(true)
                      }}
                      role="menuitem"
                      className={MENU_ITEM}
                    >
                      <Gauge className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      <span>Account Usage</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        openModalFromMenu()
                        setRenameDraft(tab.title)
                        setRenameModalOpen(true)
                      }}
                      role="menuitem"
                      className={MENU_ITEM}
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
                    openModalFromMenu()
                    setVaultModalOpen(true)
                  }}
                  role="menuitem"
                  className={MENU_ITEM}
                >
                  <History className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <span>Resume from AI Vault…</span>
                </button>
                {visibleTimelineItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      closeMenuAndRefocus()
                      void handleCopyTranscript()
                    }}
                    role="menuitem"
                    className={MENU_ITEM}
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

      {/* Pinned Thread Goal Banner — subtle neutral strip with crisp accent border */}
      {threadGoal && hasThreadGoal(threadGoal) && (
        <div className="px-3.5 py-1.5 border-b border-border/60 border-l-2 border-l-ai-action bg-surface/75 flex items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Target className="w-3.5 h-3.5 text-ai-action shrink-0" />
            <span className="font-medium text-foreground/90 truncate">{threadGoal.objective}</span>
            {threadGoal.status === 'paused' && <Badge variant="warning">Paused</Badge>}
          </div>
          <Button
            size="xs"
            variant="ghost"
            className={TOUCH_BUTTON}
            onClick={() => setGoalModalOpen(true)}
          >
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
            aria-label="Find in conversation"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                closeSearch()
              } else if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault()
                if (findNav.total > 1 && !findNav.busy) {
                  if (e.shiftKey) findNav.prev()
                  else findNav.next()
                }
              }
            }}
            placeholder="Find in conversation..."
            className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none pointer-coarse:min-h-11"
            autoFocus
          />
          {searchQuery.trim() && (
            <span
              className="font-mono text-[11px] text-muted-foreground shrink-0"
              role="status"
              aria-live="polite"
            >
              {findNav.busy && findNav.total === 0
                ? 'Searching…'
                : findNav.total > 0
                  ? `${findNav.position} of ${findNav.total}${findNav.complete ? '' : '+'}`
                  : '0 matches'}
            </span>
          )}
          {findNav.total > 1 && (
            <>
              <Button
                size="xs"
                variant="ghost"
                className={TOUCH_BUTTON}
                aria-label="Previous match"
                disabled={findNav.busy}
                onClick={findNav.prev}
              >
                Prev
              </Button>
              <Button
                size="xs"
                variant="ghost"
                className={TOUCH_BUTTON}
                aria-label="Next match"
                disabled={findNav.busy}
                onClick={findNav.next}
              >
                Next
              </Button>
            </>
          )}
          <IconButton
            label="Close search"
            size="xs"
            className={TOUCH_ICON}
            onClick={closeSearch}
          >
            <X className="w-3.5 h-3.5" />
          </IconButton>
        </div>
      )}
    </>
  )
}
