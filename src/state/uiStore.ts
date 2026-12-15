import { create } from 'zustand'
import { DEFAULT_FORK_FEATURE_FLAGS, type ForkFeatureFlags } from '../rpc/types'
import {
  DEFAULT_TERMINAL_VISUAL_SETTINGS,
  resolveTerminalTheme,
  synthesizeAppPaletteFromTerminal,
  type TerminalVisualSettings
} from '../workbench/terminalThemes'

export type ThemePreference = 'dark' | 'light' | 'system'
export type AppSurfaceStyle =
  | 'default'
  | 'match-terminal'
  | 'midnight'
  | 'slate'
  | 'high-contrast'
export type AccentColorId =
  | 'mono'
  | 'blue'
  | 'violet'
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'cyan'
export type SidebarAppearanceMode = 'default' | 'match-terminal' | 'tinted'
export type ChatWidthMode = 'comfortable' | 'wide' | 'full'

export interface AppearanceSettings {
  surfaceStyle: AppSurfaceStyle
  accentColor: AccentColorId
  sidebarAppearanceMode: SidebarAppearanceMode
  sidebarTintColor: string
  sidebarTintOpacity: number
  chatWidth: ChatWidthMode
  chatFontSize: number
  chatCodeFontSize: number
  chatLineHeight: number
  chatMatchTerminal: boolean
  uiScale: number
  uiFont: 'geist' | 'system'
  density: 'comfortable' | 'compact'
  reduceEffects: boolean
  editorFontSize: number
}

export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = {
  surfaceStyle: 'default',
  accentColor: 'mono',
  sidebarAppearanceMode: 'default',
  sidebarTintColor: '#18181b',
  sidebarTintOpacity: 0.14,
  chatWidth: 'comfortable',
  chatFontSize: 13.5,
  chatCodeFontSize: 12,
  chatLineHeight: 1.55,
  chatMatchTerminal: false,
  uiScale: 100,
  uiFont: 'geist',
  density: 'comfortable',
  reduceEffects: false,
  editorFontSize: 13
}

export type PetCharacterId = 'orca' | 'claudino' | 'codex-bot' | 'gremlin'

export interface DesktopPetSettings {
  enabled: boolean
  floatingDesktop: boolean
  nativeNotifications: boolean
  character: PetCharacterId
  size: number
  showBubbles: boolean
  showQuickBar: boolean
  soundEffects: boolean
  autoSleepMinutes: number
  peekMinimized: boolean
  xp: number
  petsCount: number
  position: { x: number; y: number } | null
}

function detectNativeMacPlatform(): boolean {
  if (typeof window === 'undefined') return false
  const win = window as unknown as {
    __orcaPlatform?: string
    __ORCA_NATIVE_PLATFORM__?: string
  }
  return win.__orcaPlatform === 'macos' || win.__ORCA_NATIVE_PLATFORM__ === 'macos'
}

function detectDesktopDefaultPetEnabled(): boolean {
  if (typeof window === 'undefined') return false
  if (detectNativeMacPlatform()) return true
  if (typeof navigator !== 'undefined') {
    const ua = navigator.userAgent || ''
    if (/Macintosh/i.test(ua) && navigator.maxTouchPoints <= 1) return true
  }
  return window.innerWidth >= 1180
}

export const DEFAULT_DESKTOP_PET_SETTINGS: DesktopPetSettings = {
  enabled: detectDesktopDefaultPetEnabled(),
  floatingDesktop: detectNativeMacPlatform(),
  nativeNotifications: true,
  character: 'orca',
  size: 92,
  showBubbles: true,
  showQuickBar: true,
  soundEffects: false,
  autoSleepMinutes: 5,
  peekMinimized: false,
  xp: 0,
  petsCount: 0,
  position: null
}

export type TopLevelViewId =
  | 'workbench'
  | 'sessions'
  | 'tasks'
  | 'activity'
  | 'automations'
  | 'artifacts'
  | 'skills'
  | 'plugins'
  | 'space'
  | 'monitor'
  | 'agent-setup'
  | 'review'
  | 'worktrees'
  | 'bots'
  | 'settings'
  | 'fork:git-control'
  | 'fork:plans'
  | 'fork:reports'
  | 'fork:orchestra'
  | 'fork:skills-context'
  | 'fork:memory-maintenance'
  | 'fork:prompt-refiner'
  | 'fork:usage'
  | 'fork:mastery'

export type InspectorTabId = 'files' | 'search' | 'git' | 'vault' | 'ports' | 'checks'
export type ForkGroupId = 'workflows' | 'agentTools' | 'engineering'

export interface UiStoreState {
  theme: ThemePreference
  activeView: TopLevelViewId
  sidebarOpen: boolean
  inspectorOpen: boolean
  inspectorTab: InspectorTabId
  commandPaletteOpen: boolean
  forkGroupsOpen: Record<ForkGroupId, boolean>
  featureFlags: ForkFeatureFlags
  defaultAgent: string
  terminalSettings: TerminalVisualSettings
  appearanceSettings: AppearanceSettings
  petSettings: DesktopPetSettings
  groupIcons: Record<string, string>

  setTheme: (theme: ThemePreference) => void
  setDefaultAgent: (agentId: string) => void
  setGroupIcon: (groupId: string, icon: string | null) => void
  updateTerminalSettings: (patch: Partial<TerminalVisualSettings>) => void
  resetTerminalSettings: () => void
  updateAppearanceSettings: (patch: Partial<AppearanceSettings>) => void
  resetAppearanceSettings: () => void
  updatePetSettings: (patch: Partial<DesktopPetSettings>) => void
  addPetXp: (delta: number, countedAsPet?: boolean) => void
  resetPetSettings: () => void
  setActiveView: (view: TopLevelViewId) => void
  setSidebarOpen: (open: boolean) => void
  toggleSidebar: () => void
  setInspectorOpen: (open: boolean) => void
  toggleInspector: () => void
  setInspectorTab: (tab: InspectorTabId) => void
  setCommandPaletteOpen: (open: boolean) => void
  toggleCommandPalette: () => void
  toggleForkGroup: (group: ForkGroupId) => void
  setFeatureFlag: (flag: keyof ForkFeatureFlags, enabled: boolean) => void
}

const THEME_STORAGE_KEY = 'orca.ipad.theme.v1'
const FEATURE_FLAGS_STORAGE_KEY = 'orca.ipad.forkFlags.v1'
const FORK_GROUPS_STORAGE_KEY = 'orca.ipad.forkGroups.v1'
const DEFAULT_AGENT_STORAGE_KEY = 'orca.ipad.defaultAgent.v1'
const TERMINAL_SETTINGS_STORAGE_KEY = 'orca.ipad.terminalSettings.v1'
const APPEARANCE_SETTINGS_STORAGE_KEY = 'orca.ipad.appearanceSettings.v1'
const PET_SETTINGS_STORAGE_KEY = 'orca.ipad.petSettings.v1'
const GROUP_ICONS_STORAGE_KEY = 'orca.ipad.groupIcons.v1'

function loadInitialGroupIcons(): Record<string, string> {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(GROUP_ICONS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
  } catch {
    return {}
  }
}

const SYNTH_TOKEN_KEYS = [
  '--background',
  '--foreground',
  '--card',
  '--card-foreground',
  '--surface',
  '--sidebar',
  '--worktree-sidebar',
  '--editor-surface',
  '--muted',
  '--muted-foreground',
  '--ring',
  '--ai-action'
]

function loadInitialTerminalSettings(): TerminalVisualSettings {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_TERMINAL_VISUAL_SETTINGS }
  try {
    const raw = localStorage.getItem(TERMINAL_SETTINGS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_TERMINAL_VISUAL_SETTINGS }
    const parsed = JSON.parse(raw) as Partial<TerminalVisualSettings>
    return { ...DEFAULT_TERMINAL_VISUAL_SETTINGS, ...parsed }
  } catch {
    return { ...DEFAULT_TERMINAL_VISUAL_SETTINGS }
  }
}

function loadInitialAppearanceSettings(): AppearanceSettings {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_APPEARANCE_SETTINGS }
  try {
    const raw = localStorage.getItem(APPEARANCE_SETTINGS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_APPEARANCE_SETTINGS }
    const parsed = JSON.parse(raw) as Partial<AppearanceSettings>
    return { ...DEFAULT_APPEARANCE_SETTINGS, ...parsed }
  } catch {
    return { ...DEFAULT_APPEARANCE_SETTINGS }
  }
}

function loadInitialPetSettings(): DesktopPetSettings {
  const defaults = {
    ...DEFAULT_DESKTOP_PET_SETTINGS,
    enabled: detectDesktopDefaultPetEnabled(),
    floatingDesktop: detectNativeMacPlatform()
  }
  if (typeof localStorage === 'undefined') return defaults
  try {
    const raw = localStorage.getItem(PET_SETTINGS_STORAGE_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Partial<DesktopPetSettings>
    return { ...defaults, ...parsed }
  } catch {
    return defaults
  }
}

function resolveIsDark(theme: ThemePreference): boolean {
  const prefersDark =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  return theme === 'system' ? prefersDark : theme === 'dark'
}

export function applyAppearanceToDocument(
  settings: AppearanceSettings,
  theme?: ThemePreference,
  terminalSettings?: TerminalVisualSettings
): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.uiFont = settings.uiFont
  root.dataset.density = settings.density
  root.dataset.reduceEffects = settings.reduceEffects ? 'true' : 'false'
  root.dataset.surfaceStyle = settings.surfaceStyle
  root.dataset.accentColor = settings.accentColor
  root.dataset.sidebarMode = settings.sidebarAppearanceMode

  const clampedScale = Math.min(115, Math.max(85, settings.uiScale || 100))
  root.style.fontSize = clampedScale === 100 ? '' : `${clampedScale}%`

  // Chat typography & max-width custom properties
  const chatMaxWidth =
    settings.chatWidth === 'full'
      ? '100%'
      : settings.chatWidth === 'wide'
        ? '62rem'
        : '48rem'
  root.style.setProperty('--chat-max-width', chatMaxWidth)
  root.style.setProperty('--chat-font-size', `${settings.chatFontSize}px`)
  root.style.setProperty('--chat-code-font-size', `${settings.chatCodeFontSize}px`)
  root.style.setProperty('--chat-line-height', String(settings.chatLineHeight))

  // Sidebar tint CSS vars
  root.style.setProperty('--sidebar-tint-color', settings.sidebarTintColor || '#18181b')
  root.style.setProperty(
    '--sidebar-tint-opacity',
    String(Math.min(0.35, Math.max(0, settings.sidebarTintOpacity ?? 0.14)))
  )

  // Match-terminal dynamic synthesis
  for (const key of SYNTH_TOKEN_KEYS) {
    root.style.removeProperty(key)
  }

  const activeTheme = theme ?? (root.dataset.theme === 'light' ? 'light' : 'dark')
  const isDark = resolveIsDark(activeTheme)
  const termSettings = terminalSettings ?? loadInitialTerminalSettings()
  const resolvedTerm = resolveTerminalTheme(isDark, termSettings)

  if (settings.surfaceStyle === 'match-terminal') {
    const tokens = synthesizeAppPaletteFromTerminal(resolvedTerm, isDark)
    for (const [k, v] of Object.entries(tokens)) {
      root.style.setProperty(k, v)
    }
  } else if (settings.sidebarAppearanceMode === 'match-terminal' && resolvedTerm.background) {
    const tokens = synthesizeAppPaletteFromTerminal(resolvedTerm, isDark)
    root.style.setProperty('--sidebar', tokens['--sidebar'])
    root.style.setProperty('--worktree-sidebar', tokens['--worktree-sidebar'])
  }
}

function loadInitialDefaultAgent(): string {
  if (typeof localStorage === 'undefined') return 'claude'
  const stored = localStorage.getItem(DEFAULT_AGENT_STORAGE_KEY)
  return stored && stored.trim() ? stored.trim() : 'claude'
}

const FORK_FLAG_TO_VIEW: Record<keyof ForkFeatureFlags, TopLevelViewId> = {
  gitControl: 'fork:git-control',
  plans: 'fork:plans',
  reports: 'fork:reports',
  orchestra: 'fork:orchestra',
  skillsContext: 'fork:skills-context',
  memoryMaintenance: 'fork:memory-maintenance',
  promptRefiner: 'fork:prompt-refiner',
  usage: 'fork:usage',
  mastery: 'fork:mastery'
}

function loadInitialFeatureFlags(): ForkFeatureFlags {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_FORK_FEATURE_FLAGS }
  try {
    const raw = localStorage.getItem(FEATURE_FLAGS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_FORK_FEATURE_FLAGS }
    const parsed = JSON.parse(raw) as Partial<ForkFeatureFlags>
    return { ...DEFAULT_FORK_FEATURE_FLAGS, ...parsed }
  } catch {
    return { ...DEFAULT_FORK_FEATURE_FLAGS }
  }
}

function loadInitialForkGroups(): Record<ForkGroupId, boolean> {
  const defaults: Record<ForkGroupId, boolean> = {
    workflows: true,
    agentTools: true,
    engineering: true
  }
  if (typeof localStorage === 'undefined') return defaults
  try {
    const raw = localStorage.getItem(FORK_GROUPS_STORAGE_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Partial<Record<ForkGroupId, boolean>>
    return { ...defaults, ...parsed }
  } catch {
    return defaults
  }
}

function loadInitialTheme(): ThemePreference {
  if (typeof localStorage === 'undefined') return 'dark'
  const stored = localStorage.getItem(THEME_STORAGE_KEY)
  if (stored === 'dark' || stored === 'light' || stored === 'system') {
    return stored
  }
  return 'dark'
}

export function applyThemeToDocument(theme: ThemePreference): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const resolved = resolveIsDark(theme) ? 'dark' : 'light'
  root.classList.toggle('dark', resolved === 'dark')
  root.classList.toggle('light', resolved === 'light')
  root.dataset.theme = resolved
}

const initialTheme = loadInitialTheme()
const initialTerminal = loadInitialTerminalSettings()
const initialAppearance = loadInitialAppearanceSettings()
applyThemeToDocument(initialTheme)
applyAppearanceToDocument(initialAppearance, initialTheme, initialTerminal)

if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
  mediaQuery.addEventListener?.('change', () => {
    const state = useUiStore.getState()
    if (state.theme === 'system') {
      applyThemeToDocument('system')
      applyAppearanceToDocument(state.appearanceSettings, 'system', state.terminalSettings)
    }
  })
}

export const useUiStore = create<UiStoreState>((set) => ({
  theme: initialTheme,
  activeView: 'workbench',
  sidebarOpen: true,
  inspectorOpen: false,
  inspectorTab: 'files',
  commandPaletteOpen: false,
  forkGroupsOpen: loadInitialForkGroups(),
  featureFlags: loadInitialFeatureFlags(),
  defaultAgent: loadInitialDefaultAgent(),
  terminalSettings: initialTerminal,
  appearanceSettings: initialAppearance,
  petSettings: loadInitialPetSettings(),
  groupIcons: loadInitialGroupIcons(),

  setTheme: (theme) =>
    set((s) => {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(THEME_STORAGE_KEY, theme)
      }
      applyThemeToDocument(theme)
      applyAppearanceToDocument(s.appearanceSettings, theme, s.terminalSettings)
      return { theme }
    }),

  setDefaultAgent: (agentId) => {
    const clean = agentId.trim() || 'claude'
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(DEFAULT_AGENT_STORAGE_KEY, clean)
      } catch {
        // ignore quota errors
      }
    }
    set({ defaultAgent: clean })
  },

  setGroupIcon: (groupId, icon) =>
    set((s) => {
      const next = { ...s.groupIcons }
      const clean = icon?.trim() || ''
      if (clean) next[groupId] = clean
      else delete next[groupId]
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(GROUP_ICONS_STORAGE_KEY, JSON.stringify(next))
        } catch {
          // ignore
        }
      }
      return { groupIcons: next }
    }),

  updateTerminalSettings: (patch) =>
    set((s) => {
      const next = { ...s.terminalSettings, ...patch }
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(TERMINAL_SETTINGS_STORAGE_KEY, JSON.stringify(next))
        } catch {
          // ignore quota errors
        }
      }
      if (
        s.appearanceSettings.surfaceStyle === 'match-terminal' ||
        s.appearanceSettings.sidebarAppearanceMode === 'match-terminal'
      ) {
        applyAppearanceToDocument(s.appearanceSettings, s.theme, next)
      }
      return { terminalSettings: next }
    }),

  resetTerminalSettings: () =>
    set((s) => {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(TERMINAL_SETTINGS_STORAGE_KEY)
      }
      const next = { ...DEFAULT_TERMINAL_VISUAL_SETTINGS }
      applyAppearanceToDocument(s.appearanceSettings, s.theme, next)
      return { terminalSettings: next }
    }),

  updateAppearanceSettings: (patch) =>
    set((s) => {
      const next = { ...s.appearanceSettings, ...patch }
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(APPEARANCE_SETTINGS_STORAGE_KEY, JSON.stringify(next))
        } catch {
          // ignore quota errors
        }
      }
      applyAppearanceToDocument(next, s.theme, s.terminalSettings)
      return { appearanceSettings: next }
    }),

  resetAppearanceSettings: () =>
    set((s) => {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(APPEARANCE_SETTINGS_STORAGE_KEY)
      }
      const next = { ...DEFAULT_APPEARANCE_SETTINGS }
      applyAppearanceToDocument(next, s.theme, s.terminalSettings)
      return { appearanceSettings: next }
    }),

  updatePetSettings: (patch) =>
    set((s) => {
      const next = { ...s.petSettings, ...patch }
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(PET_SETTINGS_STORAGE_KEY, JSON.stringify(next))
        } catch {
          // ignore quota errors
        }
      }
      return { petSettings: next }
    }),

  addPetXp: (delta, countedAsPet = false) =>
    set((s) => {
      const next = {
        ...s.petSettings,
        xp: Math.max(0, (s.petSettings.xp || 0) + delta),
        petsCount: countedAsPet ? (s.petSettings.petsCount || 0) + 1 : s.petSettings.petsCount || 0
      }
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(PET_SETTINGS_STORAGE_KEY, JSON.stringify(next))
        } catch {
          // ignore quota errors
        }
      }
      return { petSettings: next }
    }),

  resetPetSettings: () => {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(PET_SETTINGS_STORAGE_KEY)
    }
    set({
      petSettings: {
        ...DEFAULT_DESKTOP_PET_SETTINGS,
        enabled: detectDesktopDefaultPetEnabled(),
        floatingDesktop: detectNativeMacPlatform()
      }
    })
  },

  setActiveView: (activeView) => set({ activeView }),

  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),

  setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
  toggleInspector: () => set((s) => ({ inspectorOpen: !s.inspectorOpen })),
  setInspectorTab: (inspectorTab) => set({ inspectorTab, inspectorOpen: true }),

  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  toggleCommandPalette: () => set((s) => ({ commandPaletteOpen: !s.commandPaletteOpen })),

  toggleForkGroup: (group) =>
    set((s) => {
      const next = {
        ...s.forkGroupsOpen,
        [group]: !s.forkGroupsOpen[group]
      }
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(FORK_GROUPS_STORAGE_KEY, JSON.stringify(next))
        } catch {
          // ignore quota errors
        }
      }
      return { forkGroupsOpen: next }
    }),

  setFeatureFlag: (flag, enabled) =>
    set((s) => {
      const nextFlags = {
        ...s.featureFlags,
        [flag]: enabled
      }
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(FEATURE_FLAGS_STORAGE_KEY, JSON.stringify(nextFlags))
        } catch {
          // ignore quota errors
        }
      }
      const shouldRedirect = !enabled && s.activeView === FORK_FLAG_TO_VIEW[flag]
      return {
        featureFlags: nextFlags,
        ...(shouldRedirect ? { activeView: 'workbench' as TopLevelViewId } : {})
      }
    })
}))
