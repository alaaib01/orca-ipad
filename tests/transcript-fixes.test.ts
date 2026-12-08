import { describe, expect, it } from 'vitest'
import {
  batchCompensation,
  layoutRows,
  mountedIndexesForWindows,
  pruneMeasured,
  rowKeyOfNode,
  sameViewWindows,
  viewWindows
} from '../src/workbench/agent-chat/transcript/windowing'
import {
  initialPacedReveal,
  isRevealing,
  pacedMemoryKey,
  receive,
  rememberReveal,
  revealAll,
  revealFromStart,
  type PacedReveal
} from '../src/workbench/agent-chat/transcript/pacedText'
import { createSlotLimiter } from '../src/workbench/agent-chat/transcript/chatImage'
import { trapTabIndex } from '../src/workbench/agent-chat/transcript/galleryMath'
import { isWidePane } from '../src/workbench/agent-chat/transcript/OutlineRail'

describe('focus pins its row', () => {
  it('reads the row key from the focused element', () => {
    const el = { closest: (s: string) => (s === '[data-row-id]' ? { dataset: { rowId: 'row-9' } } : null) }
    expect(rowKeyOfNode(el)).toBe('row-9')
    expect(rowKeyOfNode({ closest: () => null })).toBeNull()
    expect(rowKeyOfNode(null)).toBeNull()
  })

  it('keeps a pinned far-away row mounted next to the visible window', () => {
    const keys = Array.from({ length: 200 }, (_, i) => `r${i}`)
    const layout = layoutRows(keys, new Map())
    const windows = viewWindows({ scrollTop: 0, base: 0, clientHeight: 600, total: layout.total, stuckToBottom: false })
    const without = mountedIndexesForWindows(layout, windows, keys.length, [])
    const withFocus = mountedIndexesForWindows(layout, windows, keys.length, [keys.indexOf('r150')])
    expect(without).not.toContain(150)
    expect(withFocus).toContain(150)
  })
})

describe('window while pinned to the bottom', () => {
  it('windows the current scroll position as well as the bottom, so a smooth jump never shows a blank spacer', () => {
    const keys = Array.from({ length: 200 }, (_, i) => `r${i}`)
    const layout = layoutRows(keys, new Map())
    const w = viewWindows({ scrollTop: 2000, base: 0, clientHeight: 600, total: layout.total, stuckToBottom: true })
    expect(w).toHaveLength(2)
    expect(w[0].top).toBeLessThanOrEqual(2000)
    expect(w[0].bottom).toBeGreaterThanOrEqual(2600)
    expect(w[1].bottom).toBeGreaterThanOrEqual(layout.total)
    const mounted = mountedIndexesForWindows(layout, w, keys.length, [])
    const rowAtScroll = Math.floor(2000 / (120 + 14))
    expect(mounted).toContain(rowAtScroll)
    expect(mounted).toContain(199)
  })

  it('is a single band when not pinned or already at the bottom', () => {
    expect(viewWindows({ scrollTop: 100, base: 0, clientHeight: 600, total: 5000, stuckToBottom: false })).toHaveLength(1)
    expect(viewWindows({ scrollTop: 4400, base: 0, clientHeight: 600, total: 5000, stuckToBottom: true })).toHaveLength(1)
    expect(sameViewWindows([{ top: 0, bottom: 1 }], [{ top: 0, bottom: 1 }])).toBe(true)
    expect(sameViewWindows([{ top: 0, bottom: 1 }], [{ top: 0, bottom: 2 }])).toBe(false)
  })
})

describe('row measurement compensation', () => {
  const keys = ['a', 'b', 'c', 'd']
  it('sums the corrections of every row above the viewport, each against the live measurements', () => {
    const measured = new Map([['a', 100]])
    // a: 100 -> 160 (+60), b: unmeasured estimate 120 -> 80 (-40), both end above viewportTop 400.
    const delta = batchCompensation(keys, measured, new Map([['a', 160], ['b', 80]]), 400, false)
    expect(delta).toBe(60 - 40)
  })

  it('ignores rows at or below the viewport top and does nothing while pinned to the bottom', () => {
    const updates = new Map([['c', 500]])
    expect(batchCompensation(keys, new Map(), updates, 100, false)).toBe(0)
    expect(batchCompensation(keys, new Map(), new Map([['a', 500]]), 10_000, true)).toBe(0)
  })

  it('uses the measurement map as it is, not a layout from before earlier batches', () => {
    // After an earlier batch measured a at 300, b starts at 314; a viewport top of 330 lies inside b.
    const measured = new Map([['a', 300]])
    expect(batchCompensation(keys, measured, new Map([['b', 200]]), 330, false)).toBe(0)
    // With a stale (all-estimate) layout b would end at 268 <= 330 and wrongly compensate.
    expect(batchCompensation(keys, new Map(), new Map([['b', 200]]), 330, false)).not.toBe(0)
  })

  it('prunes measurements of rows that no longer exist', () => {
    const measured = new Map([['a', 1], ['gone', 2]])
    expect(pruneMeasured(measured, ['a', 'b'])).toBe(true)
    expect([...measured.keys()]).toEqual(['a'])
    expect(pruneMeasured(measured, ['a'])).toBe(false)
  })
})

describe('paced text memory', () => {
  it('keys by session and item', () => {
    expect(pacedMemoryKey('s1', 'i')).not.toBe(pacedMemoryKey('s2', 'i'))
    expect(pacedMemoryKey(null, 'i')).toBe(pacedMemoryKey(undefined, 'i'))
  })

  it('a caught-up streaming row that remounts shows all its text, not an empty start', () => {
    const memory = new Map<string, PacedReveal>()
    const key = pacedMemoryKey('s', 'm')
    const caughtUp = revealAll('hello world')
    rememberReveal(memory, key, caughtUp, true)
    expect(memory.has(key)).toBe(true)
    const remounted = initialPacedReveal(memory.get(key), 'hello world', true, true, false, 1000)
    expect(remounted.shown).toBe('hello world'.length)
    expect(isRevealing(remounted)).toBe(false)
    // Without the memory the same live row would restart from empty.
    expect(initialPacedReveal(undefined, 'hello world', true, true, false, 1000).shown).toBe(0)
  })

  it('resumes a behind row where it was and forgets rows that stopped streaming', () => {
    const memory = new Map<string, PacedReveal>()
    const behind = receive(revealFromStart('one two', 0), 'one two three', true, false, 10)
    rememberReveal(memory, 'k', behind, true)
    const again = initialPacedReveal(memory.get('k'), 'one two three', true, false, false, 20)
    expect(again.shown).toBeGreaterThanOrEqual(behind.shown)
    rememberReveal(memory, 'k', again, false)
    expect(memory.has('k')).toBe(false)
  })

  it('drops the oldest entries past the cap', () => {
    const memory = new Map<string, PacedReveal>()
    for (let i = 0; i < 5; i++) rememberReveal(memory, `k${i}`, revealAll('x'), true, 3)
    expect([...memory.keys()]).toEqual(['k2', 'k3', 'k4'])
  })
})

describe('image read limiter', () => {
  it('never runs more than two reads at once, even as slots hand over', async () => {
    const limit = createSlotLimiter(2)
    let running = 0
    let peak = 0
    let finished = 0
    const gates: Array<() => void> = []
    const task = () =>
      limit(async () => {
        running += 1
        peak = Math.max(peak, running)
        await new Promise<void>((resolve) => gates.push(resolve))
        running -= 1
        finished += 1
      })
    const all = [task(), task(), task(), task(), task()]
    await Promise.resolve()
    expect(running).toBe(2)
    // Finish one read and, in the same turn, start a new one: the handed-over slot stays counted.
    gates.shift()?.()
    const late = task()
    for (let i = 0; i < 6; i++) await Promise.resolve()
    expect(running).toBeLessThanOrEqual(2)
    while (finished < 6) {
      gates.shift()?.()
      await Promise.resolve()
    }
    await Promise.all([...all, late])
    expect(peak).toBe(2)
  })
})

describe('viewer and outline helpers', () => {
  it('Tab cycles inside the viewer', () => {
    expect(trapTabIndex(3, 2, false)).toBe(0)
    expect(trapTabIndex(3, 0, true)).toBe(2)
    expect(trapTabIndex(3, -1, false)).toBe(0)
    expect(trapTabIndex(3, -1, true)).toBe(2)
    expect(trapTabIndex(0, -1, false)).toBe(-1)
  })

  it('the rail follows the pane width, not the window', () => {
    expect(isWidePane(1200)).toBe(true)
    expect(isWidePane(1024)).toBe(true)
    expect(isWidePane(800)).toBe(true)
    expect(isWidePane(799)).toBe(false)
  })
})
