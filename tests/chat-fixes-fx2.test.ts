import { beforeEach, describe, expect, it } from 'vitest'
import { IPAD_CLIENT_CAPABILITIES } from '../src/protocol/rpc-client'
import { HOST_FIND_CAPABILITY, hostFindAvailable } from '../src/workbench/agent-chat/session/hostFind'
import {
  clearStaleRestores,
  mergeRestoredImages,
  planStaleRestore,
  stashStaleRestore,
  takeStaleRestore
} from '../src/workbench/agent-chat/session/staleRefusal'
import { requireAccepted } from '../src/workbench/agent-chat/session/sendRefusal'
import { makeRefusedRestorer } from '../src/workbench/agent-chat/composer/refusedSend'
import {
  composerBottomPadClass,
  keyboardOverlapsComposer
} from '../src/workbench/agent-chat/composer/enterKey'
import { galleryKeyAction } from '../src/workbench/agent-chat/transcript/galleryMath'
import { hostImagePath } from '../src/workbench/agent-chat/transcript/chatImage'
import { outlineLayout, RAIL_RESERVE_PX } from '../src/workbench/agent-chat/transcript/OutlineRail'
import { MESSAGE_IMAGE_MAX_COUNT } from '../src/workbench/agent-chat/composer/attachmentRules'

const img = (n: number) => ({ path: `/a/${n}.png`, name: `${n}.png` })

describe('client capabilities', () => {
  it('does not claim host find', () => {
    expect(IPAD_CLIENT_CAPABILITIES).not.toContain('agent-session.find.v1')
    expect(HOST_FIND_CAPABILITY).toBe('agent-session.find.v1')
    expect(hostFindAvailable(() => false)).toBe(false)
  })
})

describe('composer bottom padding', () => {
  const native = (dockedOverlap: number) => ({ hardwareKeyboard: false, dockedOverlap })
  it('keeps the safe area when the keyboard is hidden or floating (no hardware keyboard)', () => {
    expect(keyboardOverlapsComposer({ native: native(0), nativeApp: true })).toBe(false)
    expect(composerBottomPadClass(false)).toContain('safe-area-inset-bottom')
  })
  it('drops it only while a docked keyboard overlaps', () => {
    expect(keyboardOverlapsComposer({ native: native(320), nativeApp: true })).toBe(true)
    expect(composerBottomPadClass(true)).not.toContain('safe-area')
  })
  it('uses the viewport only without the shell', () => {
    const vp = { layoutHeight: 1000, visualHeight: 600 }
    expect(keyboardOverlapsComposer({ native: null, nativeApp: false, viewport: vp })).toBe(true)
    expect(keyboardOverlapsComposer({ native: null, nativeApp: true, viewport: vp })).toBe(false)
  })
})

describe('refused send outcome', () => {
  it('rejects when the send was refused so the Continue card can fail', () => {
    expect(() => requireAccepted(false, 'Continue')).toThrow(/refused Continue/)
    expect(() => requireAccepted(true, 'Continue')).not.toThrow()
  })
})

describe('stale refusal (pane moved to another session)', () => {
  beforeEach(() => clearStaleRestores())

  it('waits per draft key and is taken once', () => {
    stashStaleRestore('session:a', { text: 'hello', images: [img(1)] })
    expect(takeStaleRestore('session:b')).toBeNull()
    expect(takeStaleRestore('session:a')).toEqual({ text: 'hello', skills: undefined, images: [img(1)] })
    expect(takeStaleRestore('session:a')).toBeNull()
  })

  it('merges the composer part and the session part', () => {
    stashStaleRestore('k', { text: 'typed' })
    stashStaleRestore('k', { images: [img(1)] })
    const got = takeStaleRestore('k')
    expect(got?.text).toBe('typed')
    expect(got?.images).toEqual([img(1)])
  })

  it('restores only into empty fields', () => {
    const restore = { text: 'old', images: [img(1)] }
    expect(planStaleRestore({ input: 'new words', skills: [], images: [] }, restore).input).toBeUndefined()
    expect(planStaleRestore({ input: ' ', skills: [], images: [] }, restore).input).toBe('old')
  })

  it('the reply restorer stashes instead of writing into the other session', () => {
    const calls: string[] = []
    const restore = makeRefusedRestorer({
      typed: 'typed',
      target: { itemId: 'i', text: 't' },
      setInput: () => calls.push('setInput'),
      restoreTarget: () => calls.push('target'),
      isMounted: () => true,
      stash: (t) => calls.push(`stash:${t}`)
    })
    restore(true)
    expect(calls).toEqual(['stash:typed', 'target'])
    restore(false)
    expect(calls).toHaveLength(2)
  })

  it('the live restorer still refills the box', () => {
    const calls: string[] = []
    makeRefusedRestorer({
      typed: 'typed',
      target: { itemId: 'i', text: 't' },
      setInput: () => calls.push('setInput'),
      restoreTarget: () => calls.push('target'),
      isMounted: () => true
    })()
    expect(calls).toEqual(['setInput', 'target'])
  })
})

describe('mergeRestoredImages', () => {
  it('keeps images attached meanwhile and adds the refused ones', () => {
    const { images, dropped } = mergeRestoredImages([img(9)], [img(1), img(2)])
    expect(images.map((i) => i.path)).toEqual(['/a/1.png', '/a/2.png', '/a/9.png'])
    expect(dropped).toBe(0)
  })
  it('respects the cap and reports what did not fit', () => {
    const current = Array.from({ length: MESSAGE_IMAGE_MAX_COUNT - 1 }, (_, i) => img(100 + i))
    const { images, dropped } = mergeRestoredImages(current, [img(1), img(2), img(3)])
    expect(images).toHaveLength(MESSAGE_IMAGE_MAX_COUNT)
    expect(dropped).toBe(2)
  })
  it('does not duplicate an image that is already attached', () => {
    expect(mergeRestoredImages([img(1)], [img(1)]).images).toEqual([img(1)])
  })
})

describe('gallery keys', () => {
  it('zooms on plain +/-, never with a modifier', () => {
    expect(galleryKeyAction('+', {})).toBe('zoom-in')
    expect(galleryKeyAction('-', { metaKey: true })).toBeNull()
    expect(galleryKeyAction('=', { ctrlKey: true })).toBeNull()
    expect(galleryKeyAction('ArrowLeft', { altKey: true })).toBeNull()
    expect(galleryKeyAction('ArrowLeft')).toBe('prev')
  })
})

describe('hostImagePath', () => {
  it('reads Windows drive paths as host paths, not URLs', () => {
    expect(hostImagePath({ url: 'C:\\shots\\a.png' })).toBe('C:\\shots\\a.png')
    expect(hostImagePath({ url: 'd:/shots/a.png' })).toBe('d:/shots/a.png')
    expect(hostImagePath({ url: 'file:///C:/shots/a.png' })).toBe('C:/shots/a.png')
  })
  it('still refuses remote URLs', () => {
    expect(hostImagePath({ url: 'https://x.test/a.png' })).toBeUndefined()
    expect(hostImagePath({ url: 'http://x.test/a.png', path: '/p.png' })).toBeUndefined()
  })
})

describe('outline layout', () => {
  it('gives the narrow toggle its own row and reserves the wide rail column', () => {
    expect(outlineLayout({ count: 5, wide: false })).toEqual({ rail: false, toggleRow: true, reservePx: 0 })
    expect(outlineLayout({ count: 5, wide: true })).toEqual({ rail: true, toggleRow: false, reservePx: RAIL_RESERVE_PX })
    expect(outlineLayout({ count: 0, wide: true }).reservePx).toBe(0)
    expect(outlineLayout({ count: 1, wide: true })).toEqual({ rail: false, toggleRow: false, reservePx: 0 })
    expect(outlineLayout({ count: 1, wide: false })).toEqual({ rail: false, toggleRow: false, reservePx: 0 })
  })
})
