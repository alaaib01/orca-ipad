/** A send whose acknowledgement was lost: how long it waits, and who decides when it stops. */

/** Connected time before asking the host whether it recorded the send (host has send-recorded). */
export const SEND_RECORDED_ASK_MS = 20_000
/** Connected time before giving up on confirmation when the host cannot be asked. */
export const SEND_UNCONFIRMED_MS = 30_000

/** Wait before resolving a lost-ack send, by whether the host can answer `sendRecorded`. */
export function lostAckDelayMs(hostCanAnswer: boolean): number {
  return hostCanAnswer ? SEND_RECORDED_ASK_MS : SEND_UNCONFIRMED_MS
}

/** What the failed bubble says and offers. */
export type SendFailureKind = 'not-sent' | 'unconfirmed'

/**
 * Outcome after the wait: with an answer, recorded keeps waiting for the stream and not recorded
 * is "Not sent"; without one (no capability, or the ask failed) the send is only "unconfirmed".
 */
export function lostAckResolution(
  answer: boolean | 'unavailable'
): 'keep-waiting' | SendFailureKind {
  if (answer === 'unavailable') return 'unconfirmed'
  return answer ? 'keep-waiting' : 'not-sent'
}

/** Connected time between re-asks while the host says it recorded the send but the stream has not retired it. */
export const SEND_RECHECK_MS = 60_000
/** Most `sendRecorded` asks per send; past it the bubble stops waiting ("unconfirmed"). */
export const MAX_LOST_ACK_ASKS = 6

export interface LostAckAnswer {
  /** The host's answer, or 'error' when the ask itself failed. */
  answer: boolean | 'error'
  /** The connection is up now (the store state when the ask settled). */
  connected: boolean
  /** The ask failed because of the link (timeout, drop, not connected), not a host refusal. */
  transportError: boolean
  /** Asks made so far for this send, this one included. */
  asks: number
}

export type LostAckDecision =
  /** The failed bubble is final. */
  | { action: 'settle'; kind: SendFailureKind }
  /** The host recorded the send: wait for the stream, but look again after `delayMs` of connected time. */
  | { action: 'keep-waiting'; delayMs: number }
  /** The ask did not get through: hold again for `delayMs` of connected time instead of settling. */
  | { action: 're-hold'; delayMs: number }

/**
 * What to do with a lost-ack send after one `sendRecorded` ask. A definite "not recorded" is
 * "Not sent". A failed ask over a dropped link says nothing about the host, so it is held again,
 * never settled as unconfirmed while the user could still resend a duplicate. Every path that waits
 * is bounded by MAX_LOST_ACK_ASKS.
 */
export function decideLostAck(r: LostAckAnswer): LostAckDecision {
  if (r.answer === false) return { action: 'settle', kind: 'not-sent' }
  if (r.asks >= MAX_LOST_ACK_ASKS) return { action: 'settle', kind: 'unconfirmed' }
  if (r.answer === true) return { action: 'keep-waiting', delayMs: SEND_RECHECK_MS }
  if (!r.connected || r.transportError) return { action: 're-hold', delayMs: SEND_RECORDED_ASK_MS }
  return { action: 'settle', kind: 'unconfirmed' }
}

export interface LostAckHold {
  deadlines: ConnectedDeadlines<string>
  clientMessageId: string
  /** The host can answer `sendRecorded` and the session exists. */
  canAsk: boolean
  /** The session is still the one the send belongs to. */
  isCurrent: () => boolean
  /** The bubble is still pending (the stream has not settled, accepted or failed it). */
  isPending: () => boolean
  isConnected: () => boolean
  ask: () => Promise<boolean>
  isTransportError: (err: unknown) => boolean
  settle: (kind: SendFailureKind) => void
}

const flowState = new WeakMap<object, Map<string, { asks: number; generation: number }>>()

/** Starts the connected-time hold for one lost-ack send and drives its asks and re-holds. */
export function holdLostAckFlow(h: LostAckHold): void {
  // Ask count and generation live per deadlines + clientMessageId, so holding the same send again
  // (session switched away and back) keeps the 6-ask bound and silences the older flow's result.
  let perDeadlines = flowState.get(h.deadlines)
  if (!perDeadlines) {
    perDeadlines = new Map()
    flowState.set(h.deadlines, perDeadlines)
  }
  const state = perDeadlines.get(h.clientMessageId) ?? { asks: 0, generation: 0 }
  state.generation += 1
  perDeadlines.set(h.clientMessageId, state)
  const generation = state.generation
  const stale = (): boolean => state.generation !== generation
  const hold = (ms: number): void => h.deadlines.hold(h.clientMessageId, ms, fire)
  function fire(): void {
    if (stale() || !h.isCurrent() || !h.isPending()) return
    if (!h.canAsk) {
      perDeadlines?.delete(h.clientMessageId)
      h.settle('unconfirmed')
      return
    }
    state.asks += 1
    const asks = state.asks
    h.ask()
      .then(
        (recorded) => ({ answer: recorded as boolean | 'error', transportError: false }),
        (err: unknown) => ({ answer: 'error' as const, transportError: h.isTransportError(err) })
      )
      .then((res) => {
        if (stale() || !h.isCurrent() || !h.isPending()) return
        const decision = decideLostAck({ ...res, connected: h.isConnected(), asks })
        if (decision.action === 'settle') {
          perDeadlines?.delete(h.clientMessageId)
          h.settle(decision.kind)
        } else hold(decision.delayMs)
      })
  }
  hold(lostAckDelayMs(h.canAsk))
}

/**
 * Pending sends the host holds as a queued card. The card's id is the send's clientMessageId, so the
 * optimistic bubble hands over to the queue rail instead of staying pending beside it.
 */
export function sendsHandedToQueue<S extends { clientMessageId: string; status: string }>(
  sends: readonly S[],
  queued: readonly { messageId: string }[]
): S[] {
  if (queued.length === 0) return sends as S[]
  const ids = new Set(queued.map((q) => q.messageId))
  const kept = sends.filter((s) => s.status !== 'pending' || !ids.has(s.clientMessageId))
  return kept.length === sends.length ? (sends as S[]) : kept
}

/** Deadlines that count only connected time: nothing can confirm a send while the host is out. */
export interface ConnectedDeadlines<Key> {
  hold: (key: Key, ms: number, fire: () => void) => void
  cancel: (key: Key) => void
  has: (key: Key) => boolean
  keys: () => Key[]
  setConnected: (connected: boolean) => void
  clear: () => void
}

interface Entry {
  timer: ReturnType<typeof setTimeout> | null
  fire: () => void
  remainingMs: number
  startedAt: number
}

export function createConnectedDeadlines<Key>(initiallyConnected = true): ConnectedDeadlines<Key> {
  const held = new Map<Key, Entry>()
  let connected = initiallyConnected
  const start = (key: Key, entry: Entry): void => {
    entry.startedAt = Date.now()
    entry.timer = setTimeout(() => {
      held.delete(key)
      entry.fire()
    }, entry.remainingMs)
  }
  const pause = (entry: Entry): void => {
    if (entry.timer === null) return
    clearTimeout(entry.timer)
    entry.timer = null
    entry.remainingMs = Math.max(0, entry.remainingMs - (Date.now() - entry.startedAt))
  }
  return {
    // Holding a key again replaces its deadline.
    hold: (key, ms, fire) => {
      const previous = held.get(key)
      if (previous) pause(previous)
      const entry: Entry = { timer: null, fire, remainingMs: ms, startedAt: 0 }
      held.set(key, entry)
      if (connected) start(key, entry)
    },
    cancel: (key) => {
      const entry = held.get(key)
      if (!entry) return
      pause(entry)
      held.delete(key)
    },
    has: (key) => held.has(key),
    keys: () => [...held.keys()],
    setConnected: (next) => {
      connected = next
      for (const [key, entry] of held) {
        if (!next) pause(entry)
        else if (entry.timer === null) start(key, entry)
      }
    },
    clear: () => {
      for (const entry of held.values()) pause(entry)
      held.clear()
    }
  }
}
