/**
 * Reads a visual and its images from the chat's host. Mirrors orca-new
 * `native-chat-visual-read-client.ts` + `native-chat-visual-image-loading.ts`: every mount
 * revalidates against the host (a `knownRevision` match costs no bytes), revisions are cached to
 * spare bytes but failures never are, images are read page by page under per-image (8 MiB),
 * per-page (16 MiB) and count (32) budgets and inlined as data: URIs so the sandbox never fetches.
 */
import type {
  AgentSessionReadVisualImageResult,
  AgentSessionReadVisualResult,
  AgentSessionVisualReadError
} from '@/rpc/types'
import {
  VISUAL_IMAGES_MAX_BYTES,
  VISUAL_IMAGES_MAX_COUNT,
  VISUAL_IMAGE_MAX_BYTES,
  composeVisualImages,
  findVisualImageRefs,
  type VisualImageRead
} from './visualImages'

export type VisualDocument = {
  revision: string
  /** The page as it goes into the frame: local images already inlined. */
  html: string
  /** True when host images were resolved; the frame then drops every external origin. */
  hasLocalImages: boolean
}

export type VisualReadFailure = AgentSessionVisualReadError | 'unavailable'

export type VisualReadOutcome =
  | { ok: true; document: VisualDocument }
  | { ok: false; reason: VisualReadFailure }

export type VisualImageCallResult =
  | AgentSessionReadVisualImageResult
  | { ok: false; error: string }
  | 'unreachable'
  | 'unsupported'

export type VisualImageParams = {
  src: string
  knownRevision?: string
  offset?: number
  maxBytes?: number
}

/** Host calls, injectable for tests. */
export type VisualTransport = {
  readVisual: (
    sessionId: string,
    file: string,
    knownRevision?: string
  ) => Promise<AgentSessionReadVisualResult>
  readVisualImage: (
    sessionId: string,
    params: VisualImageParams
  ) => Promise<VisualImageCallResult>
}

const KNOWN_READ_ERRORS: readonly string[] = [
  'session_not_found',
  'unsupported_location',
  'not_found',
  'not_a_file',
  'outside_folder',
  'too_large',
  'not_text'
]
const REVISION = /^[0-9a-f]{16,64}$/
const MIME = /^image\/[a-z0-9.+-]+$/i
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

const MAX_CACHED_PAGES = 24
const MAX_CACHED_CHARS = 6 * 1024 * 1024
const MAX_IMAGE_CACHE_CHARS = 32 * 1024 * 1024
const MAX_SHOWN = 48
/** Each reply can be megabytes: read two images at a time across all visuals. */
const MAX_PARALLEL_IMAGE_READS = 2

type ImageLoaded = Extract<VisualImageRead, { ok: true }>

const pages = new Map<string, { revision: string; html: string }>()
const shown = new Map<string, VisualDocument>()
const imageCache = new Map<string, ImageLoaded>()
const inFlight = new Map<string, Promise<VisualReadOutcome>>()

const pageKey = (sessionId: string, file: string): string => JSON.stringify([sessionId, file])
const imageKey = (sessionId: string, src: string): string => JSON.stringify([sessionId, src])

/** Test hook: forget everything cached. */
export function resetVisualReaderCaches(): void {
  pages.clear()
  shown.clear()
  imageCache.clear()
  inFlight.clear()
}

/** The document last shown for this visual, so a remount paints before it revalidates. */
export function peekVisualDocument(sessionId: string, file: string): VisualDocument | null {
  const key = pageKey(sessionId, file)
  const doc = shown.get(key)
  if (doc) {
    shown.delete(key)
    shown.set(key, doc)
  }
  return doc ?? null
}

function rememberPage(key: string, page: { revision: string; html: string }): void {
  pages.delete(key)
  pages.set(key, page)
  let chars = 0
  for (const entry of pages.values()) chars += entry.html.length
  for (const [oldest, entry] of pages) {
    if (pages.size <= MAX_CACHED_PAGES && chars <= MAX_CACHED_CHARS) break
    pages.delete(oldest)
    chars -= entry.html.length
  }
}

function rememberShown(key: string, doc: VisualDocument): void {
  shown.delete(key)
  shown.set(key, doc)
  while (shown.size > MAX_SHOWN) {
    const oldest = shown.keys().next().value
    if (oldest === undefined) break
    shown.delete(oldest)
  }
}

function rememberImage(key: string, read: ImageLoaded): void {
  imageCache.delete(key)
  imageCache.set(key, read)
  let chars = 0
  for (const entry of imageCache.values()) chars += entry.uri.length
  for (const [oldest, entry] of imageCache) {
    if (chars <= MAX_IMAGE_CACHE_CHARS) break
    imageCache.delete(oldest)
    chars -= entry.uri.length
  }
}

/* ------------------------------ image paging ------------------------------ */

type ImagePage = Extract<AgentSessionReadVisualImageResult, { base64: string }>

// Anything malformed proves nothing about the file.
function isImagePage(value: unknown): value is ImagePage {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    v.ok === true &&
    typeof v.revision === 'string' &&
    typeof v.mimeType === 'string' &&
    typeof v.base64 === 'string' &&
    v.base64.length % 4 === 0 &&
    Number.isSafeInteger(v.sizeBytes) &&
    Number.isSafeInteger(v.offset)
  )
}

function decodedLength(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  return (base64.length / 4) * 3 - padding
}

/** A data URI for an image payload, or null when the type or base64 is anything but plain (it lands inside an attribute). */
export function buildImageDataUri(mimeType: string, base64: string): string | null {
  const cleaned = base64.replace(/\s/g, '')
  if (!MIME.test(mimeType) || !cleaned || !BASE64.test(cleaned)) return null
  return `data:${mimeType};base64,${cleaned}`
}

const HOST_FAILURES: Readonly<Record<string, 'not_found' | 'not_an_image' | 'too_large'>> = {
  not_found: 'not_found',
  not_an_image: 'not_an_image',
  too_large: 'too_large'
}

const UNAVAILABLE: VisualImageRead = { ok: false, reason: 'unavailable' }
const TOO_LARGE: VisualImageRead = { ok: false, reason: 'too_large' }

type ImageOutcome = {
  read: VisualImageRead
  /** Bytes that crossed the wire, kept or not. */
  spent: number
  /** No more reads this round: the host lacks the method or stopped answering. */
  stop?: 'unsupported' | 'lost'
}

/** One image, page by page, no larger than `maxBytes`; `cached` lets an unchanged image cost no bytes. */
export async function readImage(
  call: (params: VisualImageParams) => Promise<VisualImageCallResult>,
  src: string,
  cached: ImageLoaded | undefined,
  maxBytes: number
): Promise<ImageOutcome> {
  let spent = 0
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const known = attempt === 0 ? cached?.revision : undefined
    const first = await call({ src, maxBytes, ...(known ? { knownRevision: known } : {}) })
    if (first === 'unsupported' || first === 'unreachable') {
      return { read: UNAVAILABLE, spent, stop: first === 'unsupported' ? 'unsupported' : 'lost' }
    }
    if (typeof first !== 'object' || first === null) return { read: UNAVAILABLE, spent }
    if (!first.ok) {
      return { read: { ok: false, reason: HOST_FAILURES[first.error] ?? 'unavailable' }, spent }
    }
    if ('unchanged' in first) {
      if (cached?.revision === first.revision && cached.bytes <= maxBytes) {
        return { read: cached, spent }
      }
      continue
    }
    if (!isImagePage(first) || first.offset !== 0) return { read: UNAVAILABLE, spent }
    if (first.sizeBytes > maxBytes) return { read: TOO_LARGE, spent }
    const parts = [first.base64]
    let offset = decodedLength(first.base64)
    spent += offset
    while (offset < first.sizeBytes && spent <= maxBytes * 2) {
      const next = await call({ src, offset, maxBytes })
      if (next === 'unreachable') return { read: UNAVAILABLE, spent, stop: 'lost' }
      spent += isImagePage(next) ? decodedLength(next.base64) : 0
      // The file changed between pages: start over once.
      if (
        !isImagePage(next) ||
        next.revision !== first.revision ||
        next.offset !== offset ||
        !next.base64
      ) {
        break
      }
      parts.push(next.base64)
      offset += decodedLength(next.base64)
    }
    if (offset !== first.sizeBytes) continue
    const uri = buildImageDataUri(first.mimeType, parts.join(''))
    return {
      read: uri ? { ok: true, revision: first.revision, uri, bytes: first.sizeBytes } : TOO_LARGE,
      spent
    }
  }
  return { read: UNAVAILABLE, spent }
}

let activeImageReads = 0
const imageWaiters: Array<() => void> = []

async function acquireImageSlot(): Promise<() => void> {
  if (activeImageReads >= MAX_PARALLEL_IMAGE_READS) {
    await new Promise<void>((resolve) => imageWaiters.push(resolve))
  }
  activeImageReads += 1
  return () => {
    activeImageReads -= 1
    imageWaiters.shift()?.()
  }
}

/** Read every image a page names, one at a time under the page budget; unreadable ones stay placeholders. */
export async function readVisualImages(args: {
  html: string
  call: (params: VisualImageParams) => Promise<VisualImageCallResult>
  previous: (src: string) => ImageLoaded | undefined
}): Promise<{ reads: Map<string, VisualImageRead>; revision: string }> {
  const uses = new Map<string, number>()
  for (const { src } of findVisualImageRefs(args.html)) uses.set(src, (uses.get(src) ?? 0) + 1)
  const reads = new Map<string, VisualImageRead>()
  const revisions: string[] = []
  // Charged per use, since each embeds its own copy, and for bytes fetched then refused.
  let budget = VISUAL_IMAGES_MAX_BYTES
  let stopped = false
  for (const [src, count] of [...uses].slice(0, VISUAL_IMAGES_MAX_COUNT)) {
    const maxBytes = Math.min(VISUAL_IMAGE_MAX_BYTES, Math.floor(budget / count))
    let read: VisualImageRead = maxBytes > 0 ? UNAVAILABLE : TOO_LARGE
    if (!stopped && maxBytes > 0) {
      const release = await acquireImageSlot()
      const outcome = await readImage(args.call, src, args.previous(src), maxBytes).finally(release)
      read = outcome.read
      stopped = outcome.stop !== undefined
      budget -= Math.max(outcome.spent, read.ok ? read.bytes * count : 0)
    }
    reads.set(src, read)
    revisions.push(read.ok ? read.revision.slice(0, 12) : read.reason)
  }
  return { reads, revision: revisions.join('.') }
}

/* ------------------------------- page reads ------------------------------- */

function interpret(
  key: string,
  result: AgentSessionReadVisualResult | null | undefined
): { ok: true; revision: string; html: string } | { ok: false; reason: VisualReadFailure } {
  if (!result || typeof result !== 'object') return { ok: false, reason: 'unavailable' }
  if (result.ok) {
    if ('unchanged' in result) {
      const cached = pages.get(key)
      if (cached && cached.revision === result.revision) {
        rememberPage(key, cached)
        return { ok: true, ...cached }
      }
      return { ok: false, reason: 'unavailable' }
    }
    if (typeof result.html !== 'string' || typeof result.revision !== 'string') {
      return { ok: false, reason: 'unavailable' }
    }
    const page = { revision: result.revision, html: result.html }
    rememberPage(key, page)
    return { ok: true, ...page }
  }
  // Any refusal means the cached revision no longer stands for the file.
  pages.delete(key)
  shown.delete(key)
  // A newer host may name a refusal this build does not know; it still reads as "can't show".
  return {
    ok: false,
    reason: KNOWN_READ_ERRORS.includes(result.error)
      ? (result.error as AgentSessionVisualReadError)
      : 'unavailable'
  }
}

async function readPage(
  transport: VisualTransport,
  sessionId: string,
  file: string
): Promise<{ ok: true; revision: string; html: string } | { ok: false; reason: VisualReadFailure }> {
  const key = pageKey(sessionId, file)
  const cached = pages.get(key)?.revision
  const known = cached && REVISION.test(cached) ? cached : undefined
  try {
    const result = await transport.readVisual(sessionId, file, known)
    const outcome = interpret(key, result)
    // `unchanged` for an entry evicted meanwhile: ask once more for the bytes.
    if (!outcome.ok && outcome.reason === 'unavailable' && result?.ok && 'unchanged' in result) {
      pages.delete(key)
      return interpret(key, await transport.readVisual(sessionId, file))
    }
    return outcome
  } catch {
    // Contact lost, an older host or a refused method: never a verdict on the file.
    return { ok: false, reason: 'unavailable' }
  }
}

async function load(
  transport: VisualTransport,
  sessionId: string,
  file: string
): Promise<VisualReadOutcome> {
  const key = pageKey(sessionId, file)
  const page = await readPage(transport, sessionId, file)
  if (!page.ok) return page
  const refs = findVisualImageRefs(page.html)
  if (refs.length === 0) {
    const document = { revision: page.revision, html: page.html, hasLocalImages: false }
    rememberShown(key, document)
    return { ok: true, document }
  }
  const images = await readVisualImages({
    html: page.html,
    call: (params) => transport.readVisualImage(sessionId, params),
    previous: (src) => imageCache.get(imageKey(sessionId, src))
  })
  for (const [src, read] of images.reads) {
    if (read.ok) rememberImage(imageKey(sessionId, src), read)
  }
  const document = {
    revision: `${page.revision}+${images.revision}`,
    html: composeVisualImages(page.html, refs, images.reads),
    hasLocalImages: true
  }
  rememberShown(key, document)
  return { ok: true, document }
}

/** Reads a visual (shared with a concurrent read of the same one), revalidating the cached revision. */
export function readVisualDocument(
  transport: VisualTransport,
  sessionId: string,
  file: string
): Promise<VisualReadOutcome> {
  const key = pageKey(sessionId, file)
  const pending = inFlight.get(key)
  if (pending) return pending
  const read = load(transport, sessionId, file).finally(() => {
    if (inFlight.get(key) === read) inFlight.delete(key)
  })
  inFlight.set(key, read)
  return read
}

/** Whether a failed read may succeed if asked again shortly: contact restored, or the file landing. */
export function isRetryableVisualFailure(reason: VisualReadFailure): boolean {
  return reason === 'unavailable' || reason === 'not_found'
}

/** Waits before each automatic retry of a read that may yet succeed; bounded, then the failure shows. */
export const VISUAL_RETRY_DELAYS_MS = [1_500, 4_000, 10_000] as const

export const VISUAL_FAILURE_TEXT: Readonly<Record<VisualReadFailure, string>> = {
  session_not_found: 'This chat is no longer on the host.',
  unsupported_location: 'Visualizations are not available for this chat location.',
  not_found: 'The visualization file is not there yet.',
  not_a_file: 'The visualization is not a file.',
  outside_folder: 'The visualization is outside the chat folder.',
  too_large: 'The visualization is too large to show.',
  not_text: 'The visualization is not an HTML file.',
  unavailable: 'Visualization unavailable.'
}
