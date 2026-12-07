/**
 * A send the host refused after the pane moved to another session. The words, skills and images
 * belong to the session the send was made in, so they must not land in the composer that now shows
 * another one. They wait here, per draft key, and the composer of that session takes them back when
 * the user returns to it (and only if it is still empty).
 */
import { MESSAGE_IMAGE_MAX_COUNT } from '../composer/attachmentRules'

export interface RestoredImage {
  path: string
  name: string
}

export interface StaleRestore<S = { name: string; path: string }> {
  text?: string
  skills?: S[]
  images?: RestoredImage[]
}

/** Few sessions are ever left mid-send; the oldest entry goes first. */
export const STALE_RESTORE_MAX = 20

const pending = new Map<string, StaleRestore<unknown>>()

/** Adds to what is already waiting for `key` (the composer and the session each hold a part). */
export function stashStaleRestore<S>(key: string, part: StaleRestore<S>): void {
  const prev = pending.get(key) as StaleRestore<S> | undefined
  pending.delete(key)
  pending.set(key, {
    text: part.text ?? prev?.text,
    skills: part.skills?.length ? part.skills : prev?.skills,
    images: part.images?.length ? part.images : prev?.images
  })
  while (pending.size > STALE_RESTORE_MAX) {
    const oldest = pending.keys().next().value
    if (oldest === undefined) break
    pending.delete(oldest)
  }
}

/** Removes and returns what waits for `key`. */
export function takeStaleRestore<S = { name: string; path: string }>(key: string): StaleRestore<S> | null {
  const got = pending.get(key) as StaleRestore<S> | undefined
  pending.delete(key)
  return got ?? null
}

export function clearStaleRestores(): void {
  pending.clear()
}

/**
 * Restored images join what the user attached meanwhile, within the cap: the new attachments stay,
 * restored ones fill the remaining room (and come first, as they were attached first). `dropped`
 * counts the restored images that no longer fit.
 */
export function mergeRestoredImages(
  current: readonly RestoredImage[],
  restored: readonly RestoredImage[],
  max: number = MESSAGE_IMAGE_MAX_COUNT
): { images: RestoredImage[]; dropped: number } {
  const have = new Set(current.map((i) => i.path))
  const fresh = restored.filter((i, idx) => !have.has(i.path) && restored.findIndex((x) => x.path === i.path) === idx)
  const room = Math.max(0, max - current.length)
  const kept = fresh.slice(0, room)
  return { images: [...kept, ...current], dropped: fresh.length - kept.length }
}

/** What a composer with this state takes from a stashed restore: only into empty fields. */
export function planStaleRestore<S>(
  cur: { input: string; skills: readonly S[]; images: readonly RestoredImage[] },
  restore: StaleRestore<S>
): { input?: string; skills?: S[]; images?: RestoredImage[]; dropped: number } {
  const out: { input?: string; skills?: S[]; images?: RestoredImage[]; dropped: number } = { dropped: 0 }
  if (restore.text && !cur.input.trim()) out.input = restore.text
  if (restore.skills?.length && cur.skills.length === 0) out.skills = restore.skills
  if (restore.images?.length) {
    const merged = mergeRestoredImages(cur.images, restore.images)
    if (merged.images.length !== cur.images.length) out.images = merged.images
    out.dropped = merged.dropped
  }
  return out
}
