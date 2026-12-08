import type {
  AccentColorId,
  AiProviderInfo,
  AppSurfaceStyle,
  AppearanceSettings,
  DesktopPetSettings,
  ThemePreference,
  TopLevelViewId,
  UiStoreState,
} from '@/state';
import type { AgentSessionModelOption } from '@/rpc';

export type PetHubTabId = 'chat' | 'inbox' | 'actions' | 'refine' | 'companion';

export interface PetAttentionItem {
  id: string;
  kind: 'waiting' | 'working' | 'done';
  title: string;
  subtitle: string;
  agentId?: string;
  worktreeId?: string;
  cwd?: string;
  sessionId?: string;
  terminalId?: string;
  paneId?: string;
  tabId?: string;
  canAnswerInPet?: boolean;
  waitingPrompt?: string;
  waitingKind?: 'approval' | 'question' | 'terminal';
}

export interface PetWorktreeOption {
  id: string;
  label: string;
  cwd: string;
  repoName?: string;
  agentStatus?: string;
}

export interface PetPendingOption {
  id: string;
  label: string;
  destructive: boolean;
}

/** What a waiting bubble needs to be answered inline. */
export interface PetPendingDetail {
  kind: 'approval' | 'question';
  prompt: string;
  options: PetPendingOption[];
  allowFreeText: boolean;
}

export interface PetAnswerResult {
  ok: boolean;
  error?: string;
}

export interface PetChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'status';
  text: string;
  toolName?: string;
  createdAt: number;
}

export interface PetPendingApproval {
  itemId: string;
  revision: number;
  title: string;
  summary: string;
  options: Array<{ id: string; label: string; intent?: string }>;
}

export interface PetPendingQuestion {
  itemId: string;
  revision: number;
  questionId: string;
  prompt: string;
  options: Array<{ id: string; label: string }>;
}

export interface PetChatSnapshot {
  sessionId: string | null;
  worktreeId: string | null;
  cwd: string;
  agentId: string;
  model: string;
  effort: string;
  interactionMode: 'default' | 'plan';
  permissionMode: string;
  streaming: boolean;
  error: string | null;
  messages: PetChatMessage[];
  pendingApproval: PetPendingApproval | null;
  pendingQuestion: PetPendingQuestion | null;
}

export interface PetNotificationItem {
  id: string;
  kind: 'waiting' | 'done' | 'timer' | 'info';
  title: string;
  body: string;
  worktreeId?: string;
  createdAt: number;
  read: boolean;
}

export interface PetHostVitals {
  connected: boolean;
  hostLabel: string;
  ramUsedLabel?: string;
  activeTerminals?: number;
  quickCommands: Array<{ id: string; title: string; command: string; kind: string }>;
}

export interface PetFocusTimerState {
  running: boolean;
  mode: 'focus' | 'break';
  remainingSec: number;
  totalSec: number;
}

export interface FloatingPetSnapshot {
  theme: ThemePreference;
  surfaceStyle: AppSurfaceStyle;
  accentColor: AccentColorId;
  /** Full appearance + terminal palette so the native floating window renders the same tokens as the app. */
  appearanceSettings?: AppearanceSettings;
  terminalSettings?: UiStoreState['terminalSettings'];
  connectionStatus: string;
  petSettings: DesktopPetSettings;
  defaultAgent: string;
  activeWorktreeId: string | null;
  activeWorktreePath: string | null;
  worktrees: PetWorktreeOption[];
  attentionItems: PetAttentionItem[];
  notifications: PetNotificationItem[];
  chat: PetChatSnapshot;
  vitals: PetHostVitals;
  timer: PetFocusTimerState;
  providers?: AiProviderInfo[];
  modelsByProvider?: Record<string, AgentSessionModelOption[]>;
}

export interface PetChatConfigPatch {
  model?: string;
  effort?: string;
  interactionMode?: 'default' | 'plan';
  permissionMode?: string;
}

export interface PetActionHandlers {
  onSendChat: (text: string, worktreeId?: string | null, agentId?: string) => Promise<void> | void;
  onCancelChat: () => Promise<void> | void;
  onResetChat: (worktreeId?: string | null, agentId?: string) => void;
  onSelectChatContext: (worktreeId: string | null, agentId: string) => void;
  onUpdateChatConfig: (patch: PetChatConfigPatch) => Promise<void> | void;
  onRespondApproval: (itemId: string, revision: number, optionId: string) => Promise<void> | void;
  onRespondQuestion: (
    itemId: string,
    revision: number,
    questionId: string,
    answer: string,
    optionId?: string
  ) => Promise<void> | void;
  onPopOutChatToMain: () => void;
  onRefinePrompt: (roughPrompt: string, targetModel: string, tweak?: string) => Promise<{
    ok: boolean;
    prompt?: string;
    assumptions?: string[];
    error?: string;
  }>;
  onJumpToItem: (item: PetAttentionItem) => void;
  onAttachSessionInPet: (item: PetAttentionItem) => void;
  onAnswerAttentionItem: (
    item: PetAttentionItem,
    answer: string
  ) => Promise<PetAnswerResult | void> | PetAnswerResult | void;
  /** Loads the pending approval/question of a waiting item (null when it can't be answered inline). */
  onLoadPendingDetail: (item: PetAttentionItem) => Promise<PetPendingDetail | null>;
  onLaunchView: (view: TopLevelViewId) => void;
  onLaunchNewTerminal: (initialCommand?: string) => void;
  onLaunchNewMainChat: () => void;
  onSendTestNotification: () => Promise<boolean> | void;
  onMarkNotificationsRead: () => void;
  onClearAllNotifications: () => void;
  onRefreshVitals: () => void;
  onUpdatePetSettings: (patch: Partial<DesktopPetSettings>) => void;
  onPetCompanion: () => void;
  onTimerAction: (op: 'start-focus' | 'start-break' | 'toggle' | 'reset', minutes?: number) => void;
  onOpenMainWindow: () => void;
  onHideMainWindow: () => void;
}
