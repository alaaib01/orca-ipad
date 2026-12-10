/**
 * One host dictation, driven over `speech.dictation.start/chunk/finish/cancel` exactly like
 * orca-new's paired web client (`web-speech-api.ts`): one chunk in flight at a time (audio captured
 * meanwhile rides in the next, so a slow link batches), `seq` counting up from 0, the host's text
 * so far kept when the stream fails, and a finish deadline that scales with the audio sent.
 *
 * The transport is injected, so this runs unchanged under node tests.
 */
import type { SpeechDictationMethod } from '../../../../rpc/types'
import { encodePcm16Base64, takePendingAudio } from './pcm'

export type DictationCall = <T>(
  method: SpeechDictationMethod,
  params: unknown,
  timeoutMs?: number
) => Promise<T>

/** A paired client waits out the host's cloud deadline for this much audio (orca-new `dictation-finish-deadlines`). */
export function finishTimeoutMs(audioSeconds: number): number {
  const seconds = Math.min(audioSeconds, 10 * 60)
  const samples = Math.ceil(seconds * 16_000)
  const cloudMs = 30_000 + Math.ceil((44 + samples * 2) / 125)
  return Math.max(60_000, cloudMs) + 15_000
}

/** A slow link can leave a backlog behind Stop; past this, keep the text so far. */
export const STOP_DRAIN_TIMEOUT_MS = 10_000

const HOST_MESSAGES: ReadonlyMap<string, string> = new Map([
  [
    'dictation_already_active',
    'Dictation is already in use on the computer or another device. Update Nexora on the computer to dictate from several devices at once.'
  ],
  [
    'dictation_session_limit',
    'Too many devices are dictating on this computer. Try again when one finishes.'
  ],
  [
    'dictation_model_busy',
    'Another device is dictating with a different speech model. Try again when it finishes.'
  ],
  ['dictation_requires_mobile_client', 'Re-pair this device with the computer to use dictation.'],
  ['dictation_owner_mismatch', 'Dictation lost its connection to the computer. Try again.'],
  ['dictation_stream_not_started', 'Dictation lost its connection to the computer. Try again.'],
  ['dictation_stream_closing', 'Dictation lost its connection to the computer. Try again.'],
  [
    'voice_dictation_disabled',
    'Voice dictation is off on the computer. Turn it on in Nexora settings, under Voice.'
  ],
  [
    'voice_model_not_selected',
    'No speech model is selected on the computer. Choose one in Nexora settings, under Voice.'
  ]
])

/** A host refusal in words; unknown text passes through. */
export function dictationErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const known = HOST_MESSAGES.get(raw)
  if (known) return known
  if (raw.startsWith('voice_model_not_ready')) {
    return 'The speech model is not ready on the computer. Finish setting it up in Nexora settings, under Voice.'
  }
  if (raw.startsWith('speech_unavailable')) return 'Update Nexora on this computer to use voice dictation.'
  return raw || 'Dictation failed.'
}

export interface HostDictationEvents {
  /** Text so far, replaced (not appended) each time the host's answer changes. */
  onPartial?: (text: string) => void
  /** The final text; also sent for the text so far when a stream fails. */
  onFinal: (text: string) => void
  onError: (message: string) => void
  /** Always last, once. */
  onStopped: () => void
  /** The host's cloud upload filled up: the capture should stop as if Stop was pressed. */
  onAudioLimit?: () => void
}

export interface HostDictation {
  start: () => Promise<void>
  feed: (samples: Float32Array, sampleRate: number) => void
  stop: () => Promise<void>
  cancel: () => Promise<void>
}

export function createHostDictation(
  call: DictationCall,
  events: HostDictationEvents,
  opts: { worktreeId?: string; id?: string } = {}
): HostDictation {
  const dictationId = opts.id ?? `ipad-${crypto.randomUUID()}`
  let seq = 0
  let sampleRate = 0
  let sentSeconds = 0
  let pending: Float32Array[] = []
  let sending: Promise<void> | null = null
  let failed = false
  let ended = false
  let active = false
  let textSoFar = ''
  let limit: 'no' | 'reached' | 'reported' = 'no'

  const cancelOnHost = () =>
    call('speech.dictation.cancel', { dictationId }).catch(() => undefined)

  const stopped = () => {
    if (ended) return
    ended = true
    events.onStopped()
  }

  const fail = (error: unknown) => {
    if (textSoFar) events.onFinal(textSoFar)
    events.onError(dictationErrorMessage(error))
  }

  const sendPending = async (): Promise<void> => {
    while (pending.length > 0 && !failed) {
      const taken = takePendingAudio(pending)
      if (!taken) break
      pending = taken.rest
      try {
        sentSeconds += taken.audio.length / sampleRate
        const reply = await call<{ text?: string; audioLimitReached?: boolean }>(
          'speech.dictation.chunk',
          {
            dictationId,
            audioBase64: encodePcm16Base64(taken.audio),
            sampleRate,
            seq: seq++
          }
        )
        if (reply?.audioLimitReached && limit === 'no') limit = 'reached'
        // The host repeats unchanged text about once a second in case a reply was lost.
        if (reply?.text && reply.text !== textSoFar) {
          textSoFar = reply.text
          events.onPartial?.(reply.text)
        }
        if (limit === 'reached') {
          limit = 'reported'
          events.onAudioLimit?.()
        }
      } catch (error) {
        if (!failed) {
          failed = true
          pending = []
          fail(error)
        }
      }
    }
    sending = null
  }

  return {
    async start() {
      try {
        await call('speech.dictation.start', {
          dictationId,
          ...(opts.worktreeId ? { worktreeId: opts.worktreeId } : {})
        })
        active = true
        // A cancel that landed while the host was starting couldn't reach this dictation yet.
        if (ended || failed) void cancelOnHost()
      } catch (error) {
        // A start that timed out may still finish on the host and hold one of its slots.
        void cancelOnHost()
        throw error
      }
    },
    feed(samples, rate) {
      if (!active || failed || ended) return
      pending.push(samples)
      sampleRate = rate
      sending ??= sendPending()
    },
    async stop() {
      if (ended) return
      try {
        if (!active) return
        active = false
        const drained = sending
          ? await Promise.race([
              sending.then(() => true),
              new Promise<boolean>((resolve) => setTimeout(() => resolve(false), STOP_DRAIN_TIMEOUT_MS))
            ])
          : true
        if (!drained) {
          failed = true
          pending = []
          throw new Error('dictation_stream_closing')
        }
        if (failed) {
          await cancelOnHost()
          return
        }
        const reply = await call<{ text?: string }>(
          'speech.dictation.finish',
          { dictationId },
          finishTimeoutMs(sentSeconds)
        )
        if (reply?.text) events.onFinal(reply.text)
      } catch (error) {
        void cancelOnHost()
        fail(error)
      } finally {
        stopped()
      }
    },
    async cancel() {
      if (ended) return
      active = false
      failed = true
      pending = []
      await cancelOnHost()
      stopped()
    }
  }
}
