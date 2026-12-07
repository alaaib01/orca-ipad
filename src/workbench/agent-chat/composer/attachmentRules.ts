/**
 * Attachment limits and type rules, mirrored from orca-new
 * `shared/agent-session/agent-session-attachments.ts` and `agent-inline-image-types.ts`. Pure: the
 * composer asks `planAttachments` before it converts or uploads anything.
 */

export const ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024
export const MESSAGE_IMAGE_MAX_COUNT = 20
export const MESSAGE_IMAGE_MAX_TOTAL_BYTES = 64 * 1024 * 1024

/**
 * Longest edge of a converted JPEG; agents shrink images further, this bounds canvas memory.
 * 4000 x 4000 = 16 MP, under the iPad WebView canvas limit of 16.7 MP (16,777,216 px).
 */
export const CONVERTED_IMAGE_MAX_EDGE = 4000

const INLINE_EXTENSIONS = new Set(['gif', 'jpeg', 'jpg', 'png', 'webp'])
/** Neither WebKit-hosted agents nor the API read these; they become JPEG before upload. */
const CONVERTIBLE_EXTENSIONS = new Set(['heic', 'heif', 'tif', 'tiff'])
const CONVERTIBLE_MIME = new Set(['image/heic', 'image/heif', 'image/heic-sequence', 'image/tiff'])

export type AttachmentKind = 'inline' | 'convert' | 'file-image' | 'unsupported'

export interface AttachmentCandidate {
  name: string
  type: string
  size: number
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/** What to do with a picked, pasted or dropped file. Non-images are refused (the picker is images only). */
export function classifyAttachment(file: Pick<AttachmentCandidate, 'name' | 'type'>): AttachmentKind {
  const ext = extensionOf(file.name)
  const mime = file.type.toLowerCase()
  if (CONVERTIBLE_EXTENSIONS.has(ext) || CONVERTIBLE_MIME.has(mime)) return 'convert'
  if (INLINE_EXTENSIONS.has(ext)) return 'inline'
  if (mime.startsWith('image/')) return mime === 'image/svg+xml' ? 'file-image' : 'inline'
  return 'unsupported'
}

/** `IMG_0042.HEIC` becomes `IMG_0042.jpg`. */
export function jpegName(name: string): string {
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name || 'image'
  return `${stem}.jpg`
}

/** Pasted images arrive as `image.png` with no useful name; give each a unique one. */
export function pastedImageName(file: { name: string; type: string }, index: number, now: number): string {
  const ext = extensionOf(file.name) || file.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png'
  const generic = !file.name || /^image\.\w+$/i.test(file.name)
  return generic ? `pasted-${now.toString(36)}-${index + 1}.${ext}` : file.name
}

export interface AttachmentPlan<T extends AttachmentCandidate> {
  accepted: T[]
  /** One sentence per problem, ready to show inline. */
  errors: string[]
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

/**
 * Applies the count, per-file, total and type rules in picked order. A file that breaks a rule is
 * skipped with its own sentence; later files still get their turn (a smaller one may fit).
 */
export function planAttachments<T extends AttachmentCandidate>(
  files: readonly T[],
  existing: { count: number; totalBytes: number }
): AttachmentPlan<T> {
  const accepted: T[] = []
  const errors: string[] = []
  let count = existing.count
  let total = existing.totalBytes
  let countFull = false
  let totalFull = false
  for (const file of files) {
    if (classifyAttachment(file) === 'unsupported') {
      errors.push(`${file.name || 'This file'} is not an image, so it can't be attached.`)
      continue
    }
    if (file.size > ATTACHMENT_MAX_BYTES) {
      errors.push(
        `${file.name} is ${formatBytes(file.size)}; a file can be at most ${formatBytes(ATTACHMENT_MAX_BYTES)}.`
      )
      continue
    }
    if (count >= MESSAGE_IMAGE_MAX_COUNT) {
      countFull = true
      continue
    }
    if (total + file.size > MESSAGE_IMAGE_MAX_TOTAL_BYTES) {
      totalFull = true
      continue
    }
    accepted.push(file)
    count += 1
    total += file.size
  }
  if (countFull) {
    errors.push(`A message can carry at most ${MESSAGE_IMAGE_MAX_COUNT} images.`)
  }
  if (totalFull) {
    errors.push(
      `Images in one message can total at most ${formatBytes(MESSAGE_IMAGE_MAX_TOTAL_BYTES)}.`
    )
  }
  return { accepted, errors }
}

/** Fit `width`×`height` inside `maxEdge` on the longest side, never upscaling. */
export function scaledSize(
  width: number,
  height: number,
  maxEdge: number = CONVERTED_IMAGE_MAX_EDGE
): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (!(longest > maxEdge)) return { width, height }
  const scale = maxEdge / longest
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale))
  }
}
