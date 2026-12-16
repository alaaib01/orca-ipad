import { create } from 'zustand'

export type PaneTabKind = 'terminal' | 'agent-session' | 'editor' | 'diff' | 'git-graph'

export interface PaneTab {
  id: string
  kind: PaneTabKind
  title: string
  worktreeId?: string
  cwd?: string
  /** Remote host tab ID from `session.tabs.list` / `session.tabs.subscribe` */
  hostTabId?: string
  /** Remote host leaf ID when synced from a split terminal tab */
  hostLeafId?: string
  /** Terminal handle/id when kind === 'terminal' */
  terminalId?: string
  /** Structured agent session id when kind === 'agent-session' */
  sessionId?: string
  /** Agent identifier (e.g. 'claude', 'codex', 'gemini') */
  agentId?: string
  /** File path when kind === 'editor' or 'diff' */
  filePath?: string
  /** Diff staging mode when kind === 'diff' */
  staged?: boolean
  dirty?: boolean
  unread?: boolean
  agentState?: string
  badge?: string
  metadata?: {
    initialPrompt?: string
    pendingHostTab?: boolean
    [key: string]: unknown
  }
}

export interface SyncedHostTabInput {
  hostTabId?: string
  hostLeafId?: string
  kind: PaneTabKind
  title: string
  worktreeId: string
  cwd?: string
  terminalId?: string
  sessionId?: string
  agentId?: string
  filePath?: string
  staged?: boolean
  unread?: boolean
  agentState?: string
  pendingHostTab?: boolean
}

export type SplitDirection = 'horizontal' | 'vertical'

export type SplitNode =
  | {
      type: 'leaf'
      paneId: string
    }
  | {
      type: 'split'
      id: string
      direction: SplitDirection
      /** Ratio of `first` child, clamped to [0.15, 0.85] */
      ratio: number
      first: SplitNode
      second: SplitNode
    }

interface WorkspaceWorkbenchSnapshot {
  layout: SplitNode
  panes: Record<string, PaneTab[]>
  activePaneId: string
  activeTabByPane: Record<string, string>
  dismissedHostKeys: string[]
}

export interface WorkbenchStoreState {
  activeWorkspaceKey: string | null
  workspaces: Record<string, WorkspaceWorkbenchSnapshot>
  syncingWorkspaceId: string | null
  hostSessionCountsByWorktree: Record<string, number>

  layout: SplitNode
  panes: Record<string, PaneTab[]>
  activePaneId: string
  activeTabByPane: Record<string, string>
  dismissedHostKeys: string[]

  switchWorkspace: (worktreeId: string | null) => void
  setSyncingWorkspace: (worktreeId: string | null) => void
  setHostSessionCounts: (counts: Record<string, number>) => void
  syncHostTabs: (
    worktreeId: string,
    hostTabs: SyncedHostTabInput[],
    activeHostTabId?: string | null,
    opts?: { authoritative?: boolean }
  ) => void
  restoreDismissedHostTabs: (worktreeId?: string | null) => void
  /**
   * Un-dismisses just the tab the host reopened (`session.tabs.reopenClosed`), so the next sync shows it
   * while every other tab the user closed stays closed. Without an id it takes the newest local close.
   */
  undismissReopenedHostTab: (hostTabId?: string) => void

  openTab: (tab: Omit<PaneTab, 'id'>, paneId?: string) => string
  closeTab: (paneId: string, tabId: string) => void
  setActiveTab: (paneId: string, tabId: string) => void
  updateTab: (paneId: string, tabId: string, patch: Partial<Omit<PaneTab, 'id'>>) => void
  splitPane: (
    paneId: string,
    direction: SplitDirection,
    initialTab?: Omit<PaneTab, 'id'>
  ) => string
  closePane: (paneId: string) => void
  resizeSplit: (splitId: string, ratio: number) => void
  setActivePane: (paneId: string) => void
  resetWorkbench: () => void
}

let idCounter = 0
// Local tab ids key per-tab drafts in storage, so they must not repeat after a reload.
const idEpoch = Date.now().toString(36)
function nextId(prefix: string): string {
  idCounter += 1
  return `${prefix}-${idEpoch}-${idCounter}`
}

const INITIAL_PANE_ID = 'pane-main'
const DEFAULT_WORKSPACE_KEY = '__default__'

/*
 * Dismissed host keys are persisted per workspace (bounded) so a tab the user
 * closed is not resurrected by the next host snapshot after a reload.
 */
export const DISMISSED_HOST_KEYS_STORAGE_KEY = 'orca:workbench-dismissed-host-keys:v1'
export const MAX_DISMISSED_KEYS_PER_WORKSPACE = 200
export const MAX_DISMISSED_WORKSPACES = 100

function dismissedStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function readDismissedMap(): Record<string, string[]> {
  const raw = dismissedStorage()?.getItem(DISMISSED_HOST_KEYS_STORAGE_KEY)
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, string[]> = {}
    for (const [ws, keys] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(keys)) continue
      const clean = keys.filter((k): k is string => typeof k === 'string' && k.length > 0)
      if (clean.length > 0) out[ws] = clean
    }
    return out
  } catch {
    return {}
  }
}

export function loadPersistedDismissedKeys(workspaceKey: string): string[] {
  return readDismissedMap()[workspaceKey] ?? []
}

/**
 * Identity keys of tabs closed on this device, newest last, per workspace (memory only). Lets "Reopen closed
 * tab" un-dismiss exactly the tab the host brings back; a reload loses it and the host tab id alone is used.
 */
const recentlyClosedKeys = new Map<string, string[][]>()
const MAX_REMEMBERED_CLOSES = 20

function rememberClosedKeys(workspaceKey: string, keys: string[]): void {
  const stack = recentlyClosedKeys.get(workspaceKey) ?? []
  stack.push(keys)
  if (stack.length > MAX_REMEMBERED_CLOSES) stack.shift()
  recentlyClosedKeys.set(workspaceKey, stack)
}

/*
 * The tab last shown in each workspace is remembered by identity (host tab, terminal or chat id, not the
 * local tab id) so a reload, which rebuilds tabs from the host, reopens the worktree on that same tab.
 */
export const LAST_ACTIVE_TAB_STORAGE_KEY = 'orca:workbench-last-active-tab:v1'
const MAX_LAST_ACTIVE_WORKSPACES = 100

function readLastActiveMap(): Record<string, string[]> {
  const raw = dismissedStorage()?.getItem(LAST_ACTIVE_TAB_STORAGE_KEY)
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, string[]> = {}
    for (const [ws, keys] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(keys)) out[ws] = keys.filter((k): k is string => typeof k === 'string')
    }
    return out
  } catch {
    return {}
  }
}

function persistLastActiveKeys(workspaceKey: string, keys: string[]): void {
  const storage = dismissedStorage()
  if (!storage || keys.length === 0) return
  const map = readLastActiveMap()
  if (map[workspaceKey]?.join('|') === keys.join('|')) return
  delete map[workspaceKey]
  map[workspaceKey] = keys
  const names = Object.keys(map)
  for (const stale of names.slice(0, Math.max(0, names.length - MAX_LAST_ACTIVE_WORKSPACES))) {
    delete map[stale]
  }
  try {
    storage.setItem(LAST_ACTIVE_TAB_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // Quota or private mode: the choice stays in memory for this session.
  }
}

function persistDismissedKeys(workspaceKey: string, keys: string[]): void {
  const storage = dismissedStorage()
  if (!storage) return
  const map = readDismissedMap()
  delete map[workspaceKey]
  if (keys.length > 0) map[workspaceKey] = keys.slice(-MAX_DISMISSED_KEYS_PER_WORKSPACE)
  const workspaceKeys = Object.keys(map)
  for (const stale of workspaceKeys.slice(0, Math.max(0, workspaceKeys.length - MAX_DISMISSED_WORKSPACES))) {
    delete map[stale]
  }
  try {
    storage.setItem(DISMISSED_HOST_KEYS_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // Quota or private mode: dismissals stay in memory for this session.
  }
}

function mergeKeys(a: string[], b: string[]): string[] {
  if (b.length === 0) return a
  return [...a, ...b.filter((k) => !a.includes(k))]
}

function createEmptyWorkspace(workspaceKey?: string): WorkspaceWorkbenchSnapshot {
  const paneId = nextId('pane')
  return {
    layout: { type: 'leaf', paneId },
    panes: { [paneId]: [] },
    activePaneId: paneId,
    activeTabByPane: {},
    dismissedHostKeys: workspaceKey ? loadPersistedDismissedKeys(workspaceKey) : []
  }
}

function clampRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5
  return Math.min(0.85, Math.max(0.15, ratio))
}

function replaceLeafWithSplit(
  node: SplitNode,
  targetPaneId: string,
  newPaneId: string,
  direction: SplitDirection,
  splitId: string
): SplitNode {
  if (node.type === 'leaf') {
    if (node.paneId !== targetPaneId) return node
    return {
      type: 'split',
      id: splitId,
      direction,
      ratio: 0.5,
      first: { type: 'leaf', paneId: targetPaneId },
      second: { type: 'leaf', paneId: newPaneId }
    }
  }
  return {
    ...node,
    first: replaceLeafWithSplit(node.first, targetPaneId, newPaneId, direction, splitId),
    second: replaceLeafWithSplit(node.second, targetPaneId, newPaneId, direction, splitId)
  }
}

function removeLeafFromTree(node: SplitNode, targetPaneId: string): SplitNode | null {
  if (node.type === 'leaf') {
    return node.paneId === targetPaneId ? null : node
  }
  const nextFirst = removeLeafFromTree(node.first, targetPaneId)
  const nextSecond = removeLeafFromTree(node.second, targetPaneId)
  if (!nextFirst && !nextSecond) return null
  if (!nextFirst) return nextSecond
  if (!nextSecond) return nextFirst
  return {
    ...node,
    first: nextFirst,
    second: nextSecond
  }
}

function updateSplitRatio(node: SplitNode, splitId: string, ratio: number): SplitNode {
  if (node.type === 'leaf') return node
  if (node.id === splitId) {
    return { ...node, ratio: clampRatio(ratio) }
  }
  return {
    ...node,
    first: updateSplitRatio(node.first, splitId, ratio),
    second: updateSplitRatio(node.second, splitId, ratio)
  }
}

function findFirstLeafPaneId(node: SplitNode): string {
  if (node.type === 'leaf') return node.paneId
  return findFirstLeafPaneId(node.first)
}

/**
 * Every identity a tab can be reported under. A tab created locally or via
 * `terminal.list` has no `hostTabId`, while the session snapshot reports it
 * with one, so dismissing a single key lets the other source resurrect it.
 */
function hostIdentityKeys(item: {
  hostTabId?: string
  terminalId?: string
  sessionId?: string
  kind: PaneTabKind
  filePath?: string
  staged?: boolean
}): string[] {
  const keys: string[] = []
  if (item.hostTabId) keys.push(`ht:${item.hostTabId}`)
  if (item.kind === 'terminal' && item.terminalId) keys.push(`term:${item.terminalId}`)
  if (item.kind === 'agent-session' && item.sessionId) keys.push(`chat:${item.sessionId}`)
  if ((item.kind === 'editor' || item.kind === 'diff') && item.filePath) {
    keys.push(`file:${item.kind}:${item.staged ? 's' : 'u'}:${item.filePath}`)
  }
  return keys
}

function tabMatchesHostInput(tab: PaneTab, incoming: SyncedHostTabInput): boolean {
  if (incoming.hostTabId && tab.hostTabId && tab.hostTabId === incoming.hostTabId) {
    return true
  }
  if (
    tab.kind === 'terminal' &&
    incoming.kind === 'terminal' &&
    incoming.terminalId &&
    tab.terminalId === incoming.terminalId
  ) {
    return true
  }
  if (
    tab.kind === 'agent-session' &&
    incoming.kind === 'agent-session' &&
    incoming.sessionId &&
    tab.sessionId === incoming.sessionId
  ) {
    return true
  }
  if (
    tab.kind === incoming.kind &&
    (incoming.kind === 'editor' || incoming.kind === 'diff') &&
    incoming.filePath &&
    tab.filePath === incoming.filePath &&
    Boolean(tab.staged) === Boolean(incoming.staged)
  ) {
    return true
  }
  return false
}

function reconcileWorkspaceSnapshot(
  snap: WorkspaceWorkbenchSnapshot,
  hostTabs: SyncedHostTabInput[],
  activeHostTabId?: string | null,
  authoritative = false,
  lastActiveKeys: string[] = []
): WorkspaceWorkbenchSnapshot {
  const dismissed = new Set(snap.dismissedHostKeys)
  const paneIds = Object.keys(snap.panes)
  const primaryPaneId = snap.panes[snap.activePaneId]
    ? snap.activePaneId
    : paneIds[0] ?? findFirstLeafPaneId(snap.layout)

  const nextPanes: Record<string, PaneTab[]> = {}
  for (const pid of paneIds) {
    nextPanes[pid] = [...(snap.panes[pid] ?? [])]
  }
  if (!nextPanes[primaryPaneId]) {
    nextPanes[primaryPaneId] = []
  }

  const matchedTabIds = new Set<string>()
  let preferredActiveTabId: string | null = null
  let firstSyncedTabId: string | null = null

  for (const incoming of hostTabs) {
    if (hostIdentityKeys(incoming).some((k) => dismissed.has(k))) continue

    // Find an existing tab anywhere across this workspace's panes
    let foundPaneId: string | null = null
    let foundIdx = -1
    for (const pid of Object.keys(nextPanes)) {
      const idx = nextPanes[pid]!.findIndex((t) => tabMatchesHostInput(t, incoming))
      if (idx >= 0) {
        foundPaneId = pid
        foundIdx = idx
        break
      }
    }

    if (foundPaneId !== null && foundIdx >= 0) {
      const existing = nextPanes[foundPaneId]![foundIdx]!
      const updated: PaneTab = {
        ...existing,
        title: incoming.title || existing.title,
        hostTabId: incoming.hostTabId ?? existing.hostTabId,
        hostLeafId: incoming.hostLeafId ?? existing.hostLeafId,
        terminalId: incoming.terminalId ?? existing.terminalId,
        sessionId: incoming.sessionId ?? existing.sessionId,
        agentId: incoming.agentId ?? existing.agentId,
        cwd: incoming.cwd ?? existing.cwd,
        worktreeId: incoming.worktreeId || existing.worktreeId,
        unread: incoming.unread,
        agentState: incoming.agentState,
        metadata: {
          ...(existing.metadata ?? {}),
          pendingHostTab: incoming.pendingHostTab && !incoming.terminalId ? true : undefined
        }
      }
      nextPanes[foundPaneId]![foundIdx] = updated
      matchedTabIds.add(updated.id)
      if (!firstSyncedTabId && foundPaneId === primaryPaneId) firstSyncedTabId = updated.id
      if (activeHostTabId && incoming.hostTabId === activeHostTabId) {
        preferredActiveTabId = updated.id
      }
    } else {
      const id = nextId('tab')
      const created: PaneTab = {
        id,
        kind: incoming.kind,
        title: incoming.title,
        worktreeId: incoming.worktreeId,
        cwd: incoming.cwd,
        hostTabId: incoming.hostTabId,
        hostLeafId: incoming.hostLeafId,
        terminalId: incoming.terminalId,
        sessionId: incoming.sessionId,
        agentId: incoming.agentId,
        filePath: incoming.filePath,
        staged: incoming.staged,
        unread: incoming.unread,
        agentState: incoming.agentState,
        ...(incoming.pendingHostTab && !incoming.terminalId
          ? { metadata: { pendingHostTab: true } }
          : {})
      }
      nextPanes[primaryPaneId]!.push(created)
      matchedTabIds.add(id)
      if (!firstSyncedTabId) firstSyncedTabId = id
      if (activeHostTabId && incoming.hostTabId === activeHostTabId) {
        preferredActiveTabId = id
      }
    }
  }

  // On authoritative session.tabs snapshots, retire host-synced tabs that closed on the remote host
  if (authoritative) {
    for (const pid of Object.keys(nextPanes)) {
      nextPanes[pid] = nextPanes[pid]!.filter((t) => {
        if (!t.hostTabId) return true
        return matchedTabIds.has(t.id)
      })
    }
  }

  const nextActiveByPane: Record<string, string> = { ...snap.activeTabByPane }
  for (const pid of Object.keys(nextPanes)) {
    const list = nextPanes[pid]!
    const cur = nextActiveByPane[pid]
    if (!cur || !list.some((t) => t.id === cur)) {
      const remembered =
        pid === primaryPaneId && lastActiveKeys.length > 0
          ? list.find((t) => hostIdentityKeys(t).some((k) => lastActiveKeys.includes(k)))
          : undefined
      if (remembered) {
        nextActiveByPane[pid] = remembered.id
      } else if (pid === primaryPaneId && preferredActiveTabId && list.some((t) => t.id === preferredActiveTabId)) {
        nextActiveByPane[pid] = preferredActiveTabId
      } else if (pid === primaryPaneId && firstSyncedTabId && list.some((t) => t.id === firstSyncedTabId)) {
        nextActiveByPane[pid] = firstSyncedTabId
      } else if (list[0]) {
        nextActiveByPane[pid] = list[0].id
      } else {
        delete nextActiveByPane[pid]
      }
    }
  }

  return {
    ...snap,
    panes: nextPanes,
    activeTabByPane: nextActiveByPane
  }
}

export const useWorkbenchStore = create<WorkbenchStoreState>((set, get) => ({
  activeWorkspaceKey: null,
  workspaces: {},
  syncingWorkspaceId: null,
  hostSessionCountsByWorktree: {},

  layout: { type: 'leaf', paneId: INITIAL_PANE_ID },
  panes: { [INITIAL_PANE_ID]: [] },
  activePaneId: INITIAL_PANE_ID,
  activeTabByPane: {},
  dismissedHostKeys: [],

  switchWorkspace: (worktreeId) => {
    const state = get()
    const nextKey = worktreeId || DEFAULT_WORKSPACE_KEY
    const prevKey = state.activeWorkspaceKey || DEFAULT_WORKSPACE_KEY
    if (state.activeWorkspaceKey === nextKey) return

    const savedWorkspaces: Record<string, WorkspaceWorkbenchSnapshot> = {
      ...state.workspaces,
      [prevKey]: {
        layout: state.layout,
        panes: state.panes,
        activePaneId: state.activePaneId,
        activeTabByPane: state.activeTabByPane,
        dismissedHostKeys: state.dismissedHostKeys
      }
    }

    const restored = savedWorkspaces[nextKey] ?? createEmptyWorkspace(nextKey)
    savedWorkspaces[nextKey] = restored

    set({
      activeWorkspaceKey: nextKey,
      workspaces: savedWorkspaces,
      layout: restored.layout,
      panes: restored.panes,
      activePaneId: restored.activePaneId,
      activeTabByPane: restored.activeTabByPane,
      dismissedHostKeys: restored.dismissedHostKeys
    })
  },

  setSyncingWorkspace: (worktreeId) => {
    set({ syncingWorkspaceId: worktreeId })
  },

  setHostSessionCounts: (counts) => {
    set({ hostSessionCountsByWorktree: counts })
  },

  syncHostTabs: (worktreeId, hostTabs, activeHostTabId, opts) => {
    const state = get()
    const key = worktreeId || DEFAULT_WORKSPACE_KEY
    const isActive =
      state.activeWorkspaceKey === key ||
      (state.activeWorkspaceKey === null && key !== DEFAULT_WORKSPACE_KEY)

    const currentSnap: WorkspaceWorkbenchSnapshot = isActive
      ? {
          layout: state.layout,
          panes: state.panes,
          activePaneId: state.activePaneId,
          activeTabByPane: state.activeTabByPane,
          // Before the first switchWorkspace the live keys were never loaded from storage.
          dismissedHostKeys:
            state.activeWorkspaceKey === null
              ? mergeKeys(state.dismissedHostKeys, loadPersistedDismissedKeys(key))
              : state.dismissedHostKeys
        }
      : (state.workspaces[key] ?? createEmptyWorkspace(key))

    const reconciled = reconcileWorkspaceSnapshot(
      currentSnap,
      hostTabs,
      activeHostTabId,
      Boolean(opts?.authoritative),
      readLastActiveMap()[key] ?? []
    )

    const nextCounts = {
      ...state.hostSessionCountsByWorktree,
      [worktreeId]: hostTabs.length
    }

    if (isActive) {
      set({
        activeWorkspaceKey: key,
        workspaces: { ...state.workspaces, [key]: reconciled },
        layout: reconciled.layout,
        panes: reconciled.panes,
        activePaneId: reconciled.activePaneId,
        activeTabByPane: reconciled.activeTabByPane,
        dismissedHostKeys: reconciled.dismissedHostKeys,
        hostSessionCountsByWorktree: nextCounts
      })
    } else {
      set({
        workspaces: { ...state.workspaces, [key]: reconciled },
        hostSessionCountsByWorktree: nextCounts
      })
    }
  },

  restoreDismissedHostTabs: (worktreeId) => {
    const state = get()
    const key = worktreeId ?? state.activeWorkspaceKey ?? DEFAULT_WORKSPACE_KEY
    const isActive = state.activeWorkspaceKey === key
    const existing = state.workspaces[key]
    persistDismissedKeys(key, [])
    if (isActive) {
      set({
        dismissedHostKeys: [],
        ...(existing
          ? { workspaces: { ...state.workspaces, [key]: { ...existing, dismissedHostKeys: [] } } }
          : {})
      })
    } else if (existing) {
      set({
        workspaces: { ...state.workspaces, [key]: { ...existing, dismissedHostKeys: [] } }
      })
    }
  },

  undismissReopenedHostTab: (hostTabId) => {
    const state = get()
    const key = state.activeWorkspaceKey ?? DEFAULT_WORKSPACE_KEY
    const stack = recentlyClosedKeys.get(key) ?? []
    const drop = new Set<string>()
    if (hostTabId) drop.add(`ht:${hostTabId}`)
    let at = -1
    for (let i = stack.length - 1; i >= 0; i--) {
      const hit = hostTabId ? stack[i]!.includes(`ht:${hostTabId}`) : true
      if (hit) {
        at = i
        break
      }
    }
    if (at >= 0) {
      for (const k of stack[at]!) drop.add(k)
      stack.splice(at, 1)
    }
    if (drop.size === 0) return
    const nextDismissed = state.dismissedHostKeys.filter((k) => !drop.has(k))
    if (nextDismissed.length === state.dismissedHostKeys.length) return
    persistDismissedKeys(key, nextDismissed)
    const existing = state.workspaces[key]
    set({
      dismissedHostKeys: nextDismissed,
      ...(existing
        ? {
            workspaces: {
              ...state.workspaces,
              [key]: { ...existing, dismissedHostKeys: nextDismissed }
            }
          }
        : {})
    })
  },

  openTab: (tabInput, paneId) => {
    const state = get()
    const targetPane = paneId && state.panes[paneId] ? paneId : state.activePaneId
    const existingTabs = state.panes[targetPane] ?? []

    // Focus existing tab if it represents the same file or terminal/session
    const duplicate = existingTabs.find((t) => {
      if (t.kind !== tabInput.kind) return false
      if (tabInput.hostTabId && t.hostTabId === tabInput.hostTabId) {
        return true
      }
      if (tabInput.kind === 'editor' && tabInput.filePath && t.filePath === tabInput.filePath) {
        return true
      }
      if (
        tabInput.kind === 'diff' &&
        tabInput.filePath &&
        t.filePath === tabInput.filePath &&
        t.staged === tabInput.staged
      ) {
        return true
      }
      if (
        tabInput.kind === 'terminal' &&
        tabInput.terminalId &&
        t.terminalId === tabInput.terminalId
      ) {
        return true
      }
      if (
        tabInput.kind === 'agent-session' &&
        tabInput.sessionId &&
        t.sessionId === tabInput.sessionId
      ) {
        return true
      }
      return false
    })

    if (duplicate) {
      set({
        activePaneId: targetPane,
        activeTabByPane: { ...state.activeTabByPane, [targetPane]: duplicate.id }
      })
      return duplicate.id
    }

    const id = nextId('tab')
    const newTab: PaneTab = { ...tabInput, id }
    const reopened = hostIdentityKeys(newTab)
    const nextDismissed = reopened.length
      ? state.dismissedHostKeys.filter((k) => !reopened.includes(k))
      : state.dismissedHostKeys
    if (nextDismissed.length !== state.dismissedHostKeys.length) {
      persistDismissedKeys(state.activeWorkspaceKey ?? DEFAULT_WORKSPACE_KEY, nextDismissed)
    }

    set({
      panes: {
        ...state.panes,
        [targetPane]: [...existingTabs, newTab]
      },
      activePaneId: targetPane,
      activeTabByPane: {
        ...state.activeTabByPane,
        [targetPane]: id
      },
      dismissedHostKeys: nextDismissed
    })
    return id
  },

  closeTab: (paneId, tabId) => {
    const state = get()
    const tabs = state.panes[paneId]
    if (!tabs) return
    const index = tabs.findIndex((t) => t.id === tabId)
    if (index === -1) return

    const closing = tabs[index]!
    const nextDismissed = [
      ...state.dismissedHostKeys,
      ...hostIdentityKeys(closing).filter((k) => !state.dismissedHostKeys.includes(k))
    ].slice(-MAX_DISMISSED_KEYS_PER_WORKSPACE)
    if (hostIdentityKeys(closing).length > 0) {
      const workspaceKey = state.activeWorkspaceKey ?? DEFAULT_WORKSPACE_KEY
      persistDismissedKeys(workspaceKey, nextDismissed)
      rememberClosedKeys(workspaceKey, hostIdentityKeys(closing))
    }

    const nextTabs = tabs.filter((t) => t.id !== tabId)
    const nextActiveByPane = { ...state.activeTabByPane }

    if (nextActiveByPane[paneId] === tabId) {
      const replacement = nextTabs[Math.min(index, nextTabs.length - 1)]
      if (replacement) {
        nextActiveByPane[paneId] = replacement.id
      } else {
        delete nextActiveByPane[paneId]
      }
    }

    set({
      panes: {
        ...state.panes,
        [paneId]: nextTabs
      },
      activeTabByPane: nextActiveByPane,
      dismissedHostKeys: nextDismissed
    })
  },

  setActiveTab: (paneId, tabId) => {
    const state = get()
    const tabs = state.panes[paneId]
    if (!tabs || !tabs.some((t) => t.id === tabId)) return
    set({
      activePaneId: paneId,
      activeTabByPane: {
        ...state.activeTabByPane,
        [paneId]: tabId
      }
    })
  },

  updateTab: (paneId, tabId, patch) => {
    const state = get()
    const tabs = state.panes[paneId]
    if (!tabs) return
    set({
      panes: {
        ...state.panes,
        [paneId]: tabs.map((t) => (t.id === tabId ? { ...t, ...patch } : t))
      }
    })
  },

  splitPane: (paneId, direction, initialTab) => {
    const state = get()
    if (!state.panes[paneId]) {
      return state.activePaneId
    }
    const newPaneId = nextId('pane')
    const splitId = nextId('split')
    const nextLayout = replaceLeafWithSplit(state.layout, paneId, newPaneId, direction, splitId)

    const nextTabs: PaneTab[] = []
    const nextActiveByPane = { ...state.activeTabByPane }
    if (initialTab) {
      const tabId = nextId('tab')
      nextTabs.push({ ...initialTab, id: tabId })
      nextActiveByPane[newPaneId] = tabId
    }

    set({
      layout: nextLayout,
      panes: {
        ...state.panes,
        [newPaneId]: nextTabs
      },
      activePaneId: newPaneId,
      activeTabByPane: nextActiveByPane
    })
    return newPaneId
  },

  closePane: (paneId) => {
    const state = get()
    if (state.layout.type === 'leaf') {
      const nextActiveByPane = { ...state.activeTabByPane }
      delete nextActiveByPane[paneId]
      set({
        panes: { [paneId]: [] },
        activeTabByPane: nextActiveByPane
      })
      return
    }

    const nextLayout = removeLeafFromTree(state.layout, paneId)
    if (!nextLayout) return

    const nextPanes = { ...state.panes }
    delete nextPanes[paneId]
    const nextActiveByPane = { ...state.activeTabByPane }
    delete nextActiveByPane[paneId]

    const nextActivePaneId =
      state.activePaneId === paneId ? findFirstLeafPaneId(nextLayout) : state.activePaneId

    set({
      layout: nextLayout,
      panes: nextPanes,
      activePaneId: nextActivePaneId,
      activeTabByPane: nextActiveByPane
    })
  },

  resizeSplit: (splitId, ratio) => {
    set((state) => ({
      layout: updateSplitRatio(state.layout, splitId, ratio)
    }))
  },

  setActivePane: (paneId) => {
    if (!get().panes[paneId]) return
    set({ activePaneId: paneId })
  },

  resetWorkbench: () => {
    set({
      activeWorkspaceKey: null,
      workspaces: {},
      syncingWorkspaceId: null,
      hostSessionCountsByWorktree: {},
      layout: { type: 'leaf', paneId: INITIAL_PANE_ID },
      panes: { [INITIAL_PANE_ID]: [] },
      activePaneId: INITIAL_PANE_ID,
      activeTabByPane: {},
      dismissedHostKeys: []
    })
  }
}))

// Remember which tab is showing in the active workspace (by identity) for the next reload.
useWorkbenchStore.subscribe((state, prev) => {
  const key = state.activeWorkspaceKey
  if (!key || state.syncingWorkspaceId === key) return
  const tabId = state.activeTabByPane[state.activePaneId]
  if (
    key === prev.activeWorkspaceKey &&
    tabId === prev.activeTabByPane[prev.activePaneId] &&
    state.activePaneId === prev.activePaneId
  ) {
    return
  }
  const tab = state.panes[state.activePaneId]?.find((t) => t.id === tabId)
  if (tab) persistLastActiveKeys(key, hostIdentityKeys(tab))
})
