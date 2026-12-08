import { describe, expect, it } from 'vitest'
import { addSavedPrompt, insertSavedPrompt, MAX_SAVED_PROMPTS, readSavedPrompts, writeSavedPrompts } from '../src/workbench/agent-chat/composer/promptLibrary'

describe('saved prompts', () => {
  it('deduplicates and caps saved prompts without changing draft text', () => {
    const first = addSavedPrompt([], 'review this', 1)
    expect(addSavedPrompt(first, 'review this', 2)).toEqual([{text: 'review this', savedAt: 2}])
    expect(addSavedPrompt(first, '   ', 3)).toEqual(first)
    const many = Array.from({length: MAX_SAVED_PROMPTS}, (_, i) => ({text: String(i), savedAt: i}))
    expect(addSavedPrompt(many, 'new', 100)).toHaveLength(MAX_SAVED_PROMPTS)
  })
  it('inserts at the caret without discarding unsent content', () => {
    expect(insertSavedPrompt('beforeafter', 6, 'saved')).toEqual({text: 'before\n\nsaved\n\nafter', caret: 13})
    expect(insertSavedPrompt('', 0, 'saved')).toEqual({text: 'saved', caret: 5})
  })
  it('recovers from malformed or unavailable storage', () => {
    expect(readSavedPrompts(null)).toEqual([])
    expect(writeSavedPrompts(null, [])).toBe(false)
    expect(readSavedPrompts({getItem: () => 'bad json', setItem() {}, removeItem() {}})).toEqual([])
  })
})
