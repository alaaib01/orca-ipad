import assert from 'node:assert/strict'
import { test } from 'vitest'
import { useWorkbenchStore } from '../src/state/workbenchStore'

test('fresh workspace restores an agent-session host tab; openTab dedup does not dismiss', () => {
  const wb = useWorkbenchStore.getState()
  wb.switchWorkspace('wt-2')
  const input = {
    hostTabId: 'c1',
    kind: 'agent-session' as const,
    title: 'Greeting',
    worktreeId: 'wt-2',
    sessionId: 's1',
    agentId: 'codex'
  }
  useWorkbenchStore.getState().syncHostTabs('wt-2', [input], 'c1', { authoritative: true })
  const paneId = useWorkbenchStore.getState().activePaneId
  useWorkbenchStore.getState().openTab({ ...input }, paneId)
  useWorkbenchStore.getState().syncHostTabs('wt-2', [input], 'c1', { authoritative: true })
  assert.equal(useWorkbenchStore.getState().panes[paneId]!.length, 1)
  assert.deepEqual(useWorkbenchStore.getState().dismissedHostKeys, [])
})

test('closed first tab is not resurrected by a stale host snapshot', () => {
  const wb = useWorkbenchStore.getState()
  wb.switchWorkspace('wt-1')
  // Host reports the terminal via session.tabs (with hostTabId).
  wb.syncHostTabs(
    'wt-1',
    [{ hostTabId: 'h1', kind: 'terminal', title: 'T', worktreeId: 'wt-1', terminalId: 'pty1' }],
    'h1',
    { authoritative: true }
  )
  const paneId = useWorkbenchStore.getState().activePaneId
  const tab = useWorkbenchStore.getState().panes[paneId]![0]!
  assert.equal(tab.terminalId, 'pty1')

  useWorkbenchStore.getState().closeTab(paneId, tab.id)
  assert.equal(useWorkbenchStore.getState().panes[paneId]!.length, 0)

  // Stale terminal.list supplement: same PTY, no hostTabId.
  useWorkbenchStore.getState().syncHostTabs(
    'wt-1',
    [{ kind: 'terminal', title: 'T', worktreeId: 'wt-1', terminalId: 'pty1' }],
    null,
    { authoritative: true }
  )
  assert.equal(useWorkbenchStore.getState().panes[paneId]!.length, 0)

  // Stale session snapshot too.
  useWorkbenchStore.getState().syncHostTabs(
    'wt-1',
    [{ hostTabId: 'h1', kind: 'terminal', title: 'T', worktreeId: 'wt-1', terminalId: 'pty1' }],
    'h1',
    { authoritative: true }
  )
  assert.equal(useWorkbenchStore.getState().panes[paneId]!.length, 0)
})
