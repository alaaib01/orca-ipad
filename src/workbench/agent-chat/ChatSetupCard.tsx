import { useId } from 'react'
import { Bot, RefreshCw } from 'lucide-react'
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
  'Summarize the current repository structure and recent changes.',
  'Review my unstaged git changes for bugs or regressions.',
  'Help me plan the implementation for a new feature step by step.'
]

interface ChatSetupCardProps {
  session: AgentChatSession
  tab: PaneTab
}

/** Default-populated New Chat setup experience: provider/model/mode/effort card and starter prompts. */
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

  return (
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
            <span
              id={`${uid}-provider`}
              className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
            >
              1. Connected AI Provider
            </span>
            <button
              type="button"
              aria-label="Refresh providers"
              onClick={() =>
                void aiCatalog.refreshProviders({
                  forceRefresh: true,
                  worktreeId: tab.worktreeId
                })
              }
              className="inline-flex items-center gap-1 text-[10.5px] pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <RefreshCw
                className={cn('w-3 h-3', aiCatalog.loadingProviders && 'animate-spin')}
              />
              <span>Refresh</span>
            </button>
          </div>
          <div
            role="group"
            aria-labelledby={`${uid}-provider`}
            className="grid grid-cols-2 sm:grid-cols-3 gap-2"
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
                    'flex items-center gap-2 px-2.5 py-2 pointer-coarse:min-h-11 rounded-[10px] border text-left transition-[background-color,border-color,box-shadow,transform] motion-reduce:transition-none active:scale-[0.985] cursor-pointer',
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
                        aria-hidden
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
                        <span className="text-[10px] font-semibold uppercase px-1 rounded bg-card border border-border text-muted-foreground shrink-0">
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
            <span id={`${uid}-model`} className="block text-[11px] font-medium text-muted-foreground">
              2. Model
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
              3. Workflow &amp; Approval Mode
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
            className="text-left p-3 pointer-coarse:min-h-11 rounded-[12px] border border-border bg-card hover:bg-surface cursor-pointer transition-colors motion-reduce:transition-none active:bg-surface text-xs text-foreground/90 leading-snug"
          >
            {sp}
          </button>
        ))}
      </div>
    </div>
  )
}
