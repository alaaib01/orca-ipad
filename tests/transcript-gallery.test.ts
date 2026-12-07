import { afterEach, describe, expect, it } from 'vitest'
import {
  MAX_SCALE,
  MIN_SCALE,
  classifySwipe,
  clampPan,
  clampScale,
  galleryKeyAction,
  maxPan,
  pinchScale,
  stepIndex
} from '../src/workbench/agent-chat/transcript/galleryMath'
import {
  dataUriToBlob,
  hostImagePath,
  imageLabel,
  inlineImageUri,
  isAttachmentStorePath
} from '../src/workbench/agent-chat/transcript/chatImage'
import {
  closeGallery,
  getGallery as useGalleryStateForTest,
  openGallery,
  setGalleryIndex
} from '../src/workbench/agent-chat/transcript/galleryStore'

afterEach(() => closeGallery())

describe('gallery gesture maths', () => {
  it('clamps zoom and pinches relative to the start', () => {
    expect(clampScale(0.2)).toBe(MIN_SCALE)
    expect(clampScale(99)).toBe(MAX_SCALE)
    expect(clampScale(Number.NaN)).toBe(MIN_SCALE)
    expect(pinchScale(1, 100, 200)).toBe(2)
    expect(pinchScale(2, 100, 10)).toBe(MIN_SCALE)
  })

  it('only lets a zoomed image pan, and never past its edge', () => {
    expect(maxPan(300, 400, 1)).toBe(0)
    expect(maxPan(300, 400, 3)).toBe(250)
    const pan = clampPan({ x: 999, y: -999 }, { w: 300, h: 200 }, { w: 400, h: 600 }, 3)
    expect(pan).toEqual({ x: 250, y: 0 })
  })

  it('classifies swipes: down closes, sideways steps, zoomed never swipes', () => {
    expect(classifySwipe(5, 120, 1)).toBe('close')
    expect(classifySwipe(-120, 10, 1)).toBe('next')
    expect(classifySwipe(120, -10, 1)).toBe('prev')
    expect(classifySwipe(40, 40, 1)).toBe('none')
    expect(classifySwipe(-200, 5, 2)).toBe('none')
    expect(classifySwipe(0, -200, 1)).toBe('none')
  })

  it('steps without wrapping and maps keys', () => {
    expect(stepIndex(0, 3, -1)).toBe(0)
    expect(stepIndex(2, 3, 1)).toBe(2)
    expect(stepIndex(1, 3, 1)).toBe(2)
    expect(galleryKeyAction('Escape')).toBe('close')
    expect(galleryKeyAction('ArrowLeft')).toBe('prev')
    expect(galleryKeyAction('a')).toBeNull()
  })
})

describe('chat image sources', () => {
  it('never reads a remote URL, only host paths and inline data', () => {
    expect(hostImagePath({ url: 'https://evil.example/x.png' })).toBeUndefined()
    expect(hostImagePath({ url: 'http://evil.example/x.png', path: '/ok.png' })).toBeUndefined()
    expect(hostImagePath({ path: '/repo/shot.png' })).toBe('/repo/shot.png')
    expect(hostImagePath({ url: 'file:///repo/shot.png' })).toBe('/repo/shot.png')
    expect(hostImagePath({ url: 'data:image/png;base64,AAAA' })).toBeUndefined()
    expect(inlineImageUri('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA')
    expect(inlineImageUri('data:text/html;base64,AAAA')).toBeUndefined()
  })

  it('routes attachment-store paths separately and labels images', () => {
    expect(isAttachmentStorePath('/home/u/orca/agent-session-attachments/abc/p.png')).toBe(true)
    expect(isAttachmentStorePath('/repo/p.png')).toBe(false)
    expect(imageLabel({ alt: ' Shot ' })).toBe('Shot')
    expect(imageLabel({ path: '/a/b/c.png' })).toBe('c.png')
    expect(imageLabel({})).toBe('image')
  })

  it('decodes a base64 image data URI into a blob for copy and share', async () => {
    const blob = dataUriToBlob('data:image/png;base64,aGk=')
    expect(blob?.type).toBe('image/png')
    expect(await blob?.text()).toBe('hi')
    expect(dataUriToBlob('data:text/plain;base64,aGk=')).toBeNull()
  })
})

describe('gallery store', () => {
  it('opens for one owner, clamps the index and ignores empty sets', () => {
    openGallery({ owner: 'tab-1', images: [], index: 0 })
    expect(useGalleryStateForTest('tab-1')).toBeNull()
    openGallery({ owner: 'tab-1', images: [{ path: '/a.png' }, { path: '/b.png' }], index: 9 })
    expect(useGalleryStateForTest('tab-1')?.index).toBe(1)
    expect(useGalleryStateForTest('tab-2')).toBeNull()
    setGalleryIndex(-4)
    expect(useGalleryStateForTest('tab-1')?.index).toBe(0)
    closeGallery()
    expect(useGalleryStateForTest('tab-1')).toBeNull()
  })
})
