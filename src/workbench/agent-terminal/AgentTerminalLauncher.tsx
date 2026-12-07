import React, { useCallback, useEffect, useState } from 'react'
import {
  Bot,
  Columns2,
  Play,
  RefreshCw,
  Sliders,
  Sparkles,
  Terminal as TerminalIcon
} from 'lucide-react'
import { agentApi, agentLaunchApi, type AgentSessionModelOption } from '@/rpc'
import { useUiStore } from '@/state'
import { nativeBridge } from '@/native/bridge'
import { Badge, Button, ErrorBanner, IconButton, Modal, cn } from '@/components/ui'
import {
  FALLBACK_TUI_AGENTS,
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

const EFFORT_OPTIONS = [
  { id: '', label: 'Default' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' }
] as const

const MODE_OPTIONS = [
  { id: '', label: 'Host default' },
  { id: 'default', label: 'Build' },
  { id: 'plan', label: 'Plan' },
  { id: 'accept-edits', label: 'Accept Edits' },
  { id: 'auto', label: 'Auto' }
] as const

export function AgentTerminalLauncher({
  open,
  onClose,
  worktreeId,
  worktreeSelector,
  cwd,
  onLaunch
}: AgentTerminalLauncherProps) {
  const defaultAgentPref = useUiStore((s) => s.defaultAgent || 'claude')

  const [installedAgents, setInstalledAgents] = useState<string[]>([])
  const [disabledAgents, setDisabledAgents] = useState<Set<string>>(new Set())
  const [loadingAgents, setLoadingAgents] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [selectedAgent, setSelectedAgent] = useState<string>(defaultAgentPref)
  const [models, setModels] = useState<AgentSessionModelOption[]>([])
  const [model, setModel] = useState<string>('')
  const [effort, setEffort] = useState<string>('')
  const [mode, setMode] = useState<string>('')
  const [prompt, setPrompt] = useState<string>('')
  const [promptDelivery, setPromptDelivery] = useState<'auto-submit' | 'draft'>('auto-submit')
  const [extraArgs, setExtraArgs] = useState<string>('')
  const [showAdvanced, setShowAdvanced] = useState(false)

  const loadAgents = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) {
        setRefreshing(true)
      } else {
        setLoadingAgents(true)
      }
      setError(null)
      try {
        if (forceRefresh) {
          await agentLaunchApi.refreshAgents(worktreeId ? { worktreeId } : {}).catch(() => {})
        }
        const [instRes, settingsRes] = await Promise.allSettled([
          agentLaunchApi.installedAgents(worktreeId ? { worktreeId } : {}),
          agentLaunchApi.getAgentLaunchSettings()
        ])

        const detected: string[] = []
        const disabled = new Set<string>()
        let hostDefault = defaultAgentPref

        if (instRes.status === 'fulfilled' && instRes.value) {
          if (Array.isArray(instRes.value.agents)) {
            detected.push(...instRes.value.agents)
          }
          if (Array.isArray(instRes.value.settings?.disabledTuiAgents)) {
            for (const a of instRes.value.settings!.disabledTuiAgents!) disabled.add(a)
          }
          if (instRes.value.settings?.defaultTuiAgent) {
            hostDefault = instRes.value.settings.defaultTuiAgent
          }
        }
        if (settingsRes.status === 'fulfilled' && settingsRes.value?.settings) {
          const s = settingsRes.value.settings
          if (Array.isArray(s.disabledTuiAgents)) {
            for (const a of s.disabledTuiAgents) {
              if (typeof a === 'string') disabled.add(a)
            }
          }
        }

        const unique = Array.from(
          new Set(detected.length > 0 ? detected : [...FALLBACK_TUI_AGENTS])
        )
        // Ensure default agent (claude) is always first when available
        unique.sort((a, b) => {
          const aDis = disabled.has(a) ? 1 : 0
          const bDis = disabled.has(b) ? 1 : 0
          if (aDis !== bDis) return aDis - bDis
          if (a === defaultAgentPref) return -1
          if (b === defaultAgentPref) return 1
          if (a === hostDefault) return -1
          if (b === hostDefault) return 1
          return a.localeCompare(b)
        })

        setInstalledAgents(unique)
        setDisabledAgents(disabled)
        setSelectedAgent((prev) =>
          prev && unique.includes(prev) && !disabled.has(prev)
            ? prev
            : unique.find((a) => !disabled.has(a)) ?? defaultAgentPref
        )
      } catch (err) {
        setInstalledAgents([...FALLBACK_TUI_AGENTS])
        setError(err instanceof Error ? err.message : 'Could not query host agents')
      } finally {
        setLoadingAgents(false)
        setRefreshing(false)
      }
    },
    [defaultAgentPref, worktreeId]
  )

  useEffect(() => {
    if (open) {
      void loadAgents(false)
    }
  }, [open, loadAgents])

  useEffect(() => {
    if (!open || !selectedAgent) return
    let cancelled = false
    setModels([])
    setModel('')
    void agentApi
      .modelCatalog(selectedAgent, undefined, worktreeSelector)
      .then((res) => {
        if (cancelled || !res || typeof res !== 'object') return
        const rawList = Array.isArray((res as { models?: unknown[] }).models)
          ? ((res as { models: unknown[] }).models as AgentSessionModelOption[])
          : []
        setModels(rawList.filter((m) => m && typeof m.id === 'string' && m.id))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [open, selectedAgent, worktreeSelector])

  const submitLaunch = (split = false) => {
    if (!selectedAgent || disabledAgents.has(selectedAgent)) return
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
              disabled={!selectedAgent || disabledAgents.has(selectedAgent)}
              onClick={() => submitLaunch(true)}
            >
              Split Right
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon={<Play className="w-3.5 h-3.5" />}
              disabled={!selectedAgent || disabledAgents.has(selectedAgent)}
              onClick={() => submitLaunch(false)}
            >
              Launch
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        {/* Agent Selector Grid */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-foreground">
              Installed TUI Agents
            </label>
            <IconButton
              label="Re-scan installed agents on host"
              size="xs"
              onClick={() => void loadAgents(true)}
            >
              <RefreshCw className={cn('w-3.5 h-3.5', (refreshing || loadingAgents) && 'animate-spin')} />
            </IconButton>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {installedAgents.map((id) => {
              const disabled = disabledAgents.has(id)
              const active = selectedAgent === id
              return (
                <button
                  key={id}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    nativeBridge.haptic('light')
                    setSelectedAgent(id)
                  }}
                  className={cn(
                    'flex items-center gap-2 px-3 py-2.5 rounded-[10px] border text-left transition-all cursor-pointer',
                    active
                      ? 'border-ai-action bg-ai-action/12 text-foreground ring-1 ring-ai-action/40'
                      : 'border-border bg-card hover:bg-surface text-foreground',
                    disabled && 'opacity-45 cursor-not-allowed'
                  )}
                >
                  <Bot
                    className={cn(
                      'w-4 h-4 shrink-0',
                      active ? 'text-ai-action' : 'text-muted-foreground'
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium truncate">
                      {formatTuiAgentLabel(id)}
                    </div>
                    <div className="text-[10px] font-mono text-muted-foreground truncate">
                      {disabled ? 'Disabled' : id}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        {/* Model / Effort / Mode Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">Model</label>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full h-9 px-2.5 rounded-[9px] bg-card border border-border text-xs font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            >
              <option value="">Host default</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label || m.id}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">Reasoning Effort</label>
            <select
              value={effort}
              onChange={(e) => setEffort(e.target.value)}
              className="w-full h-9 px-2.5 rounded-[9px] bg-card border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            >
              {EFFORT_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">Permission / Mode</label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value)}
              className="w-full h-9 px-2.5 rounded-[9px] bg-card border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            >
              {MODE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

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
