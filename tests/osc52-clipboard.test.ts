import { describe, expect, it, vi } from 'vitest'
import { createOsc52Handler, parseOsc52 } from '../src/workbench/osc52Clipboard'

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')
const flush = () => new Promise<void>((r) => queueMicrotask(r))

describe('parseOsc52', () => {
  it('decodes a clipboard write, including UTF-8 and multi-line text', () => {
    expect(parseOsc52(`c;${b64('héllo\nworld ✓')}`)).toEqual({ kind: 'write', text: 'héllo\nworld ✓' })
  })

  it('treats an empty selection (tmux) and other kinds as clipboard writes', () => {
    expect(parseOsc52(`;${b64('x')}`)).toEqual({ kind: 'write', text: 'x' })
    expect(parseOsc52(`p;${b64('y')}`)).toEqual({ kind: 'write', text: 'y' })
  })

  it('accepts line-wrapped base64', () => {
    const wrapped = b64('a longer payload').replace(/(.{8})/g, '$1\n')
    expect(parseOsc52(`c;${wrapped}`)).toEqual({ kind: 'write', text: 'a longer payload' })
  })

  it('never answers clipboard queries', () => {
    expect(parseOsc52('c;?')).toEqual({ kind: 'query' })
  })

  it('rejects malformed, empty, unknown-kind and oversized payloads', () => {
    expect(parseOsc52('nosemicolon').kind).toBe('invalid')
    expect(parseOsc52('c;').kind).toBe('invalid')
    expect(parseOsc52('c;not*base64').kind).toBe('invalid')
    expect(parseOsc52(`z;${b64('x')}`).kind).toBe('invalid')
    expect(parseOsc52(`c;${'A'.repeat(128 * 1024 + 4)}`).kind).toBe('invalid')
  })
})

describe('createOsc52Handler', () => {
  it('writes the decoded text to the clipboard and reports the sequence handled', async () => {
    const write = vi.fn()
    const handler = createOsc52Handler({ writeClipboardText: write })
    expect(handler(`c;${b64('copied')}`)).toBe(true)
    await flush()
    expect(write).toHaveBeenCalledExactlyOnceWith('copied')
  })

  it('coalesces a burst of writes to the last one', async () => {
    const write = vi.fn()
    const handler = createOsc52Handler({ writeClipboardText: write })
    handler(`c;${b64('one')}`)
    handler(`c;${b64('two')}`)
    await flush()
    expect(write).toHaveBeenCalledExactlyOnceWith('two')
  })

  it('skips writes while a snapshot replays, and ignores queries', async () => {
    const write = vi.fn()
    let replaying = true
    const handler = createOsc52Handler({ writeClipboardText: write, isReplaying: () => replaying })
    expect(handler(`c;${b64('old')}`)).toBe(true)
    replaying = false
    expect(handler('c;?')).toBe(true)
    await flush()
    expect(write).not.toHaveBeenCalled()
  })

  it('swallows clipboard bridge failures', async () => {
    const handler = createOsc52Handler({
      writeClipboardText: () => Promise.reject(new Error('no bridge'))
    })
    handler(`c;${b64('x')}`)
    await flush()
    await flush()
  })
})
