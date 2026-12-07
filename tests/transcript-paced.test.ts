import { describe, expect, it } from 'vitest'
import {
  REVEAL_DELAY_MS,
  advance,
  arrive,
  isRevealing,
  pacedTextEnd,
  receive,
  revealAll,
  revealFromStart
} from '../src/workbench/agent-chat/transcript/pacedText'

describe('paced reveal', () => {
  it('holds a partial last word while text is still arriving', () => {
    expect(pacedTextEnd('hello wor', 6, true)).toBe(6)
    expect(pacedTextEnd('hello wor', 6, false)).toBe(9)
    expect(pacedTextEnd('hello world', 0, true)).toBe(5)
  })

  it('reveals an arrival gradually over the delay, never ahead of it', () => {
    const start = revealFromStart('one two three four five six', 0)
    const half = advance(start, REVEAL_DELAY_MS / 2)
    expect(half.shown).toBeGreaterThan(0)
    expect(half.shown).toBeLessThan(start.source.length)
    const done = advance(half, REVEAL_DELAY_MS)
    expect(done.shown).toBe(start.source.length)
    expect(isRevealing(done)).toBe(false)
  })

  it('catches up on its own when far behind: every arrival has its own deadline', () => {
    let r = revealFromStart('a '.repeat(10), 0)
    for (let i = 1; i <= 20; i++) r = arrive(r, r.source + 'b '.repeat(10), i * 10)
    const later = advance(r, 20 * 10 + REVEAL_DELAY_MS)
    expect(later.shown).toBe(later.source.length)
  })

  it('shows replaced (non-appended) text at once', () => {
    const r = arrive(revealFromStart('abc def', 0), 'totally different', 5)
    expect(r.shown).toBe('totally different'.length)
  })

  it('shows everything at once when the turn ends or motion is reduced', () => {
    const behind = revealFromStart('word '.repeat(50), 0)
    expect(isRevealing(behind)).toBe(true)
    const ended = receive(behind, behind.source, false, false, 10)
    expect(ended.shown).toBe(ended.source.length)
    const reduced = receive(revealAll('x'), 'x y z', true, true, 10)
    expect(reduced.shown).toBe(5)
  })

  it('takes streamed growth as arrivals', () => {
    let r = revealAll('hello ')
    r = receive(r, 'hello world and more', true, false, 100)
    expect(r.shown).toBeLessThan(r.source.length)
    expect(r.source).toBe('hello world and more')
  })
})
