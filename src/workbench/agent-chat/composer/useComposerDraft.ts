import { useEffect, useRef } from 'react'
import {
  browserDraftStorage,
  flushLatestDraft,
  installDraftFlushListeners,
  loadDraft,
  saveDraft,
  type DraftSkill
} from './draftStorage'

const DEBOUNCE_MS = 250

interface DraftBinding {
  /** Per-chat key (see `draftKey`). */
  storageKey: string
  input: string
  skills: DraftSkill[]
  setInput: (text: string) => void
  setSkills: (skills: DraftSkill[]) => void
}

/**
 * Persists the unsent text + attached skills (250 ms debounce) and restores them when the
 * composer is empty on mount or when the chat key changes. Never overwrites a non-empty composer.
 * A send empties the composer, so the debounced save removes the stored entry.
 */
export function useComposerDraft({ storageKey, input, skills, setInput, setSkills }: DraftBinding) {
  const latest = useRef({ storageKey, input, skills })
  const saveRuns = useRef(0)
  const setters = useRef({ setInput, setSkills })
  setters.current = { setInput, setSkills }
  const empty = !input && skills.length === 0
  const emptyRef = useRef(empty)
  emptyRef.current = empty

  // Restore on mount / chat change (composer must be empty).
  useEffect(() => {
    if (!emptyRef.current) return
    const draft = loadDraft(browserDraftStorage(), storageKey)
    if (!draft) return
    if (draft.text) setters.current.setInput(draft.text)
    if (draft.skills.length > 0) setters.current.setSkills(draft.skills)
  }, [storageKey])

  // Debounced save of the latest state.
  useEffect(() => {
    latest.current = { storageKey, input, skills }
    saveRuns.current += 1
    const timer = window.setTimeout(() => {
      saveDraft(browserDraftStorage(), storageKey, { text: input, skills })
    }, DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [storageKey, input, skills])

  // Flush the pending save for the old chat when the key changes or the composer unmounts.
  useEffect(() => {
    const key = storageKey
    return () => {
      // An untouched empty composer must not delete a stored draft (StrictMode remount, fast unmount).
      if (latest.current.storageKey === key) {
        flushLatestDraft(browserDraftStorage(), latest.current, saveRuns.current)
      }
    }
  }, [storageKey])

  // WKWebView may suspend or kill the page in the background without unmounting: flush then too.
  useEffect(
    () =>
      installDraftFlushListeners(window, document, () => {
        flushLatestDraft(browserDraftStorage(), latest.current, saveRuns.current)
      }),
    []
  )
}
