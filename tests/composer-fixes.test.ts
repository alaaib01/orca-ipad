import { beforeEach, describe, expect, it } from 'vitest'
import {
  MESSAGE_IMAGE_MAX_COUNT,
  MESSAGE_IMAGE_MAX_TOTAL_BYTES,
  CONVERTED_IMAGE_MAX_EDGE
} from '../src/workbench/agent-chat/composer/attachmentRules'
import { AttachmentLedger } from '../src/workbench/agent-chat/composer/attachmentLedger'
import { AttachmentSizes } from '../src/workbench/agent-chat/composer/attachmentSizes'
import {
  decodeTargetSize,
  readHeicHeader,
  sameAspect
} from '../src/workbench/agent-chat/composer/heicHeader'
import { canThumbnail, squareCrop } from '../src/workbench/agent-chat/composer/thumbnail'
import {
  decideChord,
  isAlternateChord,
  resolveSendIntent
} from '../src/workbench/agent-chat/composer/sendIntent'
import { draftAfterRefusal, makeRefusedRestorer } from '../src/workbench/agent-chat/composer/refusedSend'
import {
  clearReplyTarget,
  getReplyTarget,
  setReplyTarget
} from '../src/workbench/agent-chat/composer/replyStore'
import { parseFollowUp, readFollowUp, writeFollowUp } from '../src/workbench/agent-chat/composer/followUpPref'
import {
  contextLost,
  nextPhase,
  withTimeout
} from '../src/workbench/agent-chat/composer/dictation/dictationPhase'
import { Resampler } from '../src/workbench/agent-chat/composer/dictation/pcm'

const MB = 1024 * 1024
const file = (name: string, size = MB) => ({ name, type: 'image/png', size })

describe('concurrent adds reserve count and bytes', () => {
  it('a second add sees what the first holds: the 20-image cap holds', () => {
    const ledger = new AttachmentLedger()
    const first = ledger.plan(Array.from({ length: 15 }, (_, i) => file(`a${i}.png`, 10)), { count: 0, totalBytes: 0 })
    const second = ledger.plan(Array.from({ length: 15 }, (_, i) => file(`b${i}.png`, 10)), { count: 0, totalBytes: 0 })
    expect(first.accepted).toHaveLength(15)
    expect(second.accepted).toHaveLength(MESSAGE_IMAGE_MAX_COUNT - 15)
    expect(second.errors).toHaveLength(1)
    expect(ledger.pending).toBe(MESSAGE_IMAGE_MAX_COUNT)
  })

  it('holds the 64 MB cap across adds, and a finished file frees its reservation', () => {
    const ledger = new AttachmentLedger()
    ledger.plan([file('a.png', 40 * MB)], { count: 0, totalBytes: 0 })
    const blocked = ledger.plan([file('b.png', 40 * MB)], { count: 0, totalBytes: 0 })
    expect(blocked.accepted).toHaveLength(0)
    expect(blocked.errors[0]).toContain(`${MESSAGE_IMAGE_MAX_TOTAL_BYTES / MB} MB`)
    ledger.release(40 * MB)
    expect(ledger.pending).toBe(0)
    expect(ledger.pendingBytes).toBe(0)
    // The landed file now counts through `attached` instead.
    const after = ledger.plan([file('c.png', 40 * MB)], { count: 1, totalBytes: 40 * MB })
    expect(after.accepted).toHaveLength(0)
  })

  it('never goes negative on a stray release', () => {
    const ledger = new AttachmentLedger()
    ledger.release(5)
    expect(ledger.pending).toBe(0)
  })
})

describe('sizes survive a send and a refused-send restore', () => {
  it('keeps sizes of detached attachments so restored images still count', () => {
    const sizes = new AttachmentSizes()
    sizes.set('/p/a.png', 30 * MB)
    sizes.set('/p/b.png', 30 * MB)
    // A send empties the list; the sizes stay.
    expect(sizes.totalOf([])).toBe(0)
    // A refused send restores the same paths: the 64 MB cap still sees 60 MB (no bypass).
    const restored = sizes.totalOf(['/p/a.png', '/p/b.png'])
    expect(restored).toBe(60 * MB)
    const ledger = new AttachmentLedger()
    expect(ledger.plan([file('c.png', 10 * MB)], { count: 2, totalBytes: restored }).accepted).toHaveLength(0)
  })

  it('forgets on explicit removal and prunes only the oldest sent entries', () => {
    const sizes = new AttachmentSizes()
    for (let i = 0; i < 5; i++) sizes.set(`/p/${i}.png`, i)
    expect(sizes.forget('/p/0.png')).toBe(true)
    expect(sizes.has('/p/0.png')).toBe(false)
    expect(sizes.prunable(new Set(['/p/4.png']), 2)).toEqual(['/p/1.png'])
    expect(sizes.prunable(new Set(), 10)).toEqual([])
  })
})

describe('image decode sizing', () => {
  /** A minimal HEIC header: ftyp box, then ispe boxes and an irot box. */
  function heic(opts: { sizes: Array<[number, number]>; irot?: number }): Uint8Array {
    const parts: number[] = [0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0]
    const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
    const tag = (s: string) => [...s].map((c) => c.charCodeAt(0))
    for (const [w, h] of opts.sizes) parts.push(...u32(20), ...tag('ispe'), ...u32(0), ...u32(w), ...u32(h))
    if (opts.irot !== undefined) parts.push(...u32(9), ...tag('irot'), opts.irot)
    return new Uint8Array(parts)
  }

  it('reads the largest ispe (the primary image, not its tiles) and the rotation', () => {
    const info = readHeicHeader(heic({ sizes: [[512, 512], [8064, 6048]], irot: 1 }))
    expect(info).toEqual({ width: 8064, height: 6048, quarterTurns: 1 })
    expect(readHeicHeader(new Uint8Array(32))).toBeNull()
  })

  it('requests a 4000 px long edge in the oriented shape, and nothing when it already fits', () => {
    const info = readHeicHeader(heic({ sizes: [[8064, 6048]], irot: 1 }))
    // 48 MP, rotated a quarter turn: portrait.
    expect(decodeTargetSize(info, CONVERTED_IMAGE_MAX_EDGE)).toEqual({ width: 3000, height: 4000 })
    expect(decodeTargetSize(readHeicHeader(heic({ sizes: [[1600, 1200]] })), CONVERTED_IMAGE_MAX_EDGE)).toBeNull()
    expect(decodeTargetSize(null, 4000)).toBeNull()
    expect(CONVERTED_IMAGE_MAX_EDGE * CONVERTED_IMAGE_MAX_EDGE).toBeLessThan(16_777_216)
  })

  it('detects an engine that rotated after resizing', () => {
    expect(sameAspect({ width: 3000, height: 4000 }, { width: 3000, height: 4000 })).toBe(true)
    expect(sameAspect({ width: 4000, height: 3000 }, { width: 3000, height: 4000 })).toBe(false)
  })

  it('crops thumbnails square and never renders SVG', () => {
    expect(squareCrop(200, 100)).toEqual({ sx: 50, sy: 0, side: 100 })
    expect(canThumbnail({ name: 'a.png', type: 'image/png' })).toBe(true)
    expect(canThumbnail({ name: 'x.svg', type: 'image/svg+xml' })).toBe(false)
    expect(canThumbnail({ name: 'x.svg', type: '' })).toBe(false)
  })
})

describe('send chords', () => {
  const key = { key: 'Enter', metaKey: true, ctrlKey: false, altKey: false }
  const steerable = resolveSendIntent({ hasSession: true, streaming: true, steering: 'inject', sendAcceptsSteer: true })

  it('Cmd+Shift+Enter is not the alternate send', () => {
    expect(isAlternateChord({ ...key, shiftKey: true })).toBe(false)
    expect(isAlternateChord({ ...key, shiftKey: false })).toBe(true)
  })

  it('Cmd+Shift+Enter steers the head card and never the draft; a held key does nothing', () => {
    const base = { intent: steerable, hasDraft: true, headCard: true }
    expect(decideChord({ ...base, event: { ...key, shiftKey: true } })).toEqual({ kind: 'steer-head' })
    expect(decideChord({ ...base, event: { ...key, shiftKey: true, repeat: true } })).toEqual({ kind: 'ignore' })
    expect(decideChord({ ...base, headCard: false, event: { ...key, shiftKey: true } })).toEqual({ kind: 'ignore' })
  })

  it('Cmd+Enter sends the other way once, and steers the head card on an empty draft', () => {
    expect(decideChord({ event: key, intent: steerable, hasDraft: true, headCard: false })).toEqual({
      kind: 'send',
      action: 'steer'
    })
    expect(decideChord({ event: { ...key, repeat: true }, intent: steerable, hasDraft: true, headCard: true })).toEqual({
      kind: 'ignore'
    })
    expect(decideChord({ event: key, intent: steerable, hasDraft: false, headCard: true })).toEqual({
      kind: 'steer-head'
    })
  })

  it('never steers the head where the chord means queue (steer is the default)', () => {
    const steerDefault = resolveSendIntent({
      hasSession: true,
      streaming: true,
      steering: 'inject',
      sendAcceptsSteer: true,
      followUp: 'steer'
    })
    expect(steerDefault).toEqual({ primary: 'steer', alternate: 'queue' })
    expect(decideChord({ event: key, intent: steerDefault, hasDraft: false, headCard: true })).toEqual({
      kind: 'ignore'
    })
    expect(decideChord({ event: key, intent: steerDefault, hasDraft: true, headCard: true })).toEqual({
      kind: 'send',
      action: 'queue'
    })
  })

  it('leaves plain Enter to the Enter rules, and ignores the follow-up default where steering is withheld', () => {
    expect(
      decideChord({ event: { key: 'Enter', metaKey: false, ctrlKey: false, altKey: false }, intent: steerable, hasDraft: true, headCard: true })
    ).toEqual({ kind: 'none' })
    expect(
      resolveSendIntent({ hasSession: true, streaming: true, steering: 'queue', sendAcceptsSteer: true, followUp: 'steer' })
    ).toEqual({ primary: 'queue', alternate: null })
  })
})

describe('follow-up default preference', () => {
  it('queues unless explicitly steer, and round-trips through storage', () => {
    expect(parseFollowUp(null)).toBe('queue')
    expect(parseFollowUp('garbage')).toBe('queue')
    expect(parseFollowUp('steer')).toBe('steer')
    const mem = new Map<string, string>()
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
    expect(readFollowUp(storage)).toBe('queue')
    writeFollowUp(storage, 'steer')
    expect(readFollowUp(storage)).toBe('steer')
    expect(readFollowUp(null)).toBe('queue')
  })
})

describe('reply store per pane', () => {
  beforeEach(() => clearReplyTarget())

  it('a reply picked in one pane never shows in another', () => {
    setReplyTarget({ itemId: 'm1', text: 'a', sessionId: 'S1', tabId: 'T1' })
    expect(getReplyTarget({ sessionId: 'S1', tabId: 'T1' })?.itemId).toBe('m1')
    expect(getReplyTarget({ sessionId: 'S2', tabId: 'T2' })).toBeNull()
    expect(getReplyTarget({ sessionId: 'S1', tabId: 'T2' })).toBeNull()
    expect(getReplyTarget({ sessionId: 'S2', tabId: 'T1' })).toBeNull()
  })

  it('keeps one target per pane and clearing one pane leaves the others', () => {
    setReplyTarget({ itemId: 'm1', text: 'a', sessionId: 'S1', tabId: 'T1' })
    setReplyTarget({ itemId: 'm2', text: 'b', sessionId: 'S2', tabId: 'T2' })
    setReplyTarget({ itemId: 'm3', text: 'c', sessionId: 'S1', tabId: 'T1' })
    expect(getReplyTarget({ sessionId: 'S1', tabId: 'T1' })?.itemId).toBe('m3')
    expect(getReplyTarget({ sessionId: 'S2', tabId: 'T2' })?.itemId).toBe('m2')
    clearReplyTarget({ sessionId: 'S1', tabId: 'T1' })
    expect(getReplyTarget({ sessionId: 'S1', tabId: 'T1' })).toBeNull()
    expect(getReplyTarget({ sessionId: 'S2', tabId: 'T2' })?.itemId).toBe('m2')
  })

  it('a new chat keeps its reply when its session id appears on the first send', () => {
    setReplyTarget({ itemId: 'm1', text: 'a', sessionId: null, tabId: 'T1' })
    expect(getReplyTarget({ sessionId: null, tabId: 'T1' })?.itemId).toBe('m1')
    expect(getReplyTarget({ sessionId: 'S-new', tabId: 'T1' })?.itemId).toBe('m1')
    expect(getReplyTarget({ sessionId: 'S-new', tabId: 'T2' })).toBeNull()
  })

  it('an unscoped target (older callers) is visible everywhere; null clears all', () => {
    setReplyTarget({ itemId: 'm1', text: 'a' })
    expect(getReplyTarget({ sessionId: 'S1', tabId: 'T1' })?.itemId).toBe('m1')
    setReplyTarget(null)
    expect(getReplyTarget()).toBeNull()
  })
})

describe('refused reply send', () => {
  it('restores what was typed (not the quoted body) and the reply once', () => {
    let input = ''
    const restored: unknown[] = []
    const target = { itemId: 'm1', text: 'Shall I?' }
    const onRefused = makeRefusedRestorer({
      typed: 'yes please',
      target,
      setInput: (update) => {
        input = update(input)
      },
      restoreTarget: (t) => restored.push(t),
      isMounted: () => true
    })
    onRefused()
    onRefused()
    expect(input).toBe('yes please')
    expect(restored).toEqual([target])
  })

  it('keeps both the refused words and text typed meanwhile, and does nothing once unmounted', () => {
    expect(draftAfterRefusal('new words', 'old')).toBe('old\n\nnew words')
    expect(draftAfterRefusal('  ', 'old')).toBe('old')
    expect(draftAfterRefusal('old and more', 'old')).toBe('old and more')
    expect(draftAfterRefusal('kept', '  ')).toBe('kept')
    let called = 0
    makeRefusedRestorer({
      typed: 'x',
      target: { itemId: 'm', text: 't' },
      setInput: () => void called++,
      restoreTarget: () => void called++,
      isMounted: () => false
    })()
    expect(called).toBe(0)
  })
})

describe('dictation phase', () => {
  it('a double tap does not start two dictations', () => {
    const first = nextPhase('idle', 'tap')
    expect(first).toEqual({ phase: 'starting', action: 'start' })
    // The phase is already 'starting' when the second tap arrives: it cancels, never starts.
    const second = nextPhase(first.phase, 'tap')
    expect(second).toEqual({ phase: 'idle', action: 'cancel' })
  })

  it('tap while recording stops; tap while finishing does nothing', () => {
    expect(nextPhase('recording', 'tap')).toEqual({ phase: 'finishing', action: 'stop' })
    expect(nextPhase('finishing', 'tap')).toEqual({ phase: 'finishing', action: 'none' })
  })

  it('an interruption keeps what was said while recording and drops a start', () => {
    expect(nextPhase('recording', 'interrupted')).toEqual({ phase: 'finishing', action: 'stop' })
    expect(nextPhase('starting', 'interrupted')).toEqual({ phase: 'idle', action: 'cancel' })
    expect(nextPhase('idle', 'interrupted')).toEqual({ phase: 'idle', action: 'none' })
  })

  it('ready only moves a start to recording; failure and host stop go idle; cancel is a no-op when idle', () => {
    expect(nextPhase('starting', 'ready').phase).toBe('recording')
    expect(nextPhase('idle', 'ready').phase).toBe('idle')
    expect(nextPhase('recording', 'failed').phase).toBe('idle')
    expect(nextPhase('finishing', 'stopped').phase).toBe('idle')
    expect(nextPhase('idle', 'cancel')).toEqual({ phase: 'idle', action: 'none' })
    expect(nextPhase('recording', 'cancel')).toEqual({ phase: 'idle', action: 'cancel' })
  })

  it('treats any non-running context as lost', () => {
    expect(contextLost('running')).toBe(false)
    expect(contextLost('interrupted')).toBe(true)
    expect(contextLost('suspended')).toBe(true)
    expect(contextLost('closed')).toBe(true)
  })

  it('times out a context that never resumes', async () => {
    await expect(withTimeout(new Promise(() => undefined), 5, 'blocked')).rejects.toThrow('blocked')
    await expect(withTimeout(Promise.resolve(), 50, 'x')).resolves.toBeUndefined()
  })

  it('resamples a block into one preallocated array with the same samples as before', () => {
    const r = new Resampler(48_000, 16_000)
    const input = Float32Array.from({ length: 2048 }, (_, i) => i)
    const out = r.process(input)
    // 3:1 decimation: about a third of the input, interpolating exact ramp values.
    expect(Math.abs(out.length - 2048 / 3)).toBeLessThanOrEqual(1)
    expect(out[0]).toBeCloseTo(0, 5)
    expect(out[1]).toBeCloseTo(3, 5)
  })
})
