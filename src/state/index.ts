export {
  useConnectionStore,
  type ConnectionStatus,
  type ConnectionStoreState
} from './connectionStore'

export {
  useWorkspaceStore,
  resolveWorktreeSelector,
  type WorkspaceStoreState
} from './workspaceStore'

export {
  useWorkbenchStore,
  type PaneTab,
  type PaneTabKind,
  type SplitDirection,
  type SplitNode,
  type SyncedHostTabInput,
  type WorkbenchStoreState
} from './workbenchStore'

export {
  buildSyncedHostTabs,
  forceSyncActiveWorktree,
  reopenClosedHostTab,
  type ReopenClosedResult,
  useHostSessionSync
} from './hostSessionSync'

export { useWorkspaceLiveRefresh } from './workspaceLiveRefresh'

export { useNotificationMuteStore } from './notificationMuteStore'

export {
  useAiCatalogStore,
  useAiCatalog,
  getProviderMeta,
  normalizeProviderId,
  getChatPermissionChoicesForProvider,
  getTerminalPermissionChoicesForProvider,
  providerSupportsInteractionMode,
  getEffortsForModel,
  deriveEffortState,
  type AiProviderInfo,
  type ProviderModelCatalogState,
  type OrcaPermissionChoice,
  type OrcaPermissionMode,
  type AiCatalogStoreState
} from './aiCatalogStore'

export {
  parseAgentLaunchDefaults,
  resolveAgentDefault,
  type AgentLaunchDefault,
  type AgentLaunchDefaults,
  type ResolvedAgentDefault
} from './agentLaunchDefaults'
export { getAgentLaunchDefault, useAgentLaunchDefaults, useSeedAgentDefaults } from './useAgentLaunchDefaults'

export {
  useUiStore,
  applyThemeToDocument,
  applyAppearanceToDocument,
  type AccentColorId,
  type AppearanceSettings,
  type AppSurfaceStyle,
  type ChatWidthMode,
  type DesktopPetSettings,
  type ForkGroupId,
  type InspectorTabId,
  type PetCharacterId,
  type SidebarAppearanceMode,
  type ThemePreference,
  type TopLevelViewId,
  type UiStoreState
} from './uiStore'
