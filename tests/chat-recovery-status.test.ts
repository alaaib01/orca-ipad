import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  isMethodNotFound,
  restartCardFor,
  restartFailureFor
} from '../src/workbench/agent-chat/session/continuation'
import {
  createStatusFeed,
  sameStatusFacts,
  statusFactsOf
} from '../src/workbench/agent-chat/session/statusFeed'
import { nextStopPressed, stopDisplayStatus } from '../src/workbench/agent-chat/session/stopState'
import {
  isUsageLimitCutSchedulable,
  readUsageLimitContinue,
  usageLimitAutoView
} from '../src/workbench/agent-chat/session/usageLimitAutoContinue'

const HOUR = 3_600_000
const NOW = 1_000 * HOUR
const published = (over: Record<string, unknown> = {}) =>
  readUsageLimitContinue({ turnItemId: 't1', resetsAt: NOW + HOUR, state: 'scheduled', ...over })!

test('readUsageLimitContinue: validates shape', () => {
  assert.equal(readUsageLimitContinue(null), null)
  assert.equal(readUsageLimitContinue({ turnItemId: 't', resetsAt: 'x', state: 'scheduled' }), null)
  assert.equal(readUsageLimitContinue({ turnItemId: 't', resetsAt: 1, state: 'bogus' }), null)
  assert.equal(published({ continueAt: 'nope' }).continueAt, undefined)
})

test('usageLimitAutoView: scheduled cut shows the schedule and the manual time', () => {
  const v = usageLimitAutoView(
    published(),
    { turnItemId: 't1', resetsAt: NOW + HOUR, turnEndedAt: NOW - HOUR },
    NOW
  )
  assert.equal(v.kind, 'scheduled')
  assert.equal(v.scheduledAt, NOW + HOUR)
  assert.equal(v.continueAt, NOW + HOUR)
})

test('usageLimitAutoView: continueAt earlier than the reset enables Continue earlier', () => {
  const v = usageLimitAutoView(
    published({ continueAt: NOW + HOUR / 2 }),
    { turnItemId: 't1', resetsAt: NOW + HOUR, turnEndedAt: NOW - HOUR },
    NOW
  )
  assert.equal(v.continueAt, NOW + HOUR / 2)
  assert.equal(v.scheduledAt, NOW + HOUR / 2)
})

test('usageLimitAutoView: a limited account waits for its own continueAt, even later than the reset', () => {
  const v = usageLimitAutoView(
    published({ continueAt: NOW + 2 * HOUR, limitedAccount: 'work' }),
    { turnItemId: 't1', resetsAt: NOW + HOUR, turnEndedAt: NOW - HOUR },
    NOW
  )
  assert.equal(v.continueAt, NOW + 2 * HOUR)
  assert.equal(v.limitedAccount, 'work')
})

test('usageLimitAutoView: switchResetAt moves the schedule only, not manual Continue', () => {
  const v = usageLimitAutoView(
    published({ switchResetAt: NOW + HOUR / 4 }),
    { turnItemId: 't1', resetsAt: NOW + HOUR, turnEndedAt: NOW - HOUR },
    NOW
  )
  assert.equal(v.scheduledAt, NOW + HOUR / 4)
  assert.equal(v.continueAt, NOW + HOUR)
})

test('usageLimitAutoView: states for cancelled, failed; off and other cuts hide the line', () => {
  const cut = { turnItemId: 't1', resetsAt: NOW + HOUR, turnEndedAt: NOW - HOUR }
  assert.equal(usageLimitAutoView(published({ state: 'cancelled' }), cut, NOW).kind, 'cancelled')
  assert.equal(usageLimitAutoView(published({ state: 'failed' }), cut, NOW).kind, 'failed')
  assert.equal(usageLimitAutoView(published({ state: 'off' }), cut, NOW).kind, null)
  assert.equal(usageLimitAutoView(published({ turnItemId: 'other' }), cut, NOW).state, undefined)
  assert.equal(usageLimitAutoView(published({ resetsAt: NOW + 5 * HOUR }), cut, NOW).state, undefined)
  assert.equal(usageLimitAutoView(null, cut, NOW).kind, null)
  assert.equal(usageLimitAutoView(null, cut, NOW).continueAt, NOW + HOUR)
})

test('usageLimitAutoView: a cut with no reset takes the host switch reset for its turn', () => {
  const v = usageLimitAutoView(
    published({ resetsAt: NOW + HOUR }),
    { turnItemId: 't1', turnEndedAt: NOW - HOUR },
    NOW
  )
  assert.equal(v.resetsAt, NOW + HOUR)
  assert.equal(v.kind, 'scheduled')
})

test('isUsageLimitCutSchedulable: needs a reset after the turn end, at most a day overdue', () => {
  assert.equal(isUsageLimitCutSchedulable(undefined, 1, NOW), false)
  assert.equal(isUsageLimitCutSchedulable(NOW + HOUR, undefined, NOW), false)
  assert.equal(isUsageLimitCutSchedulable(NOW - 25 * HOUR, NOW - 30 * HOUR, NOW), false)
  assert.equal(isUsageLimitCutSchedulable(NOW - HOUR, NOW - 30 * HOUR, NOW), true)
})

test('stopDisplayStatus: stopping only while working and pressed or host-stopping', () => {
  assert.equal(stopDisplayStatus({ working: false, stopPressed: true, hostStopping: true }), 'not-working')
  assert.equal(stopDisplayStatus({ working: true }), 'working')
  assert.equal(stopDisplayStatus({ working: true, stopPressed: true }), 'stopping')
  assert.equal(stopDisplayStatus({ working: true, hostStopping: true }), 'stopping')
})

test('nextStopPressed: latched until the turn ends or the host flag clears', () => {
  const base = { pressed: true, working: true, hostStoppingWas: false, hostStopping: false }
  assert.equal(nextStopPressed(base), true)
  assert.equal(nextStopPressed({ ...base, hostStopping: true }), true)
  assert.equal(nextStopPressed({ ...base, hostStoppingWas: true, hostStopping: false }), false)
  assert.equal(nextStopPressed({ ...base, working: false }), false)
  assert.equal(nextStopPressed({ ...base, pressed: false }), false)
})

test('statusFeed: one shared subscription, per-session notifications, closes with the last listener', () => {
  let opened = 0
  let closed = 0
  let push: (e: never) => void = () => {}
  const feed = createStatusFeed((h) => {
    opened += 1
    push = h.onData as (e: never) => void
    return { id: 'h', unsubscribe: () => void (closed += 1) }
  })
  const seenA: boolean[] = []
  let seenB = 0
  const offA = feed.subscribe('a', () => seenA.push(feed.get('a').stopping))
  const offB = feed.subscribe('b', () => void (seenB += 1))
  assert.equal(opened, 1)
  push({ type: 'snapshot', sessions: [{ sessionId: 'a', stopping: true }] } as never)
  push({ type: 'status', session: { sessionId: 'a', stopping: true } } as never)
  push({ type: 'status', session: { sessionId: 'a' } } as never)
  assert.deepEqual(seenA, [true, false])
  assert.equal(seenB, 0)
  offA()
  assert.equal(closed, 0)
  offB()
  assert.equal(closed, 1)
})

test('statusFeed: facts read stopping and usageLimitContinue; equality ignores identity', () => {
  const a = statusFactsOf({ stopping: true, usageLimitContinue: { turnItemId: 't', resetsAt: 5, state: 'cancelled' } })
  const b = statusFactsOf({ stopping: true, usageLimitContinue: { turnItemId: 't', resetsAt: 5, state: 'cancelled' } })
  assert.equal(a.stopping, true)
  assert.equal(a.usageLimitContinue?.state, 'cancelled')
  assert.equal(sameStatusFacts(a, b), true)
  assert.equal(sameStatusFacts(a, statusFactsOf({ stopping: true })), false)
})

test('restartCardFor: a chat the host launch took is dropped; failed rows surface when not offered', () => {
  const sessions = [{ sessionId: 'a' }, { sessionId: 'b' }]
  const failed = [{ sessionId: 'c', reason: 'refused_x', retryable: false }, { sessionId: 'd' }]
  assert.deepEqual(restartCardFor({ sessions, failed, taken: [{ sessionId: 'a' }] }, 'a'), {
    offered: false,
    failure: null
  })
  assert.equal(restartCardFor({ sessions, failed, taken: [{ sessionId: 'a' }] }, 'b').offered, true)
  assert.equal(restartCardFor({ sessions, failed, taken: 'unsupported' }, 'a').offered, true)
  assert.deepEqual(restartCardFor({ sessions, failed, taken: [] }, 'c'), {
    offered: false,
    failure: { reason: 'refused_x', retryable: false }
  })
  assert.deepEqual(restartFailureFor(failed, 'd'), { reason: null, retryable: true })
  assert.equal(restartFailureFor(undefined, 'd'), null)
  assert.equal(restartCardFor({ sessions, failed, taken: [{ sessionId: 'c' }] }, 'c').failure, null)
})

test('isMethodNotFound: matches the error code only', () => {
  assert.equal(isMethodNotFound({ code: 'method_not_found' }), true)
  assert.equal(isMethodNotFound({ response: { error: { code: 'method_not_found' } } }), true)
  assert.equal(isMethodNotFound(new Error('method_not_found')), false)
})
