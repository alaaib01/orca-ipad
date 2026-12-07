import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTextAppendReader } from '../src/rpc/agentSessionTextAppend'
import {
  MAX_LOST_ACK_ASKS,
  SEND_RECHECK_MS,
  SEND_RECORDED_ASK_MS,
  SEND_UNCONFIRMED_MS,
  createConnectedDeadlines,
  decideLostAck,
  holdLostAckFlow,
  sendsHandedToQueue
} from '../src/workbench/agent-chat/composer/lostAck'
import {
  markSendFailed,
  applyJournalItems,
  applySendReply,
  applySubmissionsToSends,
  createOptimisticSend,
  createReconnectBackoff,
  ingestQueuedMessages,
  isFinalStreamError,
  orcaJournalItemId,
  retryWhileUnknown,
  settleOptimisticSends
} from '../src/workbench/agent-chat/journalProjection'

const assistant = (id: string, text: string, extra: Record<string, unknown> = {}) => ({
  itemId: id,
  revision: 1,
  sequence: 1,
  observedAt: 1,
  body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text }] },
  ...extra
})

const snapshot = (items: unknown[]) => ({
  type: 'snapshot',
  page: { epoch: 'e1', items }
})
const batch = (items: unknown[]) => ({
  type: 'batch',
  batch: { cursor: { epoch: 'e1', sequence: 2 }, items, removedItemIds: [] }
})
const textOf = (item: unknown) =>
  (item as { body: { blocks: Array<{ text: string }> } }).body.blocks[0]!.text

describe('text append reader then merge', () => {
  it('rebuilds a delta before it reaches the journal map', () => {
    const reader = createTextAppendReader()
    const map = new Map<string, Record<string, unknown>>()
    const snap = reader.read(snapshot([assistant('a', 'Hello')]))
    expect(snap.ok).toBe(true)
    if (snap.ok) applyJournalItems(map, (snap.frame as any).page.items, [], false)

    const delta = reader.read(
      batch([assistant('a', '', { textAppend: { from: 5, text: ' world' } })])
    )
    expect(delta.ok).toBe(true)
    if (delta.ok) applyJournalItems(map, (delta.frame as any).batch.items, [], false)
    expect(textOf(map.get('a'))).toBe('Hello world')
  })

  it('never stores a blank delta row when merged raw', () => {
    const map = new Map<string, Record<string, unknown>>()
    map.set('a', assistant('a', 'Hello'))
    applyJournalItems(map, [assistant('a', '', { textAppend: { from: 5, text: '!' } })], [], false)
    expect(textOf(map.get('a'))).toBe('Hello')
  })

  it('reports a mismatch (wrong offset) so the stream can reopen without appends', () => {
    const reader = createTextAppendReader()
    reader.read(snapshot([assistant('a', 'Hello')]))
    const bad = reader.read(batch([assistant('a', '', { textAppend: { from: 2, text: 'x' } })]))
    expect(bad.ok).toBe(false)
    const orphan = createTextAppendReader().read(
      batch([assistant('z', '', { textAppend: { from: 0, text: 'x' } })])
    )
    expect(orphan.ok).toBe(false)
  })
})

describe('optimistic echo keyed by clientMessageId', () => {
  const mk = (id: string, text = 'same') =>
    createOptimisticSend({ clientMessageId: id, sessionId: 's', text, images: [], skills: [] })

  it('keeps two identical sends separate and retires only the one in the journal', () => {
    const a = mk('1700000000000-' + 'a'.repeat(32))
    const b = mk('1700000000001-' + 'b'.repeat(32))
    const left = settleOptimisticSends([a, b], {
      itemIds: new Set([orcaJournalItemId(a.clientMessageId)]),
      cursor: null
    })
    expect(left.map((s) => s.clientMessageId)).toEqual([b.clientMessageId])
  })

  it('retires by cursor coverage of the acknowledged send', () => {
    const a = applySendReply(
      [mk('x1')],
      'x1',
      {},
      { epoch: 'e', sequence: 5 }
    )
    expect(settleOptimisticSends(a, { itemIds: new Set(), cursor: { epoch: 'e', sequence: 4 } })).toHaveLength(1)
    expect(settleOptimisticSends(a, { itemIds: new Set(), cursor: { epoch: 'e', sequence: 5 } })).toHaveLength(0)
  })

  it('marks a rejected submission failed in place; a kept card hands over', () => {
    const rejected = applySubmissionsToSends([mk('r1')], [
      { clientMessageId: 'r1', dispatchState: 'rejected', reason: 'No capacity' }
    ])
    expect(rejected[0]).toMatchObject({ status: 'failed', reason: 'No capacity' })
    expect(rejected[0]!.message).toMatchObject({ failed: true, failureReason: 'No capacity' })
    const kept = applySubmissionsToSends([mk('r2')], [
      { clientMessageId: 'r2', dispatchState: 'rejected', keptAsQueuedMessageId: 'q1' }
    ])
    expect(kept).toHaveLength(0)
    const pending = applySubmissionsToSends([mk('r3')], [
      { clientMessageId: 'r3', dispatchState: 'pending' }
    ])
    expect(pending[0]!.status).toBe('pending')
  })

  it('a queued receipt hands the bubble to the rail', () => {
    expect(applySendReply([mk('q')], 'q', { queued: { state: 'waiting' } })).toHaveLength(0)
    expect(
      applySendReply([mk('q')], 'q', { queued: { state: 'withdrawn' } })[0]!.status
    ).toBe('failed')
  })
})

describe('queued message ingest', () => {
  it('normalizes host cards into text and a string rejection label', () => {
    const [m] = ingestQueuedMessages([
      {
        messageId: 'm1',
        state: 'returned',
        body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'hi' }] },
        returnedRejection: { kind: 'rate_limited' }
      },
      { nope: true }
    ])
    expect(m).toMatchObject({ messageId: 'm1', text: 'hi', returnedRejection: 'rate_limited' })
    expect(ingestQueuedMessages(undefined)).toEqual([])
    expect(ingestQueuedMessages([{ nope: true }])).toEqual([])
  })
})

describe('reconnect backoff and retries', () => {
  it('doubles from 750 ms to a 30 s cap and resets after a stream stays up 10 s', () => {
    let t = 0
    const b = createReconnectBackoff(() => t)
    const seq = Array.from({ length: 8 }, () => b.nextDelay())
    expect(seq).toEqual([750, 1500, 3000, 6000, 12000, 24000, 30000, 30000])
    b.noteDelivered()
    t += 9_000
    expect(b.nextDelay()).toBe(30000)
    b.noteDelivered()
    t += 10_000
    expect(b.nextDelay()).toBe(750)
  })

  it('grows per attempt, caps at 30 s, and keeps the delay when the stream was not stable', () => {
    let t = 0
    const b = createReconnectBackoff(() => t)
    const delays: number[] = []
    for (let i = 0; i < 9; i++) {
      delays.push(b.nextDelay())
      b.noteDelivered()
      t += 9_999 // up, but not for the full 10 s
    }
    for (let i = 1; i < delays.length; i++) expect(delays[i]).toBeGreaterThanOrEqual(delays[i - 1])
    expect(delays[1]).toBeGreaterThan(delays[0])
    expect(Math.max(...delays)).toBe(30_000)
    expect(delays[delays.length - 1]).toBe(30_000)
  })

  it('resets to the first delay only after a delivering stream stayed up 10 s', () => {
    let t = 0
    const b = createReconnectBackoff(() => t)
    b.nextDelay()
    b.nextDelay()
    b.noteDelivered()
    t += 10_000
    expect(b.nextDelay()).toBe(750)
    expect(b.nextDelay()).toBe(1500)
    // never delivered: no reset however long it took
    t += 60_000
    expect(b.nextDelay()).toBe(3000)
  })

  it('recognises final refusals', () => {
    expect(isFinalStreamError({ code: 'session_not_found', message: 'x' })).toBe(true)
    expect(isFinalStreamError({ code: 'timeout', message: 'x' })).toBe(false)
  })

  it('retries unknown outcomes boundedly and rethrows definitive failures', async () => {
    let calls = 0
    const sleeps: number[] = []
    const ok = await retryWhileUnknown({
      attempt: async (n) => {
        calls++
        if (n < 2) throw new Error('timeout')
        return 'done'
      },
      isUnknown: (e) => (e as Error).message === 'timeout',
      canRetry: () => true,
      sleep: async (ms) => void sleeps.push(ms)
    })
    expect(ok).toBe('done')
    expect(calls).toBe(3)
    expect(sleeps).toEqual([800, 1600])

    calls = 0
    await expect(
      retryWhileUnknown({
        attempt: async () => {
          calls++
          throw new Error('timeout')
        },
        isUnknown: () => true,
        canRetry: () => true,
        sleep: async () => {}
      })
    ).rejects.toThrow('timeout')
    expect(calls).toBe(3)

    calls = 0
    await expect(
      retryWhileUnknown({
        attempt: async () => {
          calls++
          throw new Error('refused')
        },
        isUnknown: () => false,
        canRetry: () => true
      })
    ).rejects.toThrow('refused')
    expect(calls).toBe(1)
  })
})

describe('lost send acknowledgement', () => {
  const pending = () =>
    createOptimisticSend({ clientMessageId: 'c1', sessionId: 's', text: 'hi', images: [], skills: [] })

  const base = { connected: true, transportError: false, asks: 1 }

  it('decides from the host answer, the link and the error kind', () => {
    expect(decideLostAck({ ...base, answer: false })).toEqual({ action: 'settle', kind: 'not-sent' })
    expect(decideLostAck({ ...base, answer: true })).toEqual({
      action: 'keep-waiting',
      delayMs: SEND_RECHECK_MS
    })
    // The link dropped mid-ask: hold again rather than say "unconfirmed" (the user would resend).
    expect(decideLostAck({ ...base, answer: 'error', connected: false })).toEqual({
      action: 're-hold',
      delayMs: SEND_RECORDED_ASK_MS
    })
    expect(decideLostAck({ ...base, answer: 'error', transportError: true }).action).toBe('re-hold')
    expect(decideLostAck({ ...base, answer: 'error' })).toEqual({
      action: 'settle',
      kind: 'unconfirmed'
    })
    // Every waiting path is bounded.
    for (const answer of [true, 'error'] as const) {
      expect(
        decideLostAck({ ...base, answer, connected: false, asks: MAX_LOST_ACK_ASKS })
      ).toEqual({ action: 'settle', kind: 'unconfirmed' })
    }
  })

  describe('hold flow', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    const setup = (ask: () => Promise<boolean>, canAsk = true) => {
      const deadlines = createConnectedDeadlines<string>(true)
      const state = { pending: true, connected: true }
      const settled: string[] = []
      holdLostAckFlow({
        deadlines,
        clientMessageId: 'c1',
        canAsk,
        isCurrent: () => true,
        isPending: () => state.pending,
        isConnected: () => state.connected,
        ask,
        isTransportError: (e) => e instanceof Error && /socket/.test(e.message),
        settle: (k) => settled.push(k)
      })
      return { deadlines, state, settled }
    }

    it('without the capability settles as unconfirmed after the longer wait', async () => {
      const { settled } = setup(async () => true, false)
      await vi.advanceTimersByTimeAsync(SEND_UNCONFIRMED_MS - 1)
      expect(settled).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      expect(settled).toEqual(['unconfirmed'])
    })

    it('settles not-sent when the host says it never recorded the send', async () => {
      const ask = vi.fn(async () => false)
      const { settled } = setup(ask)
      await vi.advanceTimersByTimeAsync(SEND_RECORDED_ASK_MS)
      expect(ask).toHaveBeenCalledTimes(1)
      expect(settled).toEqual(['not-sent'])
    })

    it('re-holds when the link drops mid-ask, then resolves on the next ask', async () => {
      let n = 0
      const ask = vi.fn(async () => {
        n += 1
        if (n === 1) throw new Error('socket closed')
        return false
      })
      const { settled, state, deadlines } = setup(ask)
      state.connected = false
      deadlines.setConnected(false)
      await vi.advanceTimersByTimeAsync(SEND_RECORDED_ASK_MS) // paused: no ask yet
      expect(ask).not.toHaveBeenCalled()
      state.connected = true
      deadlines.setConnected(true)
      await vi.advanceTimersByTimeAsync(SEND_RECORDED_ASK_MS)
      expect(ask).toHaveBeenCalledTimes(1)
      expect(settled).toEqual([]) // not unconfirmed: held again
      expect(deadlines.has('c1')).toBe(true)
      await vi.advanceTimersByTimeAsync(SEND_RECORDED_ASK_MS)
      expect(ask).toHaveBeenCalledTimes(2)
      expect(settled).toEqual(['not-sent'])
    })

    it('re-asks a recorded send on an interval and gives up after the bound', async () => {
      const ask = vi.fn(async () => true)
      const { settled } = setup(ask)
      await vi.advanceTimersByTimeAsync(SEND_RECORDED_ASK_MS)
      expect(settled).toEqual([])
      await vi.advanceTimersByTimeAsync(SEND_RECHECK_MS * MAX_LOST_ACK_ASKS)
      expect(ask).toHaveBeenCalledTimes(MAX_LOST_ACK_ASKS)
      expect(settled).toEqual(['unconfirmed'])
    })

    it('keeps the ask bound and ignores a stale ask when the same send is held again', async () => {
      let release: (v: boolean) => void = () => {}
      let first = true
      const ask = vi.fn(() => {
        if (first) {
          first = false
          return new Promise<boolean>((r) => (release = r))
        }
        return Promise.resolve(true)
      })
      const { deadlines, state, settled } = setup(ask)
      await vi.advanceTimersByTimeAsync(SEND_RECORDED_ASK_MS) // ask 1 in flight
      expect(ask).toHaveBeenCalledTimes(1)
      holdLostAckFlow({
        deadlines,
        clientMessageId: 'c1',
        canAsk: true,
        isCurrent: () => true,
        isPending: () => state.pending,
        isConnected: () => true,
        ask,
        isTransportError: () => false,
        settle: (k) => settled.push(k)
      })
      release(true) // the old ask resolves late: ignored
      await vi.advanceTimersByTimeAsync(SEND_RECORDED_ASK_MS)
      await vi.advanceTimersByTimeAsync(SEND_RECHECK_MS * (MAX_LOST_ACK_ASKS + 3))
      expect(ask).toHaveBeenCalledTimes(MAX_LOST_ACK_ASKS)
      expect(settled).toEqual(['unconfirmed'])
    })

    it('stops once the stream retired the bubble', async () => {
      const ask = vi.fn(async () => true)
      const { state, settled } = setup(ask)
      await vi.advanceTimersByTimeAsync(SEND_RECORDED_ASK_MS)
      state.pending = false
      await vi.advanceTimersByTimeAsync(SEND_RECHECK_MS * 3)
      expect(ask).toHaveBeenCalledTimes(1)
      expect(settled).toEqual([])
    })
  })

  it('hands a pending bubble to the queue rail when the host holds a card with its id', () => {
    const sends = [pending()]
    expect(sendsHandedToQueue(sends, [{ messageId: 'other' }])).toBe(sends)
    expect(sendsHandedToQueue(sends, [{ messageId: 'c1' }])).toEqual([])
    const failed = markSendFailed(sends, 'c1', 'unconfirmed')
    expect(sendsHandedToQueue(failed, [{ messageId: 'c1' }])).toBe(failed)
  })

  it('marks a pending bubble failed as not sent or unconfirmed', () => {
    const notSent = markSendFailed([pending()], 'c1', 'not-sent')[0]!
    expect(notSent.status).toBe('failed')
    expect(notSent.failureKind).toBe('not-sent')
    expect(notSent.message.failed).toBe(true)
    expect(notSent.message.failureReason).toBe('Not sent')
    const unsure = markSendFailed([pending()], 'c1', 'unconfirmed')[0]!
    expect(unsure.message.failureKind).toBe('unconfirmed')
    expect(unsure.message.failureReason).toBe("Couldn't confirm it was sent")
  })

  it('leaves settled, accepted, acknowledged and unknown sends alone', () => {
    const accepted = [{ ...pending(), providerItemId: 'p1' }]
    expect(markSendFailed(accepted, 'c1', 'not-sent')).toBe(accepted)
    const acked = [{ ...pending(), ackCursor: { epoch: 'e', sequence: 3 } }]
    expect(markSendFailed(acked, 'c1', 'not-sent')).toBe(acked)
    const failed = markSendFailed([pending()], 'c1', 'unconfirmed')
    expect(markSendFailed(failed, 'c1', 'not-sent')).toBe(failed)
    const one = [pending()]
    expect(markSendFailed(one, 'other', 'not-sent')).toBe(one)
  })
})

describe('connected-time deadlines', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('fires after the delay while connected', () => {
    const d = createConnectedDeadlines<string>()
    const fire = vi.fn()
    d.hold('a', 1000, fire)
    vi.advanceTimersByTime(999)
    expect(fire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(fire).toHaveBeenCalledTimes(1)
    expect(d.has('a')).toBe(false)
  })

  it('pauses while disconnected and resumes with the time left', () => {
    const d = createConnectedDeadlines<string>()
    const fire = vi.fn()
    d.hold('a', 1000, fire)
    vi.advanceTimersByTime(600)
    d.setConnected(false)
    vi.advanceTimersByTime(60_000)
    expect(fire).not.toHaveBeenCalled()
    d.setConnected(true)
    vi.advanceTimersByTime(399)
    expect(fire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(fire).toHaveBeenCalledTimes(1)
  })

  it('does not start while disconnected', () => {
    const d = createConnectedDeadlines<string>(false)
    const fire = vi.fn()
    d.hold('a', 1000, fire)
    vi.advanceTimersByTime(5000)
    expect(fire).not.toHaveBeenCalled()
    d.setConnected(true)
    vi.advanceTimersByTime(1000)
    expect(fire).toHaveBeenCalledTimes(1)
  })

  it('cancel and clear stop pending deadlines', () => {
    const d = createConnectedDeadlines<string>()
    const a = vi.fn()
    const b = vi.fn()
    d.hold('a', 1000, a)
    d.hold('b', 1000, b)
    d.cancel('a')
    expect(d.keys()).toEqual(['b'])
    d.clear()
    vi.advanceTimersByTime(5000)
    expect(a).not.toHaveBeenCalled()
    expect(b).not.toHaveBeenCalled()
  })
})
