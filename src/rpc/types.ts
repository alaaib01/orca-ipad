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

export interface TerminalSessionInfo {
  id: string
  handle?: string
  terminal?: string
  title?: string
  cwd?: string
  worktreeId?: string
  cols?: number
  rows?: number
  agentId?: string | null
  running?: boolean
  status?: 'running' | 'exited' | 'sleeping'
  [key: string]: unknown
}

export interface MutationEnvelope {
  clientOperationId: string
  sessionId: string
  expectedRuntimeFence: string | null
  payloadFingerprint: string
}

export interface AgentSessionSummary {
  id: string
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
  graphify: boolean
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
  graphify: true,
  mastery: true
}
