/**
 * Shared RPC domain types for Orca for iPad.
 * Designed to match the responses of `orca-new` Desktop / `orcad` RPC v3 methods.
 */

export interface HostInfo {
  runtimeId?: string
  version?: string
  orcaVersion?: string
  hostname?: string
  platform?: string
  arch?: string
  protocolVersion?: number
  uptimeMs?: number
  capabilities?: string[]
  [key: string]: unknown
}

export interface RepoSummary {
  id: string
  name: string
  displayName?: string
  path: string
  badgeColor?: string
  baseRef?: string
  hidden?: boolean
  hiddenAt?: number
  kind?: 'git' | 'folder'
  projectGroupId?: string | null
  projectGroupOrder?: number
  remoteUrl?: string
  [key: string]: unknown
}

export interface ProjectGroupSummary {
  id: string
  name: string
  parentPath?: string | null
  parentGroupId?: string | null
  color?: string | null
  isCollapsed?: boolean
  tabOrder?: number
  [key: string]: unknown
}

export interface FolderWorkspaceSummary {
  id: string
  projectGroupId?: string
  name: string
  folderPath: string
  isArchived?: boolean
  isPinned?: boolean
  isUnread?: boolean
  comment?: string
  lastActivityAt?: number
  [key: string]: unknown
}

export interface WorktreeSummary {
  id: string
  repoId: string
  name: string
  displayName?: string
  branch: string
  path: string
  isMain?: boolean
  isMainWorktree?: boolean
  archived?: boolean
  isArchived?: boolean
  isPinned?: boolean
  isUnread?: boolean
  parentWorktreeId?: string | null
  childWorktreeIds?: string[]
  workspaceKind?: 'git' | 'folder-workspace'
  agentStatus?: 'idle' | 'working' | 'question' | 'unread' | 'error'
  liveTerminalCount?: number
  linkedPRNumber?: number | null
  linkedLinearIssue?: string | null
  lastActivityAt?: number
  dirtyCount?: number
  ahead?: number
  behind?: number
  [key: string]: unknown
}

/** One changed file inside a Task Folder member repository (`git.taskFolderStatus`). */
export interface TaskFolderFileChange {
  path: string
  oldPath?: string
  indexStatus: string
  worktreeStatus: string
  staged: boolean
  unstaged: boolean
  untracked: boolean
  unmerged: boolean
}

export interface TaskFolderRepoStatus {
  rootPath: string
  relativePath: string
  displayName: string
  memberId?: string
  /** Echoed back as `expectedStatus` by member actions; read-only here, kept for parity. */
  statusToken?: string
  branch: string | null
  upstream: string | null
  ahead: number
  behind: number
  changes: TaskFolderFileChange[]
  error?: string
}

export interface TaskFolderStatus {
  workspaceRoot: string
  repositories: TaskFolderRepoStatus[]
  totalChangedFiles: number
  scannedAt: number
}

export interface TerminalSessionInfo {
  id: string
  handle?: string
  terminal?: string
  ptyId?: string
  title?: string
  paneTitle?: string
  cwd?: string
  worktreeId?: string
  worktreePath?: string
  branch?: string
  tabId?: string
  leafId?: string
  paneKey?: string
  cols?: number
  rows?: number
  agentId?: string | null
  launchAgent?: string | null
  agentIdentity?: Record<string, unknown> | null
  running?: boolean
  connected?: boolean
  writable?: boolean
  preview?: string
  lastOutputAt?: number
  exitCause?: string | null
  attention?: unknown
  status?: 'running' | 'exited' | 'sleeping'
  [key: string]: unknown
}

export interface MutationEnvelope {
  clientOperationId: string
  sessionId: string
  expectedRuntimeFence: number | null
  payloadFingerprint: string
}

export interface AgentSessionWireRefusal {
  code: string
  message: string
  details?: Record<string, unknown>
  createAttemptRefusedBeforeCommit?: true
}

export interface AgentJournalCursor {
  epoch: string
  sequence: number
}

export type AgentSessionMutationResult<T> =
  | {
      ok: true
      replayed: boolean
      fence: number
      cursor: AgentJournalCursor
      value: T
    }
  | {
      ok: false
      refusal: AgentSessionWireRefusal
    }

export interface AgentSessionOptionChoice {
  value?: string
  id?: string
  label?: string
  description?: string
  isDefault?: boolean
}

export interface AgentSessionModelOption {
  id: string
  label: string
  description?: string
  isDefault?: boolean
  defaultEffort?: string
  declaredDefaultEffort?: string
  efforts?: AgentSessionOptionChoice[]
  chatEfforts?: AgentSessionOptionChoice[]
  supportsFastMode?: boolean
  defaultFastMode?: boolean
  supportsAutoMode?: boolean
  serviceTiers?: AgentSessionOptionChoice[]
  resolvedModel?: string
  effortsKnown?: false
}

export interface AgentSessionContextUsage {
  usedTokens?: number
  windowTokens?: number
  percentage?: number
  autoCompactAtTokens?: number
  categories?: Array<{ name: string; label?: string; tokens: number; percentage?: number }>
  [key: string]: unknown
}

export interface AgentJournalThreadGoal {
  objective: string
  status: 'active' | 'paused'
  updatedAt?: number
}

export interface AgentSessionOptionsResult {
  models?: AgentSessionModelOption[]
  modelsKnown?: false
  listedModelIds?: string[]
  fastModeSupport?: { supported: boolean; reason?: string }
  current?: {
    model?: string
    reportedModel?: string
    fallbackModel?: string
    effort?: string
    reportedEffort?: string
    fastMode?: boolean
    fastModeState?: 'off' | 'cooldown' | 'on'
    serviceTier?: string
    interactionMode?: 'default' | 'plan'
    permissionMode?: string
    reportedPermissionMode?: string | null
    confirmed?: string[]
    defaulted?: Array<'model' | 'effort'>
  }
  rewind?: { supported: true; portable?: true } | { supported: false; reason?: string }
  forkSupport?: 'unknown' | 'supported' | 'unsupported'
  conversationCommands?: Array<'clear' | 'compact'>
  compactInstructions?: boolean
  threadGoal?: { current: AgentJournalThreadGoal | null }
  reportedThreadGoal?: AgentJournalThreadGoal | null
  contextUsage?: { current: AgentSessionContextUsage }
  acceptsImages?: boolean
  steering?: 'inject' | 'queue'
  sessionNeverStarted?: boolean
  transcriptPath?: string
  accountUsage?: true
  canSwitchAccount?: boolean
  canSwitchAntigravityAccount?: boolean
  [key: string]: unknown
}

export interface AgentSessionSlashCommand {
  name: string
  kind?: 'command' | 'skill'
  description?: string
  argumentHint?: string
  builtin?: true
  path?: string
}

/**
 * Host queued-message card as published in `queuedMessages` (orca-new
 * `agent-session-queued-message-wire.ts`). The words live in `body.blocks`, never top-level.
 */
export interface AgentSessionQueuedMessageWire {
  messageId: string
  position: number
  body: {
    kind: 'message'
    role?: string
    blocks: Array<{ type: string; text?: string; path?: string; url?: string; alt?: string }>
    skills?: Array<{ name: string; path: string }>
    [key: string]: unknown
  }
  state: 'waiting' | 'returned'
  batchRevision?: string
  batchBlock?: string
  paused?: true
  pausedReason?: string
  returnedReason?: string | null
  returnedRejection?: { kind: string; [key: string]: unknown }
  steers?: true
  itemOwner?: unknown
}

/** Client view of a queued card; build it with `normalizeQueuedMessage` from `@/rpc`. */
export interface AgentSessionQueuedMessage {
  messageId: string
  /** The body's text blocks joined with '\n' ('' when the card has none). */
  text: string
  state?: string
  position?: number
  fingerprint?: string
  bodyFingerprint?: string
  held?: boolean
  returnedReason?: string
  /** Plain label: rejection kind, else returnedReason; never an object. */
  returnedRejection?: string
  skills?: Array<{ name: string; path: string }>
  images?: Array<{ type: 'image-ref'; path?: string; url?: string; alt?: string }>
  createdAt?: number
  /** Raw host body, kept for `agentSessionSendBodyFingerprint(sessionId, body)`. */
  body?: AgentSessionQueuedMessageWire['body']
  batchRevision?: string
  batchBlock?: string
  paused?: boolean
  pausedReason?: string
  steers?: boolean
  [key: string]: unknown
}

export interface AgentSessionQueuePause {
  reason?: 'stopped' | 'failed' | string
  message?: string
  [key: string]: unknown
}

/**
 * A row of the host's background-task roster (orca-new `AgentSessionBackgroundTask`): `id`, `kind`,
 * `description` (the display label), `name` (provider identity, a fallback), `state`, `startedAt`,
 * `totalTokens`, `stoppable`. Older ipad code read the journal block's `taskId`/`label`/`summary`
 * instead, which the roster never carries, so those stay as tolerated legacy fields.
 */
export interface AgentSessionBackgroundTask {
  id?: string
  /** Legacy alias of `id` (the journal `background-task` block's key). */
  taskId?: string
  kind?: 'agent' | 'workflow' | 'command' | 'monitor' | 'unknown'
  description?: string
  name?: string
  /** Legacy alias of `description`. */
  label?: string
  state?: 'working' | 'monitoring' | 'waiting' | 'blocked' | 'done' | 'idle' | 'unverifiable' | string
  summary?: string
  error?: string
  outputFile?: string
  tokens?: number
  totalTokens?: number
  startedAt?: number
  settledAt?: number
  stoppable?: boolean
  turnId?: string
  [key: string]: unknown
}

export interface AgentSessionMcpServer {
  name: string
  status?: string
  enabled?: boolean
  transport?: string
  url?: string
  error?: string
  needsAuth?: boolean
  toolsCount?: number
  [key: string]: unknown
}

export interface AgentSessionPromptOption {
  id: string
  label: string
  description?: string
  preview?: string
  intent?: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always'
}

export interface AgentSessionQuestionDef {
  id: string
  question: string
  header?: string
  multiSelect?: boolean
  options: AgentSessionPromptOption[]
  freeTextQuestionId?: string
  freeTextInput?: {
    allowEmpty?: boolean
    multiline?: boolean
    initialValue?: string
    placeholder?: string
    typedValue?: true
  }
  skippable?: true
}

export interface AgentSessionQuestionAnswer {
  questionId: string
  optionIds: string[]
  other?: string
  attachments?: string[]
}

export interface AgentJournalResolution {
  state: 'pending' | 'resolved' | 'cancelled'
  selectedOptionId: string | null
  answers?: AgentSessionQuestionAnswer[]
  feedback?: string
  resolvedBy: string | null
  resolvedByDevice?: { kind: 'current' } | { kind: 'named'; name: string }
  resolvedAt: number | null
}

export interface AgentJournalRenderItem {
  itemId: string
  revision: number
  body: Record<string, unknown>
  sequence: number
  sequenceIndex?: number
  observedAt: number
  recovered?: true
  recoveredAt?: number
  turnScope?: { kind: 'turn'; turnItemId: string } | { kind: 'thread' } | { kind: 'unknown' }
  shortened?: true
  agentId?: string
  parentAgentId?: string
  providerParentRef?: string
  producerKind?: 'agent' | 'background'
  attempt?: number
  textAppend?: { from: number; text: string }
}

/** `agentSession.find` request (orca-new `FindParams`, minus `sessionId`). */
export interface AgentSessionFindInput {
  query: string
  /** The drawn rows' sequences: the host lists every row it searches between them. */
  range?: { from: number; to: number }
  /** Start at the first match at or after this sequence, wrapping to the top. */
  anchor?: number
  /** Answer the match at this host index instead of the anchor's. */
  index?: number
  /** Stop at the anchor's first match, leaving the count for a second request. */
  firstOnly?: true
}

export interface AgentSessionFindEntry {
  itemId: string
  sequence: number
  count: number
  startIndex: number
}

/** `index` is -1 while the count is incomplete. */
export interface AgentSessionFindHit {
  itemId: string
  sequence: number
  occurrence: number
  index: number
}

export interface AgentSessionFindResult {
  totalMatches: number
  complete: boolean
  match: AgentSessionFindHit | null
  /** Matches in rows before `range.from`. */
  before: number
  covered: AgentSessionFindEntry[]
}

/** Positive host observations for `agentSession.readVisual` (orca-new `AGENT_SESSION_VISUAL_READ_ERRORS`). */
export type AgentSessionVisualReadError =
  | 'session_not_found'
  | 'unsupported_location'
  | 'not_found'
  | 'not_a_file'
  | 'outside_folder'
  | 'too_large'
  | 'not_text'

/** `agentSession.readVisual` reply: the page, `unchanged` for a matching `knownRevision`, or a refusal. */
export type AgentSessionReadVisualResult =
  | { ok: true; revision: string; sizeBytes: number; path?: string; html: string }
  | { ok: true; revision: string; sizeBytes: number; path?: string; unchanged: true }
  | { ok: false; error: AgentSessionVisualReadError }

export type AgentSessionVisualImageReadError =
  | 'session_not_found'
  | 'unsupported_location'
  | 'not_found'
  | 'not_an_image'
  | 'too_large'
  | 'denied'

/** `base64` holds the bytes from `offset`; read on from `offset` + its length until `sizeBytes`. */
export type AgentSessionReadVisualImageResult =
  | {
      ok: true
      revision: string
      mimeType: string
      sizeBytes: number
      offset: number
      base64: string
    }
  | { ok: true; revision: string; unchanged: true }
  | { ok: false; error: AgentSessionVisualImageReadError }

/** The dictation methods a paired client may call (orca-new paired-desktop allowlist). */
export type SpeechDictationMethod =
  | 'speech.dictation.start'
  | 'speech.dictation.chunk'
  | 'speech.dictation.finish'
  | 'speech.dictation.cancel'

/** orca-new `RuntimeSpeechSetupState` (`speech.models.list`), the fields the composer reads. */
export interface SpeechSetupState {
  enabled: boolean
  selectedModelId: string
  models: Array<{ id: string; label: string; status: string; recommended?: boolean }>
}

/** One cursor-paged piece of `agentSession.currentRequests`. */
export interface AgentSessionCurrentRequestsPiece {
  marker: {
    contract: 'agent-session.current-requests.v1'
    sessionId: string
    epoch: string
    publisher: string
    revision: number
    owner: string
    version: string
  }
  json: string
  nextCursor: number | null
  restart?: true
}

export interface AgentSessionHistoryPage {
  sessionId: string
  epoch: string
  fence?: number
  direction: 'tail' | 'before' | 'after'
  items: AgentJournalRenderItem[]
  removedItemIds: string[]
  submissions: Array<Record<string, unknown>>
  window: {
    oldest: AgentJournalCursor | null
    newest: AgentJournalCursor | null
    nextCursor: AgentJournalCursor
  }
  liveCursor?: AgentJournalCursor
  hasOlder: boolean
  hasNewer: boolean
  backgroundTasks?: {
    tasks?: AgentSessionBackgroundTask[]
    settledTasks?: AgentSessionBackgroundTask[]
    [key: string]: unknown
  } | null
  queuedMessages?: AgentSessionQueuedMessage[] | null
  queuePause?: AgentSessionQueuePause | null
  nextQueuedMessageId?: string | null
  hostNow?: number
  subagentRoster?: Array<Record<string, unknown>>
  latestTurn?: {
    itemId: string
    observedAt: number
    turn: Record<string, unknown>
  } | null
  working?: boolean
  [key: string]: unknown
}

export interface AgentSessionAttachResult {
  sessionId: string
  fence: number
  page: AgentSessionHistoryPage
  unconfirmedClientMessageIds?: string[]
  tabId?: string
  firstMessage?: Record<string, unknown>
}

export interface RegisteredStructuredAgent {
  agent: string
  managedRuntime?: true
  capabilities?: {
    rewind?: boolean
    portableRewind?: true
    compact?: boolean
    threadGoal?: boolean
    mcpServers?: true
    contextUsage?: boolean
    imagePrompts?: boolean
    fork?: 'checkpoint' | 'tip' | 'portable'
    portableFork?: true
    steering?: 'inject' | 'queue'
    approvalEnforcement?: 'provider' | 'orca'
  }
}

export interface AgentLaunchResult {
  outcome:
    | { kind: 'terminal'; handle: string; paneKey?: string }
    | { kind: 'structured'; sessionId: string; handle: string; tabId?: string }
  worktreeId: string
  warning?: string
  receipt?: {
    mode: 'structured' | 'terminal'
    preferred: 'structured' | 'terminal'
    reason?: string
    detail?: string
  }
  prompt?: {
    delivery: 'submit' | 'draft'
    outcome: string
    messageId?: string
  }
  [key: string]: unknown
}

export interface HostSessionTab {
  type: 'terminal' | 'agent-session' | 'file' | 'markdown' | 'browser' | string
  id: string
  title?: string
  customTitle?: string | null
  aiVaultTitle?: { title?: string } | string | null
  generatedTitle?: string | null
  parentTabId?: string
  leafId?: string
  ptyId?: string | null
  terminal?: string | null
  status?: 'ready' | 'pending-handle' | string
  launchAgent?: string
  agentStatus?: { state?: string; [key: string]: unknown } | null
  startupCwd?: string
  sessionId?: string
  agent?: string
  chatStatus?: { state?: string; [key: string]: unknown } | null
  filePath?: string
  relativePath?: string
  mode?: 'edit' | 'diff' | 'markdown-preview' | string
  diffSource?: 'staged' | 'unstaged' | string
  url?: string
  unread?: boolean
  isActive?: boolean
  [key: string]: unknown
}

export interface HostSessionTabsSnapshot {
  type?: 'snapshot' | 'updated' | 'end' | string
  worktree: string
  publicationEpoch?: string
  snapshotVersion?: number
  activeGroupId?: string | null
  activeTabId?: string | null
  activeTabType?: string | null
  tabs: HostSessionTab[]
  [key: string]: unknown
}

export interface AgentSessionStatusSummary {
  sessionId: string
  workspaceId: string
  agent: string
  status: string | null
  latestPrompt?: string
  conversationName?: string
  model?: string
  awaitsApproval?: { tool: string; input?: string }
  awaitsBlockingQuestion?: { text: string }
  awaitsAnswer?: boolean
  /** Host-derived Stop progress while the turn ends; older hosts omit it. */
  stopping?: true
  /** A bot's chat keeps working when its tab closes (host sets it on status rows; older hosts omit it). */
  keepRunningOnClose?: true
  /** A usage-limited chat's automatic continue (host capability `agent-session.usage-limit-auto-continue.v1`). */
  usageLimitContinue?: {
    turnItemId: string
    resetsAt: number
    continueAt?: number
    switchResetAt?: number
    limitedAccount?: string
    state: 'scheduled' | 'cancelled' | 'failed' | 'off'
  }
  [key: string]: unknown
}

export interface AgentSessionSummary {
  id: string
  sessionId?: string
  fence?: number
  page?: AgentSessionHistoryPage
  title?: string
  agentId: string
  model?: string
  effort?: string
  cwd?: string
  worktreeId?: string
  status?: 'idle' | 'running' | 'waiting_approval' | 'waiting_question' | 'error'
  updatedAt?: string
  createdAt?: string
  [key: string]: unknown
}

export interface AgentToolCall {
  id: string
  name: string
  status: 'pending' | 'running' | 'completed' | 'error' | 'awaiting_approval'
  input?: unknown
  output?: unknown
  error?: string
  callId?: string
  exitCode?: number
  durationMs?: number
  truncated?: boolean
  mcpIdentity?: { server: string; tool: string }
  webSearchResults?: Array<{ title: string; url: string }>
}

export interface AgentTurn {
  id: string
  role: 'user' | 'assistant' | 'system'
  text: string
  thinking?: string
  toolCalls?: AgentToolCall[]
  timestamp?: string
  streaming?: boolean
  [key: string]: unknown
}

export interface FileEntry {
  name: string
  path: string
  relativePath: string
  isDirectory: boolean
  isSymlink?: boolean
  kind: 'file' | 'directory' | 'symlink'
  size?: number
  mtimeMs?: number
  ignored?: boolean
  gitStatus?: string
}

export interface SearchMatch {
  filePath: string
  relativePath: string
  path: string
  line: number
  column?: number
  text: string
}

/** Alias kept for compatibility */
export type FileSearchMatch = SearchMatch

export interface GitStatusEntry {
  path: string
  status: 'M' | 'A' | 'D' | 'R' | 'C' | 'U' | '?' | string
  area?: 'staged' | 'unstaged' | 'untracked' | 'conflicted' | string
  staged: boolean
  origPath?: string
}

export interface GitStatus {
  branch: string
  upstream?: string | null
  ahead: number
  behind: number
  entries: GitStatusEntry[]
  merging?: boolean
  rebasing?: boolean
  [key: string]: unknown
}

export interface GitDiffFile {
  path: string
  oldPath?: string
  kind?: 'text' | 'binary' | string
  status?: string
  additions?: number
  deletions?: number
  originalContent?: string
  modifiedContent?: string
  patch: string
  binary?: boolean
}

export interface GitCommitEntry {
  hash: string
  shortHash: string
  parents: string[]
  author: string
  date: string
  message: string
  subject: string
  refs: string[]
}

/** Alias kept for compatibility */
export type GitCommitSummary = GitCommitEntry

export interface LocalBranchesResult {
  current: string | null
  branches: string[]
}

export interface TaskItem {
  id: string
  provider: 'github' | 'gitlab' | 'linear' | 'jira'
  type?: 'issue' | 'pr' | 'mr'
  key: string
  title: string
  state: string
  stateColor?: string
  url?: string
  assignee?: string
  author?: string
  teamName?: string
  branchName?: string
  description?: string
  repoId?: string
  labels?: string[]
  updatedAt?: string
  [key: string]: unknown
}

export interface ActivityNotification {
  id: string
  seq?: number
  type: string
  title: string
  body?: string
  worktreeId?: string
  read?: boolean
  createdAt: string
  [key: string]: unknown
}

export interface AutomationSummary {
  id: string
  name: string
  enabled: boolean
  prompt?: string
  agentId?: string
  rrule?: string
  dtstart?: string
  schedule?: string
  lastRunAt?: string
  lastStatus?: string
  [key: string]: unknown
}

export interface ArtifactSummary {
  id: string
  title: string
  kind?: string
  url?: string
  createdAt?: string
  shared?: boolean
  [key: string]: unknown
}

export interface SkillSummary {
  id: string
  name: string
  description?: string
  installed?: boolean
  source?: string
  [key: string]: unknown
}

export interface PluginSummary {
  id: string
  pluginKey?: string
  name: string
  version?: string
  enabled: boolean
  description?: string
  [key: string]: unknown
}

export interface ListeningPortInfo {
  port: number
  pid?: number
  process?: string
  address?: string
  url?: string
  [key: string]: unknown
}

export interface ForkFeatureFlags {
  gitControl: boolean
  plans: boolean
  reports: boolean
  orchestra: boolean
  skillsContext: boolean
  memoryMaintenance: boolean
  promptRefiner: boolean
  usage: boolean
  mastery: boolean
}

export const DEFAULT_FORK_FEATURE_FLAGS: ForkFeatureFlags = {
  gitControl: true,
  plans: true,
  reports: true,
  orchestra: true,
  skillsContext: true,
  memoryMaintenance: true,
  promptRefiner: true,
  usage: true,
  mastery: true
}
