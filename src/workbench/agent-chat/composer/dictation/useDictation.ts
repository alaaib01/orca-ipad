import { useCallback, useEffect, useRef, useState } from 'react'
import { speechApi } from '@/rpc'
import type { SpeechSetupState } from '@/rpc/types'
import { createHostDictation, dictationErrorMessage, type HostDictation } from './hostDictation'
import {
  MicError,
  micCaptureAvailable,
  prepareAudioContext,
  startMicCapture,
  type MicCapture,
  type PreparedAudio
} from './micCapture'
import { audioLevel, DICTATION_SAMPLE_RATE, Resampler } from './pcm'
import { gateFromSetup, levelBars, type DictationGate, type DictationPhase } from './dictationLogic'
import { nextPhase } from './dictationPhase'

export interface UseDictationArgs {
  connected: boolean
  worktreeId?: string
  /** The final dictated text, to insert at the caret. */
  onText: (text: string) => void
  /** Identifies the chat and tab this composer shows; a change drops any dictation in progress. */
  scope?: string
  /** False while the composer's tab is hidden: a recording stops (keeping its text). */
  active?: boolean
}

export interface DictationState {
  /** The mic is worth showing: the host answered setup and this webview can record. */
  available: boolean
  phase: DictationPhase
  /** 0..4 bars. */
  bars: number
  elapsedMs: number
  /** The host's text so far while recording, shown as a preview (inserted once, on finish). */
  partial: string
  error: string | null
  /** Why the host cannot dictate right now (off, no model), when it is known. */
  notReady: string | null
  toggle: () => void
  cancel: () => void
  dismissError: () => void
}

/** Mic capture to host dictation. Insert-on-finish: nothing touches the draft until the final text. */
export function useDictation({ connected, worktreeId, onText, scope, active }: UseDictationArgs): DictationState {
  const [gate, setGate] = useState<DictationGate>({ available: false })
  const [phase, setPhase] = useState<DictationPhase>('idle')
  const [bars, setBars] = useState(0)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [partial, setPartial] = useState('')
  const [error, setError] = useState<string | null>(null)
  const phaseRef = useRef<DictationPhase>('idle')
  const dictationRef = useRef<HostDictation | null>(null)
  const micRef = useRef<MicCapture | null>(null)
  const preparedRef = useRef<PreparedAudio | null>(null)
  /** Bumped whenever a start is cancelled; a start that finds it changed stops where it is. */
  const startToken = useRef(0)
  const startedAt = useRef(0)
  const onTextRef = useRef(onText)
  onTextRef.current = onText
  const gateRef = useRef(gate)
  gateRef.current = gate
  const canRecord = micCaptureAvailable()

  const setPhaseBoth = useCallback((next: DictationPhase) => {
    phaseRef.current = next
    setPhase(next)
  }, [])

  const readSetup = useCallback(async (): Promise<DictationGate> => {
    let setup: SpeechSetupState | null = null
    try {
      setup = await speechApi.setup(worktreeId)
    } catch {
      setup = null
    }
    const next = gateFromSetup(setup)
    setGate(next)
    return next
  }, [worktreeId])

  // Ask the host once per connection; a refusal means no mic button (no dead UI).
  useEffect(() => {
    if (!connected || !canRecord) {
      setGate({ available: false })
      return
    }
    void readSetup()
  }, [connected, canRecord, readSetup])

  const teardown = useCallback(() => {
    micRef.current?.stop()
    micRef.current = null
    setBars(0)
  }, [])

  const reset = useCallback(() => {
    dictationRef.current = null
    teardown()
    setPartial('')
    setElapsedMs(0)
    setPhaseBoth('idle')
  }, [teardown, setPhaseBoth])

  const stop = useCallback(() => {
    const d = dictationRef.current
    if (!d || phaseRef.current !== 'recording') return
    setPhaseBoth('finishing')
    teardown()
    void d.stop()
  }, [teardown, setPhaseBoth])

  /** Drops a dictation in any phase, including a start that has not reached the host yet. */
  const cancel = useCallback(() => {
    if (phaseRef.current === 'idle') return
    startToken.current += 1
    preparedRef.current?.discard()
    preparedRef.current = null
    const d = dictationRef.current
    dictationRef.current = null
    teardown()
    if (d) void d.cancel()
    setPartial('')
    setElapsedMs(0)
    setPhaseBoth('idle')
  }, [teardown, setPhaseBoth])

  const begin = useCallback(
    async (prepared: PreparedAudio, token: number) => {
      const current = () => startToken.current === token
      let resampler: Resampler | null = null
      const fail = (err: unknown) => {
        if (!current()) return
        startToken.current += 1
        preparedRef.current?.discard()
        preparedRef.current = null
        const d = dictationRef.current
        dictationRef.current = null
        if (d) void d.cancel()
        teardown()
        setError(err instanceof MicError ? err.message : dictationErrorMessage(err))
        setPartial('')
        setPhaseBoth(nextPhase(phaseRef.current, 'failed').phase)
      }
      try {
        // The gate is read after the tap so the context could be resumed inside the gesture.
        const g = gateRef.current.available && gateRef.current.ready ? gateRef.current : await readSetup()
        if (!current()) return
        if (!g.available) {
          cancel()
          return
        }
        if (!g.ready) {
          cancel()
          setError(g.reason)
          return
        }
        const created = createHostDictation(
          (method, params, timeoutMs) => speechApi.dictation(method, params, timeoutMs),
          {
            onPartial: (text) => {
              if (dictationRef.current === created) setPartial(text)
            },
            onFinal: (text) => {
              if (dictationRef.current === created) onTextRef.current(text)
            },
            onError: (message) => {
              if (dictationRef.current !== created) return
              setError(message)
              // A failed chunk ends the host side (its text already came through onFinal); stop the
              // mic and timer too instead of recording into nothing next to the error.
              if (phaseRef.current === 'recording') {
                dictationRef.current = null
                teardown()
                void created.cancel().catch(() => undefined)
                setPartial('')
                setElapsedMs(0)
                setPhaseBoth('idle')
              }
            },
            onAudioLimit: () => {
              if (dictationRef.current === created) stop()
            },
            onStopped: () => {
              if (dictationRef.current === created) {
                reset()
              }
            }
          },
          { worktreeId }
        )
        dictationRef.current = created
        await created.start()
        if (!current()) return
        let lastBars = 0
        const mic = await startMicCapture(
          (block) => {
            if (dictationRef.current !== created || phaseRef.current !== 'recording') return
            const b = levelBars(audioLevel(block))
            if (b !== lastBars) {
              lastBars = b
              setBars(b)
            }
            if (resampler) created.feed(resampler.process(block), DICTATION_SAMPLE_RATE)
          },
          prepared,
          {
            onInterrupted: () => {
              if (dictationRef.current !== created) return
              // The capture is already stopped. Keep what was said, or drop a start that never began.
              micRef.current = null
              setBars(0)
              const step = nextPhase(phaseRef.current, 'interrupted')
              if (step.action === 'stop') {
                setPhaseBoth(step.phase)
                void created.stop()
              } else if (step.action === 'cancel') {
                cancel()
              }
            }
          }
        )
        preparedRef.current = null
        if (!current()) {
          mic.stop()
          return
        }
        micRef.current = mic
        // Blocks are fed only once recording, so the resampler always has the real capture rate.
        resampler = new Resampler(mic.sampleRate)
        startedAt.current = Date.now()
        setElapsedMs(0)
        setPhaseBoth(nextPhase(phaseRef.current, 'ready').phase)
      } catch (err) {
        fail(err)
      }
    },
    [worktreeId, stop, reset, cancel, teardown, readSetup, setPhaseBoth]
  )

  const toggle = useCallback(() => {
    // Everything up to the first await runs inside the tap: the phase flips to 'starting' first, so
    // a second tap cancels instead of starting another dictation, and the audio context is created
    // and resumed while the browser still counts this as a user gesture.
    const step = nextPhase(phaseRef.current, 'tap')
    if (step.action === 'none') return
    if (step.action === 'stop') return stop()
    if (step.action === 'cancel') return cancel()
    setError(null)
    setPartial('')
    setPhaseBoth(step.phase)
    let prepared: PreparedAudio
    try {
      prepared = prepareAudioContext()
    } catch (err) {
      setError(err instanceof MicError ? err.message : dictationErrorMessage(err))
      setPhaseBoth('idle')
      return
    }
    preparedRef.current = prepared
    startToken.current += 1
    void begin(prepared, startToken.current)
  }, [stop, cancel, begin, setPhaseBoth])

  useEffect(() => {
    if (phase !== 'recording') return
    const timer = window.setInterval(() => setElapsedMs(Date.now() - startedAt.current), 250)
    return () => window.clearInterval(timer)
  }, [phase])

  // Backgrounding the app keeps what was said; leaving the chat drops the session.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') stop()
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [stop])
  // Unmount, and a change of chat or tab, drop the dictation: its text belongs to the old draft.
  useEffect(() => cancel, [cancel, scope])
  // Inactive tabs stay mounted (hidden): leaving one must not keep the mic live out of sight.
  // Like backgrounding, it keeps what was said (it lands in that tab's own draft).
  useEffect(() => {
    if (active !== false) return
    if (phaseRef.current === 'recording') stop()
    else if (phaseRef.current === 'starting') cancel()
  }, [active, stop, cancel])
  useEffect(() => {
    if (!connected && phaseRef.current !== 'idle') cancel()
  }, [connected, cancel])

  const dismissError = useCallback(() => setError(null), [])
  const notReady = gate.available && !gate.ready ? gate.reason : null

  return {
    available: gate.available && canRecord,
    phase,
    bars,
    elapsedMs,
    partial,
    error,
    notReady,
    toggle,
    cancel,
    dismissError
  }
}
