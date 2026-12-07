import { useEffect } from 'react'
import { create } from 'zustand'
import {
  agentApi,
  agentLaunchApi,
  settingsApi,
  type AgentSessionModelOption
} from '@/rpc'
import { useConnectionStore } from './connectionStore'

export interface AiProviderInfo {
  id: string
  label: string
  shortLabel: string
  color: string
  connected: boolean
  installed: boolean
  chatSupported: boolean
  disabled: boolean
  accountLabel?: string
  plan?: string
}

interface ProviderMeta {
  label: string
  shortLabel: string
  color: string
}

const PROVIDER_META: Record<string, ProviderMeta> = {
  claude: { label: 'Claude', shortLabel: 'Claude', color: '#d97757' },
  codex: { label: 'Codex', shortLabel: 'Codex', color: '#10a37f' },
  antigravity: { label: 'Antigravity', shortLabel: 'AGY', color: '#6366f1' },
  agy: { label: 'Antigravity', shortLabel: 'AGY', color: '#6366f1' },
  gemini: { label: 'Gemini', shortLabel: 'Gemini', color: '#4285f4' },
  copilot: { label: 'GitHub Copilot', shortLabel: 'Copilot', color: '#8b5cf6' },
  cursor: { label: 'Cursor', shortLabel: 'Cursor', color: '#0ea5e9' },
  opencode: { label: 'OpenCode', shortLabel: 'OpenCode', color: '#14b8a6' },
  'opencode-go': { label: 'OpenCode Go', shortLabel: 'OpenCode', color: '#14b8a6' },
  deepseek: { label: 'DeepSeek', shortLabel: 'DeepSeek', color: '#3b82f6' },
  kimi: { label: 'Kimi', shortLabel: 'Kimi', color: '#06b6d4' },
  minimax: { label: 'MiniMax', shortLabel: 'MiniMax', color: '#ec4899' },
  grok: { label: 'Grok', shortLabel: 'Grok', color: '#a1a1aa' },
  amp: { label: 'Amp', shortLabel: 'Amp', color: '#f59e0b' },
  aider: { label: 'Aider', shortLabel: 'Aider', color: '#22c55e' },
  goose: { label: 'Goose', shortLabel: 'Goose', color: '#eab308' },
  pi: { label: 'Pi', shortLabel: 'Pi', color: '#a855f7' },
  zcode: { label: 'ZCode', shortLabel: 'ZCode', color: '#f97316' }
}

/** Fallback models used only when a provider does not publish a dynamic modelCatalog over RPC. */
const FALLBACK_MODELS_BY_PROVIDER: Record<string, AgentSessionModelOption[]> = {
  claude: [
    {
      id: 'claude-sonnet-5-5',
      label: 'Claude Sonnet 5.5',
      defaultEffort: 'medium',
      efforts: [
        { id: 'low', label: 'Low' },
        { id: 'medium', label: 'Medium' },
        { id: 'high', label: 'High' },
        { id: 'max', label: 'Max' }
      ]
    },
    {
      id: 'claude-sonnet-4-6',
      label: 'Claude Sonnet 4.6',
      defaultEffort: 'medium',
      efforts: [
        { id: 'low', label: 'Low' },
        { id: 'medium', label: 'Medium' },
        { id: 'high', label: 'High' }
      ]
    },
    {
      id: 'claude-sonnet-4-5',
      label: 'Claude Sonnet 4.5',
      defaultEffort: 'medium',
      efforts: [
        { id: 'low', label: 'Low' },
        { id: 'medium', label: 'Medium' },
        { id: 'high', label: 'High' }
      ]
    },
    {
      id: 'claude-haiku-4-5',
      label: 'Claude Haiku 4.5',
      defaultEffort: 'low',
      efforts: [
        { id: 'low', label: 'Low' },
        { id: 'medium', label: 'Medium' }
      ]
    }
  ],
  codex: [
    {
      id: 'gpt-5.4',
      label: 'GPT-5.4',
      defaultEffort: 'medium',
      efforts: [
        { id: 'low', label: 'Low' },
        { id: 'medium', label: 'Medium' },
        { id: 'high', label: 'High' },
        { id: 'xhigh', label: 'Max' }
      ]
    },
    {
      id: 'gpt-5.3-codex',
      label: 'GPT-5.3 Codex',
      defaultEffort: 'medium',
      efforts: [
        { id: 'low', label: 'Low' },
        { id: 'medium', label: 'Medium' },
        { id: 'high', label: 'High' }
      ]
    },
    {
      id: 'gpt-5.4-mini',
      label: 'GPT-5.4 Mini',
      defaultEffort: 'low',
      efforts: [
        { id: 'low', label: 'Low' },
        { id: 'medium', label: 'Medium' }
      ]
    }
  ],
  antigravity: [
    {
      id: 'gemini-2.5-pro',
      label: 'Gemini 2.5 Pro',
      defaultEffort: 'medium',
      efforts: [
        { id: 'low', label: 'Low' },
        { id: 'medium', label: 'Medium' },
        { id: 'high', label: 'High' }
      ]
    },
    {
      id: 'gemini-2.5-flash',
      label: 'Gemini 2.5 Flash',
      defaultEffort: 'low',
      efforts: [
        { id: 'low', label: 'Low' },
        { id: 'medium', label: 'Medium' }
      ]
    },
    {
      id: 'claude-sonnet-4-6',
      label: 'Claude Sonnet 4.6',
      defaultEffort: 'medium',
      efforts: [
        { id: 'low', label: 'Low' },
        { id: 'medium', label: 'Medium' },
        { id: 'high', label: 'High' }
      ]
    }
  ],
  gemini: [
    {
      id: 'gemini-2.5-pro',
      label: 'Gemini 2.5 Pro',
      defaultEffort: 'medium',
      efforts: [
        { id: 'low', label: 'Low' },
        { id: 'medium', label: 'Medium' },
        { id: 'high', label: 'High' }
      ]
    },
    {
      id: 'gemini-2.5-flash',
      label: 'Gemini 2.5 Flash',
      defaultEffort: 'low',
      efforts: [
        { id: 'low', label: 'Low' },
        { id: 'medium', label: 'Medium' }
      ]
    }
  ]
}

export function getProviderMeta(id: string): ProviderMeta {
  const key = id.trim().toLowerCase()
  if (PROVIDER_META[key]) return PROVIDER_META[key]
  const clean = id
    .split(/[-_]/g)
    .filter(Boolean)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(' ')
  return {
    label: clean || id,
    shortLabel: clean || id,
    color: '#8b5cf6'
  }
}

export function normalizeProviderId(id: string): string {
  const lower = id.trim().toLowerCase()
  if (lower === 'agy') return 'antigravity'
  return lower
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

interface ParsedAccountInfo {
  connected: boolean
  accountLabel?: string
  plan?: string
}

function extractConnectedProviders(raw: unknown): Map<string, ParsedAccountInfo> {
  const map = new Map<string, ParsedAccountInfo>()
  const root = asObj(raw)
  if (!root) return map

  const activeClaudeId =
    typeof root.activeClaudeId === 'string'
      ? root.activeClaudeId
      : typeof root.activeClaudeAccountId === 'string'
        ? root.activeClaudeAccountId
        : null
  const activeCodexId =
    typeof root.activeCodexId === 'string'
      ? root.activeCodexId
      : typeof root.activeCodexAccountId === 'string'
        ? root.activeCodexAccountId
        : null

  const parseMulti = (
    providerId: string,
    arr: unknown,
    activeId: string | null
  ): void => {
    if (!Array.isArray(arr) || arr.length === 0) return
    const items = arr.map(asObj).filter((x): x is Record<string, unknown> => x !== null)
    if (items.length === 0) return
    const active =
      items.find(
        (o) =>
          o.active === true ||
          o.isActive === true ||
          (activeId !== null && String(o.id ?? o.accountId ?? '') === activeId)
      ) ?? items[0]
    const label = String(
      active.displayName || active.label || active.name || active.email || active.accountName || ''
    ).trim()
    const plan =
      typeof active.plan === 'string'
        ? active.plan
        : typeof active.subscriptionType === 'string'
          ? active.subscriptionType
          : undefined
    map.set(providerId, {
      connected: true,
      ...(label ? { accountLabel: label } : {}),
      ...(plan ? { plan } : {})
    })
  }

  parseMulti('claude', root.claude ?? root.claudeAccounts, activeClaudeId)
  parseMulti('codex', root.codex ?? root.codexAccounts, activeCodexId)

  const rl = asObj(root.rateLimits) ?? {}
  const agyArr = Array.isArray(rl.antigravityAccounts)
    ? rl.antigravityAccounts
    : Array.isArray(root.antigravityAccounts)
      ? root.antigravityAccounts
      : []
  parseMulti('antigravity', agyArr, null)

  const singleKeys: Array<[string, string]> = [
    ['copilot', 'copilot'],
    ['gemini', 'gemini'],
    ['cursor', 'cursor'],
    ['deepseek', 'deepseek'],
    ['kimi', 'kimi'],
    ['minimax', 'minimax'],
    ['grok', 'grok'],
    ['opencodeGo', 'opencode'],
    ['zcodePlan', 'zcode']
  ]
  for (const [rlKey, providerId] of singleKeys) {
    const val = asObj(rl[rlKey])
    if (
      val &&
      (val.available !== false ||
        val.plan ||
        val.fiveHour ||
        val.sevenDay ||
        val.status ||
        val.email)
    ) {
      const plan =
        typeof val.plan === 'string'
          ? val.plan
          : typeof val.status === 'string'
            ? val.status
            : undefined
      const accountLabel =
        typeof val.email === 'string'
          ? val.email
          : typeof val.accountLabel === 'string'
            ? val.accountLabel
            : undefined
      map.set(providerId, {
        connected: true,
        ...(accountLabel ? { accountLabel } : {}),
        ...(plan ? { plan } : {})
      })
    }
  }

  return map
}

const DEFAULT_FALLBACK_PROVIDERS: AiProviderInfo[] = [
  {
    id: 'claude',
    label: 'Claude',
    shortLabel: 'Claude',
    color: '#d97757',
    connected: false,
    installed: true,
    chatSupported: true,
    disabled: false
  },
  {
    id: 'codex',
    label: 'Codex',
    shortLabel: 'Codex',
    color: '#10a37f',
    connected: false,
    installed: true,
    chatSupported: true,
    disabled: false
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    shortLabel: 'AGY',
    color: '#6366f1',
    connected: false,
    installed: true,
    chatSupported: true,
    disabled: false
  },
  {
    id: 'gemini',
    label: 'Gemini',
    shortLabel: 'Gemini',
    color: '#4285f4',
    connected: false,
    installed: true,
    chatSupported: false,
    disabled: false
  }
]

const inFlightModelRequests = new Map<string, Promise<AgentSessionModelOption[]>>()

export interface AiCatalogStoreState {
  providers: AiProviderInfo[]
  modelsByProvider: Record<string, AgentSessionModelOption[]>
  loadingProviders: boolean
  loadingModels: Record<string, boolean>
  hostDefaultAgent: string | null
  lastLoadedAt: number | null

  refreshProviders: (opts?: { forceRefresh?: boolean; worktreeId?: string }) => Promise<void>
  ensureModels: (
    providerId: string,
    opts?: { worktreeSelector?: string; force?: boolean }
  ) => Promise<AgentSessionModelOption[]>
  getFallbackModels: (providerId: string) => AgentSessionModelOption[]
  reset: () => void
}

export const useAiCatalogStore = create<AiCatalogStoreState>((set, get) => ({
  providers: DEFAULT_FALLBACK_PROVIDERS,
  modelsByProvider: {},
  loadingProviders: false,
  loadingModels: {},
  hostDefaultAgent: null,
  lastLoadedAt: null,

  refreshProviders: async (opts) => {
    const connStatus = useConnectionStore.getState().status
    if (connStatus !== 'connected') return
    if (get().loadingProviders && !opts?.forceRefresh) return

    set({ loadingProviders: true })
    try {
      if (opts?.forceRefresh) {
        await agentLaunchApi
          .refreshAgents(opts.worktreeId ? { worktreeId: opts.worktreeId } : {})
          .catch(() => {})
      }

      const [accountsRes, installedRes, launchSettingsRes, chatAgentsRes] =
        await Promise.allSettled([
          settingsApi.listAccounts(false),
          agentLaunchApi.installedAgents(opts?.worktreeId ? { worktreeId: opts.worktreeId } : {}),
          agentLaunchApi.getAgentLaunchSettings(),
          agentApi.listAgents()
        ])

      const connectedMap =
        accountsRes.status === 'fulfilled'
          ? extractConnectedProviders(accountsRes.value)
          : new Map<string, ParsedAccountInfo>()

      const installedSet = new Set<string>()
      const disabledSet = new Set<string>()
      let hostDefaultAgent: string | null = get().hostDefaultAgent

      if (installedRes.status === 'fulfilled' && installedRes.value) {
        if (Array.isArray(installedRes.value.agents)) {
          for (const a of installedRes.value.agents) {
            if (typeof a === 'string' && a.trim()) installedSet.add(a.trim())
          }
        }
        if (Array.isArray(installedRes.value.settings?.disabledTuiAgents)) {
          for (const a of installedRes.value.settings!.disabledTuiAgents!) {
            if (typeof a === 'string') disabledSet.add(a)
          }
        }
        if (typeof installedRes.value.settings?.defaultTuiAgent === 'string') {
          hostDefaultAgent = installedRes.value.settings.defaultTuiAgent
        }
      }

      if (launchSettingsRes.status === 'fulfilled' && launchSettingsRes.value?.settings) {
        const s = launchSettingsRes.value.settings
        if (Array.isArray(s.disabledTuiAgents)) {
          for (const a of s.disabledTuiAgents) {
            if (typeof a === 'string') disabledSet.add(a)
          }
        }
        if (typeof s.defaultTuiAgent === 'string' && s.defaultTuiAgent) {
          hostDefaultAgent = s.defaultTuiAgent
        }
      }

      const chatSupportedSet = new Set<string>()
      if (chatAgentsRes.status === 'fulfilled' && Array.isArray(chatAgentsRes.value?.agents)) {
        for (const a of chatAgentsRes.value.agents) {
          if (a?.agent) chatSupportedSet.add(a.agent)
        }
      }

      // Union all discovered IDs, preserving canonical IDs without duplicating agy/antigravity
      const allIds = new Set<string>()
      for (const id of connectedMap.keys()) allIds.add(id)
      for (const id of installedSet) allIds.add(id)
      for (const id of chatSupportedSet) allIds.add(id)

      // If host returned nothing (e.g. older host), retain standard providers
      if (allIds.size === 0) {
        for (const p of DEFAULT_FALLBACK_PROVIDERS) allIds.add(p.id)
      }

      // Collapse 'agy' into 'antigravity' only if 'antigravity' is also present
      if (allIds.has('agy') && allIds.has('antigravity')) {
        if (installedSet.has('agy')) installedSet.add('antigravity')
        if (chatSupportedSet.has('agy')) chatSupportedSet.add('antigravity')
        allIds.delete('agy')
      }

      const providers: AiProviderInfo[] = Array.from(allIds).map((id) => {
        const norm = normalizeProviderId(id)
        const meta = getProviderMeta(id)
        const acc = connectedMap.get(id) ?? connectedMap.get(norm)
        const installed = installedSet.has(id) || (id === 'antigravity' && installedSet.has('agy'))
        const chatSupported =
          chatSupportedSet.has(id) || (id === 'antigravity' && chatSupportedSet.has('agy'))
        const disabled = disabledSet.has(id) || disabledSet.has(norm)
        return {
          id,
          label: meta.label,
          shortLabel: meta.shortLabel,
          color: meta.color,
          connected: Boolean(acc?.connected),
          installed,
          chatSupported,
          disabled,
          ...(acc?.accountLabel ? { accountLabel: acc.accountLabel } : {}),
          ...(acc?.plan ? { plan: acc.plan } : {})
        }
      })

      providers.sort((a, b) => {
        if (a.disabled !== b.disabled) return a.disabled ? 1 : -1
        const aScore = (a.connected ? 4 : 0) + (a.installed ? 2 : 0) + (a.chatSupported ? 1 : 0)
        const bScore = (b.connected ? 4 : 0) + (b.installed ? 2 : 0) + (b.chatSupported ? 1 : 0)
        if (aScore !== bScore) return bScore - aScore
        if (hostDefaultAgent) {
          if (a.id === hostDefaultAgent) return -1
          if (b.id === hostDefaultAgent) return 1
        }
        return a.label.localeCompare(b.label)
      })

      set({
        providers,
        hostDefaultAgent,
        lastLoadedAt: Date.now()
      })
    } finally {
      set({ loadingProviders: false })
    }
  },

  ensureModels: async (providerId, opts) => {
    const id = providerId.trim()
    if (!id) return []
    const existing = get().modelsByProvider[id]
    if (existing && existing.length > 0 && !opts?.force) {
      return existing
    }
    const connStatus = useConnectionStore.getState().status
    if (connStatus !== 'connected') {
      return get().getFallbackModels(id)
    }

    const cacheKey = `${id}::${opts?.worktreeSelector ?? ''}`
    const existingPromise = inFlightModelRequests.get(cacheKey)
    if (existingPromise && !opts?.force) {
      return existingPromise
    }

    set((s) => ({ loadingModels: { ...s.loadingModels, [id]: true } }))

    const req = (async () => {
      try {
        const res = await agentApi.modelCatalog(id, undefined, opts?.worktreeSelector)
        const rawList =
          res && typeof res === 'object' && Array.isArray((res as { models?: unknown[] }).models)
            ? ((res as { models: unknown[] }).models as AgentSessionModelOption[])
            : []
        const clean = rawList.filter((m) => m && typeof m.id === 'string' && m.id.trim().length > 0)
        const finalModels = clean.length > 0 ? clean : get().getFallbackModels(id)
        set((s) => ({
          modelsByProvider: { ...s.modelsByProvider, [id]: finalModels }
        }))
        return finalModels
      } catch {
        const fallback = get().getFallbackModels(id)
        if (fallback.length > 0) {
          set((s) => ({
            modelsByProvider: { ...s.modelsByProvider, [id]: fallback }
          }))
        }
        return fallback
      } finally {
        inFlightModelRequests.delete(cacheKey)
        set((s) => ({ loadingModels: { ...s.loadingModels, [id]: false } }))
      }
    })()

    inFlightModelRequests.set(cacheKey, req)
    return req
  },

  getFallbackModels: (providerId) => {
    const norm = normalizeProviderId(providerId)
    return FALLBACK_MODELS_BY_PROVIDER[norm] ?? []
  },

  reset: () =>
    set({
      providers: DEFAULT_FALLBACK_PROVIDERS,
      modelsByProvider: {},
      loadingProviders: false,
      loadingModels: {},
      hostDefaultAgent: null,
      lastLoadedAt: null
    })
}))

/**
 * React hook that ensures connected providers and active provider's models are loaded
 * whenever connected to the remote host.
 */
export function useAiCatalog(opts?: {
  activeProvider?: string
  worktreeSelector?: string
  worktreeId?: string
  enabled?: boolean
}) {
  const enabled = opts?.enabled ?? true
  const connStatus = useConnectionStore((s) => s.status)
  const providers = useAiCatalogStore((s) => s.providers)
  const modelsByProvider = useAiCatalogStore((s) => s.modelsByProvider)
  const loadingProviders = useAiCatalogStore((s) => s.loadingProviders)
  const loadingModels = useAiCatalogStore((s) => s.loadingModels)
  const hostDefaultAgent = useAiCatalogStore((s) => s.hostDefaultAgent)
  const lastLoadedAt = useAiCatalogStore((s) => s.lastLoadedAt)
  const refreshProviders = useAiCatalogStore((s) => s.refreshProviders)
  const ensureModels = useAiCatalogStore((s) => s.ensureModels)
  const getFallbackModels = useAiCatalogStore((s) => s.getFallbackModels)

  useEffect(() => {
    if (!enabled || connStatus !== 'connected') return
    const stale = !lastLoadedAt || Date.now() - lastLoadedAt > 60_000
    if (stale) {
      void refreshProviders({ worktreeId: opts?.worktreeId })
    }
  }, [enabled, connStatus, lastLoadedAt, refreshProviders, opts?.worktreeId])

  useEffect(() => {
    if (!enabled || connStatus !== 'connected' || !opts?.activeProvider) return
    void ensureModels(opts.activeProvider, { worktreeSelector: opts.worktreeSelector })
  }, [enabled, connStatus, opts?.activeProvider, opts?.worktreeSelector, ensureModels])

  return {
    providers,
    modelsByProvider,
    loadingProviders,
    loadingModels,
    hostDefaultAgent,
    refreshProviders,
    ensureModels,
    getFallbackModels
  }
}
