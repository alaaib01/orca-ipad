import { describe, expect, it } from 'vitest'
import {
  OUTLINE_MAX_TICKS,
  activeOutlineId,
  buildOutline,
  rowIndexOfItem,
  sameOutline,
  sampleTicks,
  type OutlineItem
} from '../src/workbench/agent-chat/transcript/outline'
import { buildTranscript } from '../src/workbench/agent-chat/transcript/turns'
import type { ProjectedTimelineItem } from '../src/workbench/agent-chat/types'

let seq = 0
const msg = (role: 'user' | 'assistant', itemId: string, text: string, extra = {}): ProjectedTimelineItem => ({
  kind: 'message',
  itemId,
  sequence: seq++,
  observedAt: 1000 + seq,
  role,
  text,
  ...extra
})
const turn = (itemId: string, state = 'completed'): ProjectedTimelineItem => ({
  kind: 'turn',
  itemId,
  sequence: seq++,
  observedAt: 1000 + seq,
  turnId: itemId,
  state
})

describe('message outline', () => {
  const items = [
    msg('user', 'u1', '  first\n prompt  '),
    turn('t1'),
    msg('assistant', 'a1', 'answer'),
    msg('user', 'u2', 'second', { images: [{ path: '/x.png' }] }),
    msg('user', 'u3', '', { images: [{ path: '/y.png' }] }),
    msg('user', 'bad', 'never sent', { failed: true }),
    msg('user', 'empty', '   ')
  ]
  const { rows } = buildTranscript(items)

  it('lists user prompts only, collapsed, skipping failed and empty ones', () => {
    const outline = buildOutline(rows)
    expect(outline.map((o) => o.id)).toEqual(['u1', 'u2', 'u3'])
    expect(outline[0].text).toBe('first prompt')
    expect(outline[1].hasImages).toBe(true)
    expect(outline[2].text).toBe('')
  })

  it('finds the row of any item, including a tool call in a run', () => {
    expect(rowIndexOfItem(rows, 'a1')).toBeGreaterThanOrEqual(0)
    expect(rowIndexOfItem(rows, 'u2')).toBe(buildOutline(rows)[1].rowIndex)
    expect(rowIndexOfItem(rows, 'missing')).toBe(-1)
  })

  it('highlights the prompt in view, the newest at the bottom', () => {
    const o = buildOutline(rows)
    expect(activeOutlineId(o, o[1].rowIndex, false)).toBe('u2')
    expect(activeOutlineId(o, o[1].rowIndex + 0, true)).toBe('u3')
    expect(activeOutlineId(o, -1, false)).toBe('u1')
    expect(activeOutlineId([], 3, false)).toBeNull()
  })

  it('keeps both ends and the active tick when sampling a long thread', () => {
    const many: OutlineItem[] = Array.from({ length: 200 }, (_, i) => ({
      id: `m${i}`,
      rowIndex: i,
      text: `p${i}`,
      hasImages: false,
      observedAt: 0
    }))
    const ticks = sampleTicks(many, ['m77'])
    expect(ticks.length).toBeLessThanOrEqual(OUTLINE_MAX_TICKS)
    expect(ticks[0].id).toBe('m0')
    expect(ticks[ticks.length - 1].id).toBe('m199')
    expect(ticks.map((t) => t.id)).toContain('m77')
    expect(sampleTicks(many.slice(0, 5))).toHaveLength(5)
  })

  it('recognises an unchanged outline', () => {
    const a = buildOutline(rows)
    expect(sameOutline(a, buildOutline(rows))).toBe(true)
    expect(sameOutline(a, a.slice(1))).toBe(false)
  })
})
