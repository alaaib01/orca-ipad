import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AgentSessionRefusalError,
  agentApi,
  agentSessionSendBodyFingerprint,
  generateAgentOperationId,
  isAgentOperationId,
  normalizeQueuedMessage,
  orcaRpc,
  speechApi,
  unwrapAgentSessionMutation
} from '../src/rpc'
import { createTextAppendReader } from '../src/rpc/agentSessionTextAppend'
import { IPAD_CLIENT_CAPABILITIES } from '../src/protocol/rpc-client'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('capabilities', () => {
  it('advertises the host optional-model capability string', () => {
    expect(IPAD_CLIENT_CAPABILITIES).toContain('agent-session.options.optional-model.v1')
    expect(IPAD_CLIENT_CAPABILITIES).not.toContain('agent-session.optional-model.v1')
  })
})

describe('speechApi', () => {
  it('reads dictation setup through speech.models.list and passes the worktree', async () => {
    const calls: Array<{ method: string; params: unknown }> = []
    vi.spyOn(orcaRpc, 'call').mockImplementation((async (method: string, params: unknown) => {
      calls.push({ method, params })
      return { enabled: true, selectedModelId: 'm', models: [] }
    }) as typeof orcaRpc.call)
    await speechApi.setup('wt-1')
    await speechApi.setup()
    expect(calls).toEqual([
      { method: 'speech.models.list', params: { worktreeId: 'wt-1' } },
      { method: 'speech.models.list', params: {} }
    ])
  })

  it('forwards dictation calls with their own timeout only when given', async () => {
    const seen: Array<{ method: string; opts: unknown }> = []
    vi.spyOn(orcaRpc, 'call').mockImplementation((async (
      method: string,
      _params: unknown,
      opts: unknown
    ) => {
      seen.push({ method, opts })
      return {}
    }) as typeof orcaRpc.call)
    await speechApi.dictation('speech.dictation.finish', { dictationId: 'd' }, 90_000)
    await speechApi.dictation('speech.dictation.cancel', { dictationId: 'd' })
    expect(seen).toEqual([
      { method: 'speech.dictation.finish', opts: { timeoutMs: 90_000 } },
      { method: 'speech.dictation.cancel', opts: undefined }
    ])
  })

  it('does not claim a dictation capability the host has no string for', () => {
    expect(IPAD_CLIENT_CAPABILITIES.some((c) => /dictation|speech/i.test(c))).toBe(false)
  })
})

describe('agentApi.sendRecorded', () => {
  function fakeClient(reply: unknown) {
    const calls: Array<{ method: string; params: unknown }> = []
    vi.spyOn(orcaRpc, 'call').mockImplementation((async (method: string, params: unknown) => {
      calls.push({ method, params })
      if (reply instanceof Error) throw reply
      return reply
    }) as typeof orcaRpc.call)
    return calls
  }

  it('asks agentSession.sendRecorded with {sessionId, clientMessageId}', async () => {
    const calls = fakeClient({ recorded: true })
    expect(await agentApi.sendRecorded('s1', 'c1')).toBe(true)
    expect(calls).toEqual([
      { method: 'agentSession.sendRecorded', params: { sessionId: 's1', clientMessageId: 'c1' } }
    ])
  })

  it('maps only recorded === true to true', async () => {
    fakeClient({ recorded: false })
    expect(await agentApi.sendRecorded('s1', 'c1')).toBe(false)
    fakeClient({ recorded: 'true' })
    expect(await agentApi.sendRecorded('s1', 'c1')).toBe(false)
  })

  it('is false when the reply is absent', async () => {
    fakeClient(null)
    expect(await agentApi.sendRecorded('s1', 'c1')).toBe(false)
    fakeClient(undefined)
    expect(await agentApi.sendRecorded('s1', 'c1')).toBe(false)
    fakeClient({})
    expect(await agentApi.sendRecorded('s1', 'c1')).toBe(false)
  })

  it('never reports recorded when the host refuses: the error propagates for the caller', async () => {
    fakeClient(new Error('unsupported'))
    await expect(agentApi.sendRecorded('s1', 'c1')).rejects.toThrow('unsupported')
  })
})

describe('unwrapAgentSessionMutation', () => {
  it('takes fence and cursor from an ok reply without a value', () => {
    const cursor = { epoch: 'e1', sequence: 4 }
    const out = unwrapAgentSessionMutation<unknown>({ ok: true, fence: 7, cursor })
    expect(out.fence).toBe(7)
    expect(out.cursor).toEqual(cursor)
    expect(out.value).toBeUndefined()
  })

  it('keeps value, fence and replayed when present', () => {
    const out = unwrapAgentSessionMutation<{ a: number }>({
      ok: true,
      fence: 3,
      replayed: true,
      value: { a: 1 }
    })
    expect(out).toMatchObject({ fence: 3, replayed: true, value: { a: 1 } })
  })

  it('still throws on refusal', () => {
    expect(() =>
      unwrapAgentSessionMutation({ ok: false, refusal: { code: 'stale_fence', message: 'no' } })
    ).toThrow(AgentSessionRefusalError)
  })
})

describe('idempotent send', () => {
  it('reuses a caller operation id with a stable fingerprint, retryUnknown outside it', async () => {
    const calls: Array<Record<string, unknown>> = []
    vi.spyOn(orcaRpc, 'call').mockImplementation((async (_method: string, params: unknown) => {
      calls.push(params as Record<string, unknown>)
      return { ok: true, fence: 2, value: {} }
    }) as typeof orcaRpc.call)

    const id = generateAgentOperationId()
    expect(isAgentOperationId(id)).toBe(true)
    await agentApi.send({ sessionId: 's1', text: 'hi', clientOperationId: id })
    await agentApi.send({
      sessionId: 's1',
      text: 'hi',
      clientOperationId: id,
      retryUnknown: true
    })
    const [first, retry] = calls as Array<{
      envelope: { clientOperationId: string; payloadFingerprint: string }
      retryUnknown?: boolean
    }>
    expect(first!.envelope.clientOperationId).toBe(id)
    expect(retry!.envelope.clientOperationId).toBe(id)
    expect(retry!.envelope.payloadFingerprint).toBe(first!.envelope.payloadFingerprint)
    expect(first!.retryUnknown).toBeUndefined()
    expect(retry!.retryUnknown).toBe(true)
  })

  it('rejects a malformed operation id and generates fresh ids by default', async () => {
    await expect(
      agentApi.send({ sessionId: 's1', text: 'hi', clientOperationId: 'not-valid' })
    ).rejects.toThrow(/clientOperationId/)
    expect(generateAgentOperationId()).not.toBe(generateAgentOperationId())
  })

  it('create refuses an empty worktree selector', async () => {
    await expect(agentApi.create({ worktree: '  ' })).rejects.toThrow(/worktree/)
  })
})

describe('normalizeQueuedMessage', () => {
  const body = {
    kind: 'message' as const,
    role: 'user',
    blocks: [
      { type: 'text', text: 'first' },
      { type: 'image-ref', path: '/tmp/a.png' },
      { type: 'text', text: 'second' }
    ],
    skills: [{ name: 'review', path: '/s/review' }]
  }

  it('reads text, images, skills and state from the host card', () => {
    const msg = normalizeQueuedMessage({
      messageId: 'm1',
      position: 2,
      body,
      state: 'waiting',
      paused: true,
      pausedReason: 'send_failed',
      steers: true
    })
    expect(msg.text).toBe('first\nsecond')
    expect(msg.images).toEqual([{ type: 'image-ref', path: '/tmp/a.png' }])
    expect(msg.skills).toEqual([{ name: 'review', path: '/s/review' }])
    expect(msg).toMatchObject({
      messageId: 'm1',
      position: 2,
      state: 'waiting',
      paused: true,
      pausedReason: 'send_failed',
      steers: true
    })
    expect(msg.body).toBe(body)
  })

  it('turns a rejection object into a string label, never an object', () => {
    const kind = normalizeQueuedMessage({
      messageId: 'm2',
      position: 1,
      body,
      state: 'returned',
      returnedReason: 'legacy',
      returnedRejection: { kind: 'usage_limit', detail: { a: 1 } }
    })
    expect(kind.returnedRejection).toBe('usage_limit')
    const reason = normalizeQueuedMessage({
      messageId: 'm3',
      position: 1,
      body,
      state: 'returned',
      returnedReason: 'send_failed'
    })
    expect(reason.returnedRejection).toBe('send_failed')
    const none = normalizeQueuedMessage({ messageId: 'm4', position: 1, body, state: 'waiting' })
    expect(none.returnedRejection).toBeUndefined()
    for (const m of [kind, reason, none]) {
      expect(typeof m.returnedRejection === 'object').toBe(false)
    }
  })

  it('tolerates junk input', () => {
    expect(normalizeQueuedMessage(null).text).toBe('')
  })
})

describe('agentSessionSendBodyFingerprint', () => {
  it('matches the host digest and ignores stripped sender metadata', async () => {
    // sha256 of {"fields":{"body":{"blocks":[{"text":"hello","type":"text"}],"kind":"message",
    // "role":"user"}},"method":"agentSession.send","sessionId":"sess-1"}
    const expected = '99a1f2903094fecf2f71b84c9b505d6088775ab0918a8c993dfad7432aae8af6'
    const plain = {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: 'hello' }]
    }
    expect(await agentSessionSendBodyFingerprint('sess-1', plain)).toBe(expected)
    expect(
      await agentSessionSendBodyFingerprint('sess-1', {
        ...plain,
        typedBy: 'phone',
        from: { name: 'x' },
        itemOwner: { id: 'b' }
      })
    ).toBe(expected)
  })
})

describe('text append reader', () => {
  const msg = (itemId: string, text: string, extra: Record<string, unknown> = {}) => ({
    itemId,
    sequence: 1,
    body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text }] },
    ...extra
  })
  const tool = (itemId: string, head: string, state = 'running', extra = {}) => ({
    itemId,
    body: { kind: 'tool-call', name: 't', state, output: { head }, input: {} },
    ...extra
  })
  const snapshot = (items: unknown[], epoch = 'e1') => ({
    type: 'snapshot',
    page: { epoch, items }
  })
  const batch = (items: unknown[], epoch = 'e1', removedItemIds: string[] = []) => ({
    type: 'batch',
    batch: { cursor: { epoch, sequence: 9 }, items, removedItemIds }
  })
  const textOf = (frame: unknown, i = 0): string => {
    const item = (frame as { batch: { items: Array<{ body: { blocks: Array<{ text: string }> } }> } })
      .batch.items[i]!
    return item.body.blocks[0]!.text
  }

  it('rebuilds a reply from a delta', () => {
    const r = createTextAppendReader()
    expect(r.read(snapshot([msg('a', 'Hel')])).ok).toBe(true)
    const out = r.read(batch([msg('a', '', { textAppend: { from: 3, text: 'lo' } })]))
    expect(out.ok && textOf(out.frame)).toBe('Hello')
    const next = r.read(batch([msg('a', '', { textAppend: { from: 5, text: '!' } })]))
    expect(next.ok && textOf(next.frame)).toBe('Hello!')
  })

  it('reports a mismatch on a wrong offset, a missing base, or non-empty wire text', () => {
    const r = createTextAppendReader()
    r.read(snapshot([msg('a', 'Hel')]))
    expect(r.read(batch([msg('a', '', { textAppend: { from: 2, text: 'x' } })])).ok).toBe(false)
    expect(r.read(batch([msg('zz', '', { textAppend: { from: 0, text: 'x' } })])).ok).toBe(false)
    expect(r.read(batch([msg('a', 'x', { textAppend: { from: 3, text: 'y' } })])).ok).toBe(false)
  })

  it('evicts the oldest base past 8 replies', () => {
    const r = createTextAppendReader()
    r.read(snapshot(Array.from({ length: 9 }, (_, i) => msg(`m${i}`, 'x'))))
    expect(r.holds('m0')).toBe(false)
    expect(r.holds('m1')).toBe(true)
    expect(r.read(batch([msg('m0', '', { textAppend: { from: 1, text: 'y' } })])).ok).toBe(false)
    const ok = r.read(batch([msg('m8', '', { textAppend: { from: 1, text: 'y' } })]))
    expect(ok.ok && textOf(ok.frame)).toBe('xy')
  })

  it('allows 16 bases with tool output append', () => {
    const r = createTextAppendReader({ toolOutputAppend: true })
    r.read(snapshot(Array.from({ length: 17 }, (_, i) => msg(`m${i}`, 'x'))))
    expect(r.holds('m0')).toBe(false)
    expect(r.holds('m1')).toBe(true)
  })

  it('clears bases on snapshot, reset and epoch change', () => {
    const r = createTextAppendReader()
    r.read(snapshot([msg('a', 'Hel')]))
    r.read({ type: 'reset', page: { epoch: 'e1', items: [] } })
    expect(r.holds('a')).toBe(false)
    r.read(snapshot([msg('a', 'Hel')]))
    r.read(batch([], 'e2'))
    expect(r.holds('a')).toBe(false)
    expect(r.read(batch([msg('a', '', { textAppend: { from: 3, text: 'x' } })], 'e2')).ok).toBe(
      false
    )
  })

  it('drops removed ids and finished rows', () => {
    const r = createTextAppendReader()
    r.read(snapshot([msg('a', 'Hel'), msg('b', 'Hi')]))
    r.read(batch([], 'e1', ['a']))
    expect(r.holds('a')).toBe(false)
    const done = msg('b', 'Hi!')
    ;(done.body as Record<string, unknown>).completedAt = 5
    r.read(batch([done]))
    expect(r.holds('b')).toBe(false)
  })

  it('applies tool output deltas only with toolOutputAppend', () => {
    const on = createTextAppendReader({ toolOutputAppend: true })
    on.read(snapshot([tool('t1', 'ab')]))
    const out = on.read(batch([tool('t1', '', 'running', { textAppend: { from: 2, text: 'cd' } })]))
    const head = (
      out as { ok: true; frame: { batch: { items: Array<{ body: { output: { head: string } } }> } } }
    ).frame.batch.items[0]!.body.output.head
    expect(head).toBe('abcd')

    const off = createTextAppendReader()
    off.read(snapshot([tool('t1', 'ab')]))
    expect(
      off.read(batch([tool('t1', '', 'running', { textAppend: { from: 2, text: 'cd' } })])).ok
    ).toBe(false)
  })
})
