import { create } from 'zustand'

export type PaneTabKind = 'terminal' | 'agent-session' | 'editor' | 'diff' | 'git-graph'

export interface PaneTab {
  id: string
  kind: PaneTabKind
  title: string
  worktreeId?: string
  cwd?: string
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
  badge?: string
  metadata?: {
    initialPrompt?: string
    [key: string]: unknown
  }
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

export interface WorkbenchStoreState {
  layout: SplitNode
  panes: Record<string, PaneTab[]>
  activePaneId: string
  activeTabByPane: Record<string, string>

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
function nextId(prefix: string): string {
  idCounter += 1
  return `${prefix}-${idCounter}`
}

const INITIAL_PANE_ID = 'pane-main'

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

export const useWorkbenchStore = create<WorkbenchStoreState>((set, get) => ({
  layout: { type: 'leaf', paneId: INITIAL_PANE_ID },
  panes: { [INITIAL_PANE_ID]: [] },
  activePaneId: INITIAL_PANE_ID,
  activeTabByPane: {},

  openTab: (tabInput, paneId) => {
    const state = get()
    const targetPane = paneId && state.panes[paneId] ? paneId : state.activePaneId
    const existingTabs = state.panes[targetPane] ?? []

    // Focus existing tab if it represents the same file or terminal/session
    const duplicate = existingTabs.find((t) => {
      if (t.kind !== tabInput.kind) return false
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
    set({
      panes: {
        ...state.panes,
        [targetPane]: [...existingTabs, newTab]
      },
      activePaneId: targetPane,
      activeTabByPane: {
        ...state.activeTabByPane,
        [targetPane]: id
      }
    })
    return id
  },

  closeTab: (paneId, tabId) => {
    const state = get()
    const tabs = state.panes[paneId]
    if (!tabs) return
    const index = tabs.findIndex((t) => t.id === tabId)
    if (index === -1) return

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
      activeTabByPane: nextActiveByPane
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
      // Never remove the last remaining pane; just clear its tabs.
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
      layout: { type: 'leaf', paneId: INITIAL_PANE_ID },
      panes: { [INITIAL_PANE_ID]: [] },
      activePaneId: INITIAL_PANE_ID,
      activeTabByPane: {}
    })
  }
}))
