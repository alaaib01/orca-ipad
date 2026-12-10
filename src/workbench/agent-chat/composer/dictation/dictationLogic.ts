import type { SpeechSetupState } from '../../../../rpc/types'

export type DictationPhase = 'idle' | 'starting' | 'recording' | 'finishing'

export type DictationGate =
  | { available: false }
  | { available: true; ready: true }
  | { available: true; ready: false; reason: string }

/**
 * The mic shows only when the host answered `speech.models.list` (a refusal or an older host with
 * no such method means no dictation, so no dead button). Whether it can record right now follows
 * the host's voice settings: enabled, a model selected, and that model ready.
 */
export function gateFromSetup(setup: SpeechSetupState | null): DictationGate {
  if (!setup || typeof setup.enabled !== 'boolean') return { available: false }
  if (!setup.enabled) {
    return {
      available: true,
      ready: false,
      reason: 'Voice dictation is off on the computer. Turn it on in Nexora settings, under Voice.'
    }
  }
  const model = setup.models?.find((m) => m.id === setup.selectedModelId)
  if (!setup.selectedModelId || !model) {
    return {
      available: true,
      ready: false,
      reason: 'No speech model is selected on the computer. Choose one in Nexora settings, under Voice.'
    }
  }
  if (model.status !== 'ready') {
    return {
      available: true,
      ready: false,
      reason: `The speech model "${model.label}" is not ready on the computer. Finish setting it up in Nexora settings, under Voice.`
    }
  }
  return { available: true, ready: true }
}

export interface InsertResult {
  value: string
  caret: number
}

/**
 * Inserts dictated text over the selection, adding one space on a side that would otherwise glue
 * the words to their neighbours (not next to a newline, an edge, or existing whitespace).
 */
export function insertAtCaret(value: string, start: number, end: number, text: string): InsertResult {
  const dictated = text.trim()
  const s = Math.max(0, Math.min(start, value.length))
  const e = Math.max(s, Math.min(end, value.length))
  if (!dictated) return { value, caret: e }
  const before = value.slice(0, s)
  const after = value.slice(e)
  const lead = before.length > 0 && !/\s$/.test(before) ? ' ' : ''
  const trail = after.length > 0 && !/^\s/.test(after) ? ' ' : ''
  const inserted = `${lead}${dictated}${trail}`
  return { value: before + inserted + after, caret: before.length + lead.length + dictated.length + trail.length }
}

/** `0..1` level to a handful of bars for the indicator. */
export function levelBars(level: number, bars = 4): number {
  const clamped = Math.max(0, Math.min(1, level))
  return clamped === 0 ? 0 : Math.max(1, Math.round(clamped * bars))
}

/** Seconds as `m:ss`. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}
