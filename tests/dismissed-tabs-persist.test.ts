import assert from 'node:assert/strict'
import { beforeEach, test } from 'vitest'
import {
  DISMISSED_HOST_KEYS_STORAGE_KEY,
  MAX_DISMISSED_KEYS_PER_WORKSPACE,
  loadPersistedDismissedKeys,
  useWorkbenchStore
} from '../src/state/workbenchStore'

const mem = new Map<string, string>()
;(globalThis as { localStorage?: Storage }).localStorage = {
  get length() {
    return mem.size
  },
  clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null,
  key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => void mem.delete(k),
  setItem: (k: string, v: string) => void mem.set(k, v)
}

const hostTab = {
  hostTabId: 'h1',
  kind: 'terminal' as const,
  title: 'T',
  worktreeId: 'wt-p',
  terminalId: 'pty1'
}

beforeEach(() => {
  mem.clear()
  useWorkbenchStore.getState().resetWorkbench()
})

/** Simulates an app reload: in-memory store gone, localStorage kept. */
function reload() {
  useWorkbenchStore.getState().resetWorkbench()
}

test('closed host tab stays closed after a reload', () => {
  useWorkbenchStore.getState().switchWorkspace('wt-p')
  useWorkbenchStore.getState().syncHostTabs('wt-p', [hostTab], 'h1', { authoritative: true })
  const paneId = useWorkbenchStore.getState().activePaneId
  const tab = useWorkbenchStore.getState().panes[paneId]![0]!
  useWorkbenchStore.getState().closeTab(paneId, tab.id)
  assert.deepEqual(loadPersistedDismissedKeys('wt-p'), ['ht:h1', 'term:pty1'])

  reload()
  useWorkbenchStore.getState().switchWorkspace('wt-p')
  useWorkbenchStore.getState().syncHostTabs('wt-p', [hostTab], 'h1', { authoritative: true })
  const pane = useWorkbenchStore.getState().activePaneId
  assert.equal(useWorkbenchStore.getState().panes[pane]!.length, 0)
})

test('sync before any switchWorkspace still honors persisted dismissals', () => {
  useWorkbenchStore.getState().switchWorkspace('wt-p')
  useWorkbenchStore.getState().syncHostTabs('wt-p', [hostTab], 'h1', { authoritative: true })
  const paneId = useWorkbenchStore.getState().activePaneId
  useWorkbenchStore.getState().closeTab(paneId, useWorkbenchStore.getState().panes[paneId]![0]!.id)

  reload()
  useWorkbenchStore.getState().syncHostTabs('wt-p', [hostTab], 'h1', { authoritative: true })
  const pane = useWorkbenchStore.getState().activePaneId
  assert.equal(useWorkbenchStore.getState().panes[pane]!.length, 0)
})

test('reopening a tab or restoring dismissed tabs clears the persisted keys', () => {
  useWorkbenchStore.getState().switchWorkspace('wt-p')
  useWorkbenchStore.getState().syncHostTabs('wt-p', [hostTab], 'h1', { authoritative: true })
  let paneId = useWorkbenchStore.getState().activePaneId
  useWorkbenchStore.getState().closeTab(paneId, useWorkbenchStore.getState().panes[paneId]![0]!.id)

  useWorkbenchStore.getState().openTab({ ...hostTab })
  assert.deepEqual(loadPersistedDismissedKeys('wt-p'), [])

  paneId = useWorkbenchStore.getState().activePaneId
  useWorkbenchStore.getState().closeTab(paneId, useWorkbenchStore.getState().panes[paneId]![0]!.id)
  assert.equal(loadPersistedDismissedKeys('wt-p').length, 2)
  useWorkbenchStore.getState().restoreDismissedHostTabs('wt-p')
  assert.deepEqual(loadPersistedDismissedKeys('wt-p'), [])
})

test('persisted keys are bounded per workspace and corrupt storage is ignored', () => {
  useWorkbenchStore.getState().switchWorkspace('wt-b')
  const paneId = useWorkbenchStore.getState().activePaneId
  for (let i = 0; i < MAX_DISMISSED_KEYS_PER_WORKSPACE + 5; i += 1) {
    const id = useWorkbenchStore
      .getState()
      .openTab({ kind: 'terminal', title: `t${i}`, terminalId: `p${i}` }, paneId)
    useWorkbenchStore.getState().closeTab(paneId, id)
  }
  const keys = loadPersistedDismissedKeys('wt-b')
  assert.equal(keys.length, MAX_DISMISSED_KEYS_PER_WORKSPACE)
  assert.equal(keys.at(-1), `term:p${MAX_DISMISSED_KEYS_PER_WORKSPACE + 4}`)

  mem.set(DISMISSED_HOST_KEYS_STORAGE_KEY, '{not json')
  assert.deepEqual(loadPersistedDismissedKeys('wt-b'), [])
})
