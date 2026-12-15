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
import { AccountUsageModal, ContextUsageModal } from './ChatModals'
import { mostConstrainedQuota, quotaRemaining, useChatAccountUsage } from './session/useChatAccountUsage'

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
  inspectorOpen?: boolean
}

/** Top controls bar, session tools menu, pinned thread-goal banner and transcript search bar. */
export function ChatHeader({ session, tab, onOpenInspector, inspectorOpen = false }: ChatHeaderProps) {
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
  const quota = useChatAccountUsage({ sessionId, providerId: agentId, connected: session.connected, streaming: session.streaming })
  const limited = mostConstrainedQuota(quota.windows)
  const remaining = limited ? quotaRemaining(limited.window) : null
  const usageLabel = limited && remaining !== null ? `Account usage: ${limited.label}, ${remaining}% remaining` : 'Account usage'
  const contextAnchor = useRef<HTMLButtonElement>(null)
  const usageAnchor = useRef<HTMLButtonElement>(null)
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
      <div className="relative isolate z-30 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 sm:px-4 min-h-10 pointer-coarse:min-h-12 py-1 border-b border-border/70 bg-editor-surface shrink-0 select-none">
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

        {/* Configuration stays on the left; metrics and navigation stay on the right. */}
        <div className="flex flex-wrap items-center gap-0.5 min-w-0 max-w-full ml-auto">
          {sessionId && <>
            <span role="status" className={cn('inline-flex items-center gap-1.5 px-1.5 text-[11px] whitespace-nowrap',
              status === 'Error' || status === 'Last turn failed' || status === 'Disconnected' ? 'text-destructive' :
                status.endsWith('needed') || reconnecting || status === 'Interrupted' ? 'text-warning-text' : 'text-muted-foreground')}>
              <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full shrink-0', session.streaming ? 'bg-ai-action animate-pulse motion-reduce:animate-none' : status === 'Ready' ? 'bg-success' : 'bg-current')} />
              {status !== 'Ready' && status !== 'Working' && <span>{status}</span>}
              {(status === 'Ready' || status === 'Working') && <span className="sr-only">{status}</span>}
            </span>
            <button ref={contextAnchor} type="button"
              aria-label={session.contextIsHistorical && contextPct !== null ? `Last reported context ${contextPct}% used` : contextChipLabel(contextPct)}
              aria-haspopup="dialog" aria-expanded={session.contextModalOpen}
              title={contextChipLabel(contextPct)}
              onClick={() => { setSessionMenuOpen(false); setUsageModalOpen(false); setContextModalOpen(!session.contextModalOpen) }}
              className={cn('h-8 px-1.5 rounded-md text-[11px] inline-flex items-center gap-1.5 cursor-pointer hover-surface tabular-nums', TOUCH_BUTTON,
                session.contextModalOpen && 'bg-surface', contextPct !== null && contextPct >= 85 ? 'text-destructive' : 'text-muted-foreground hover:text-foreground')}>
              <Gauge className="w-3.5 h-3.5 shrink-0" aria-hidden />
              <span>Context {contextPct === null ? '—' : `${contextPct}%`}</span>
            </button>
            <button ref={usageAnchor} type="button" aria-label={usageLabel} title={quota.windows.length ? quota.windows.map((w) => `${w.label}: ${quotaRemaining(w.window)}% left`).join(' · ') : 'Account usage'}
              aria-haspopup="dialog" aria-expanded={session.usageModalOpen}
              onClick={() => { setSessionMenuOpen(false); setContextModalOpen(false); setUsageModalOpen(!session.usageModalOpen) }}
              className={cn('h-8 px-1.5 rounded-md text-[11px] inline-flex items-center gap-1.5 cursor-pointer hover-surface tabular-nums whitespace-nowrap', TOUCH_BUTTON,
                session.usageModalOpen && 'bg-surface', remaining !== null && remaining <= 10 ? 'text-destructive' : remaining !== null && remaining <= 30 ? 'text-warning-text' : 'text-muted-foreground hover:text-foreground')}>
              <Activity className="w-3.5 h-3.5 shrink-0" aria-hidden />
              <span>{remaining === null ? 'Usage' : `${limited?.key === 'weekly' ? 'Weekly ' : limited?.key === 'session' ? limited.label.replace(/ limit$/, '') + ' ' : ''}${remaining}% left`}</span>
            </button>
            <span className="h-4 w-px bg-border mx-1" aria-hidden />
          </>}
          {sessionId && onOpenInspector && (
            <IconButton label="Session inspector" size="sm" active={inspectorOpen} aria-expanded={inspectorOpen} className={TOUCH_ICON}
              onClick={() => { setSessionMenuOpen(false); setContextModalOpen(false); setUsageModalOpen(false); onOpenInspector() }}>
              <PanelRight className="w-4 h-4" />
            </IconButton>
          )}
          <IconButton label="Search transcript" size="sm" className={TOUCH_ICON} active={searchOpen} onClick={() => setSearchOpen((v) => !v)}>
            <Search className="w-4 h-4" />
          </IconButton>
          <div className="relative" ref={sessionMenuRef}>
            <IconButton
              ref={menuTriggerRef}
              label="Session tools"
              title={sessionMenuOpen ? '' : 'Session tools'}
              size="sm"
              className={TOUCH_ICON}
              aria-haspopup="menu"
              aria-expanded={sessionMenuOpen}
              active={sessionMenuOpen}
              onClick={() => {
                nativeBridge.haptic('light')
                setContextModalOpen(false)
                setUsageModalOpen(false)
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
                className="absolute right-0 top-full mt-1.5 w-56 max-h-[65vh] overflow-y-auto orca-scroll rounded-xl bg-card border border-border shadow-lg p-1 z-40 space-y-0.5"
              >
                <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => { closeMenuAndRefocus(); handleStartNewChat() }}>
                  <Plus className="w-3.5 h-3.5 text-muted-foreground shrink-0" /><span>New chat</span>
                </button>
                {sessionId && (
                  <>
                    <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => { closeMenuAndRefocus(); void handleContinueInTerminal() }}>
                      <Terminal className="w-3.5 h-3.5 text-muted-foreground shrink-0" /><span>Continue in Agent TUI</span>
                    </button>
                    <div className="border-t border-border/70 my-1" />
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
        <ContextUsageModal key={sessionId ?? tab.id} open={session.contextModalOpen} onClose={() => setContextModalOpen(false)}
          usage={session.activeContextUsage} canCompact={session.canCompact} onCompact={session.handleCompactFromModal}
          onRefresh={session.connected ? session.handleRefreshContext : undefined}
          historical={session.contextIsHistorical} capability={session.contextCapability} connected={session.connected} anchorRef={contextAnchor}
          compactBlocked={!session.connected || session.streaming || reconnecting || session.busyAction || session.projection.pendingApprovals.length > 0 || session.projection.pendingQuestions.length > 0}
          supportsInstructions={sessionOpts?.compactInstructions === true} />
        <AccountUsageModal open={session.usageModalOpen} onClose={() => setUsageModalOpen(false)} sessionId={sessionId}
          providerId={agentId} quota={quota} anchorRef={usageAnchor} />
      </div>

      {session.keepRunningOnClose && (
        <div className="px-3.5 py-1 border-b border-border/60 flex items-center gap-2 text-[11px] text-muted-foreground shrink-0">
          <Badge variant="outline">Keeps running</Badge>
          <span className="truncate">A bot's chat: it keeps working when this tab is closed.</span>
        </div>
      )}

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
