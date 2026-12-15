import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import {
  agentApi,
  sessionTabsApi,
  terminalApi,
  type AgentSessionStatusSummary,
  type HostSessionTab,
  type HostSessionTabsSnapshot,
  type TerminalSessionInfo
} from '../rpc'
import { isMethodNotFound } from '../rpc/hostSupport'
import { useConnectionStore } from './connectionStore'
import { useWorkbenchStore, type SyncedHostTabInput } from './workbenchStore'
import { resolveWorktreeSelector, useWorkspaceStore } from './workspaceStore'

function pathBasename(p?: string | null): string {
  if (!p) return ''
  const trimmed = p.replace(/\/+$/, '')
  const idx = trimmed.lastIndexOf('/')
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed
}

function resolveTerminalTabTitle(t: HostSessionTab): string {
  if (typeof t.customTitle === 'string' && t.customTitle.trim()) return t.customTitle.trim()
  if (typeof t.aiVaultTitle === 'string' && t.aiVaultTitle.trim()) return t.aiVaultTitle.trim()
  if (
    t.aiVaultTitle &&
    typeof t.aiVaultTitle === 'object' &&
    typeof t.aiVaultTitle.title === 'string' &&
    t.aiVaultTitle.title.trim()
  ) {
    return t.aiVaultTitle.title.trim()
  }
  if (typeof t.generatedTitle === 'string' && t.generatedTitle.trim()) {
    return t.generatedTitle.trim()
  }
  if (typeof t.title === 'string' && t.title.trim()) return t.title.trim()
  if (typeof t.launchAgent === 'string' && t.launchAgent) return t.launchAgent
  return 'Terminal'
}

function normalizeWorktreeKey(raw?: string | null): string {
  if (!raw) return ''
  let s = raw.trim()
  if (s.startsWith('id:')) s = s.slice(3)
  if (s.startsWith('folder:')) s = s.slice(7)
  return s
}

/**
 * Converts a `session.tabs` snapshot + supplemental `terminal.list` + live
 * `agentSession.subscribeStatus` rows into a deduplicated `SyncedHostTabInput[]`.
 */
export function buildSyncedHostTabs(params: {
  worktreeId: string
  worktreePath?: string | null
  sessionTabs?: HostSessionTab[]
  terminals?: TerminalSessionInfo[]
  agentStatuses?: AgentSessionStatusSummary[]
}): SyncedHostTabInput[] {
  const { worktreeId, worktreePath, sessionTabs = [], terminals = [], agentStatuses = [] } = params
  const normWtId = normalizeWorktreeKey(worktreeId)
  const result: SyncedHostTabInput[] = []
  const seenTerminalHandles = new Set<string>()
  const seenSessionIds = new Set<string>()

  // 1. Authoritative host session tabs (preserves desktop tab order & active selection)
  for (const tab of sessionTabs) {
    if (!tab || typeof tab !== 'object') continue
    if (tab.type === 'terminal') {
      const handle = typeof tab.terminal === 'string' && tab.terminal ? tab.terminal : undefined
      if (handle) seenTerminalHandles.add(handle)
      const isPending = !handle && tab.status === 'pending-handle'
      result.push({
        hostTabId: tab.id,
        hostLeafId: typeof tab.leafId === 'string' ? tab.leafId : undefined,
        kind: 'terminal',
        title: resolveTerminalTabTitle(tab),
        worktreeId,
        cwd: tab.startupCwd || worktreePath || undefined,
        terminalId: handle,
        agentId: typeof tab.launchAgent === 'string' ? tab.launchAgent : undefined,
        unread: tab.unread === true ? true : undefined,
        agentState:
          typeof tab.agentStatus?.state === 'string' ? tab.agentStatus.state : undefined,
        pendingHostTab: isPending || undefined
      })
    } else if (tab.type === 'agent-session' && typeof tab.sessionId === 'string' && tab.sessionId) {
      seenSessionIds.add(tab.sessionId)
      const agent = typeof tab.agent === 'string' && tab.agent ? tab.agent : 'claude'
      result.push({
        hostTabId: tab.id,
        kind: 'agent-session',
        title:
          (typeof tab.title === 'string' && tab.title.trim()) ||
          `${agent} · chat`,
        worktreeId,
        cwd: worktreePath || undefined,
        sessionId: tab.sessionId,
        agentId: agent,
        unread: tab.unread === true ? true : undefined,
        agentState:
          typeof tab.chatStatus?.state === 'string' ? tab.chatStatus.state : undefined
      })
    } else if (
      (tab.type === 'file' || tab.type === 'markdown') &&
      (tab.relativePath || tab.filePath)
    ) {
      const filePath = tab.relativePath || tab.filePath || ''
      const isDiff = tab.mode === 'diff'
      result.push({
        hostTabId: tab.id,
        kind: isDiff ? 'diff' : 'editor',
        title:
          (typeof tab.title === 'string' && tab.title.trim()) ||
          pathBasename(filePath) ||
          'File',
        worktreeId,
        cwd: worktreePath || undefined,
        filePath,
        staged: isDiff ? tab.diffSource === 'staged' : undefined
      })
    }
  }

  // 2. Supplement with any running host PTYs from `terminal.list` not yet in `session.tabs`
  for (const term of terminals) {
    const handle = term.handle || term.terminal || term.id
    if (!handle || seenTerminalHandles.has(handle)) continue
    seenTerminalHandles.add(handle)
    const agent = term.launchAgent || term.agentId || undefined
    result.push({
      kind: 'terminal',
      title: term.paneTitle || term.title || agent || 'Terminal',
      worktreeId,
      cwd: term.worktreePath || term.cwd || worktreePath || undefined,
      terminalId: handle,
      agentId: agent
    })
  }

  // 3. Supplement with any active structured agent sessions for this worktree from status stream
  for (const st of agentStatuses) {
    if (!st.sessionId || seenSessionIds.has(st.sessionId)) continue
    if (normalizeWorktreeKey(st.workspaceId) !== normWtId) continue
    seenSessionIds.add(st.sessionId)
    const agent = st.agent || 'claude'
    result.push({
      kind: 'agent-session',
      title: st.conversationName?.trim() || `${agent} · chat`,
      worktreeId,
      cwd: worktreePath || undefined,
      sessionId: st.sessionId,
      agentId: agent,
      agentState: st.status ?? undefined
    })
  }

  return result
}

function extractSnapshotsFromListAll(raw: unknown): HostSessionTabsSnapshot[] {
  if (Array.isArray(raw)) return raw as HostSessionTabsSnapshot[]
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    for (const key of ['workspaces', 'snapshots', 'items', 'sessionTabs']) {
      if (Array.isArray(obj[key])) {
        return obj[key] as HostSessionTabsSnapshot[]
      }
    }
  }
  return []
}

// Module-level live status cache shared across hook & manual sync
let cachedAgentStatuses: AgentSessionStatusSummary[] = []

/**
 * Every structured chat's live status (all worktrees) from `agentSession.subscribeStatus`, for
 * readers outside the workbench such as the plan run watcher. Written only by `useHostSessionSync`.
 */
export const useAgentStatusStore = create<{ sessions: AgentSessionStatusSummary[] }>(() => ({
  sessions: []
}))

function setAgentStatuses(next: AgentSessionStatusSummary[]): void {
  cachedAgentStatuses = next
  useAgentStatusStore.setState({ sessions: next })
}

/**
 * Forces an immediate re-sync of the active worktree's remote host tabs,
 * restoring any tabs previously closed locally on iPad.
 */
export async function forceSyncActiveWorktree(
  opts: { keepDismissed?: boolean } = {}
): Promise<void> {
  const { activeWorktreeId, activeWorktreePath } = useWorkspaceStore.getState()
  if (!activeWorktreeId) return
  const selector = resolveWorktreeSelector({
    worktreeId: activeWorktreeId,
    cwd: activeWorktreePath
  })
  if (!selector) return

  const wb = useWorkbenchStore.getState()
  if (!opts.keepDismissed) wb.restoreDismissedHostTabs(activeWorktreeId)
  wb.setSyncingWorkspace(activeWorktreeId)
  try {
    const [tabsRes, termsRes] = await Promise.allSettled([
      sessionTabsApi.list(selector),
      terminalApi.list({ worktree: selector, includePreview: false, includeAttention: true })
    ])
    const snapshot = tabsRes.status === 'fulfilled' ? tabsRes.value : null
    const terminals = termsRes.status === 'fulfilled' ? termsRes.value : []
    const synced = buildSyncedHostTabs({
      worktreeId: activeWorktreeId,
      worktreePath: activeWorktreePath,
      sessionTabs: Array.isArray(snapshot?.tabs) ? snapshot!.tabs : [],
      terminals,
      agentStatuses: cachedAgentStatuses
    })
    useWorkbenchStore.getState().syncHostTabs(
      activeWorktreeId,
      synced,
      snapshot?.activeTabId ?? null,
      { authoritative: Boolean(snapshot) }
    )
  } finally {
    if (useWorkbenchStore.getState().syncingWorkspaceId === activeWorktreeId) {
      useWorkbenchStore.getState().setSyncingWorkspace(null)
    }
  }
}

export type ReopenClosedResult =
  | { status: 'reopened' }
  | { status: 'nothing' }
  | { status: 'unsupported' }
  | { status: 'error'; message: string }

/**
 * "Reopen closed tab" for the active worktree: asks the host to pop its closed-tab stack
 * (`session.tabs.reopenClosed`), un-dismisses only that tab locally and re-syncs. Tabs this device closed
 * for good through the host's terminal/chat close calls are not on the host's stack, so this mainly brings
 * back tabs closed on the desktop or by other clients. A host without the method reports `unsupported`.
 */
export async function reopenClosedHostTab(): Promise<ReopenClosedResult> {
  const { activeWorktreeId, activeWorktreePath } = useWorkspaceStore.getState()
  if (!activeWorktreeId) return { status: 'nothing' }
  const selector = resolveWorktreeSelector({
    worktreeId: activeWorktreeId,
    cwd: activeWorktreePath
  })
  if (!selector) return { status: 'nothing' }
  try {
    const res = await sessionTabsApi.reopenClosed(selector)
    if (!res.reopened) return { status: 'nothing' }
    useWorkbenchStore.getState().undismissReopenedHostTab(res.tabId)
    await forceSyncActiveWorktree({ keepDismissed: true })
    return { status: 'reopened' }
  } catch (err) {
    return isMethodNotFound(err)
      ? { status: 'unsupported' }
      : { status: 'error', message: err instanceof Error ? err.message : 'Could not reopen the tab' }
  }
}

/**
 * Mounts once in `AppShell`:
 * - Switches `workbenchStore` workspace whenever `activeWorktreeId` changes
 * - Subscribes to `session.tabs.subscribe` + supplements with `terminal.list` & `agentSession.subscribeStatus`
 * - Populates live open-session counts across all worktrees for `ContextSidebar`
 */
export function useHostSessionSync(): void {
  const connStatus = useConnectionStore((s) => s.status)
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId)
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath)
  const worktreesCount = useWorkspaceStore((s) => s.worktrees.length)

  const latestSessionTabsRef = useRef<HostSessionTab[]>([])
  const latestActiveHostTabIdRef = useRef<string | null>(null)
  const latestTerminalsRef = useRef<TerminalSessionInfo[]>([])
  const hasAuthoritativeRef = useRef<boolean>(false)

  // 1. Global agentSession.subscribeStatus + session.tabs.listAll inventory counts
  useEffect(() => {
    if (connStatus !== 'connected') {
      setAgentStatuses([])
      return
    }
    let cancelled = false

    const recomputeAllCounts = (snapshots?: HostSessionTabsSnapshot[]) => {
      const counts: Record<string, number> = {}
      const seenSessionsByWt = new Map<string, Set<string>>()

      if (snapshots) {
        for (const snap of snapshots) {
          const wtKey = normalizeWorktreeKey(snap.worktree)
          if (!wtKey) continue
          const visibleTabs = (snap.tabs ?? []).filter(
            (t) =>
              t.type === 'terminal' ||
              t.type === 'agent-session' ||
              t.type === 'file' ||
              t.type === 'markdown'
          )
          counts[wtKey] = visibleTabs.length
          const set = new Set<string>()
          for (const t of visibleTabs) {
            if (t.type === 'agent-session' && t.sessionId) set.add(t.sessionId)
          }
          seenSessionsByWt.set(wtKey, set)
        }
      }

      for (const st of cachedAgentStatuses) {
        const wtKey = normalizeWorktreeKey(st.workspaceId)
        if (!wtKey) continue
        const set = seenSessionsByWt.get(wtKey)
        if (set?.has(st.sessionId)) continue
        counts[wtKey] = (counts[wtKey] ?? 0) + 1
      }

      const prev = useWorkbenchStore.getState().hostSessionCountsByWorktree
      useWorkbenchStore.getState().setHostSessionCounts({ ...prev, ...counts })
    }

    let cachedSnapshots: HostSessionTabsSnapshot[] = []
    void sessionTabsApi
      .listAll()
      .then((res) => {
        if (cancelled) return
        cachedSnapshots = extractSnapshotsFromListAll(res)
        recomputeAllCounts(cachedSnapshots)
      })
      .catch(() => {})

    const statusSub = agentApi.subscribeStatus({
      onData: (evt) => {
        if (cancelled || !evt || typeof evt !== 'object') return
        if (evt.type === 'snapshot' && Array.isArray(evt.sessions)) {
          setAgentStatuses(evt.sessions)
        } else if (evt.type === 'status' && evt.session) {
          const idx = cachedAgentStatuses.findIndex((s) => s.sessionId === evt.session.sessionId)
          setAgentStatuses(
            idx >= 0
              ? cachedAgentStatuses.map((s, i) => (i === idx ? evt.session : s))
              : [...cachedAgentStatuses, evt.session]
          )
        } else if (evt.type === 'removed' && Array.isArray(evt.sessionIds)) {
          const removed = new Set(evt.sessionIds)
          setAgentStatuses(cachedAgentStatuses.filter((s) => !removed.has(s.sessionId)))
        }
        recomputeAllCounts(cachedSnapshots)

        // Also live-reconcile into the currently active worktree
        const curWtId = useWorkspaceStore.getState().activeWorktreeId
        const curWtPath = useWorkspaceStore.getState().activeWorktreePath
        if (curWtId) {
          const synced = buildSyncedHostTabs({
            worktreeId: curWtId,
            worktreePath: curWtPath,
            sessionTabs: latestSessionTabsRef.current,
            terminals: latestTerminalsRef.current,
            agentStatuses: cachedAgentStatuses
          })
          useWorkbenchStore.getState().syncHostTabs(
            curWtId,
            synced,
            latestActiveHostTabIdRef.current,
            { authoritative: hasAuthoritativeRef.current }
          )
        }
      },
      onError: () => {}
    })

    return () => {
      cancelled = true
      statusSub.unsubscribe()
    }
  }, [connStatus, worktreesCount])

  // 2. Per-worktree workspace switch + live `session.tabs.subscribe` + `terminal.list` sync
  useEffect(() => {
    useWorkbenchStore.getState().switchWorkspace(activeWorktreeId)

    latestSessionTabsRef.current = []
    latestActiveHostTabIdRef.current = null
    latestTerminalsRef.current = []
    hasAuthoritativeRef.current = false

    if (connStatus !== 'connected' || !activeWorktreeId) {
      useWorkbenchStore.getState().setSyncingWorkspace(null)
      return
    }

    const selector = resolveWorktreeSelector({
      worktreeId: activeWorktreeId,
      cwd: activeWorktreePath
    })
    if (!selector) return

    let cancelled = false
    useWorkbenchStore.getState().setSyncingWorkspace(activeWorktreeId)

    const reconcileNow = () => {
      if (cancelled) return
      const synced = buildSyncedHostTabs({
        worktreeId: activeWorktreeId,
        worktreePath: activeWorktreePath,
        sessionTabs: latestSessionTabsRef.current,
        terminals: latestTerminalsRef.current,
        agentStatuses: cachedAgentStatuses
      })
      useWorkbenchStore.getState().syncHostTabs(
        activeWorktreeId,
        synced,
        latestActiveHostTabIdRef.current,
        { authoritative: hasAuthoritativeRef.current }
      )
    }

    // Live stream from `session.tabs.subscribe`
    const tabsSub = sessionTabsApi.subscribe(selector, {
      onData: (snap) => {
        if (cancelled || !snap || typeof snap !== 'object') return
        if (snap.type === 'end') return
        if (Array.isArray(snap.tabs)) {
          latestSessionTabsRef.current = snap.tabs
          latestActiveHostTabIdRef.current =
            typeof snap.activeTabId === 'string' ? snap.activeTabId : null
          hasAuthoritativeRef.current = true
          reconcileNow()
        }
        if (useWorkbenchStore.getState().syncingWorkspaceId === activeWorktreeId) {
          useWorkbenchStore.getState().setSyncingWorkspace(null)
        }
      },
      onError: () => {
        // Fallback to unary session.tabs.list if subscribe stream fails
        if (cancelled) return
        void sessionTabsApi
          .list(selector)
          .then((snap) => {
            if (cancelled || !snap || !Array.isArray(snap.tabs)) return
            latestSessionTabsRef.current = snap.tabs
            latestActiveHostTabIdRef.current =
              typeof snap.activeTabId === 'string' ? snap.activeTabId : null
            hasAuthoritativeRef.current = true
            reconcileNow()
          })
          .catch(() => {})
          .finally(() => {
            if (useWorkbenchStore.getState().syncingWorkspaceId === activeWorktreeId) {
              useWorkbenchStore.getState().setSyncingWorkspace(null)
            }
          })
      }
    })

    // Supplemental `terminal.list` for this worktree (catches headless/CLI PTYs too)
    void terminalApi
      .list({ worktree: selector, includePreview: false, includeAttention: true })
      .then((terms) => {
        if (cancelled) return
        latestTerminalsRef.current = terms
        reconcileNow()
      })
      .catch(() => {})
      .finally(() => {
        // Clear spinner if subscribe hasn't emitted after terminal.list settles
        setTimeout(() => {
          if (!cancelled && useWorkbenchStore.getState().syncingWorkspaceId === activeWorktreeId) {
            useWorkbenchStore.getState().setSyncingWorkspace(null)
          }
        }, 600)
      })

    return () => {
      cancelled = true
      tabsSub.unsubscribe()
      void sessionTabsApi.unsubscribe(selector, tabsSub.id).catch(() => {})
    }
  }, [connStatus, activeWorktreeId, activeWorktreePath])
}
