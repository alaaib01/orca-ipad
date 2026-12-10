import { useId, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUpRight, Bot, ChevronDown, RefreshCw, SlidersHorizontal, Sparkles } from 'lucide-react'
import type { PaneTab } from '@/state'
import { nativeBridge } from '@/native/bridge'
import { cn } from '@/components/ui'
import {
  AiEffortSlider,
  AiModeDropdown,
  AiProviderModelPicker
} from '@/components/AiRunConfigPicker'
import type { AgentChatSession } from './useAgentChatSession'

const STARTER_PROMPTS = [
  {
    title: 'Explore codebase',
    prompt: 'Summarize the current repository structure and recent changes.'
  },
  {
    title: 'Review changes',
    prompt: 'Review my unstaged git changes for bugs or regressions.'
  },
  {
    title: 'Plan a feature',
    prompt: 'Help me plan the implementation for a new feature step by step.'
  }
]

interface ChatSetupCardProps {
  session: AgentChatSession
  tab: PaneTab
}

/** Clean, Codex/Antigravity-inspired empty state with compact provider pills, collapsible run config, and starter prompts. */
export function ChatSetupCard({ session, tab }: ChatSetupCardProps) {
  const {
    agentId,
    model,
    effort,
    interactionMode,
    permissionMode,
    worktreeTarget,
    aiCatalog,
    availableModels,
    selectedModelObj,
    effortChoices,
    activeProviderMeta,
    handleProviderChange,
    handleOptionChange,
    handleSend
  } = session
  const uid = useId()
  const [configOpen, setConfigOpen] = useState(false)

  const workspaceLabel = tab.cwd
    ? tab.cwd.split('/').slice(-2).join('/')
    : worktreeTarget || null

  // The transcript sticks to the bottom; a new chat should open at its hero, not scrolled past it.
  const rootRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const feed = rootRef.current?.closest('[role="feed"]')
    if (feed) feed.scrollTop = 0
  }, [])

  return (
    <div
      ref={rootRef}
      className="min-h-[52vh] flex flex-col items-center justify-center py-8 sm:py-12 px-2 [@media(max-height:760px)]:min-h-0 [@media(max-height:760px)]:py-3"
    >
      <div className="w-full max-w-2xl space-y-7 [@media(max-height:760px)]:space-y-4">
        {/* Hero */}
        <div className="flex flex-col items-center text-center space-y-3">
          <div
            className="w-12 h-12 rounded-[16px] border border-border/80 bg-card/90 flex items-center justify-center shadow-[0_6px_24px_rgba(0,0,0,0.22)] relative"
            style={{ color: activeProviderMeta.color }}
          >
            <Bot className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-[20px] sm:text-[22px] font-semibold tracking-tight text-foreground">
              What are we working on?
            </h2>
            <p className="text-[13px] text-muted-foreground">
              {workspaceLabel ? (
                <span className="inline-flex items-center gap-1.5">
                  <span>{activeProviderMeta.label}</span>
                  <span className="opacity-40">·</span>
                  <span className="font-mono text-[12px] text-foreground/75">{workspaceLabel}</span>
                </span>
              ) : (
                'Select a project or worktree in the sidebar, then start chatting.'
              )}
            </p>
          </div>
        </div>

        {/* Compact Provider Pill Bar + Collapsible Config Toggle */}
        <div className="flex flex-col items-center gap-2.5">
          <div
            role="group"
            aria-label="Connected AI Provider"
            className="flex flex-wrap items-center justify-center gap-1.5"
          >
            {aiCatalog.providers.map((p) => {
              const active = p.id === agentId
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={p.disabled}
                  aria-pressed={active}
                  onClick={() => {
                    nativeBridge.haptic('light')
                    void handleProviderChange(p.id)
                  }}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3 py-1.5 pointer-coarse:min-h-11 rounded-full border text-xs font-medium transition-all motion-reduce:transition-none active:scale-[0.98] cursor-pointer',
                    active
                      ? 'border-ai-action/60 bg-ai-action/12 text-foreground shadow-[0_0_0_1px_rgba(var(--ai-action-rgb,139,92,246),0.2)]'
                      : 'border-border/70 bg-card/60 text-muted-foreground hover:text-foreground hover:bg-surface/80',
                    p.disabled && 'opacity-40 cursor-not-allowed'
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'w-1.5 h-1.5 rounded-full shrink-0',
                      p.connected ? 'bg-success' : p.installed ? 'bg-sky-500' : 'bg-muted-foreground/40'
                    )}
                  />
                  <span>{p.label}</span>
                </button>
              )
            })}

            <button
              type="button"
              onClick={() => setConfigOpen((o) => !o)}
              aria-expanded={configOpen}
              className={cn(
                'inline-flex items-center gap-1.5 px-3 py-1.5 pointer-coarse:min-h-11 rounded-full border text-xs transition-colors cursor-pointer',
                configOpen
                  ? 'border-border-strong bg-surface text-foreground'
                  : 'border-border/60 bg-transparent text-muted-foreground hover:text-foreground hover:bg-surface/60'
              )}
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>Configure</span>
              <ChevronDown
                className={cn('w-3 h-3 transition-transform', configOpen && 'rotate-180')}
              />
            </button>

            <button
              type="button"
              aria-label="Refresh providers"
              onClick={() =>
                void aiCatalog.refreshProviders({
                  forceRefresh: true,
                  worktreeId: tab.worktreeId
                })
              }
              className="inline-flex items-center justify-center w-7 h-7 pointer-coarse:h-11 pointer-coarse:w-11 rounded-full border border-transparent text-muted-foreground hover:text-foreground hover:bg-surface/60 cursor-pointer transition-colors"
            >
              <RefreshCw
                className={cn('w-3 h-3', aiCatalog.loadingProviders && 'animate-spin')}
              />
            </button>
          </div>

          {configOpen && (
            <div className="w-full rounded-[16px] border border-border/80 bg-card/80 backdrop-blur-sm p-4 space-y-3.5 shadow-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <span id={`${uid}-model`} className="block text-[11px] font-medium text-muted-foreground">
                    Model
                  </span>
                  <div role="group" aria-labelledby={`${uid}-model`}>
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
                </div>
                <div className="space-y-1">
                  <span id={`${uid}-mode`} className="block text-[11px] font-medium text-muted-foreground">
                    Workflow &amp; Approval
                  </span>
                  <div role="group" aria-labelledby={`${uid}-mode`}>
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
              </div>
              <AiEffortSlider
                variant="inline"
                label="Reasoning Effort"
                value={effort}
                onChange={(nextEffort) => void handleOptionChange('effort', nextEffort)}
                choices={effortChoices}
              />
            </div>
          )}
        </div>

        {/* Starter Prompt Suggestions */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {STARTER_PROMPTS.map((sp) => (
            <button
              key={sp.title}
              type="button"
              onClick={() => void handleSend(sp.prompt)}
              className="group text-left p-3.5 pointer-coarse:min-h-11 rounded-[14px] border border-border/75 bg-card/70 hover:bg-card hover:border-border-strong cursor-pointer transition-all motion-reduce:transition-none active:scale-[0.99] flex flex-col justify-between gap-2"
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-foreground/90">
                  <Sparkles className="w-3 h-3 text-ai-action/80 shrink-0" />
                  {sp.title}
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-muted-foreground/50 group-hover:text-foreground group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
              </div>
              <span className="text-[12px] text-muted-foreground leading-relaxed line-clamp-2">
                {sp.prompt}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
