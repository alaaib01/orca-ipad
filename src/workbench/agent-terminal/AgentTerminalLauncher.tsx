import React, { useEffect, useMemo, useState } from 'react'
import {
  Bot,
  Columns2,
  Play,
  RefreshCw,
  Sliders,
  Sparkles,
  Terminal as TerminalIcon
} from 'lucide-react'
import {
  deriveEffortState,
  getEffortsForModel,
  useAiCatalog,
  useSeedAgentDefaults,
  useUiStore
} from '@/state'
import { nativeBridge } from '@/native/bridge'
import { Badge, Button, IconButton, Modal, cn } from '@/components/ui'
import {
  AiEffortSlider,
  AiModeDropdown,
  AiProviderModelPicker
} from '@/components/AiRunConfigPicker'
import {
  formatTuiAgentLabel,
  type AgentTerminalLaunchOptions
} from './types'

export interface AgentTerminalLauncherProps {
  open: boolean
  onClose: () => void
  worktreeId?: string
  worktreeSelector?: string
  cwd?: string
  onLaunch: (params: {
    agentId: string
    label: string
    options: AgentTerminalLaunchOptions
    split?: boolean
  }) => void
}

export function AgentTerminalLauncher({
  open,
  onClose,
  worktreeId,
  worktreeSelector,
  cwd,
  onLaunch
}: AgentTerminalLauncherProps) {
  const defaultAgentPref = useUiStore((s) => s.defaultAgent || 'claude')

  const [selectedAgent, setSelectedAgent] = useState<string>(defaultAgentPref)
  const [model, setModel] = useState<string>('')
  const [effort, setEffort] = useState<string>('')
  const seed = useSeedAgentDefaults(
    selectedAgent,
    'terminal',
    (d) => {
      setModel(d.model)
      setEffort(d.effort)
    },
    open
  )
  const [mode, setMode] = useState<string>('')
  const [prompt, setPrompt] = useState<string>('')
  const [promptDelivery, setPromptDelivery] = useState<'auto-submit' | 'draft'>('auto-submit')
  const [extraArgs, setExtraArgs] = useState<string>('')
  const [showAdvanced, setShowAdvanced] = useState(false)

  const catalog = useAiCatalog({
    activeProvider: selectedAgent,
    selectedModel: model || undefined,
    worktreeSelector,
    worktreeId,
    enabled: open
  })

  useEffect(() => {
    if (!open) return
    const firstEnabled = catalog.providers.find((p) => !p.disabled)
    setSelectedAgent((prev) => {
      if (prev && catalog.providers.some((p) => p.id === prev && !p.disabled)) return prev
      return firstEnabled?.id ?? defaultAgentPref
    })
  }, [open, catalog.providers, defaultAgentPref])

  const selectedProvider = useMemo(
    () => catalog.providers.find((p) => p.id === selectedAgent),
    [catalog.providers, selectedAgent]
  )

  const providerModels = useMemo(
    () => catalog.modelsByProvider[selectedAgent] ?? [],
    [catalog.modelsByProvider, selectedAgent]
  )

  const selectedModelObj = useMemo(
    () => providerModels.find((m) => m.id === model) ?? providerModels.find((m) => m.isDefault),
    [providerModels, model]
  )

  // Terminal launcher uses exact orca-new CLI `efforts` (never `chatEfforts`)
  const effortChoices = useMemo(
    () => getEffortsForModel(selectedModelObj, 'terminal'),
    [selectedModelObj]
  )

  useEffect(() => {
    if (effort && !effortChoices.some((e) => e.id === effort)) {
      setEffort('')
    }
  }, [effortChoices, effort])

  const connectedCount = useMemo(
    () => catalog.providers.filter((p) => (p.connected || p.installed) && !p.disabled).length,
    [catalog.providers]
  )

  const isDisabledSelection = !selectedAgent || Boolean(selectedProvider?.disabled)

  const submitLaunch = (split = false) => {
    if (isDisabledSelection) return
    nativeBridge.haptic('light')
    onLaunch({
      agentId: selectedAgent,
      label: formatTuiAgentLabel(selectedAgent),
      options: {
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
        ...(mode ? { mode } : {}),
        ...(prompt.trim() ? { prompt: prompt.trim(), promptDelivery } : {}),
        ...(extraArgs.trim() ? { extraAgentArgs: extraArgs.trim() } : {})
      },
      split
    })
    setPrompt('')
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Launch Agent Terminal"
      maxWidthClass="max-w-xl"
      footer={
        <div className="flex items-center justify-between gap-2 w-full">
          <span className="text-[11px] font-mono text-muted-foreground truncate">
            {cwd ? cwd.split('/').slice(-2).join('/') : worktreeSelector || '__floating__'}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              size="sm"
              variant="secondary"
              icon={<Columns2 className="w-3.5 h-3.5" />}
              disabled={isDisabledSelection}
              onClick={() => submitLaunch(true)}
            >
              Split Right
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon={<Play className="w-3.5 h-3.5" />}
              disabled={isDisabledSelection}
              onClick={() => submitLaunch(false)}
            >
              Launch
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Connected Providers Selector Grid */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-foreground">
                Connected AI Providers
              </label>
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-success/15 text-success border border-success/25">
                {connectedCount} ready
              </span>
            </div>
            <IconButton
              label="Re-scan connected providers & CLIs on host"
              size="xs"
              onClick={() => {
                void catalog.refreshProviders({ forceRefresh: true, worktreeId })
                void catalog.ensureModels(selectedAgent, { worktreeSelector, force: true })
              }}
            >
              <RefreshCw
                className={cn('w-3.5 h-3.5', catalog.loadingProviders && 'animate-spin')}
              />
            </IconButton>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {catalog.providers.map((p) => {
              const active = selectedAgent === p.id
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={p.disabled}
                  onClick={() => {
                    nativeBridge.haptic('light')
                    setSelectedAgent(p.id)
                    setModel('')
                    void catalog.ensureModels(p.id, { worktreeSelector })
                  }}
                  className={cn(
                    'flex items-center gap-2 px-3 py-2 rounded-[10px] border text-left transition-all cursor-pointer',
                    active
                      ? 'border-ai-action bg-ai-action/12 text-foreground ring-1 ring-ai-action/40'
                      : 'border-border bg-card hover:bg-surface text-foreground',
                    p.disabled && 'opacity-45 cursor-not-allowed'
                  )}
                >
                  <span
                    className="w-7 h-7 rounded-[8px] flex items-center justify-center shrink-0 relative border border-border/70 bg-surface"
                    style={{ color: p.color }}
                  >
                    <Bot className="w-4 h-4" />
                    {(p.connected || p.installed) && !p.disabled && (
                      <span
                        className={cn(
                          'absolute -right-0.5 -bottom-0.5 w-2.5 h-2.5 rounded-full border-2 border-card',
                          p.connected ? 'bg-success' : 'bg-sky-500'
                        )}
                      />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 min-w-0">
                      <span className="text-xs font-medium truncate">{p.label}</span>
                      {p.plan && (
                        <span className="text-[9px] font-semibold uppercase px-1 py-px rounded bg-surface border border-border text-muted-foreground shrink-0">
                          {p.plan}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-muted-foreground truncate">
                      {p.disabled
                        ? 'Disabled'
                        : p.accountLabel
                          ? p.accountLabel
                          : p.connected
                            ? 'Connected'
                            : p.installed
                              ? 'CLI Ready'
                              : p.id}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        {/* Model + Mode Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">Model</label>
            <AiProviderModelPicker
              variant="field"
              providerId={selectedAgent}
              showProviderList={false}
              showModelPicker={true}
              model={model}
              onModelChange={(next) => {
                seed.markTouched()
                setModel(next)
              }}
              allowHostDefaultModel={true}
              worktreeSelector={worktreeSelector}
              worktreeId={worktreeId}
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">Mode & Permissions</label>
            <AiModeDropdown
              variant="field"
              providerId={selectedAgent}
              surface="terminal"
              supportsAutoMode={selectedModelObj?.supportsAutoMode}
              mode={mode}
              onModeChange={setMode}
            />
          </div>
        </div>

        {/* Reasoning Effort Slider */}
        <AiEffortSlider
          variant="inline"
          value={effort}
          onChange={(next) => {
            seed.markTouched()
            setEffort(next)
          }}
          choices={effortChoices}
          defaultValue={deriveEffortState(selectedModelObj, 'terminal').defaultEffort}
          includeDefault={true}
        />

        {/* Optional Initial Prompt */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
              <Sparkles className="w-3 h-3 text-ai-action" />
              Initial Prompt (optional)
            </label>
            <div className="inline-flex rounded-[8px] border border-border bg-surface p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setPromptDelivery('auto-submit')}
                className={cn(
                  'px-2 py-0.5 rounded-[6px] cursor-pointer transition-colors',
                  promptDelivery === 'auto-submit'
                    ? 'bg-card text-foreground font-medium shadow-xs'
                    : 'text-muted-foreground'
                )}
              >
                Auto-submit
              </button>
              <button
                type="button"
                onClick={() => setPromptDelivery('draft')}
                className={cn(
                  'px-2 py-0.5 rounded-[6px] cursor-pointer transition-colors',
                  promptDelivery === 'draft'
                    ? 'bg-card text-foreground font-medium shadow-xs'
                    : 'text-muted-foreground'
                )}
              >
                Draft (--prefill)
              </button>
            </div>
          </div>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            placeholder="Optional starting task or prompt handed to the TUI agent..."
            className="w-full px-3 py-2 rounded-[10px] bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 resize-none"
          />
        </div>

        {/* Advanced CLI Args */}
        <div className="border-t border-border/70 pt-2.5">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>{showAdvanced ? 'Hide' : 'Show'} Extra CLI Arguments</span>
            {extraArgs.trim() && <Badge variant="ai">custom</Badge>}
          </button>
          {showAdvanced && (
            <div className="mt-2 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <TerminalIcon className="w-3 h-3" />
                <span>Appended to the agent launch command on the remote host</span>
              </div>
              <input
                type="text"
                value={extraArgs}
                onChange={(e) => setExtraArgs(e.target.value)}
                placeholder="e.g. --verbose --add-dir ../shared"
                className="w-full h-9 px-3 rounded-[9px] bg-card border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
              />
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
