/**
 * What a plain send does while a turn runs: queue it as a follow-up (default) or steer it into the
 * running turn. Mirrors orca-new's `nativeChatQueueFollowUps` setting (shared/native-chat/input/
 * composer/native-chat-follow-up-behavior.ts); here it is a device preference in localStorage, since
 * the iPad client does not edit the host's settings. Only matters where the agent can be steered.
 */
import { useCallback, useEffect, useState } from 'react'

export type FollowUpDefault = 'queue' | 'steer'

export const FOLLOW_UP_STORAGE_KEY = 'orca-ipad:chat-follow-up-default'

interface PrefStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** Only an explicit `steer` changes the default; anything else (missing, garbled) queues. */
export function parseFollowUp(raw: string | null | undefined): FollowUpDefault {
  return raw === 'steer' ? 'steer' : 'queue'
}

export function readFollowUp(storage: PrefStorage | null): FollowUpDefault {
  try {
    return parseFollowUp(storage?.getItem(FOLLOW_UP_STORAGE_KEY))
  } catch {
    return 'queue'
  }
}

export function writeFollowUp(storage: PrefStorage | null, value: FollowUpDefault): void {
  try {
    storage?.setItem(FOLLOW_UP_STORAGE_KEY, value)
  } catch {
    // Private mode or a full store: the choice lasts until reload.
  }
}

function browserStorage(): PrefStorage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

/** The persisted follow-up default, kept in step across panes through the `storage` event. */
export function useFollowUpDefault(): [FollowUpDefault, (next: FollowUpDefault) => void] {
  const [value, setValue] = useState<FollowUpDefault>(() => readFollowUp(browserStorage()))
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === FOLLOW_UP_STORAGE_KEY) setValue(parseFollowUp(e.newValue))
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  const set = useCallback((next: FollowUpDefault) => {
    setValue(next)
    writeFollowUp(browserStorage(), next)
  }, [])
  return [value, set]
}
