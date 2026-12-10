import { describe, expect, it } from 'vitest'
import {
  buildFileReview,
  contentWithDecisions,
  planForFile,
  type HunkDecision
} from '../src/pages/core/review/reviewHunks'
import { cardKey, notesMessage } from '../src/pages/core/review/reviewDeck'
import { createUnifiedDiff } from '../src/rpc'

const lines = (n: number, tag = 'l') => Array.from({ length: n }, (_, i) => `${tag}${i + 1}`)
const original = [...lines(20), ''].join('\n')
// Two separate edits far apart: line 2 changed, line 18 removed, a line added after 10.
const modifiedLines = lines(20)
modifiedLines[1] = 'CHANGED'
modifiedLines.splice(17, 1)
modifiedLines.splice(10, 0, 'ADDED')
const modified = [...modifiedLines, ''].join('\n')

describe('buildFileReview', () => {
  it('splits far-apart edits into separate cards with context', () => {
    const review = buildFileReview('a.ts', original, modified, 1)
    expect(review.hunks).toHaveLength(3)
    expect(review.hunks.map((h) => [h.added, h.removed])).toEqual([
      [1, 1],
      [1, 0],
      [0, 1]
    ])
    expect(review.hunks[0]!.lines[0]!.type).toBe(' ')
  })

  it('merges edits within twice the context', () => {
    // Gaps of 8 and 7 unchanged lines: context 3 keeps them apart, context 4 joins all three.
    expect(buildFileReview('a.ts', original, modified, 3).hunks).toHaveLength(3)
    expect(buildFileReview('a.ts', original, modified, 4).hunks).toHaveLength(1)
  })

  it('is empty for identical text', () => {
    expect(buildFileReview('a.ts', original, original).hunks).toEqual([])
  })
})

describe('contentWithDecisions', () => {
  const review = buildFileReview('a.ts', original, modified, 1)
  it('keeps everything or reverts everything', () => {
    expect(contentWithDecisions(review, new Set())).toBe(modified)
    expect(contentWithDecisions(review, new Set([0, 1, 2]))).toBe(original)
  })
  it('reverts only the discarded block', () => {
    const out = contentWithDecisions(review, new Set([1])).split('\n')
    expect(out).not.toContain('ADDED')
    expect(out).toContain('CHANGED')
    expect(out).not.toContain('l18')
  })
  it('handles a new file and a trailing newline change', () => {
    const created = buildFileReview('n.ts', '', 'x\n')
    expect(contentWithDecisions(created, new Set([0]))).toBe('')
    const eol = buildFileReview('e.ts', 'a\nb', 'a\nb\n')
    expect(contentWithDecisions(eol, new Set([0]))).toBe('a\nb')
  })
})

describe('planForFile', () => {
  const review = buildFileReview('a.ts', original, modified, 1)
  const plan = (pairs: Array<[number, HunkDecision]>) => planForFile(review, new Map(pairs)).action
  it('needs every block decided', () => {
    expect(plan([[0, 'keep']])).toBe('none')
  })
  it('stages, discards or partially applies', () => {
    expect(plan([[0, 'keep'], [1, 'keep'], [2, 'keep']])).toBe('stage')
    expect(plan([[0, 'discard'], [1, 'discard'], [2, 'discard']])).toBe('discard')
    expect(plan([[0, 'keep'], [1, 'discard'], [2, 'keep']])).toBe('partial')
  })
})

describe('createUnifiedDiff still matches after the line-diff extraction', () => {
  it('produces one hunk per change region', () => {
    const diff = createUnifiedDiff('a.ts', original, modified, 1)
    expect(diff.startsWith('--- a/a.ts\n+++ b/a.ts\n@@ ')).toBe(true)
    expect(diff.match(/^@@/gm)).toHaveLength(3)
  })
})

describe('review notes', () => {
  it('keys cards and lists notes with their lines', () => {
    expect(cardKey({ fileIdx: 2, hunkIdx: null })).toBe('2:file')
    const review = buildFileReview('a.ts', original, modified, 1)
    const msg = notesMessage([
      { path: 'a.ts', note: 'Rename this', hunk: review.hunks[0] },
      { path: 'b.png', note: 'Drop it' }
    ])
    expect(msg).toContain('1. a.ts:1: Rename this')
    expect(msg).toContain('+CHANGED')
    expect(msg).toContain('2. b.png: Drop it')
  })
})
