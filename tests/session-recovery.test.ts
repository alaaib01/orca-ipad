import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  applyComplete,
  applyMarker,
  createCurrentRequestsReader,
  currentRequestsAfterFrame,
  EMPTY_CURRENT_REQUESTS,
  overlayCurrentRequests,
  type CurrentRequestsMarker
} from '../src/workbench/agent-chat/session/currentRequests'
import {
  latestStopCut,
  latestUsageLimitCut,
  sortJournal,
  formatCountdown
} from '../src/workbench/agent-chat/session/continuation'
import { stepFindRequest, isFindUnsupportedError } from '../src/workbench/agent-chat/session/hostFind'

const marker = (version: string, revision = 1): CurrentRequestsMarker => ({
  contract: 'agent-session.current-requests.v1',
  sessionId: 's',
  epoch: 'e',
  publisher: 'p',
  revision,
  owner: 'o',
  version
})
const prompt = (id: string) => ({ itemId: id, body: { kind: 'approval', resolution: { state: 'pending' } } })

test('currentRequests: older revision ignored, new owner clears', () => {
  const s1 = applyMarker(EMPTY_CURRENT_REQUESTS, marker('v1', 2))
  assert.equal(applyMarker(s1, marker('v0', 1)), s1)
  const s2 = applyComplete(s1, marker('v1', 2), [prompt('a')])
  assert.equal(s2.items?.length, 1)
  const other = applyMarker(s2, { ...marker('v2', 3), owner: 'x' })
  assert.deepEqual(other.items, [])
})

test('currentRequests: opening frame without marker clears support', () => {
  const s = applyComplete(applyMarker(EMPTY_CURRENT_REQUESTS, marker('v1')), marker('v1'), [prompt('a')])
  const next = currentRequestsAfterFrame(s, { type: 'snapshot', page: { epoch: 'e' } }, true)
  assert.equal(next.marker, undefined)
  assert.equal(next.items, undefined)
})

test('reader pages through cursor pieces and completes', async () => {
  const json = JSON.stringify([prompt('a'), prompt('b')])
  const cut = Math.floor(json.length / 2)
  const calls: number[] = []
  let done: string[] = []
  const reader = createCurrentRequestsReader({
    read: async ({ cursor }) => {
      calls.push(cursor)
      return cursor === 0
        ? { marker: marker('v1'), json: json.slice(0, cut), nextCursor: cut }
        : { marker: marker('v1'), json: json.slice(cut), nextCursor: null }
    },
    complete: (_m, items) => {
      done = items.map((i) => String(i.itemId))
    },
    replaceMarker: () => {},
    error: (e) => assert.fail(String(e))
  })
  reader.observe(marker('v1'))
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(calls, [0, cut])
  assert.deepEqual(done, ['a', 'b'])
})

test('overlay adds pending, keeps settled stream rows, removes stale', () => {
  const map = new Map<string, unknown>([['b', { itemId: 'b', body: { resolution: { state: 'approved' } } }]])
  const first = overlayCurrentRequests(map, new Set(), [prompt('a'), prompt('b')])
  assert.deepEqual([...first.owned], ['a'])
  const second = overlayCurrentRequests(map, first.owned, [])
  assert.equal(map.has('a'), false)
  assert.equal(second.changed, true)
})

const turn = (id: string, seq: number, extra: Record<string, unknown> = {}) => ({
  itemId: id,
  sequence: seq,
  body: { kind: 'turn', turnId: id, ...extra }
})
test('stop cut needs interruption + cause row and no later request', () => {
  const items = sortJournal([
    turn('t1', 1, { state: 'interrupted' }),
    { itemId: 'st', sequence: 2, turnScope: { kind: 'turn', turnItemId: 't1' }, body: { kind: 'status', orcaStop: { cause: 'update' } } }
  ])
  assert.deepEqual(latestStopCut(items, []), { turnItemId: 't1', cause: 'update' })
  const later = sortJournal([...items, { itemId: 'u', sequence: 3, body: { kind: 'message', role: 'user' } }])
  assert.equal(latestStopCut(later, []), null)
  assert.equal(latestStopCut(items, [{ dispatchState: 'pending' }]), null)
})

test('usage-limit cut carries the reset time', () => {
  const items = sortJournal([
    turn('t1', 1, { state: 'completed', outcome: 'failure', completedAt: 100 }),
    {
      itemId: 'f',
      sequence: 2,
      turnScope: { kind: 'turn', turnItemId: 't1' },
      body: { kind: 'status', failure: { kind: 'usageLimitReached', usageLimit: { resetsAt: 5000 } } }
    }
  ])
  assert.deepEqual(latestUsageLimitCut(items, []), { turnItemId: 't1', resetsAt: 5000, turnEndedAt: 100 })
  assert.equal(latestUsageLimitCut(items, [{ dispatchState: 'pending' }]), null)
  assert.ok(latestUsageLimitCut(items, [{ dispatchState: 'pending' }], { ignoreUnconfirmedPending: true }))
})

test('countdown and find helpers', () => {
  assert.equal(formatCountdown(65_000), '1m 05s')
  assert.equal(formatCountdown(3_700_000), '1h 01m')
  assert.deepEqual(stepFindRequest('x', 3, 3, 1), { query: 'x', index: 0 })
  assert.deepEqual(stepFindRequest('x', 1, 3, -1), { query: 'x', index: 2 })
  assert.equal(isFindUnsupportedError({ code: 'method_not_found' }), true)
  assert.equal(isFindUnsupportedError(new Error('timeout')), false)
})
