/** Bounded localStorage persistence of unsent composer drafts, keyed per chat. */

export const DRAFT_STORAGE_KEY = 'orca-ipad:chat-drafts:v1'
export const MAX_DRAFT_ENTRIES = 50
export const MAX_DRAFT_CHARS = 50_000
export const MAX_DRAFT_SKILLS = 20

export interface DraftSkill {
  name: string
  path: string
}

export interface ComposerDraft {
  text: string
  skills: DraftSkill[]
}

interface StoredDraft extends ComposerDraft {
  at: number
}

export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** `session:<id>` once a session exists, else `tab:<id>`. */
export function draftKey(sessionId: string | null | undefined, tabId: string): string {
  return sessionId ? `session:${sessionId}` : `tab:${tabId}`
}

function sanitizeEntry(raw: unknown): StoredDraft | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const text = typeof r.text === 'string' ? r.text.slice(0, MAX_DRAFT_CHARS) : ''
  const skills: DraftSkill[] = Array.isArray(r.skills)
    ? r.skills
        .filter(
          (s): s is DraftSkill =>
            !!s &&
            typeof s === 'object' &&
            typeof (s as DraftSkill).name === 'string' &&
            typeof (s as DraftSkill).path === 'string'
        )
        .slice(0, MAX_DRAFT_SKILLS)
        .map((s) => ({ name: s.name, path: s.path }))
    : []
  if (!text && skills.length === 0) return null
  const at = typeof r.at === 'number' && Number.isFinite(r.at) ? r.at : 0
  return { text, skills, at }
}

/** Never throws: malformed or missing storage yields an empty map. */
export function readDrafts(storage: DraftStorage | null | undefined): Record<string, StoredDraft> {
  if (!storage) return {}
  try {
    const parsed: unknown = JSON.parse(storage.getItem(DRAFT_STORAGE_KEY) ?? '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, StoredDraft> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const entry = sanitizeEntry(v)
      if (entry) out[k] = entry
    }
    return out
  } catch {
    return {}
  }
}

function writeDrafts(storage: DraftStorage, drafts: Record<string, StoredDraft>): void {
  const keys = Object.keys(drafts)
  if (keys.length > MAX_DRAFT_ENTRIES) {
    keys
      .sort((a, b) => drafts[b]!.at - drafts[a]!.at)
      .slice(MAX_DRAFT_ENTRIES)
      .forEach((k) => delete drafts[k])
  }
  // On a quota error, evict the oldest drafts (the newest one, being typed now, goes last) and
  // retry, instead of failing every later save silently. Private mode still ends best-effort.
  const order = Object.keys(drafts).sort((a, b) => drafts[a]!.at - drafts[b]!.at)
  for (;;) {
    try {
      if (Object.keys(drafts).length === 0) storage.removeItem(DRAFT_STORAGE_KEY)
      else storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(drafts))
      return
    } catch {
      const oldest = order.shift()
      if (oldest === undefined || order.length === 0) return
      delete drafts[oldest]
    }
  }
}

export function loadDraft(storage: DraftStorage | null | undefined, key: string): ComposerDraft | null {
  const entry = readDrafts(storage)[key]
  return entry ? { text: entry.text, skills: entry.skills } : null
}

/** Saves the draft; an empty draft removes the entry (this is also how a send clears it). */
export function saveDraft(
  storage: DraftStorage | null | undefined,
  key: string,
  draft: ComposerDraft,
  now: number = Date.now()
): void {
  if (!storage) return
  const drafts = readDrafts(storage)
  if (!draft.text && draft.skills.length === 0) {
    if (!(key in drafts)) return
    delete drafts[key]
  } else {
    drafts[key] = sanitizeEntry({ ...draft, at: now })!
  }
  writeDrafts(storage, drafts)
}

export function clearDraft(storage: DraftStorage | null | undefined, key: string): void {
  saveDraft(storage, key, { text: '', skills: [] })
}

export interface LatestDraft {
  storageKey: string
  input: string
  skills: DraftSkill[]
}

/**
 * Writes the latest draft now (the debounced save may still be pending). An untouched empty
 * composer (first render only) must not delete a stored draft, so it is skipped. Returns whether
 * it wrote.
 */
export function flushLatestDraft(
  storage: DraftStorage | null | undefined,
  latest: LatestDraft,
  saveRuns: number
): boolean {
  if (saveRuns <= 1 && !latest.input && latest.skills.length === 0) return false
  saveDraft(storage, latest.storageKey, { text: latest.input, skills: latest.skills })
  return true
}

interface FlushTarget {
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
}

/**
 * Calls `flush` on `pagehide` and when the document turns hidden: WKWebView may suspend or kill
 * the page in the background without ever running an unmount. Returns the unsubscribe.
 */
export function installDraftFlushListeners(
  win: FlushTarget,
  doc: FlushTarget & { visibilityState?: string },
  flush: () => void
): () => void {
  const onPageHide = () => flush()
  const onVisibility = () => {
    if (doc.visibilityState === 'hidden') flush()
  }
  win.addEventListener('pagehide', onPageHide)
  doc.addEventListener('visibilitychange', onVisibility)
  return () => {
    win.removeEventListener('pagehide', onPageHide)
    doc.removeEventListener('visibilitychange', onVisibility)
  }
}

export function browserDraftStorage(): DraftStorage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}
