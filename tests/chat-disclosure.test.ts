import { describe, expect, it } from 'vitest'
import { reasoningOpen, reasoningPreview, toolRunOpen } from '../src/workbench/agent-chat/transcript/disclosure'

describe('chat disclosure defaults', () => {
  it('keeps a tool run closed regardless of streaming state, and opens it for a search reveal', () => {
    expect(toolRunOpen(null, false)).toBe(false)
    expect(toolRunOpen(null, true)).toBe(true)
  })

  it('preserves the user toggle over any default', () => {
    expect(toolRunOpen(false, true)).toBe(false)
    expect(toolRunOpen(true, false)).toBe(true)
    expect(reasoningOpen(true)).toBe(true)
    expect(reasoningOpen(false)).toBe(false)
  })

  it('keeps reasoning closed until the user opens it', () => {
    expect(reasoningOpen(null)).toBe(false)
  })

  it('previews the latest words while a thought streams and the start once settled', () => {
    const text = `${'a '.repeat(80)}tail end`
    expect(reasoningPreview(text, true).startsWith('…')).toBe(true)
    expect(reasoningPreview(text, true).endsWith('tail end')).toBe(true)
    expect(reasoningPreview(text, false).startsWith('a a')).toBe(true)
    expect(reasoningPreview(text, false).endsWith('…')).toBe(true)
    expect(reasoningPreview('short  thought', true)).toBe('short thought')
    expect(reasoningPreview('short  thought', false)).toBe('short thought')
  })
})
