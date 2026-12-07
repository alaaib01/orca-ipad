/**
 * Microphone capture for dictation: getUserMedia into an AudioContext, mono blocks of Float32 to
 * `onBlock` at the context's own rate (the caller resamples to 16 kHz). An AudioWorklet runs the
 * tap off the main thread and batches its 128-sample frames into ~2048-sample blocks (transferred,
 * not copied); where it cannot load (CSP on blob: modules, old WebKit) a ScriptProcessor does the
 * same job.
 *
 * WebKit starts an AudioContext suspended unless it is created and resumed inside the user's tap, so
 * `prepareAudioContext` runs synchronously from the tap handler, before anything is awaited.
 */
import { contextLost, withTimeout } from './dictationPhase'

export interface MicCapture {
  sampleRate: number
  stop: () => void
}

export type MicErrorKind = 'unsupported' | 'denied' | 'no-device' | 'failed'

export class MicError extends Error {
  constructor(
    readonly kind: MicErrorKind,
    message: string
  ) {
    super(message)
  }
}

/** Samples per block handed to `onBlock` (about 43 ms at 48 kHz). */
export const CAPTURE_BLOCK_SAMPLES = 2048

/** How long the context may take to resume before the tap is treated as blocked. */
export const CONTEXT_RESUME_TIMEOUT_MS = 3000

const WORKLET_SOURCE = `
class DictationTap extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buf = new Float32Array(${CAPTURE_BLOCK_SAMPLES})
    this.n = 0
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0]
    if (!channel) return true
    let i = 0
    while (i < channel.length) {
      const take = Math.min(channel.length - i, this.buf.length - this.n)
      this.buf.set(channel.subarray(i, i + take), this.n)
      this.n += take
      i += take
      if (this.n === this.buf.length) {
        const full = this.buf
        this.buf = new Float32Array(${CAPTURE_BLOCK_SAMPLES})
        this.n = 0
        this.port.postMessage(full, [full.buffer])
      }
    }
    return true
  }
}
registerProcessor('orca-dictation-tap', DictationTap)
`

type AudioContextCtor = typeof AudioContext

function audioContextCtor(): AudioContextCtor | undefined {
  const g = globalThis as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor }
  return g.AudioContext ?? g.webkitAudioContext
}

/** Whether this webview can capture at all (a non-secure context has no `mediaDevices`). */
export function micCaptureAvailable(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    audioContextCtor() !== undefined
  )
}

export function micErrorFrom(error: unknown): MicError {
  if (error instanceof MicError) return error
  const name = (error as { name?: string } | null)?.name
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new MicError(
      'denied',
      'Microphone access is off. Allow it for this app in Settings, then try again.'
    )
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return new MicError('no-device', 'No microphone was found.')
  }
  return new MicError('failed', 'The microphone could not be started.')
}

/** An audio context created and resumed in the tap, with a promise for it running. */
export interface PreparedAudio {
  ctx: AudioContext
  /** Resolves once the context runs; rejects after `CONTEXT_RESUME_TIMEOUT_MS`. */
  ready: Promise<void>
  /** Closes the context when capture never started. */
  discard: () => void
}

/**
 * Call synchronously from the tap handler, before any await. Creates the context and starts its
 * resume inside the gesture; throws a `MicError` when this webview cannot record.
 */
export function prepareAudioContext(): PreparedAudio {
  const Ctor = audioContextCtor()
  if (!Ctor || !navigator.mediaDevices?.getUserMedia) {
    throw new MicError('unsupported', 'This device cannot record audio here.')
  }
  const ctx = new Ctor()
  const resuming = ctx.state === 'running' ? Promise.resolve() : ctx.resume()
  const ready = withTimeout(resuming, CONTEXT_RESUME_TIMEOUT_MS, 'The audio engine did not start.')
  // A prepared context nobody awaits (cancelled start) must not raise an unhandled rejection.
  ready.catch(() => undefined)
  return { ctx, ready, discard: () => void ctx.close().catch(() => undefined) }
}

export interface MicCaptureHooks {
  /**
   * The mic stopped delivering audio under us: its track ended (another app took the mic, a call)
   * or the context left `running` (iOS interruption). Called once; the capture is already stopped.
   */
  onInterrupted?: () => void
}

export async function startMicCapture(
  onBlock: (block: Float32Array) => void,
  prepared: PreparedAudio = prepareAudioContext(),
  hooks: MicCaptureHooks = {}
): Promise<MicCapture> {
  const { ctx } = prepared
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    })
  } catch (error) {
    prepared.discard()
    throw micErrorFrom(error)
  }
  let stopped = false
  let teardownNode: () => void = () => undefined
  let source: MediaStreamAudioSourceNode | null = null
  let mute: GainNode | null = null
  const stop = () => {
    if (stopped) return
    stopped = true
    ctx.onstatechange = null
    for (const track of stream.getTracks()) {
      track.onended = null
      track.stop()
    }
    teardownNode()
    source?.disconnect()
    mute?.disconnect()
    void ctx.close().catch(() => undefined)
  }
  try {
    await prepared.ready
    source = ctx.createMediaStreamSource(stream)
    mute = ctx.createGain()
    mute.gain.value = 0

    try {
      if (!ctx.audioWorklet) throw new Error('no worklet')
      const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }))
      try {
        await ctx.audioWorklet.addModule(url)
      } finally {
        URL.revokeObjectURL(url)
      }
      const node = new AudioWorkletNode(ctx, 'orca-dictation-tap')
      node.port.onmessage = (e: MessageEvent<Float32Array>) => onBlock(e.data)
      source.connect(node)
      node.connect(mute)
      teardownNode = () => {
        node.port.onmessage = null
        node.disconnect()
      }
    } catch {
      const node = ctx.createScriptProcessor(CAPTURE_BLOCK_SAMPLES, 1, 1)
      node.onaudioprocess = (e) => onBlock(e.inputBuffer.getChannelData(0).slice(0))
      source.connect(node)
      node.connect(mute)
      teardownNode = () => {
        node.onaudioprocess = null
        node.disconnect()
      }
    }
    mute.connect(ctx.destination)

    // Interruptions arrive as an ended track or a context that stops running.
    const interrupted = () => {
      if (stopped) return
      stop()
      hooks.onInterrupted?.()
    }
    for (const track of stream.getAudioTracks()) track.onended = interrupted
    ctx.onstatechange = () => {
      if (contextLost(ctx.state)) interrupted()
    }
    return { sampleRate: ctx.sampleRate, stop }
  } catch (error) {
    stop()
    throw micErrorFrom(error)
  }
}
