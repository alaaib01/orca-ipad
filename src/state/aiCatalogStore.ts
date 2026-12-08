import { useEffect } from 'react'
import { create } from 'zustand'
import {
  agentApi,
  agentLaunchApi,
  orcaRpc,
  settingsApi,
  type AgentSessionModelOption,
  type RegisteredStructuredAgent
} from '@/rpc'
import { useConnectionStore } from './connectionStore'
import { parseAgentLaunchDefaults, type AgentLaunchDefaults } from './agentLaunchDefaults'

export interface AiProviderInfo {
  id: string
  label: string
  shortLabel: string
  color: string
  connected: boolean
  installed: boolean
  chatSupported: boolean
  structuredCapabilities?: RegisteredStructuredAgent['capabilities']
  disabled: boolean
  accountLabel?: string
  plan?: string
}

export interface ProviderModelCatalogState {
  origin: 'unknown' | 'live-session' | 'probe'
  models: AgentSessionModelOption[]
  listingInProgress: boolean
  fastModeSupport?: { supported: boolean; reason?: string }
  unavailableReason?: string
  fetchedAt?: number
}

interface ProviderMeta {
  label: string
  shortLabel: string
  color: string
}

const PROVIDER_META: Record<string, ProviderMeta> = {
  claude: { label: 'Claude', shortLabel: 'Claude', color: '#d97757' },
  'claude-agent-teams': { label: 'Claude Teams', shortLabel: 'Teams', color: '#d97757' },
  codex: { label: 'Codex', shortLabel: 'Codex', color: '#10a37f' },
  antigravity: { label: 'Antigravity', shortLabel: 'AGY', color: '#6366f1' },
  agy: { label: 'Antigravity', shortLabel: 'AGY', color: '#6366f1' },
  gemini: { label: 'Gemini', shortLabel: 'Gemini', color: '#4285f4' },
  copilot: { label: 'GitHub Copilot', shortLabel: 'Copilot', color: '#8b5cf6' },
  cursor: { label: 'Cursor', shortLabel: 'Cursor', color: '#0ea5e9' },
  opencode: { label: 'OpenCode', shortLabel: 'OpenCode', color: '#14b8a6' },
  opencode2: { label: 'OpenCode 2', shortLabel: 'OpenCode2', color: '#14b8a6' },
  'opencode-go': { label: 'OpenCode Go', shortLabel: 'OpenCode', color: '#14b8a6' },
  deepseek: { label: 'DeepSeek', shortLabel: 'DeepSeek', color: '#3b82f6' },
  kimi: { label: 'Kimi', shortLabel: 'Kimi', color: '#06b6d4' },
  kiro: { label: 'Kiro', shortLabel: 'Kiro', color: '#8b5cf6' },
  minimax: { label: 'MiniMax', shortLabel: 'MiniMax', color: '#ec4899' },
  grok: { label: 'Grok', shortLabel: 'Grok', color: '#a1a1aa' },
  amp: { label: 'Amp', shortLabel: 'Amp', color: '#f59e0b' },
  aider: { label: 'Aider', shortLabel: 'Aider', color: '#22c55e' },
  goose: { label: 'Goose', shortLabel: 'Goose', color: '#eab308' },
  pi: { label: 'Pi', shortLabel: 'Pi', color: '#a855f7' },
  omp: { label: 'OMP', shortLabel: 'OMP', color: '#a855f7' },
  hermes: { label: 'Hermes', shortLabel: 'Hermes', color: '#f97316' },
  droid: { label: 'Droid', shortLabel: 'Droid', color: '#22c55e' },
  'qwen-code': { label: 'Qwen Code', shortLabel: 'Qwen', color: '#6366f1' },
  cline: { label: 'Cline', shortLabel: 'Cline', color: '#06b6d4' },
  devin: { label: 'Devin', shortLabel: 'Devin', color: '#3b82f6' },
  codebuddy: { label: 'CodeBuddy', shortLabel: 'CodeBuddy', color: '#10b981' },
  zcode: { label: 'ZCode', shortLabel: 'ZCode', color: '#f97316' }
}

/**
 * Exact `orca-new` per-agent chat permission modes
 * (mirrored from `src/shared/agent-launch/permissions/agent-chat-permission-support.ts`).
 * `null` means the agent asks no approvals and runs with every tool it has.
 */
export type OrcaPermissionChoice = 'own' | 'ask' | 'accept-edits' | 'auto' | 'full-access'
export type OrcaPermissionMode = Exclude<OrcaPermissionChoice, 'own'>

const CLAUDE_MODES: readonly OrcaPermissionMode[] = ['ask', 'accept-edits', 'auto', 'full-access']
const CODEX_MODES: readonly OrcaPermissionMode[] = ['ask', 'auto', 'full-access']
const ACP_MODES: readonly OrcaPermissionMode[] = ['ask', 'full-access']
const EDIT_ACCEPTING_MODES: readonly OrcaPermissionMode[] = ['ask', 'accept-edits', 'full-access']

const CHAT_PERMISSION_MODES_BY_AGENT: Record<string, readonly OrcaPermissionMode[] | null> = {
  claude: CLAUDE_MODES,
  'claude-agent-teams': CLAUDE_MODES,
  codex: CODEX_MODES,
  antigravity: CLAUDE_MODES,
  agy: CLAUDE_MODES,
  copilot: CODEX_MODES,
  kimi: CODEX_MODES,
  goose: CODEX_MODES,
  droid: CODEX_MODES,
  hermes: EDIT_ACCEPTING_MODES,
  'qwen-code': CLAUDE_MODES,
  devin: CLAUDE_MODES,
  codebuddy: CLAUDE_MODES,
  grok: ACP_MODES,
  opencode: ACP_MODES,
  opencode2: ACP_MODES,
  omp: ACP_MODES,
  cursor: ACP_MODES,
  kiro: ACP_MODES,
  kilo: ACP_MODES,
  'mimo-code': ACP_MODES,
  gemini: ACP_MODES,
  cline: ACP_MODES,
  dsh: ACP_MODES,
  pi: null,
  aug: null
}

/** Exact `orca-new` chat permission choices for an agent (including `'own'` = Agent default). */
export function getChatPermissionChoicesForProvider(
  agentId: string,
  opts?: { supportsAutoMode?: boolean }
): OrcaPermissionChoice[] | null {
  const key = normalizeProviderId(agentId)
  const raw = key in CHAT_PERMISSION_MODES_BY_AGENT ? CHAT_PERMISSION_MODES_BY_AGENT[key] : ACP_MODES
  if (raw === null) return null
  const filtered =
    opts?.supportsAutoMode === false ? raw.filter((m) => m !== 'auto') : [...raw]
  return ['own', ...filtered]
}

/** Exact `orca-new` terminal launch permission choices for an agent. */
export function getTerminalPermissionChoicesForProvider(
  agentId: string
): OrcaPermissionChoice[] {
  const key = normalizeProviderId(agentId)
  const chatModes = CHAT_PERMISSION_MODES_BY_AGENT[key]
  if (chatModes === null) return ['own']
  return ['own', ...(chatModes ?? ACP_MODES)]
}

/** Exact `orca-new` agents that support native Build/Plan interactionMode. */
const INTERACTION_MODE_AGENTS = new Set([
  'claude',
  'claude-agent-teams',
  'codex',
  'antigravity',
  'agy',
  'opencode',
  'opencode2',
  'cursor',
  'copilot',
  'gemini',
  'kiro'
])

export function providerSupportsInteractionMode(agentId: string): boolean {
  return INTERACTION_MODE_AGENTS.has(normalizeProviderId(agentId))
}

/**
 * Returns the exact `orca-new` effort choices for a model and surface.
 * Note: `orca-new`'s `AgentSessionOptionChoice` uses `{ value, label }` (not `{ id, label }`),
 * and `chatEfforts` are ADDITIONAL structured-chat choices appended to `model.efforts`.
 * - For `chat`: `[...(model.efforts ?? []), ...(model.chatEfforts ?? [])]` deduplicated.
 * - For `terminal`: `model.efforts ?? []` ONLY (never `chatEfforts`, per `orca-new`).
 */
import { mergeHostModelCatalogs } from './effortDerivation'
export { getEffortsForModel, deriveEffortState } from './effortDerivation'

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
  const INACTIVE_STATUS_RE =
    /^(unavailable|unconfigured|not[_ -]?configured|not[_ -]?signed[_ -]?in|not[_ -]?installed|disconnected|inactive|disabled|none|idle|error|failed|missing)$/i

  for (const [rlKey, providerId] of singleKeys) {
    const val = asObj(rl[rlKey])
    if (!val) continue
    if (
      val.available === false ||
      val.connected === false ||
      val.signedIn === false ||
      val.authenticated === false ||
      val.configured === false ||
      val.installed === false
    ) {
      continue
    }
    const statusStr = typeof val.status === 'string' ? val.status.trim() : ''
    if (statusStr && INACTIVE_STATUS_RE.test(statusStr)) continue
    if (typeof val.error === 'string' && val.error.trim()) continue

    const planStr = typeof val.plan === 'string' ? val.plan.trim() : ''
    const hasPositiveSignal =
      val.available === true ||
      val.connected === true ||
      val.signedIn === true ||
      val.authenticated === true ||
      Boolean(val.fiveHour) ||
      Boolean(val.sevenDay) ||
      Boolean(val.email) ||
      Boolean(val.accountLabel) ||
      (Boolean(planStr) && !INACTIVE_STATUS_RE.test(planStr)) ||
      (Boolean(statusStr) && !INACTIVE_STATUS_RE.test(statusStr))
    if (!hasPositiveSignal) continue

    const plan =
      planStr && !INACTIVE_STATUS_RE.test(planStr)
        ? planStr
        : statusStr && !INACTIVE_STATUS_RE.test(statusStr)
          ? statusStr
          : undefined
    const accountLabel =
      typeof val.email === 'string' && val.email.trim()
        ? val.email.trim()
        : typeof val.accountLabel === 'string' && val.accountLabel.trim()
          ? val.accountLabel.trim()
          : undefined
    map.set(providerId, {
      connected: true,
      ...(accountLabel ? { accountLabel } : {}),
      ...(plan ? { plan } : {})
    })
  }

  return map
}

function parseModelCatalogResult(raw: unknown): ProviderModelCatalogState {
  const obj = asObj(raw)
  if (!obj) {
    return { origin: 'unknown', models: [], listingInProgress: false }
  }
  const originRaw = obj.origin
  const origin: ProviderModelCatalogState['origin'] =
    originRaw === 'live-session' || originRaw === 'probe' ? originRaw : 'unknown'
  const rawModels = Array.isArray(obj.models) ? obj.models : []
  const models = rawModels.filter((m): m is AgentSessionModelOption => {
    if (!m || typeof m !== 'object') return false
    const id = typeof (m as { id?: unknown }).id === 'string' ? (m as { id: string }).id.trim() : ''
    if (!id) return false
    const label =
      typeof (m as { label?: unknown }).label === 'string' ? (m as { label: string }).label : ''
    // Filter out fast-mode model variants (e.g. `*-fast`, `(Fast)`, `Fast Mode`)
    if (/(^|[-_:\s/])fast($|[\s)\]])/i.test(id) || /\bfast\b/i.test(label)) {
      return false
    }
    return true
  })
  const unavailObj = asObj(obj.unavailable)
  const unavailableReason =
    typeof unavailObj?.message === 'string'
      ? unavailObj.message
      : typeof unavailObj?.reason === 'string'
        ? unavailObj.reason
        : undefined
  return {
    origin,
    models,
    listingInProgress: obj.listingInProgress === true,
    ...(asObj(obj.fastModeSupport)
      ? { fastModeSupport: obj.fastModeSupport as { supported: boolean; reason?: string } }
      : {}),
    ...(unavailableReason ? { unavailableReason } : {}),
    ...(typeof obj.fetchedAt === 'number' ? { fetchedAt: obj.fetchedAt } : {})
  }
}

const inFlightModelRequests = new Map<string, Promise<AgentSessionModelOption[]>>()

export interface AiCatalogStoreState {
  providers: AiProviderInfo[]
  modelsByProvider: Record<string, AgentSessionModelOption[]>
  catalogByProvider: Record<string, ProviderModelCatalogState>
  loadingProviders: boolean
  loadingModels: Record<string, boolean>
  hostDefaultAgent: string | null
  hostPermissionDefault: OrcaPermissionChoice | null
  hostPermissionOverrides: Record<string, OrcaPermissionChoice>
  /** Per-agent default model/effort mirrored from the host (`agentChoices.defaults`). */
  hostLaunchChoices: AgentLaunchDefaults
  lastLoadedAt: number | null

  setHostLaunchChoices: (choices: AgentLaunchDefaults) => void
  refreshProviders: (opts?: { forceRefresh?: boolean; worktreeId?: string }) => Promise<void>
  ensureModels: (
    providerId: string,
    opts?: {
      worktreeSelector?: string
      sessionId?: string
      selectedModel?: string
      force?: boolean
    }
  ) => Promise<AgentSessionModelOption[]>
  getFallbackModels: (providerId: string) => AgentSessionModelOption[]
  reset: () => void
}

export const useAiCatalogStore = create<AiCatalogStoreState>((set, get) => ({
  providers: [],
  modelsByProvider: {},
  catalogByProvider: {},
  loadingProviders: false,
  loadingModels: {},
  hostDefaultAgent: null,
  hostPermissionDefault: null,
  hostPermissionOverrides: {},
  hostLaunchChoices: {},
  lastLoadedAt: null,

  setHostLaunchChoices: (choices) => set({ hostLaunchChoices: choices }),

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
          agentApi.listRegisteredAgents()
        ])

      const connectedMap =
        accountsRes.status === 'fulfilled'
          ? extractConnectedProviders(accountsRes.value)
          : new Map<string, ParsedAccountInfo>()

      const installedSet = new Set<string>()
      const disabledSet = new Set<string>()
      let hostDefaultAgent: string | null = get().hostDefaultAgent
      let hostPermissionDefault: OrcaPermissionChoice | null = get().hostPermissionDefault
      const hostPermissionOverrides: Record<string, OrcaPermissionChoice> = {
        ...get().hostPermissionOverrides
      }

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
        const s = launchSettingsRes.value.settings as Record<string, unknown>
        if (Array.isArray(s.disabledTuiAgents)) {
          for (const a of s.disabledTuiAgents) {
            if (typeof a === 'string') disabledSet.add(a)
          }
        }
        if (typeof s.defaultTuiAgent === 'string' && s.defaultTuiAgent) {
          hostDefaultAgent = s.defaultTuiAgent
        }
        if (typeof s.agentPermissionDefault === 'string') {
          hostPermissionDefault = s.agentPermissionDefault as OrcaPermissionChoice
        }
        if (s.agentPermissionOverrides && typeof s.agentPermissionOverrides === 'object') {
          for (const [k, v] of Object.entries(s.agentPermissionOverrides as Record<string, unknown>)) {
            if (typeof v === 'string') {
              hostPermissionOverrides[k] = v as OrcaPermissionChoice
            }
          }
        }
      }

      let hostLaunchChoices = get().hostLaunchChoices
      if (launchSettingsRes.status === 'fulfilled' && launchSettingsRes.value?.settings) {
        hostLaunchChoices = parseAgentLaunchDefaults(launchSettingsRes.value.settings)
      }

      const chatSupportedSet = new Set<string>()
      const structuredCapabilities = new Map<string, RegisteredStructuredAgent['capabilities']>()
      if (chatAgentsRes.status === 'fulfilled' && Array.isArray(chatAgentsRes.value)) {
        for (const a of chatAgentsRes.value) {
          if (a?.agent) {
            chatSupportedSet.add(a.agent)
            if (a.capabilities) structuredCapabilities.set(normalizeProviderId(a.agent), a.capabilities)
          }
        }
      }

      // Only list ACTIVE providers reported by orca-new: installed CLIs/chat programs or active accounts.
      const allIds = new Set<string>()
      for (const id of connectedMap.keys()) allIds.add(id)
      for (const id of installedSet) allIds.add(id)

      if (allIds.has('agy') && allIds.has('antigravity')) {
        if (installedSet.has('agy')) installedSet.add('antigravity')
        if (chatSupportedSet.has('agy')) chatSupportedSet.add('antigravity')
        allIds.delete('agy')
      }

      const providers: AiProviderInfo[] = Array.from(allIds)
        .map((id) => {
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
            structuredCapabilities: structuredCapabilities.get(norm),
            disabled,
            ...(acc?.accountLabel ? { accountLabel: acc.accountLabel } : {}),
            ...(acc?.plan ? { plan: acc.plan } : {})
          }
        })
        .filter((p) => !p.disabled && (p.connected || p.installed))

      providers.sort((a, b) => {
        if (hostDefaultAgent) {
          if (a.id === hostDefaultAgent) return -1
          if (b.id === hostDefaultAgent) return 1
        }
        const aScore = (a.connected ? 4 : 0) + (a.installed ? 2 : 0) + (a.chatSupported ? 1 : 0)
        const bScore = (b.connected ? 4 : 0) + (b.installed ? 2 : 0) + (b.chatSupported ? 1 : 0)
        if (aScore !== bScore) return bScore - aScore
        return a.label.localeCompare(b.label)
      })

      set({
        providers,
        hostDefaultAgent,
        hostPermissionDefault,
        hostPermissionOverrides,
        hostLaunchChoices,
        lastLoadedAt: Date.now()
      })
    } finally {
      set({ loadingProviders: false })
    }
  },

  ensureModels: async (providerId, opts) => {
    const id = providerId.trim()
    if (!id) return []
    const existingCatalog = get().catalogByProvider[id]
    const existing = get().modelsByProvider[id]
    if (
      !opts?.force &&
      !opts?.selectedModel &&
      existing &&
      existing.length > 0 &&
      existingCatalog?.origin !== 'unknown' &&
      !existingCatalog?.listingInProgress
    ) {
      return existing
    }
    const connStatus = useConnectionStore.getState().status
    if (connStatus !== 'connected') {
      return existing ?? []
    }

    const cacheKey = `${id}::${opts?.worktreeSelector ?? ''}::${opts?.selectedModel ?? ''}::${opts?.force ? '1' : '0'}`
    const existingPromise = inFlightModelRequests.get(cacheKey)
    if (existingPromise) {
      return existingPromise
    }

    set((s) => ({ loadingModels: { ...s.loadingModels, [id]: true } }))

    const req = (async () => {
      try {
        const supportsRelist = orcaRpc.hasServerCapability('agent-session.model-catalog.relist.v1')
        const firstRaw = await agentApi.modelCatalog(id, opts?.sessionId, opts?.worktreeSelector, {
          waitForListing: true,
          ...(opts?.force && supportsRelist ? { relist: true } : {}),
          ...(opts?.selectedModel ? { selectedModel: opts.selectedModel } : {})
        })
        let parsed = parseModelCatalogResult(firstRaw)

        // Per orca-new contract: if waitExpired or listingInProgress with empty models, follow up once waiting for listing.
        const firstObj = asObj(firstRaw)
        if (
          (parsed.models.length === 0 && parsed.listingInProgress) ||
          firstObj?.waitExpired === true
        ) {
          const secondRaw = await agentApi
            .modelCatalog(id, opts?.sessionId, opts?.worktreeSelector, {
              waitForListing: true,
              ...(opts?.selectedModel ? { selectedModel: opts.selectedModel } : {})
            })
            .catch(() => null)
          if (secondRaw) {
            const secondParsed = parseModelCatalogResult(secondRaw)
            if (secondParsed.models.length > 0 || parsed.models.length === 0) {
              parsed = secondParsed
            }
          }
        }

        // A session-scoped read serves only that session's catalog (often just the live model,
        // without efforts). Also read the host's full session-less catalog and merge the two.
        let fullModels: AgentSessionModelOption[] = []
        if (opts?.sessionId) {
          const fullRaw = await agentApi
            .modelCatalog(id, undefined, opts?.worktreeSelector, {
              waitForListing: true,
              ...(opts?.selectedModel ? { selectedModel: opts.selectedModel } : {})
            })
            .catch(() => null)
          if (fullRaw) fullModels = parseModelCatalogResult(fullRaw).models
        }
        parsed = {
          ...parsed,
          models: mergeHostModelCatalogs(
            id,
            opts?.sessionId ? fullModels : parsed.models,
            opts?.sessionId ? parsed.models : []
          )
        }

        set((s) => ({
          catalogByProvider: { ...s.catalogByProvider, [id]: parsed },
          modelsByProvider: {
            ...s.modelsByProvider,
            // Only replace cached models if we got real models or had none before
            [id]: parsed.models.length > 0 ? parsed.models : (s.modelsByProvider[id] ?? [])
          }
        }))
        return parsed.models.length > 0 ? parsed.models : (get().modelsByProvider[id] ?? [])
      } catch {
        return get().modelsByProvider[id] ?? []
      } finally {
        inFlightModelRequests.delete(cacheKey)
        set((s) => ({ loadingModels: { ...s.loadingModels, [id]: false } }))
      }
    })()

    inFlightModelRequests.set(cacheKey, req)
    return req
  },

  // No fabricated hardcoded models — always rely on real host catalogs from orca-new
  getFallbackModels: () => [],

  reset: () =>
    set({
      providers: [],
      modelsByProvider: {},
      catalogByProvider: {},
      loadingProviders: false,
      loadingModels: {},
      hostDefaultAgent: null,
      hostPermissionDefault: null,
      hostPermissionOverrides: {},
      hostLaunchChoices: {},
      lastLoadedAt: null
    })
}))

/**
 * React hook that ensures connected providers and active provider's live models from orca-new
 * are loaded whenever connected to the remote host.
 */
export function useAiCatalog(opts?: {
  activeProvider?: string
  selectedModel?: string
  sessionId?: string
  worktreeSelector?: string
  worktreeId?: string
  enabled?: boolean
}) {
  const enabled = opts?.enabled ?? true
  const connStatus = useConnectionStore((s) => s.status)
  const providers = useAiCatalogStore((s) => s.providers)
  const modelsByProvider = useAiCatalogStore((s) => s.modelsByProvider)
  const catalogByProvider = useAiCatalogStore((s) => s.catalogByProvider)
  const loadingProviders = useAiCatalogStore((s) => s.loadingProviders)
  const loadingModels = useAiCatalogStore((s) => s.loadingModels)
  const hostDefaultAgent = useAiCatalogStore((s) => s.hostDefaultAgent)
  const hostPermissionDefault = useAiCatalogStore((s) => s.hostPermissionDefault)
  const hostPermissionOverrides = useAiCatalogStore((s) => s.hostPermissionOverrides)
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
    void ensureModels(opts.activeProvider, {
      worktreeSelector: opts.worktreeSelector,
      sessionId: opts.sessionId
    })
  }, [enabled, connStatus, opts?.activeProvider, opts?.worktreeSelector, opts?.sessionId, ensureModels])

  // If the selected model reports effortsKnown === false, query per-model efforts via orca-new
  useEffect(() => {
    if (!enabled || connStatus !== 'connected' || !opts?.activeProvider || !opts?.selectedModel) {
      return
    }
    const list = modelsByProvider[opts.activeProvider] ?? []
    const match = list.find((m) => m.id === opts.selectedModel)
    if (match?.effortsKnown === false) {
      void ensureModels(opts.activeProvider, {
        worktreeSelector: opts.worktreeSelector,
        sessionId: opts.sessionId,
        selectedModel: opts.selectedModel
      })
    }
  }, [
    enabled,
    connStatus,
    opts?.activeProvider,
    opts?.selectedModel,
    opts?.worktreeSelector,
    opts?.sessionId,
    modelsByProvider,
    ensureModels
  ])

  return {
    providers,
    modelsByProvider,
    catalogByProvider,
    loadingProviders,
    loadingModels,
    hostDefaultAgent,
    hostPermissionDefault,
    hostPermissionOverrides,
    refreshProviders,
    ensureModels,
    getFallbackModels
  }
}
