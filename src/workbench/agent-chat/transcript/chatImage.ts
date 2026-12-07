/**
 * Loads the images of a chat from the host, the way orca-new's mobile chat does
 * (`mobile-native-chat-image-preview.ts`): a path in the agent attachment store reads through
 * `agentSessionAttachment.read`, any other host path through `files.readChatImage` (the host
 * validates the real file type and its access rule). Nothing is fetched from a URL: a remote
 * `http(s)` image stays a placeholder, so a reply cannot exfiltrate data by naming one. A failed
 * read (older host, missing file, too large for one reply) yields null and the row keeps its chip.
 */
import { orcaRpc } from '@/rpc'

const ATTACHMENT_STORE_DIR = 'agent-session-attachments'
const READ_TIMEOUT_MS = 15_000
/** Each reply can be megabytes; a burst over a slow link must not flood the host's outbound queue. */
const MAX_CONCURRENT_READS = 2
const MAX_CACHED_IMAGES = 40
const MAX_CACHED_CHARS = 24 * 1024 * 1024

export interface ChatImageRef {
  path?: string
  url?: string
  alt?: string
}

/** True for a store path: its files never change once committed, so they are safe to cache. */
export function isAttachmentStorePath(path: string): boolean {
  return path.split(/[\\/]/).includes(ATTACHMENT_STORE_DIR)
}

/** A `data:image/*;base64` URL is already self-contained; it never touches the network. */
export function inlineImageUri(url: string | undefined): string | undefined {
  const trimmed = url?.trim()
  return trimmed && /^data:image\/[a-z0-9.+-]+;base64,/i.test(trimmed) ? trimmed : undefined
}

/** The host path to read, or undefined when the ref has none (remote or empty). */
export function hostImagePath(ref: ChatImageRef): string | undefined {
  if (inlineImageUri(ref.url)) return undefined
  const url = ref.url?.trim()
  // `C:\dir\a.png` and `C:/dir/a.png` are Windows paths, not a one-letter URL scheme.
  const drivePath = url !== undefined && /^[a-z]:[\\/]/i.test(url)
  if (url && !drivePath && /^[a-z][a-z0-9+.-]*:/i.test(url) && !/^file:/i.test(url)) return undefined
  // `file:///C:/x.png` leaves `/C:/x.png`: the slash before a drive letter is not part of the path.
  const stripped = url?.replace(/^file:\/\//i, '').replace(/^\/([a-z]:[\\/])/i, '$1')
  const path = (stripped || ref.path)?.trim()
  return path ? path : undefined
}

export function buildImageDataUri(mimeType: string | undefined, base64: string): string | null {
  if (!mimeType || !/^image\//i.test(mimeType)) return null
  const cleaned = base64.replace(/\s/g, '')
  return cleaned ? `data:${mimeType};base64,${cleaned}` : null
}

const cache = new Map<string, string>()
let cachedChars = 0
const inFlight = new Map<string, Promise<string | null>>()

function writeCache(key: string, uri: string) {
  if (uri.length > MAX_CACHED_CHARS / 2) return
  const existing = cache.get(key)
  if (existing !== undefined) {
    cachedChars -= existing.length
    cache.delete(key)
  }
  cache.set(key, uri)
  cachedChars += uri.length
  while (cache.size > MAX_CACHED_IMAGES || cachedChars > MAX_CACHED_CHARS) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cachedChars -= cache.get(oldest)?.length ?? 0
    cache.delete(oldest)
  }
}

/**
 * A limiter of `max` concurrent runs. A finishing run hands its slot straight to the next waiter
 * (the count stays taken), so a run arriving in between cannot slip in beside it and push the
 * concurrency past the limit.
 */
export function createSlotLimiter(max: number): <T>(run: () => Promise<T>) => Promise<T> {
  let active = 0
  const queue: Array<() => void> = []
  return async <T>(run: () => Promise<T>): Promise<T> => {
    if (active >= max) {
      await new Promise<void>((resolve) => queue.push(resolve))
    } else {
      active += 1
    }
    try {
      return await run()
    } finally {
      const next = queue.shift()
      if (next) next()
      else active -= 1
    }
  }
}

const withSlot = createSlotLimiter(MAX_CONCURRENT_READS)

interface ImageReply {
  content?: string
  isImage?: boolean
  mimeType?: string
}

/** A data URI for the image, or null when it cannot be shown. */
export async function loadChatImage(
  ref: ChatImageRef,
  worktreeSelector: string | undefined
): Promise<string | null> {
  const inline = inlineImageUri(ref.url)
  if (inline) return inline
  const path = hostImagePath(ref)
  if (!path) return null
  const immutable = isAttachmentStorePath(path)
  if (!immutable && !worktreeSelector) return null
  const key = `${immutable ? '' : worktreeSelector}\0${path}`
  // Workspace images are cached too (same bounded LRU, by bytes): a thumbnail and the viewer, or a
  // row that remounts, share one read. The host serves a single representation per image.
  const hit = cache.get(key)
  if (hit !== undefined) {
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }
  const pending = inFlight.get(key)
  if (pending) return pending
  const promise = withSlot(async () => {
    try {
      const reply = immutable
        ? await orcaRpc.call<ImageReply | null>(
            'agentSessionAttachment.read',
            { path },
            { timeoutMs: READ_TIMEOUT_MS }
          )
        : await orcaRpc.call<ImageReply | null>(
            'files.readChatImage',
            { worktree: worktreeSelector, path },
            { timeoutMs: READ_TIMEOUT_MS }
          )
      const uri = reply?.isImage && reply.content ? buildImageDataUri(reply.mimeType, reply.content) : null
      if (uri) writeCache(key, uri)
      return uri
    } catch {
      return null
    } finally {
      inFlight.delete(key)
    }
  })
  inFlight.set(key, promise)
  return promise
}

/** The bytes of a base64 image data URI (for copy and share); null for anything else. */
export function dataUriToBlob(uri: string): Blob | null {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(uri)
  if (!match) return null
  try {
    const binary = atob(match[2])
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return new Blob([bytes], { type: match[1] })
  } catch {
    return null
  }
}

/** Label for a chip or the viewer: the alt text, else the file name. */
export function imageLabel(ref: ChatImageRef): string {
  const alt = ref.alt?.trim()
  if (alt) return alt
  const name = (ref.path ?? ref.url ?? '').split(/[\\/]/).pop()?.trim()
  return name || 'image'
}
