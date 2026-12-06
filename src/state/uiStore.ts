import { create } from 'zustand'
import { DEFAULT_FORK_FEATURE_FLAGS, type ForkFeatureFlags } from '../rpc/types'

export type ThemePreference = 'dark' | 'light' | 'system'

export type TopLevelViewId =
  | 'workbench'
  | 'tasks'
  | 'activity'
  | 'automations'
  | 'artifacts'
  | 'skills'
  | 'plugins'
  | 'space'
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
  | 'fork:graphify'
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

  setTheme: (theme: ThemePreference) => void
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
  forkGroupsOpen: {
    workflows: true,
    agentTools: true,
    engineering: true
  },
  featureFlags: { ...DEFAULT_FORK_FEATURE_FLAGS },

  setTheme: (theme) => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_STORAGE_KEY, theme)
    }
    applyThemeToDocument(theme)
    set({ theme })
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
    set((s) => ({
      forkGroupsOpen: {
        ...s.forkGroupsOpen,
        [group]: !s.forkGroupsOpen[group]
      }
    })),

  setFeatureFlag: (flag, enabled) =>
    set((s) => ({
      featureFlags: {
        ...s.featureFlags,
        [flag]: enabled
      }
    }))
}))
