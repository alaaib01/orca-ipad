import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createRefreshScheduler,
  shouldRefreshWorkspaces
} from '../src/state/workspaceLiveRefresh'
import { sessionDot, worktreeSessionRows } from '../src/shell/WorktreeSessionsList'

describe('shouldRefreshWorkspaces', () => {
  it('refreshes on host worktree and repo change notices', () => {
    for (const type of ['worktreesChanged', 'reposChanged', 'worktreeRowsChanged', 'workspaceMetadataSet']) {
      expect(shouldRefreshWorkspaces({ type })).toBe(true)
    }
  })

  it('ignores unrelated events and malformed input', () => {
    expect(shouldRefreshWorkspaces({ type: 'settingsChanged' })).toBe(false)
    expect(shouldRefreshWorkspaces({ type: 'ready' })).toBe(false)
    expect(shouldRefreshWorkspaces(null)).toBe(false)
    expect(shouldRefreshWorkspaces('worktreesChanged')).toBe(false)
  })
})

describe('createRefreshScheduler', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('coalesces a burst of requests into one refresh', async () => {
    const refresh = vi.fn(() => Promise.resolve())
    const s = createRefreshScheduler(refresh, 100)
    s.request()
    s.request()
    s.request()
    await vi.advanceTimersByTimeAsync(100)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('runs once more when a request arrives during a refresh', async () => {
    let release: () => void = () => {}
    const refresh = vi.fn(
      () => new Promise<void>((r) => {
        release = r
      })
    )
    const s = createRefreshScheduler(refresh, 10)
    s.request()
    await vi.advanceTimersByTimeAsync(10)
    s.request()
    await vi.advanceTimersByTimeAsync(10)
    expect(refresh).toHaveBeenCalledTimes(1)
    release()
    await vi.advanceTimersByTimeAsync(20)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('does nothing after dispose and survives a failing refresh', async () => {
    const refresh = vi.fn(() => Promise.reject(new Error('offline')))
    const s = createRefreshScheduler(refresh, 10)
    s.request()
    await vi.advanceTimersByTimeAsync(10)
    s.dispose()
    s.request()
    await vi.advanceTimersByTimeAsync(50)
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})

describe('worktree session rows', () => {
  const base = { worktreeId: 'w1', title: 't' }

  it('keeps terminals and agent chats, drops files and handle-less terminals', () => {
    const rows = worktreeSessionRows([
      { ...base, kind: 'terminal', terminalId: 'term-1' },
      { ...base, kind: 'terminal', pendingHostTab: true },
      { ...base, kind: 'terminal' },
      { ...base, kind: 'agent-session', sessionId: 's1' },
      { ...base, kind: 'agent-session' },
      { ...base, kind: 'editor', filePath: 'a.ts' }
    ])
    expect(rows.map((r) => r.terminalId ?? r.sessionId ?? 'pending')).toEqual(['term-1', 'pending', 's1'])
  })

  it('maps agent state to a status dot', () => {
    expect(sessionDot({ ...base, kind: 'terminal', agentState: 'working' })).toBe('working')
    expect(sessionDot({ ...base, kind: 'terminal', agentState: 'permission' })).toBe('question')
    expect(sessionDot({ ...base, kind: 'terminal', unread: true })).toBe('unread')
    expect(sessionDot({ ...base, kind: 'terminal', agentState: 'idle' })).toBeNull()
  })
})
