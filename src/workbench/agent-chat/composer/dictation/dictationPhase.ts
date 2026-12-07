/**
 * The dictation phase machine, pure. The mic button's tap, the capture becoming ready or failing,
 * an iOS interruption (the mic track ends, or the audio context leaves `running`) and the host's
 * stop all go through `nextPhase`, so one tap can never start two dictations and an interruption
 * always lands in a clean state.
 */
import type { DictationPhase } from './dictationLogic'

export type DictationEvent =
  | 'tap'
  | 'ready'
  | 'failed'
  /** The host ended the dictation (final text or error). */
  | 'stopped'
  /** The mic track ended or the audio context was interrupted/closed under us. */
  | 'interrupted'
  /** The user's cancel, or the chat/tab it belonged to went away. */
  | 'cancel'

/** What the caller must do besides showing the new phase. */
export type DictationAction = 'start' | 'stop' | 'cancel' | 'none'

export interface DictationStep {
  phase: DictationPhase
  action: DictationAction
}

export function nextPhase(phase: DictationPhase, event: DictationEvent): DictationStep {
  switch (event) {
    case 'tap':
      // 'starting' is set before the first await, so a second tap lands here and cancels the start
      // instead of beginning another one.
      if (phase === 'idle') return { phase: 'starting', action: 'start' }
      if (phase === 'starting') return { phase: 'idle', action: 'cancel' }
      if (phase === 'recording') return { phase: 'finishing', action: 'stop' }
      return { phase, action: 'none' }
    case 'ready':
      return { phase: phase === 'starting' ? 'recording' : phase, action: 'none' }
    case 'interrupted':
      // What was said so far is kept: stop and transcribe it. Before recording there is nothing to keep.
      if (phase === 'recording') return { phase: 'finishing', action: 'stop' }
      if (phase === 'starting') return { phase: 'idle', action: 'cancel' }
      return { phase, action: 'none' }
    case 'cancel':
      return phase === 'idle' ? { phase, action: 'none' } : { phase: 'idle', action: 'cancel' }
    case 'failed':
    case 'stopped':
      return { phase: 'idle', action: 'none' }
  }
}

/**
 * Whether an audio context state, seen after it was running, means the mic stopped delivering audio:
 * anything but 'running' (WebKit reports a phone call or Siri as 'interrupted', others as 'suspended').
 */
export function contextLost(state: string): boolean {
  return state !== 'running'
}

/** Resolves when `ready` does, or rejects with `message` after `ms` (the context never resumed). */
export function withTimeout(ready: Promise<unknown>, ms: number, message: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms)
    ready.then(
      () => {
        clearTimeout(timer)
        resolve()
      },
      (err) => {
        clearTimeout(timer)
        reject(err instanceof Error ? err : new Error(message))
      }
    )
  })
}
