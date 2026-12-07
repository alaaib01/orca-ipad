import { describe, expect, it } from 'vitest'
import {
  ATTACHMENT_MAX_BYTES,
  MESSAGE_IMAGE_MAX_COUNT,
  MESSAGE_IMAGE_MAX_TOTAL_BYTES,
  classifyAttachment,
  jpegName,
  pastedImageName,
  planAttachments,
  scaledSize
} from '../src/workbench/agent-chat/composer/attachmentRules'
import {
  isAlternateChord,
  resolveSendIntent,
  sendAcceptsOptions
} from '../src/workbench/agent-chat/composer/sendIntent'

const MB = 1024 * 1024
const img = (name: string, size = MB, type = 'image/png') => ({ name, type, size })

describe('attachment rules', () => {
  it('classifies inline, convertible and refused files', () => {
    expect(classifyAttachment({ name: 'a.PNG', type: '' })).toBe('inline')
    expect(classifyAttachment({ name: 'IMG_1.HEIC', type: 'image/heic' })).toBe('convert')
    expect(classifyAttachment({ name: 'x', type: 'image/heif' })).toBe('convert')
    expect(classifyAttachment({ name: 'scan.tiff', type: '' })).toBe('convert')
    expect(classifyAttachment({ name: 'doc.pdf', type: 'application/pdf' })).toBe('unsupported')
    expect(classifyAttachment({ name: 'v.svg', type: 'image/svg+xml' })).toBe('file-image')
  })

  it('names converted and pasted images', () => {
    expect(jpegName('IMG_0042.HEIC')).toBe('IMG_0042.jpg')
    expect(jpegName('noext')).toBe('noext.jpg')
    expect(pastedImageName({ name: 'image.png', type: 'image/png' }, 1, 36)).toBe('pasted-10-2.png')
    expect(pastedImageName({ name: 'cat.jpg', type: 'image/jpeg' }, 0, 36)).toBe('cat.jpg')
  })

  it('refuses oversize files and non-images with a sentence each, keeps the rest', () => {
    const plan = planAttachments(
      [img('big.png', ATTACHMENT_MAX_BYTES + 1), img('ok.png'), img('doc.pdf', 10, 'application/pdf')],
      { count: 0, totalBytes: 0 }
    )
    expect(plan.accepted.map((f) => f.name)).toEqual(['ok.png'])
    expect(plan.errors).toHaveLength(2)
    expect(plan.errors[0]).toContain('big.png')
    expect(plan.errors[1]).toContain('not an image')
  })

  it('caps the count including what is already attached, with one sentence', () => {
    const files = Array.from({ length: 5 }, (_, i) => img(`${i}.png`, 10))
    const plan = planAttachments(files, { count: MESSAGE_IMAGE_MAX_COUNT - 2, totalBytes: 0 })
    expect(plan.accepted).toHaveLength(2)
    expect(plan.errors).toEqual([`A message can carry at most ${MESSAGE_IMAGE_MAX_COUNT} images.`])
  })

  it('caps the total bytes but lets a later smaller file fit', () => {
    const plan = planAttachments(
      [img('a.png', 40 * MB), img('b.png', 40 * MB), img('c.png', 10 * MB)],
      { count: 0, totalBytes: 0 }
    )
    expect(plan.accepted.map((f) => f.name)).toEqual(['a.png', 'c.png'])
    expect(plan.errors[0]).toContain(`${MESSAGE_IMAGE_MAX_TOTAL_BYTES / MB} MB`)
  })

  it('scales to the longest edge without upscaling', () => {
    expect(scaledSize(8000, 4000, 4096)).toEqual({ width: 4096, height: 2048 })
    expect(scaledSize(100, 50, 4096)).toEqual({ width: 100, height: 50 })
  })
})

describe('send intent', () => {
  const base = { hasSession: true, streaming: true, steering: 'inject' as const, sendAcceptsSteer: true }
  it('sends plainly when idle or without a session', () => {
    expect(resolveSendIntent({ ...base, streaming: false })).toEqual({ primary: 'send', alternate: null })
    expect(resolveSendIntent({ ...base, hasSession: false })).toEqual({ primary: 'send', alternate: null })
  })
  it('queues by default and offers steer when the agent can be steered', () => {
    expect(resolveSendIntent(base)).toEqual({ primary: 'queue', alternate: 'steer' })
  })
  it('withholds steer for queue-only agents and until the send path accepts it', () => {
    expect(resolveSendIntent({ ...base, steering: 'queue' }).alternate).toBeNull()
    expect(resolveSendIntent({ ...base, steering: undefined }).alternate).toBeNull()
    expect(resolveSendIntent({ ...base, sendAcceptsSteer: false }).alternate).toBeNull()
  })
  it('detects the chord and the send options parameter', () => {
    expect(isAlternateChord({ key: 'Enter', metaKey: true, ctrlKey: false, altKey: false })).toBe(true)
    expect(isAlternateChord({ key: 'Enter', metaKey: false, ctrlKey: true, altKey: false })).toBe(true)
    expect(isAlternateChord({ key: 'Enter', metaKey: false, ctrlKey: false, altKey: false })).toBe(false)
    expect(sendAcceptsOptions({})).toBe(false)
    expect(sendAcceptsOptions({ supportsSendOptions: false })).toBe(false)
    expect(sendAcceptsOptions({ supportsSendOptions: true })).toBe(true)
  })
})
