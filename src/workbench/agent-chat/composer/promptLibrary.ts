import type { DraftStorage } from './draftStorage'

const STORAGE_KEY = 'orca-ipad:saved-prompts:v1'
export const MAX_SAVED_PROMPTS = 50
export const MAX_SAVED_PROMPT_CHARS = 20_000

export interface SavedPrompt {
  text: string
  savedAt: number
}

export function readSavedPrompts(storage: DraftStorage | null): SavedPrompt[] {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) ?? '[]')
    if (!Array.isArray(raw)) return []
    const valid = raw.filter((p): p is SavedPrompt => !!p && typeof p === 'object' &&
      typeof p.text === 'string' && p.text.trim().length > 0 &&
      p.text.length <= MAX_SAVED_PROMPT_CHARS && typeof p.savedAt === 'number' && Number.isFinite(p.savedAt))
    return [...new Map(valid.map((p) => [p.text, p])).values()].sort((a, b) => b.savedAt - a.savedAt).slice(0, MAX_SAVED_PROMPTS)
  } catch {
    return []
  }
}

export function addSavedPrompt(prompts: readonly SavedPrompt[], draft: string, now = Date.now()): SavedPrompt[] {
  const text = draft.trim()
  if (!text || text.length > MAX_SAVED_PROMPT_CHARS) return [...prompts]
  return [{ text, savedAt: now }, ...prompts.filter((p) => p.text !== text)].slice(0, MAX_SAVED_PROMPTS)
}

export function writeSavedPrompts(storage: DraftStorage | null, prompts: readonly SavedPrompt[]): boolean {
  if (!storage) return false
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(prompts.slice(0, MAX_SAVED_PROMPTS)))
    return true
  } catch {
    return false
  }
}

/** Insert without overwriting any portion of an unsent draft. */
export function insertSavedPrompt(draft: string, caret: number, prompt: string) {
  const at = Math.max(0, Math.min(caret, draft.length))
  const before = draft.slice(0, at)
  const after = draft.slice(at)
  const text = prompt.trim()
  if (!text) return { text: draft, caret: at }
  const lead = before && !before.endsWith('\n') ? '\n\n' : ''
  const tail = after && !after.startsWith('\n') ? '\n\n' : ''
  const insertion = lead + text
  return { text: before + insertion + tail + after, caret: before.length + insertion.length }
}
