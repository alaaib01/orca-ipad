import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  agentApi,
  filesApi,
  gitApi,
  monitorApi,
  orcaRpc,
  sessionTabsApi,
  workspacesApi
} from '../src/rpc'
import { isHostUnsupported, isMethodNotFound } from '../src/rpc/hostSupport'
import { NO_STATUS_FACTS, sameStatusFacts, statusFactsOf } from '../src/workbench/agent-chat/session/statusFeed'

type Call = { method: string; params: unknown }

function mockCall(reply: (method: string) => unknown): Call[] {
  const calls: Call[] = []
  vi.spyOn(orcaRpc, 'call').mockImplementation((async (method: string, params: unknown) => {
    calls.push({ method, params })
    return reply(method)
  }) as typeof orcaRpc.call)
  return calls
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('filesApi.pathsExist', () => {
  it('maps one answer per path and treats refusals as unknown, never missing', async () => {
    const calls = mockCall(() => [{ exists: true }, { exists: false }, { error: 'denied' }, null])
    const out = await filesApi.pathsExist('id:w1', ['a', 'b', 'c', 'd'])
    expect(out).toEqual([true, false, null, null])
    expect(calls[0]).toEqual({
      method: 'files.pathsExist',
      params: { worktree: 'id:w1', relativePaths: ['a', 'b', 'c', 'd'] }
    })
  })

  it('caps a batch at 128 and returns null beyond it; empty input makes no call', async () => {
    const calls = mockCall(() => Array.from({ length: 128 }, () => ({ exists: true })))
    const paths = Array.from({ length: 130 }, (_, i) => `f${i}`)
    const out = await filesApi.pathsExist('id:w1', paths)
    expect(out).toHaveLength(130)
    expect(out[127]).toBe(true)
    expect(out[128]).toBeNull()
    expect((calls[0].params as { relativePaths: string[] }).relativePaths).toHaveLength(128)
    calls.length = 0
    expect(await filesApi.pathsExist('id:w1', [])).toEqual([])
    expect(calls).toHaveLength(0)
  })
})

describe('gitApi task folder + upstream', () => {
  it('normalizes a Task Folder status into primitives and drops malformed rows', async () => {
    mockCall(() => ({
      workspaceRoot: '/tf',
      totalChangedFiles: 2,
      scannedAt: 5,
      repositories: [
        {
          rootPath: '/tf/a',
          relativePath: 'a',
          displayName: { bad: true },
          branch: 'main',
          upstream: null,
          ahead: 1,
          behind: 'x',
          statusToken: 'tok',
          changes: [
            { path: 'f.ts', indexStatus: 'M', worktreeStatus: ' ', staged: true },
            { indexStatus: 'M' },
            null
          ]
        },
        'junk'
      ]
    }))
    const res = await gitApi.taskFolderStatus('id:tf')
    expect(res.repositories).toHaveLength(1)
    const repo = res.repositories[0]
    expect(repo.displayName).toBe('a')
    expect(repo.behind).toBe(0)
    expect(repo.statusToken).toBe('tok')
    expect(repo.changes).toEqual([
      {
        path: 'f.ts',
        indexStatus: 'M',
        worktreeStatus: ' ',
        staged: true,
        unstaged: false,
        untracked: false,
        unmerged: false
      }
    ])
  })

  it('sends the strict member diff params only when present', async () => {
    const calls = mockCall(() => ({ diff: '--- a\n+++ b' }))
    const diff = await gitApi.taskFolderMemberDiff(
      'id:tf',
      { rootPath: '/tf/a', statusToken: 'tok' },
      { path: 'f.ts', untracked: true }
    )
    expect(diff).toBe('--- a\n+++ b')
    expect(calls[0].params).toEqual({
      worktree: 'id:tf',
      memberRootPath: '/tf/a',
      expectedStatus: 'tok',
      filePath: 'f.ts',
      untracked: true
    })
    mockCall(() => 'nope')
    expect(await gitApi.taskFolderMemberDiff('id:tf', { rootPath: '/tf/a' }, { path: 'x' })).toBe('')
  })

  it('asks for the fast upstream probe only when requested', async () => {
    const calls = mockCall(() => ({ hasUpstream: true, upstreamName: 'origin/main', ahead: 2, behind: 0 }))
    expect(await gitApi.upstreamStatus('id:w1', { fast: true })).toEqual({
      hasUpstream: true,
      upstreamName: 'origin/main',
      ahead: 2,
      behind: 0
    })
    await gitApi.upstreamStatus('id:w1')
    expect(calls[0].params).toEqual({ worktree: 'id:w1', divergedProbeMode: 'fast' })
    expect(calls[1].params).toEqual({ worktree: 'id:w1' })
  })
})

describe('session tabs, memory, mute, restart settled', () => {
  it('reads the reopen-closed reply', async () => {
    mockCall(() => ({ reopened: true, tabId: 't9' }))
    expect(await sessionTabsApi.reopenClosed('id:w1')).toEqual({ reopened: true, tabId: 't9' })
    mockCall(() => ({ reopened: 'client', browser: {} }))
    expect(await sessionTabsApi.reopenClosed('id:w1')).toEqual({ reopened: false })
    mockCall(() => ({ reopened: false }))
    expect(await sessionTabsApi.reopenClosed('id:w1')).toEqual({ reopened: false })
  })

  it('asks the host memory snapshot to include agents', async () => {
    const calls = mockCall(() => ({}))
    await monitorApi.getMemorySnapshot()
    expect(calls[0]).toEqual({ method: 'diagnostics.memory', params: { includeAgents: true } })
  })

  it('reads the mute map and sends the strict mute params', async () => {
    mockCall(() => ({ ui: { notificationsMutedByWorktree: { a: true, b: false, c: 'x' } } }))
    expect(await workspacesApi.getMutedWorkspaces()).toEqual({ a: true })
    mockCall(() => ({ ui: {} }))
    expect(await workspacesApi.getMutedWorkspaces()).toEqual({})
    const calls = mockCall(() => ({ ui: {} }))
    await workspacesApi.setWorkspaceNotificationMuted('w1', true)
    expect(calls[0]).toEqual({
      method: 'ui.setWorkspaceNotificationMuted',
      params: { worktreeId: 'w1', muted: true }
    })
  })

  it('waits for the settled launch continuation with until:"settled"', async () => {
    const calls = mockCall(() => ({ continuedSessionIds: ['s1', 5], sessions: [] }))
    expect(await agentApi.restartLaunchSettledDone()).toEqual({
      continuedSessionIds: ['s1'],
      hasAnswer: true
    })
    expect(calls[0].params).toEqual({ until: 'settled' })
  })
})

describe('host support + status facts', () => {
  it('recognizes older-host errors', () => {
    expect(isMethodNotFound({ code: 'method_not_found' })).toBe(true)
    expect(isHostUnsupported({ code: 'invalid_params' })).toBe(true)
    expect(isHostUnsupported({ code: 'timeout' })).toBe(false)
  })

  it('carries keepRunningOnClose through the status facts', () => {
    expect(NO_STATUS_FACTS.keepRunningOnClose).toBe(false)
    const kept = statusFactsOf({ keepRunningOnClose: true })
    expect(kept.keepRunningOnClose).toBe(true)
    expect(sameStatusFacts(kept, statusFactsOf({}))).toBe(false)
    expect(sameStatusFacts(kept, statusFactsOf({ keepRunningOnClose: true }))).toBe(true)
  })
})
