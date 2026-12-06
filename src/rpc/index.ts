/**
 * Typed domain RPC adapters over the singleton `OrcaRpcClient`.
 * Every RPC method name matches `orca-new/src/shared/rpc-contract/rpc-params-catalog.generated.ts`.
 */
import {
  OrcaRpcClient,
  type RpcCallOptions,
  type RpcSubscriptionHandle,
  type RpcSubscriptionHandlers
} from '../protocol/rpc-client'
import type {
  ActivityNotification,
  AgentSessionSummary,
  ArtifactSummary,
  AutomationSummary,
  FileEntry,
  FileSearchMatch,
  GitCommitSummary,
  GitDiffFile,
  GitStatus,
  HostInfo,
  ListeningPortInfo,
  PluginSummary,
  RepoSummary,
  SkillSummary,
  TaskItem,
  TerminalSessionInfo,
  WorktreeSummary
} from './types'

export * from './types'
export { OrcaRpcClient, OrcaRpcError } from '../protocol/rpc-client'

/** Singleton RPC client connected to the single paired remote Orca host. */
export const orcaRpc = new OrcaRpcClient()

// ---------------------------------------------------------------------------
// Host & Workspaces
// ---------------------------------------------------------------------------

export const workspacesApi = {
  getStatus: (opts?: RpcCallOptions) => orcaRpc.call<HostInfo>('status.get', undefined, opts),

  listRepos: (opts?: RpcCallOptions) => orcaRpc.call<RepoSummary[]>('repo.list', {}, opts),
  showRepo: (repoId: string) => orcaRpc.call<RepoSummary>('repo.show', { id: repoId }),
  addRepo: (path: string, kind?: 'git' | 'folder') =>
    orcaRpc.call<RepoSummary>('repo.add', { path, ...(kind ? { kind } : {}) }),
  removeRepo: (repoId: string) => orcaRpc.call<void>('repo.rm', { id: repoId }),

  listFolderWorkspaces: () => orcaRpc.call<unknown>('folderWorkspace.list'),
  createFolderWorkspace: (params: { path: string; name?: string }) =>
    orcaRpc.call<unknown>('folderWorkspace.create', params),
  deleteFolderWorkspace: (folderWorkspaceId: string) =>
    orcaRpc.call<void>('folderWorkspace.delete', { folderWorkspaceId }),

  listWorktrees: (repoId?: string, opts?: RpcCallOptions) =>
    orcaRpc.call<WorktreeSummary[]>('worktree.list', repoId ? { repoId } : {}, opts),
  showWorktree: (id: string) => orcaRpc.call<WorktreeSummary>('worktree.show', { id }),
  createWorktree: (params: { repoId: string; branch?: string; baseBranch?: string; name?: string }) =>
    orcaRpc.call<WorktreeSummary>('worktree.create', params),
  removeWorktree: (id: string, force?: boolean) =>
    orcaRpc.call<void>('worktree.rm', { id, ...(force !== undefined ? { force } : {}) }),
  archiveWorktree: (id: string) => orcaRpc.call<void>('worktree.archive', { id }),
  restoreWorktree: (id: string) => orcaRpc.call<void>('worktree.restore', { id }),
  activateWorktree: (id: string) => orcaRpc.call<void>('worktree.activate', { id }),

  scanPorts: (cwd: string) => orcaRpc.call<ListeningPortInfo[]>('workspacePorts.scan', { cwd }),
  killPort: (pid: number) => orcaRpc.call<void>('workspacePorts.kill', { pid })
}

// ---------------------------------------------------------------------------
// Terminals (PTY + Binary TerminalStreamFrame v1)
// ---------------------------------------------------------------------------

export const terminalApi = {
  list: (cwd?: string) =>
    orcaRpc.call<TerminalSessionInfo[]>('terminal.list', cwd ? { cwd } : {}),
  create: (params: {
    worktree?: string
    cwd?: string
    worktreeId?: string
    title?: string
    command?: string
    cols?: number
    rows?: number
  }) => {
    const worktree =
      params.worktree ?? (params.worktreeId ? `id:${params.worktreeId}` : params.cwd)
    return orcaRpc.call<TerminalSessionInfo>('terminal.create', {
      ...(worktree ? { worktree } : {}),
      ...(params.cwd ? { cwd: params.cwd } : {}),
      ...(params.title ? { title: params.title } : {}),
      ...(params.command ? { command: params.command } : {}),
      ...(params.cols ? { cols: params.cols } : {}),
      ...(params.rows ? { rows: params.rows } : {})
    })
  },
  close: (terminal: string) => orcaRpc.call<void>('terminal.close', { terminal }),
  stop: (terminal: string) => orcaRpc.call<void>('terminal.stop', { terminal }),
  rename: (terminal: string, title: string) =>
    orcaRpc.call<void>('terminal.rename', { terminal, title }),
  send: (terminal: string, text: string, opts?: { enter?: boolean; interrupt?: boolean }) =>
    orcaRpc.call<void>('terminal.send', {
      terminal,
      text,
      ...(opts?.enter !== undefined ? { enter: opts.enter } : {}),
      ...(opts?.interrupt !== undefined ? { interrupt: opts.interrupt } : {})
    }),
  read: (terminal: string) => orcaRpc.call<string>('terminal.read', { terminal }),
  clearBuffer: (terminal: string) => orcaRpc.call<void>('terminal.clearBuffer', { terminal }),
  resizeForClient: (params: {
    terminal: string
    mode: 'mobile-fit' | 'restore'
    cols?: number
    rows?: number
    clientId: string
  }) => orcaRpc.call<void>('terminal.resizeForClient', params),
  ackOutput: (streamToken: string, units: number) =>
    orcaRpc.call<void>('terminal.ackOutput', { streamToken, units }),
  subscribe: (
    params: {
      terminal: string
      client?: { id: string; type: 'mobile' | 'desktop' }
      viewport?: { cols: number; rows: number }
      capabilities?: {
        terminalBinaryStream?: 1
        desktopViewportClaims?: 1
        outputAck?: 1
      }
      resume?: { streamToken: string; units: number }
    },
    handlers: RpcSubscriptionHandlers<unknown>
  ): RpcSubscriptionHandle => orcaRpc.subscribe('terminal.subscribe', params, handlers),
  unsubscribe: (terminal: string) => orcaRpc.call<void>('terminal.unsubscribe', { terminal }),
  openMultiplex: (handlers: RpcSubscriptionHandlers<unknown>): RpcSubscriptionHandle =>
    orcaRpc.subscribe('terminal.multiplex', {}, handlers),
  ensureAgentSession: (params: { cwd?: string; worktreeId?: string; agentId: string }) =>
    orcaRpc.call<TerminalSessionInfo>('terminal.ensureAgentSession', params),
  createAgentSession: (params: { cwd?: string; worktreeId?: string; agentId: string }) =>
    orcaRpc.call<TerminalSessionInfo>('terminal.createAgentSession', params)
}

// ---------------------------------------------------------------------------
// Structured AI Agent Sessions + AI Vault
// ---------------------------------------------------------------------------

export const agentApi = {
  listRegisteredAgents: () => orcaRpc.call<unknown>('agentSession.agents', {}),
  modelCatalog: (agentId?: string) =>
    orcaRpc.call<unknown>('agentSession.modelCatalog', agentId ? { agentId } : {}),
  create: (params: {
    cwd: string
    agentId: string
    model?: string
    effort?: string
    prompt?: string
  }) => orcaRpc.call<AgentSessionSummary>('agentSession.create', params),
  ensure: (params: { cwd: string; agentId?: string; sessionId?: string }) =>
    orcaRpc.call<AgentSessionSummary>('agentSession.ensure', params),
  history: (params: { cwd?: string; sessionId?: string; limit?: number }) =>
    orcaRpc.call<unknown>('agentSession.history', params),
  send: (params: {
    sessionId: string
    text: string
    attachments?: unknown[]
    model?: string
    effort?: string
  }) => orcaRpc.call<unknown>('agentSession.send', params),
  cancel: (sessionId: string) => orcaRpc.call<void>('agentSession.cancel', { sessionId }),
  close: (sessionId: string) => orcaRpc.call<void>('agentSession.close', { sessionId }),
  delete: (sessionId: string) => orcaRpc.call<void>('agentSession.delete', { sessionId }),
  rename: (sessionId: string, title: string) =>
    orcaRpc.call<void>('agentSession.rename', { sessionId, title }),
  setOption: (sessionId: string, key: string, value: unknown) =>
    orcaRpc.call<void>('agentSession.setOption', { sessionId, key, value }),
  commands: (sessionId: string) => orcaRpc.call<unknown>('agentSession.commands', { sessionId }),
  respondToApproval: (params: {
    sessionId: string
    requestId: string
    approved: boolean
    reason?: string
  }) => orcaRpc.call<void>('agentSession.respondToApproval', params),
  respondToQuestion: (params: {
    sessionId: string
    requestId: string
    answer: string | string[]
  }) => orcaRpc.call<void>('agentSession.respondToQuestion', params),
  rewind: (sessionId: string, checkpointId: string) =>
    orcaRpc.call<void>('agentSession.rewind', { sessionId, checkpointId }),
  subscribe: (
    sessionId: string,
    handlers: RpcSubscriptionHandlers<unknown>
  ): RpcSubscriptionHandle => orcaRpc.subscribe('agentSession.subscribe', { sessionId }, handlers),
  subscribeStatus: (handlers: RpcSubscriptionHandlers<unknown>): RpcSubscriptionHandle =>
    orcaRpc.subscribe('agentSession.subscribeStatus', {}, handlers),
  unsubscribe: (sessionId: string) =>
    orcaRpc.call<void>('agentSession.unsubscribe', { sessionId }),

  // AI Vault history
  listVaultSessions: (params?: { cwd?: string; limit?: number; offset?: number }) =>
    orcaRpc.call<unknown>('aiVault.listSessions', params ?? {}),
  searchVaultSessions: (query: string, cwd?: string) =>
    orcaRpc.call<unknown>('aiVault.searchSessions', { query, ...(cwd ? { cwd } : {}) }),
  deleteVaultSession: (sessionId: string) =>
    orcaRpc.call<void>('aiVault.deleteSession', { sessionId })
}

// ---------------------------------------------------------------------------
// Git & Source Control
// ---------------------------------------------------------------------------

export const gitApi = {
  status: (cwd: string) => orcaRpc.call<GitStatus>('git.status', { cwd }),
  diff: (params: { cwd: string; path?: string; staged?: boolean }) =>
    orcaRpc.call<GitDiffFile | GitDiffFile[] | string>('git.diff', params),
  branchDiff: (params: { cwd: string; baseRef?: string }) =>
    orcaRpc.call<GitDiffFile[]>('git.branchDiff', params),
  stage: (cwd: string, path: string) => orcaRpc.call<void>('git.stage', { cwd, path }),
  unstage: (cwd: string, path: string) => orcaRpc.call<void>('git.unstage', { cwd, path }),
  bulkStage: (cwd: string, paths: string[]) => orcaRpc.call<void>('git.bulkStage', { cwd, paths }),
  bulkUnstage: (cwd: string, paths: string[]) =>
    orcaRpc.call<void>('git.bulkUnstage', { cwd, paths }),
  discard: (cwd: string, path: string) => orcaRpc.call<void>('git.discard', { cwd, path }),
  commit: (params: { cwd: string; message: string; amend?: boolean }) =>
    orcaRpc.call<unknown>('git.commit', params),
  generateCommitMessage: (cwd: string) =>
    orcaRpc.call<{ message: string }>('git.generateCommitMessage', { cwd }),
  push: (cwd: string, setUpstream?: boolean) =>
    orcaRpc.call<unknown>('git.push', { cwd, ...(setUpstream ? { setUpstream } : {}) }),
  pull: (cwd: string) => orcaRpc.call<unknown>('git.pull', { cwd }),
  fetch: (cwd: string) => orcaRpc.call<unknown>('git.fetch', { cwd }),
  localBranches: (cwd: string) => orcaRpc.call<string[]>('git.localBranches', { cwd }),
  switchBranch: (cwd: string, branch: string) =>
    orcaRpc.call<void>('git.switchBranch', { cwd, branch }),
  createBranch: (cwd: string, branch: string, fromRef?: string) =>
    orcaRpc.call<void>('git.createBranch', { cwd, branch, ...(fromRef ? { fromRef } : {}) }),
  history: (params: { cwd: string; limit?: number; skip?: number }) =>
    orcaRpc.call<GitCommitSummary[]>('git.history', params),
  commitDiff: (cwd: string, hash: string) =>
    orcaRpc.call<GitDiffFile[]>('git.commitDiff', { cwd, hash }),
  prChecks: (cwd: string) => orcaRpc.call<unknown>('github.prChecks', { cwd }),
  prForBranch: (cwd: string) => orcaRpc.call<unknown>('github.prForBranch', { cwd })
}

// ---------------------------------------------------------------------------
// Filesystem & Ripgrep Search
// ---------------------------------------------------------------------------

function splitWorktreeAndRelativePath(
  worktreeOrPath: string,
  relativePath?: string
): { worktree: string; relativePath: string } {
  if (relativePath !== undefined) {
    return { worktree: worktreeOrPath, relativePath }
  }
  const idx = worktreeOrPath.lastIndexOf('/')
  if (idx > 0) {
    return {
      worktree: worktreeOrPath.slice(0, idx),
      relativePath: worktreeOrPath.slice(idx + 1)
    }
  }
  return { worktree: worktreeOrPath, relativePath: '' }
}

export const filesApi = {
  readDir: (worktreeOrPath: string, relativePath = '') =>
    orcaRpc.call<FileEntry[]>('files.readDir', { worktree: worktreeOrPath, relativePath }),
  list: (worktree: string) => orcaRpc.call<FileEntry[]>('files.list', { worktree }),
  read: (worktreeOrPath: string, relativePath?: string) =>
    orcaRpc.call<{ content: string; encoding?: string }>(
      'files.read',
      splitWorktreeAndRelativePath(worktreeOrPath, relativePath)
    ),
  write: (worktreeOrPath: string, contentOrRelPath: string, content?: string) => {
    if (content !== undefined) {
      return orcaRpc.call<void>('files.write', {
        worktree: worktreeOrPath,
        relativePath: contentOrRelPath,
        content
      })
    }
    const target = splitWorktreeAndRelativePath(worktreeOrPath)
    return orcaRpc.call<void>('files.write', {
      worktree: target.worktree,
      relativePath: target.relativePath,
      content: contentOrRelPath
    })
  },
  createFile: (worktree: string, relativePath: string, content = '') =>
    orcaRpc.call<void>('files.createFile', { worktree, relativePath, content }),
  createDir: (worktree: string, relativePath: string) =>
    orcaRpc.call<void>('files.createDir', { worktree, relativePath }),
  delete: (worktree: string, relativePath: string) =>
    orcaRpc.call<void>('files.delete', { worktree, relativePath }),
  rename: (worktree: string, oldRelativePath: string, newRelativePath: string) =>
    orcaRpc.call<void>('files.rename', { worktree, oldRelativePath, newRelativePath }),
  stat: (worktreeOrPath: string, relativePath?: string) =>
    orcaRpc.call<FileEntry>(
      'files.stat',
      splitWorktreeAndRelativePath(worktreeOrPath, relativePath)
    ),
  search: (params: {
    worktree?: string
    cwd?: string
    query: string
    caseSensitive?: boolean
    regex?: boolean
    limit?: number
  }) =>
    orcaRpc.call<FileSearchMatch[]>('files.search', {
      worktree: params.worktree ?? params.cwd ?? '',
      query: params.query,
      ...(params.caseSensitive !== undefined ? { caseSensitive: params.caseSensitive } : {}),
      ...(params.regex !== undefined ? { useRegex: params.regex } : {}),
      ...(params.limit !== undefined ? { maxResults: params.limit } : {})
    }),
  searchPaths: (worktree: string, query: string) =>
    orcaRpc.call<string[]>('files.searchPaths', { worktree, query }),
  watch: (
    worktree: string,
    handlers: RpcSubscriptionHandlers<unknown>
  ): RpcSubscriptionHandle => orcaRpc.subscribe('files.watch', { worktree }, handlers),
  unwatch: (subscriptionId: string) => orcaRpc.call<void>('files.unwatch', { subscriptionId })
}

// ---------------------------------------------------------------------------
// Core Top-Level Views: Tasks, Activity, Automations, Artifacts, Skills, Plugins, Space, Bots, Settings
// ---------------------------------------------------------------------------

export const tasksApi = {
  listGithub: (params?: Record<string, unknown>) =>
    orcaRpc.call<TaskItem[]>('github.listWorkItems', params ?? {}),
  listLinear: (params?: Record<string, unknown>) =>
    orcaRpc.call<TaskItem[]>('linear.listIssues', params ?? {}),
  searchLinear: (query: string) => orcaRpc.call<TaskItem[]>('linear.searchIssues', { query }),
  linearStatus: () => orcaRpc.call<unknown>('linear.status', {})
}

export const activityApi = {
  getMissedSince: (since?: string) =>
    orcaRpc.call<ActivityNotification[]>('notifications.getMissedSince', since ? { since } : {}),
  subscribe: (handlers: RpcSubscriptionHandlers<ActivityNotification>): RpcSubscriptionHandle =>
    orcaRpc.subscribe('notifications.subscribe', {}, handlers)
}

export const automationsApi = {
  list: () => orcaRpc.call<AutomationSummary[]>('automation.list', {}),
  show: (id: string) => orcaRpc.call<AutomationSummary>('automation.show', { id }),
  create: (params: Record<string, unknown>) =>
    orcaRpc.call<AutomationSummary>('automation.create', params),
  update: (id: string, patch: Record<string, unknown>) =>
    orcaRpc.call<AutomationSummary>('automation.update', { id, ...patch }),
  delete: (id: string) => orcaRpc.call<void>('automation.delete', { id }),
  runNow: (id: string) => orcaRpc.call<unknown>('automation.runNow', { id }),
  runs: (id: string) => orcaRpc.call<unknown[]>('automation.runs', { id }),
  cancelRun: (runId: string) => orcaRpc.call<void>('automation.cancelRun', { runId })
}

export const artifactsApi = {
  list: (params?: Record<string, unknown>) =>
    orcaRpc.call<ArtifactSummary[]>('artifacts.list', params ?? {}),
  delete: (id: string) => orcaRpc.call<void>('artifacts.delete', { id }),
  share: (id: string) => orcaRpc.call<unknown>('artifacts.share', { id }),
  unshare: (id: string) => orcaRpc.call<void>('artifacts.unshare', { id }),
  getPublishedLink: (id: string) =>
    orcaRpc.call<{ url: string }>('artifacts.getPublishedLink', { id })
}

export const skillsApi = {
  discover: (params?: Record<string, unknown>) =>
    orcaRpc.call<SkillSummary[]>('skills.discover', params ?? {}),
  listManaged: () => orcaRpc.call<SkillSummary[]>('skills.listManagedInstalls', {}),
  install: (params: Record<string, unknown>) => orcaRpc.call<unknown>('skills.install', params),
  remove: (params: Record<string, unknown>) =>
    orcaRpc.call<void>('skills.removeInstall', params)
}

export const pluginsApi = {
  list: () => orcaRpc.call<PluginSummary[]>('plugins.list', {}),
  catalogList: () => orcaRpc.call<PluginSummary[]>('plugins.catalogList', {}),
  setEnabled: (id: string, enabled: boolean) =>
    orcaRpc.call<void>('plugins.setEnabled', { id, enabled }),
  install: (params: Record<string, unknown>) => orcaRpc.call<unknown>('plugins.install', params),
  uninstall: (id: string) => orcaRpc.call<void>('plugins.uninstall', { id }),
  restart: (id: string) => orcaRpc.call<void>('plugins.restart', { id }),
  getLogs: (id: string) => orcaRpc.call<string[]>('plugins.getLogs', { id })
}

export const spaceApi = {
  getCachedScan: () => orcaRpc.call<unknown>('workspaceCleanup.getCachedScan', {}),
  scan: (params?: Record<string, unknown>) =>
    orcaRpc.call<unknown>('workspaceCleanup.scan', params ?? {}),
  preview: (params?: Record<string, unknown>) =>
    orcaRpc.call<unknown>('workspaceCleanup.preview', params ?? {}),
  runNow: (params?: Record<string, unknown>) =>
    orcaRpc.call<unknown>('workspaceCleanup.runNow', params ?? {}),
  codexHistoryDiskUsage: () =>
    orcaRpc.call<unknown>('workspaceCleanup.codexHistoryDiskUsage', {})
}

export const botsApi = {
  listChats: (params?: Record<string, unknown>) => orcaRpc.call<unknown>('bots.chats', params ?? {}),
  listItems: (params?: Record<string, unknown>) =>
    orcaRpc.call<unknown>('bots.items.list', params ?? {}),
  listWork: () => orcaRpc.call<unknown>('bots.work.list', {}),
  activity: () => orcaRpc.call<unknown>('bots.activity', {}),
  connectors: () => orcaRpc.call<unknown>('bots.connectors', {})
}

export const settingsApi = {
  get: () => orcaRpc.call<Record<string, unknown>>('settings.get', {}),
  update: (patch: Record<string, unknown>) =>
    orcaRpc.call<Record<string, unknown>>('settings.update', patch),
  listAccounts: () => orcaRpc.call<unknown>('accounts.list', {}),
  getTerminalQuickCommands: () => orcaRpc.call<unknown>('settings.getTerminalQuickCommands', {}),
  updateTerminalQuickCommands: (commands: unknown) =>
    orcaRpc.call<void>('settings.updateTerminalQuickCommands', { commands })
}

// ---------------------------------------------------------------------------
// All 10 Private Fork Pages + iPad Web Parity
// ---------------------------------------------------------------------------

export const forkApi = {
  /** 1. Git Control (`fork.git-control.call`) */
  gitControl: {
    call: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.git-control.call', params)
  },

  /** 2. Plans (`fork.plans.call`) */
  plans: {
    call: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.plans.call', params)
  },

  /** 3. Reports — agent-store records served through `fork.plans.call` record ops */
  reports: {
    call: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.plans.call', params)
  },

  /** 4. Orchestra (`fork.orchestra.call`) */
  orchestra: {
    call: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.orchestra.call', params)
  },

  /** 5. Skills & Agent Context (`fork.skills-context.call`) */
  skillsContext: {
    call: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.skills-context.call', params)
  },

  /** 6. AI Memory Maintenance (`fork.memoryMaintenance.*`) */
  memoryMaintenance: {
    call: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.memoryMaintenance.call', params),
    browse: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.memoryMaintenance.browse', params),
    cleanup: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.memoryMaintenance.cleanup', params),
    handoff: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.memoryMaintenance.handoff', params),
    history: <T = unknown>() => orcaRpc.call<T>('fork.memoryMaintenance.history', undefined),
    memory: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.memoryMaintenance.memory', params),
    triggers: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.memoryMaintenance.triggers', params)
  },

  /** 7. Prompt Refiner (`fork.promptRefiner.call`) */
  promptRefiner: {
    call: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.promptRefiner.call', params)
  },

  /** 8. AI Usage (`usage.call` + `accounts.list`) */
  usage: {
    call: <T = unknown>(params: Record<string, unknown>) => orcaRpc.call<T>('usage.call', params),
    accounts: <T = unknown>() => orcaRpc.call<T>('accounts.list', {})
  },

  /** 9. Graphify (`fork.graphify.call`) */
  graphify: {
    call: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.graphify.call', params)
  },

  /** 10. Engineering Mastery (`fork.mastery.call`) */
  mastery: {
    call: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.mastery.call', params)
  },

  /** iPad Web Parity RPCs (`fork.ipadParity.*` + `fork.ipad.push.*`) */
  ipadParity: {
    hostCalls: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.ipadParity.hostCalls', params),
    notebook: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.ipadParity.notebook.call', params),
    pet: <T = unknown>(params: Record<string, unknown>) =>
      orcaRpc.call<T>('fork.ipadParity.pet', params),
    ephemeralVm: <T = unknown>(op: string, params?: Record<string, unknown>) =>
      orcaRpc.call<T>(`fork.ipadParity.ephemeralVm.${op}`, params ?? {}),
    registerPush: (params: Record<string, unknown>) =>
      orcaRpc.call<unknown>('fork.ipad.push.register', params),
    unregisterPush: () => orcaRpc.call<void>('fork.ipad.push.unregister', undefined),
    testPush: () => orcaRpc.call<unknown>('fork.ipad.push.test', undefined)
  }
}
