import { describe, expect, it } from 'vitest'
import {
  MAX_CHUNK_SAMPLES,
  MAX_DICTATION_AUDIO_CHUNK_BASE64_LENGTH,
  Resampler,
  audioLevel,
  encodePcm16Base64,
  floatToPcm16,
  pcm16ToBytes,
  takePendingAudio
} from '../src/workbench/agent-chat/composer/dictation/pcm'
import {
  createHostDictation,
  dictationErrorMessage,
  finishTimeoutMs
} from '../src/workbench/agent-chat/composer/dictation/hostDictation'
import {
  formatElapsed,
  gateFromSetup,
  insertAtCaret,
  levelBars
} from '../src/workbench/agent-chat/composer/dictation/dictationLogic'
import {
  findSupportFor,
  forgetFindRefusals,
  rememberFindRefusal
} from '../src/workbench/agent-chat/session/hostFind'

describe('pcm', () => {
  it('encodes little-endian 16-bit with clipping', () => {
    const pcm = floatToPcm16(Float32Array.from([0, 1, -1, 2, -2, 0.5]))
    expect(Array.from(pcm)).toEqual([0, 32767, -32767, 32767, -32767, 16384])
    expect(Array.from(pcm16ToBytes(Int16Array.from([1, -2])))).toEqual([1, 0, 0xfe, 0xff])
    expect(encodePcm16Base64(Float32Array.from([0, 0]))).toBe('AAAAAA==')
  })

  it('keeps a full chunk inside the host base64 limit', () => {
    const full = encodePcm16Base64(new Float32Array(MAX_CHUNK_SAMPLES))
    expect(full.length).toBeLessThanOrEqual(MAX_DICTATION_AUDIO_CHUNK_BASE64_LENGTH)
  })

  it('splits pending audio at 5 seconds and keeps the rest pending', () => {
    const a = new Float32Array(MAX_CHUNK_SAMPLES - 10).fill(1)
    const b = new Float32Array(30).fill(2)
    const taken = takePendingAudio([a, b])
    expect(taken?.audio.length).toBe(MAX_CHUNK_SAMPLES)
    expect(taken?.rest.map((c) => c.length)).toEqual([20])
    expect(takePendingAudio([])).toBeNull()
    expect(takePendingAudio([b])?.rest).toEqual([])
  })

  it('resamples 48 kHz to 16 kHz with the right length across block borders', () => {
    const r = new Resampler(48_000)
    const ramp = (from: number, n: number) => Float32Array.from({ length: n }, (_, i) => (from + i) / 1000)
    const out = [r.process(ramp(0, 480)), r.process(ramp(480, 480)), r.process(ramp(960, 480))]
    const joined = Array.from(out.flatMap((o) => Array.from(o)))
    expect(joined.length).toBe(480)
    // A ramp stays a ramp: no discontinuity at the block borders.
    for (let i = 1; i < joined.length; i += 1) {
      expect((joined[i] ?? 0) - (joined[i - 1] ?? 0)).toBeCloseTo(3 / 1000, 5)
    }
  })

  it('passes 16 kHz through and rejects a bad rate', () => {
    const input = Float32Array.from([0.1, 0.2])
    expect(Array.from(new Resampler(16_000).process(input))).toEqual(Array.from(input))
    expect(() => new Resampler(0)).toThrow()
  })

  it('measures level', () => {
    expect(audioLevel(new Float32Array(0))).toBe(0)
    expect(audioLevel(new Float32Array(10))).toBe(0)
    expect(audioLevel(new Float32Array(10).fill(0.5))).toBe(1)
  })
})

describe('host dictation', () => {
  function harness(handlers: Partial<Record<string, (params: unknown) => unknown>> = {}) {
    const calls: Array<{ method: string; params: Record<string, unknown>; timeoutMs?: number }> = []
    const events: string[] = []
    const call = (async (method: string, params: unknown, timeoutMs?: number) => {
      calls.push({ method, params: params as Record<string, unknown>, timeoutMs })
      const handler = handlers[method]
      if (handler) return handler(params)
      return method === 'speech.dictation.finish' ? { text: 'hello world' } : {}
    }) as Parameters<typeof createHostDictation>[0]
    const dictation = createHostDictation(
      call,
      {
        onPartial: (t) => events.push(`partial:${t}`),
        onFinal: (t) => events.push(`final:${t}`),
        onError: (m) => events.push(`error:${m}`),
        onStopped: () => events.push('stopped')
      },
      { id: 'd1', worktreeId: 'wt' }
    )
    return { dictation, calls, events }
  }
  const block = () => new Float32Array(1600)

  it('starts, streams numbered chunks, finishes and reports once', async () => {
    const { dictation, calls, events } = harness({
      'speech.dictation.chunk': () => ({ text: 'hello' })
    })
    await dictation.start()
    dictation.feed(block(), 16_000)
    await new Promise((r) => setTimeout(r, 0))
    dictation.feed(block(), 16_000)
    await dictation.stop()
    const methods = calls.map((c) => c.method)
    expect(methods[0]).toBe('speech.dictation.start')
    expect(calls[0]?.params).toEqual({ dictationId: 'd1', worktreeId: 'wt' })
    const chunks = calls.filter((c) => c.method === 'speech.dictation.chunk')
    expect(chunks.map((c) => c.params.seq)).toEqual([0, 1])
    expect(chunks[0]?.params.sampleRate).toBe(16_000)
    expect(methods.at(-1)).toBe('speech.dictation.finish')
    expect(calls.at(-1)?.timeoutMs).toBe(finishTimeoutMs(0.2))
    expect(events).toEqual(['partial:hello', 'final:hello world', 'stopped'])
  })

  it('batches audio captured while a chunk is in flight', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => (release = r))
    const { dictation, calls } = harness({
      'speech.dictation.chunk': () => gate.then(() => ({}))
    })
    await dictation.start()
    dictation.feed(block(), 16_000)
    dictation.feed(block(), 16_000)
    dictation.feed(block(), 16_000)
    release()
    await dictation.stop()
    const chunks = calls.filter((c) => c.method === 'speech.dictation.chunk')
    expect(chunks).toHaveLength(2)
  })

  it('keeps the text so far when a chunk fails, and cancels on the host', async () => {
    let n = 0
    const { dictation, calls, events } = harness({
      'speech.dictation.chunk': () => {
        if (n++ === 0) return { text: 'partly' }
        throw new Error('dictation_stream_closing')
      }
    })
    await dictation.start()
    dictation.feed(block(), 16_000)
    await new Promise((r) => setTimeout(r, 0))
    dictation.feed(block(), 16_000)
    await new Promise((r) => setTimeout(r, 0))
    await dictation.stop()
    expect(events).toContain('final:partly')
    expect(events.find((e) => e.startsWith('error:'))).toContain('lost its connection')
    expect(calls.some((c) => c.method === 'speech.dictation.cancel')).toBe(true)
    expect(calls.some((c) => c.method === 'speech.dictation.finish')).toBe(false)
    expect(events.at(-1)).toBe('stopped')
  })

  it('cancel tells the host, drops audio and stops once', async () => {
    const { dictation, calls, events } = harness()
    await dictation.start()
    await dictation.cancel()
    dictation.feed(block(), 16_000)
    await dictation.cancel()
    expect(calls.map((c) => c.method)).toEqual(['speech.dictation.start', 'speech.dictation.cancel'])
    expect(events).toEqual(['stopped'])
  })

  it('reports a failed start and releases the host slot', async () => {
    const { dictation, calls } = harness({
      'speech.dictation.start': () => {
        throw new Error('voice_dictation_disabled')
      }
    })
    await expect(dictation.start()).rejects.toThrow('voice_dictation_disabled')
    expect(calls.map((c) => c.method)).toEqual(['speech.dictation.start', 'speech.dictation.cancel'])
  })

  it('names host refusals in words', () => {
    expect(dictationErrorMessage(new Error('voice_dictation_disabled'))).toContain('off on the computer')
    expect(dictationErrorMessage(new Error('voice_model_not_ready:downloading'))).toContain('not ready')
    expect(dictationErrorMessage(new Error('something odd'))).toBe('something odd')
  })

  it('scales the finish deadline with the audio sent', () => {
    expect(finishTimeoutMs(0)).toBe(75_000)
    expect(finishTimeoutMs(600)).toBeGreaterThan(finishTimeoutMs(60))
  })
})

describe('dictation logic', () => {
  const model = { id: 'm', label: 'Parakeet', status: 'ready' }
  it('shows no mic when the host gave no setup, and explains each not-ready state', () => {
    expect(gateFromSetup(null)).toEqual({ available: false })
    expect(gateFromSetup({ enabled: false, selectedModelId: 'm', models: [model] })).toMatchObject({
      available: true,
      ready: false
    })
    expect(gateFromSetup({ enabled: true, selectedModelId: '', models: [model] })).toMatchObject({
      ready: false
    })
    const downloading = gateFromSetup({
      enabled: true,
      selectedModelId: 'm',
      models: [{ ...model, status: 'downloading' }]
    })
    expect(downloading).toMatchObject({ ready: false })
    expect('reason' in downloading && downloading.reason).toContain('Parakeet')
    expect(gateFromSetup({ enabled: true, selectedModelId: 'm', models: [model] })).toEqual({
      available: true,
      ready: true
    })
  })

  it('inserts at the caret with spacing and over a selection', () => {
    expect(insertAtCaret('', 0, 0, ' hi ')).toEqual({ value: 'hi', caret: 2 })
    expect(insertAtCaret('abc', 3, 3, 'def')).toEqual({ value: 'abc def', caret: 7 })
    expect(insertAtCaret('ab cd', 3, 3, 'x')).toEqual({ value: 'ab x cd', caret: 5 })
    expect(insertAtCaret('ab\ncd', 3, 3, 'x')).toEqual({ value: 'ab\nx cd', caret: 5 })
    expect(insertAtCaret('keep OLD end', 5, 8, 'new')).toEqual({ value: 'keep new end', caret: 8 })
    expect(insertAtCaret('abc', 1, 1, '  ')).toEqual({ value: 'abc', caret: 1 })
    expect(insertAtCaret('abc', 99, 99, 'x').value).toBe('abc x')
  })

  it('maps level to bars and formats elapsed time', () => {
    expect(levelBars(0)).toBe(0)
    expect(levelBars(0.01)).toBe(1)
    expect(levelBars(1)).toBe(4)
    expect(formatElapsed(65_900)).toBe('1:05')
  })
})

describe('host find refusal memory', () => {
  it('remembers a refusal per session', () => {
    forgetFindRefusals()
    expect(findSupportFor('s1')).toBe('unknown')
    rememberFindRefusal('s1')
    expect(findSupportFor('s1')).toBe('unsupported')
    expect(findSupportFor('s2')).toBe('unknown')
    expect(findSupportFor(null)).toBe('unknown')
    forgetFindRefusals()
  })
})
