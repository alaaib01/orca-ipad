import { describe, expect, it, vi } from 'vitest'
import {
  createOptimisticSend,
  projectJournalItems
} from '../src/workbench/agent-chat/journalProjection'
import {
  applyPickerPick,
  commandRank,
  detectPickerToken,
  movePickerIndex,
  rankSlashItems
} from '../src/workbench/agent-chat/composer/pickerLogic'
import {
  SOFTWARE_KEYBOARD_MIN_PX,
  decideEnter,
  decideSoftwareKeyboard,
  enterKeyHintFor,
  isSoftwareKeyboardShowing
} from '../src/workbench/agent-chat/composer/enterKey'
import { collectUserHistory, stepHistory } from '../src/workbench/agent-chat/composer/historyRecall'
import {
  DRAFT_STORAGE_KEY,
  MAX_DRAFT_ENTRIES,
  draftKey,
  flushLatestDraft,
  installDraftFlushListeners,
  loadDraft,
  saveDraft,
  type DraftStorage
} from '../src/workbench/agent-chat/composer/draftStorage'

function memoryStorage(initial?: string): DraftStorage & { raw: () => string | null } {
  let value: string | null = initial ?? null
  return {
    getItem: () => value,
    setItem: (_k, v) => {
      value = v
    },
    removeItem: () => {
      value = null
    },
    raw: () => value
  }
}

describe('picker ranking', () => {
  const cmds = [
    { name: 'review', description: 'Review code', kind: 'command' as const },
    { name: 'preview', description: 'Show preview', kind: 'command' as const },
    { name: 'init', description: 'Set up a review file', kind: 'command' as const },
    { name: 'commit', aliases: ['rev-save'], kind: 'command' as const },
    { name: 'review-skill', kind: 'skill' as const },
    { name: 'clear', kind: 'command' as const }
  ]

  it('orders by name prefix, substring, alias, description', () => {
    const names = rankSlashItems(cmds, 'rev').map((c) => c.name)
    expect(names).toEqual(['review', 'preview', 'commit', 'init', 'review-skill'])
    expect(commandRank(cmds[3]!, 'rev')).toBe(2)
    expect(commandRank(cmds[2]!, 'rev')).toBe(3)
    expect(commandRank(cmds[5]!, 'zzz')).toBe(-1)
  })

  it('keeps skills below commands and caps each group', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({
      name: `a${i}`,
      kind: i % 2 ? ('skill' as const) : ('command' as const)
    }))
    const out = rankSlashItems(many, '', { commands: 2, skills: 1 })
    expect(out.map((c) => c.name)).toEqual(['a0', 'a2', 'a1'])
  })

  it('returns nothing for a query that matches nothing', () => {
    expect(rankSlashItems(cmds, 'qqqq')).toEqual([])
  })

  it('wraps highlight movement', () => {
    expect(movePickerIndex(0, -1, 3)).toBe(2)
    expect(movePickerIndex(2, 1, 3)).toBe(0)
    expect(movePickerIndex(0, 1, 0)).toBe(0)
  })
})

describe('token detection at the caret', () => {
  it('detects a draft-leading slash token as leading', () => {
    expect(detectPickerToken('/rev', 4)).toEqual({ kind: 'slash', query: 'rev', start: 0, leading: true })
  })

  it('detects a mid-prompt slash token that cannot dispatch', () => {
    expect(detectPickerToken('please run /co', 14)).toEqual({
      kind: 'slash',
      query: 'co',
      start: 11,
      leading: false
    })
  })

  it('ignores file paths and text after the caret', () => {
    expect(detectPickerToken('open src/a/b', 12)).toBeNull()
    expect(detectPickerToken('hello /cl more text', 9)).toMatchObject({ query: 'cl', start: 6 })
    expect(detectPickerToken('hello /cl more text', 19)).toBeNull()
  })

  it('detects @ mentions at the caret in the middle of the text', () => {
    expect(detectPickerToken('see @src/ap and more', 11)).toEqual({
      kind: 'mention',
      query: 'src/ap',
      start: 4,
      leading: false
    })
    expect(detectPickerToken('a@b', 3)).toBeNull()
  })

  it('replaces the token and the rest of the word at the caret', () => {
    expect(applyPickerPick('/co', 3, detectPickerToken('/co', 3), '/compact')).toEqual({
      text: '/compact ',
      caret: 9
    })
    const text = 'ask /cl please'
    const r = applyPickerPick(text, 7, detectPickerToken(text, 7), '/clear')
    expect(r.text).toBe('ask /clear please')
    const mid = 'see @sr tail'
    expect(applyPickerPick(mid, 7, detectPickerToken(mid, 7), '@src/a.ts')).toEqual({
      text: 'see @src/a.ts tail',
      caret: 14
    })
  })

  it('removes the token for a skill pick and inserts at the caret without a token', () => {
    const text = 'use /rev now'
    expect(applyPickerPick(text, 8, detectPickerToken(text, 8), '')).toEqual({ text: 'use now', caret: 4 })
    expect(applyPickerPick('hi', 2, null, '/clear')).toEqual({ text: 'hi /clear ', caret: 10 })
  })
})

describe('history recall', () => {
  const items = [
    { kind: 'message', role: 'user', text: 'one' },
    { kind: 'message', role: 'assistant', text: 'reply' },
    { kind: 'message', role: 'user', text: 'two' },
    { kind: 'message', role: 'user', text: 'two' },
    { kind: 'tool-call' },
    { kind: 'message', role: 'user', text: '   ' },
    { kind: 'message', role: 'user', text: 'three' }
  ]

  it('collects user prompts oldest first and collapses back-to-back duplicates', () => {
    expect(collectUserHistory(items)).toEqual(['one', 'two', 'three'])
  })

  it('steps older with ArrowUp, forward with ArrowDown, and clears past the newest', () => {
    const h = collectUserHistory(items)
    const a = stepHistory(h, -1, 'up')
    expect(a).toEqual({ index: 0, text: 'three' })
    const b = stepHistory(h, a!.index, 'up')
    expect(b).toEqual({ index: 1, text: 'two' })
    const c = stepHistory(h, 2, 'up')
    expect(c).toEqual({ index: 2, text: 'one' })
    expect(stepHistory(h, 2, 'up')).toEqual({ index: 2, text: 'one' })
    expect(stepHistory(h, 1, 'down')).toEqual({ index: 0, text: 'three' })
    expect(stepHistory(h, 0, 'down')).toEqual({ index: -1, text: '' })
    expect(stepHistory(h, -1, 'down')).toBeNull()
    expect(stepHistory([], -1, 'up')).toBeNull()
  })
})

describe('draft flush on background', () => {
  type Listener = () => void
  function fakeTarget() {
    const map = new Map<string, Set<Listener>>()
    return {
      addEventListener: (t: string, l: Listener) => {
        if (!map.has(t)) map.set(t, new Set())
        map.get(t)!.add(l)
      },
      removeEventListener: (t: string, l: Listener) => void map.get(t)?.delete(l),
      emit: (t: string) => map.get(t)?.forEach((l) => l()),
      count: () => [...map.values()].reduce((n, s) => n + s.size, 0)
    }
  }

  it('flushLatestDraft writes the pending text and skips an untouched empty composer', () => {
    const s = memoryStorage()
    expect(flushLatestDraft(s, { storageKey: 'tab:1', input: 'hi', skills: [] }, 3)).toBe(true)
    expect(loadDraft(s, 'tab:1')?.text).toBe('hi')
    expect(flushLatestDraft(s, { storageKey: 'tab:1', input: '', skills: [] }, 1)).toBe(false)
    expect(loadDraft(s, 'tab:1')?.text).toBe('hi')
  })

  it('flushes on pagehide and when the document turns hidden, not when visible', () => {
    const win = fakeTarget()
    const doc = Object.assign(fakeTarget(), { visibilityState: 'visible' })
    let flushes = 0
    const off = installDraftFlushListeners(win, doc, () => void flushes++)
    doc.emit('visibilitychange')
    expect(flushes).toBe(0)
    doc.visibilityState = 'hidden'
    doc.emit('visibilitychange')
    expect(flushes).toBe(1)
    win.emit('pagehide')
    expect(flushes).toBe(2)
    off()
    win.emit('pagehide')
    expect(flushes).toBe(2)
    expect(win.count() + doc.count()).toBe(0)
  })
})

describe('draft storage', () => {
  it('keys by session id, else tab id', () => {
    expect(draftKey('s1', 't1')).toBe('session:s1')
    expect(draftKey(null, 't1')).toBe('tab:t1')
  })

  it('round-trips text and skills and removes the entry when emptied', () => {
    const s = memoryStorage()
    saveDraft(s, 'tab:1', { text: 'hello', skills: [{ name: 'x', path: '/x' }] }, 10)
    expect(loadDraft(s, 'tab:1')).toEqual({ text: 'hello', skills: [{ name: 'x', path: '/x' }] })
    saveDraft(s, 'tab:1', { text: '', skills: [] })
    expect(loadDraft(s, 'tab:1')).toBeNull()
    expect(s.raw()).toBeNull()
  })

  it('prunes the oldest entries beyond the cap', () => {
    const s = memoryStorage()
    for (let i = 0; i < MAX_DRAFT_ENTRIES + 5; i++) {
      saveDraft(s, `tab:${i}`, { text: `d${i}`, skills: [] }, i + 1)
    }
    expect(loadDraft(s, 'tab:0')).toBeNull()
    expect(loadDraft(s, 'tab:4')).toBeNull()
    expect(loadDraft(s, 'tab:5')).not.toBeNull()
    expect(Object.keys(JSON.parse(s.raw()!))).toHaveLength(MAX_DRAFT_ENTRIES)
  })

  it('survives malformed stored data', () => {
    for (const bad of ['not json', '[]', '"x"', '{"tab:1": 5}', '{"tab:1": {"text": 3, "skills": "no"}}']) {
      const s = memoryStorage(bad)
      expect(loadDraft(s, 'tab:1')).toBeNull()
      saveDraft(s, 'tab:2', { text: 'ok', skills: [] })
      expect(loadDraft(s, 'tab:2')).toEqual({ text: 'ok', skills: [] })
    }
    expect(DRAFT_STORAGE_KEY).toContain('chat-drafts')
  })

  it('tolerates a throwing storage and a missing one', () => {
    const throwing: DraftStorage = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('quota')
      },
      removeItem: () => {}
    }
    expect(loadDraft(throwing, 'k')).toBeNull()
    expect(() => saveDraft(throwing, 'k', { text: 'a', skills: [] })).not.toThrow()
    expect(loadDraft(null, 'k')).toBeNull()
  })
})

describe('Return key decision', () => {
  const key = (over: Partial<Parameters<typeof decideEnter>[0]> = {}) =>
    decideEnter({
      key: 'Enter',
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      softwareKeyboard: false,
      ...over
    })

  it('hardware keyboard: Enter sends, Shift+Enter is a newline', () => {
    expect(key()).toBe('send')
    expect(key({ shiftKey: true })).toBe('newline')
  })

  it('software keyboard: Return is a newline', () => {
    expect(key({ softwareKeyboard: true })).toBe('newline')
    expect(key({ softwareKeyboard: true, shiftKey: true })).toBe('newline')
  })

  it('Cmd/Ctrl+Enter always sends', () => {
    expect(key({ metaKey: true })).toBe('send')
    expect(key({ ctrlKey: true, softwareKeyboard: true })).toBe('send')
    expect(key({ metaKey: true, shiftKey: true })).toBe('send')
  })

  it('ignores other keys', () => {
    expect(key({ key: 'a' })).toBe('ignore')
    expect(key({ key: 'Tab', metaKey: true })).toBe('ignore')
  })

  it('matches the Return key hint to the decision', () => {
    expect(enterKeyHintFor(true)).toBe('enter')
    expect(enterKeyHintFor(false)).toBe('send')
  })
})

describe('software keyboard detection', () => {
  it('a keyboard-sized shrink counts, the hardware shortcut bar does not', () => {
    expect(isSoftwareKeyboardShowing({ layoutHeight: 1024, visualHeight: 640 })).toBe(true)
    expect(isSoftwareKeyboardShowing({ layoutHeight: 1024, visualHeight: 955 })).toBe(false)
    expect(isSoftwareKeyboardShowing({ layoutHeight: 1024, visualHeight: 1024 })).toBe(false)
  })

  it('threshold is inclusive', () => {
    const h = 1024 - SOFTWARE_KEYBOARD_MIN_PX
    expect(isSoftwareKeyboardShowing({ layoutHeight: 1024, visualHeight: h })).toBe(true)
    expect(isSoftwareKeyboardShowing({ layoutHeight: 1024, visualHeight: h + 1 })).toBe(false)
  })

  it('pinch zoom alone is not a keyboard', () => {
    expect(isSoftwareKeyboardShowing({ layoutHeight: 1024, visualHeight: 512, visualScale: 2 })).toBe(
      false
    )
  })

  it('missing measurements read as no keyboard', () => {
    expect(isSoftwareKeyboardShowing({ layoutHeight: 0, visualHeight: 0 })).toBe(false)
  })
})

describe('observedAt stability', () => {
  const noStamp = (id: string) => ({
    itemId: id,
    revision: 1,
    sequence: 1,
    body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'hi' }] }
  })

  it('an item without observedAt keeps the same time across projections', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(1_000)
      const first = projectJournalItems([noStamp('stable-1')])
      vi.setSystemTime(9_000)
      const second = projectJournalItems([noStamp('stable-1')])
      expect(first.items[0]!.observedAt).toBe(1_000)
      expect(second.items[0]!.observedAt).toBe(1_000)
    } finally {
      vi.useRealTimers()
    }
  })

  it('an optimistic send keeps its creation time in every projection', () => {
    const send = createOptimisticSend({
      clientMessageId: 'c1',
      sessionId: 's1',
      text: 'x',
      images: [],
      skills: [],
      now: 4_242
    })
    const a = projectJournalItems([], { optimisticMessages: [send.message] })
    const b = projectJournalItems([], { optimisticMessages: [send.message] })
    expect(a.items[0]!.observedAt).toBe(4_242)
    expect(b.items[0]).toBe(a.items[0])
  })
})

describe('decideSoftwareKeyboard', () => {
  // The web view shrinks with the keyboard in the shell, so the viewport always looks unchanged.
  const shrunk = { layoutHeight: 600, visualHeight: 600 }
  it('native hardware keyboard with only the shortcut bar: hardware mode', () => {
    const native = { hardwareKeyboard: true, dockedOverlap: 55 }
    expect(decideSoftwareKeyboard({ platform: 'ipados', native, viewport: shrunk })).toBe(false)
  })
  it('native hardware keyboard plus a tall docked keyboard: software mode', () => {
    const native = { hardwareKeyboard: true, dockedOverlap: SOFTWARE_KEYBOARD_MIN_PX + 1 }
    expect(decideSoftwareKeyboard({ platform: 'ipados', native, viewport: shrunk })).toBe(true)
    expect(
      decideSoftwareKeyboard({
        platform: 'ipados',
        native: { hardwareKeyboard: true, dockedOverlap: SOFTWARE_KEYBOARD_MIN_PX },
        viewport: shrunk
      })
    ).toBe(false)
  })
  it('native software keyboard (no hardware keyboard, docked): software mode', () => {
    const native = { hardwareKeyboard: false, dockedOverlap: 340 }
    expect(decideSoftwareKeyboard({ platform: 'ipados', native, viewport: shrunk })).toBe(true)
  })
  it('floating keyboard without a hardware keyboard (overlap 0): still software mode', () => {
    const native = { hardwareKeyboard: false, dockedOverlap: 0 }
    expect(decideSoftwareKeyboard({ platform: 'ipados', native, viewport: shrunk })).toBe(true)
  })
  it('before the first native state on iPad: software mode', () => {
    expect(decideSoftwareKeyboard({ platform: 'ipados', native: null, viewport: shrunk })).toBe(true)
  })
  it('Mac shell: always hardware, whatever the state or viewport', () => {
    expect(
      decideSoftwareKeyboard({
        platform: 'macos',
        native: { hardwareKeyboard: false, dockedOverlap: 400 },
        viewport: { layoutHeight: 1000, visualHeight: 400 }
      })
    ).toBe(false)
  })
  it('no native shell: the viewport heuristic decides', () => {
    expect(
      decideSoftwareKeyboard({ platform: 'web', native: null, viewport: { layoutHeight: 1024, visualHeight: 640 } })
    ).toBe(true)
    expect(decideSoftwareKeyboard({ platform: 'web', native: null, viewport: shrunk })).toBe(false)
    expect(decideSoftwareKeyboard({ platform: 'web', native: null })).toBe(false)
  })
})
