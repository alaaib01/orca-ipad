import { describe, expect, it } from 'vitest'
import { createReadingPositions } from '../src/workbench/agent-chat/transcript/readingPosition'

describe('reading positions', () => {
  it('preserves independent chat anchors and clears the live tail', () => {
    const cache = createReadingPositions()
    cache.remember('a', {id: 'row-a', top: -20})
    cache.remember('b', {id: 'row-b', top: 15})
    expect(cache.read('a')).toEqual({id: 'row-a', top: -20})
    expect(cache.read('b')).toEqual({id: 'row-b', top: 15})
    cache.remember('a', null)
    expect(cache.read('a')).toBeNull()
  })
  it('bounds entries and ignores invalid anchors', () => {
    const cache = createReadingPositions(2)
    for (const id of ['a', 'b', 'c']) cache.remember(id, {id, top: 0})
    expect(cache.read('a')).toBeNull()
    expect(cache.read('c')).toEqual({id: 'c', top: 0})
    cache.remember('c', {id: 'c', top: NaN})
    expect(cache.read('c')).toBeNull()
  })
})
