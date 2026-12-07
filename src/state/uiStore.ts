import { create } from 'zustand'
import { DEFAULT_FORK_FEATURE_FLAGS, type ForkFeatureFlags } from '../rpc/types'
import {
  DEFAULT_TERMINAL_VISUAL_SETTINGS,
  type TerminalVisualSettings
} from '../workbench/terminalThemes'

export type ThemePreference = 'dark' | 'light' | 'system'

export interface AppearanceSettings {
  uiScale: number
  uiFont: 'geist' | 'system'
  density: 'comfortable' | 'compact'
  reduceEffects: boolean
  editorFontSize: number
}

export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = {
  uiScale: 100,
  uiFont: 'geist',
  density: 'comfortable',
  reduceEffects: false,
  editorFontSize: 13
}

export type TopLevelViewId =
  | 'workbench'
  | 'tasks'
  | 'activity'
  | 'automations'
  | 'artifacts'
  | 'skills'
  | 'plugins'
  | 'space'
  | 'monitor'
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

  setTheme: (theme: ThemePreference) => void
  setDefaultAgent: (agentId: string) => void
  updateTerminalSettings: (patch: Partial<TerminalVisualSettings>) => void
  resetTerminalSettings: () => void
  updateAppearanceSettings: (patch: Partial<AppearanceSettings>) => void
  resetAppearanceSettings: () => void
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

export function applyAppearanceToDocument(settings: AppearanceSettings): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.uiFont = settings.uiFont
  root.dataset.density = settings.density
  root.dataset.reduceEffects = settings.reduceEffects ? 'true' : 'false'
  const clampedScale = Math.min(115, Math.max(85, settings.uiScale || 100))
  root.style.fontSize = clampedScale === 100 ? '' : `${clampedScale}%`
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
  const prefersDark =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  const resolved = theme === 'system' ? (prefersDark ? 'dark' : 'light') : theme
  root.classList.toggle('dark', resolved === 'dark')
  root.classList.toggle('light', resolved === 'light')
  root.dataset.theme = resolved
}

const initialTheme = loadInitialTheme()
applyThemeToDocument(initialTheme)
const initialAppearance = loadInitialAppearanceSettings()
applyAppearanceToDocument(initialAppearance)

if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
  mediaQuery.addEventListener?.('change', () => {
    const currentTheme = useUiStore.getState().theme
    if (currentTheme === 'system') {
      applyThemeToDocument('system')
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
  terminalSettings: loadInitialTerminalSettings(),
  appearanceSettings: initialAppearance,

  setTheme: (theme) => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_STORAGE_KEY, theme)
    }
    applyThemeToDocument(theme)
    set({ theme })
  },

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
      return { terminalSettings: next }
    }),

  resetTerminalSettings: () => {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(TERMINAL_SETTINGS_STORAGE_KEY)
    }
    set({ terminalSettings: { ...DEFAULT_TERMINAL_VISUAL_SETTINGS } })
  },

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
      applyAppearanceToDocument(next)
      return { appearanceSettings: next }
    }),

  resetAppearanceSettings: () => {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(APPEARANCE_SETTINGS_STORAGE_KEY)
    }
    const next = { ...DEFAULT_APPEARANCE_SETTINGS }
    applyAppearanceToDocument(next)
    set({ appearanceSettings: next })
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
