/**
 * Pure audio helpers for host dictation (orca-new `shared/rpc-contract/speech/speech-params`):
 * 16 kHz mono 16-bit little-endian PCM, base64 chunks of at most 5 s each.
 */

export const DICTATION_SAMPLE_RATE = 16_000
export const PCM_BYTES_PER_SAMPLE = 2
export const MAX_DICTATION_AUDIO_SECONDS = 5
export const MAX_DICTATION_AUDIO_CHUNK_BYTES =
  DICTATION_SAMPLE_RATE * PCM_BYTES_PER_SAMPLE * MAX_DICTATION_AUDIO_SECONDS
export const MAX_CHUNK_SAMPLES = MAX_DICTATION_AUDIO_CHUNK_BYTES / PCM_BYTES_PER_SAMPLE
export const MAX_DICTATION_AUDIO_CHUNK_BASE64_LENGTH =
  Math.ceil(MAX_DICTATION_AUDIO_CHUNK_BYTES / 3) * 4

/**
 * Streaming linear resampler to `targetRate`. Keeps the fractional read position and the last
 * input sample between calls, so chunk borders do not click or drift.
 */
export class Resampler {
  private readonly step: number
  private pos = 0
  private last = 0
  private primed = false

  constructor(
    private readonly sourceRate: number,
    private readonly targetRate: number = DICTATION_SAMPLE_RATE
  ) {
    if (!(sourceRate > 0) || !(targetRate > 0)) throw new Error('Invalid sample rate')
    this.step = sourceRate / targetRate
  }

  process(input: Float32Array): Float32Array {
    if (input.length === 0) return new Float32Array(0)
    if (this.sourceRate === this.targetRate) return input.slice()
    // Virtual signal ext = [last, ...input]; ext[0] is the carried sample from the previous block.
    // An output at position p interpolates ext[floor(p)] and ext[floor(p) + 1].
    const lastIndex = input.length
    // At most one output per `step` input samples, plus the sample at the start position: sized once.
    const out = new Float32Array(Math.ceil(lastIndex / this.step) + 1)
    let n = 0
    let pos = this.primed ? this.pos : 1
    while (Math.floor(pos) + 1 <= lastIndex) {
      const i = Math.floor(pos)
      const frac = pos - i
      const a = i === 0 ? this.last : (input[i - 1] ?? 0)
      const b = input[i] ?? 0
      out[n++] = a + (b - a) * frac
      pos += this.step
    }
    this.last = input[lastIndex - 1] ?? 0
    this.pos = pos - lastIndex
    this.primed = true
    return out.slice(0, n)
  }
}

export function floatToPcm16(samples: Float32Array): Int16Array {
  const pcm = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i += 1) {
    pcm[i] = Math.round(Math.max(-1, Math.min(1, samples[i] ?? 0)) * 0x7fff)
  }
  return pcm
}

/** Little-endian regardless of the platform, as the host's `readInt16LE` expects. */
export function pcm16ToBytes(pcm: Int16Array): Uint8Array {
  const bytes = new Uint8Array(pcm.length * 2)
  for (let i = 0; i < pcm.length; i += 1) {
    const v = pcm[i] ?? 0
    bytes[i * 2] = v & 0xff
    bytes[i * 2 + 1] = (v >> 8) & 0xff
  }
  return bytes
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  const block = 0x8000
  for (let i = 0; i < bytes.length; i += block) {
    bin += String.fromCharCode(...bytes.subarray(i, i + block))
  }
  return btoa(bin)
}

export function encodePcm16Base64(samples: Float32Array): string {
  return bytesToBase64(pcm16ToBytes(floatToPcm16(samples)))
}

/** Root-mean-square level 0..1 of a block, for the level indicator (boosted: speech is quiet). */
export function audioLevel(samples: Float32Array): number {
  if (samples.length === 0) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i] ?? 0
    sum += v * v
  }
  return Math.min(1, Math.sqrt(sum / samples.length) * 4)
}

/**
 * Takes the next chunk (at most 5 s) from the pending blocks and leaves the rest pending, so a slow
 * link batches audio instead of queueing it. Returns null when nothing is pending.
 */
export function takePendingAudio(pending: Float32Array[]): {
  audio: Float32Array
  rest: Float32Array[]
} | null {
  if (pending.length === 0) return null
  const [first] = pending
  if (pending.length === 1 && first && first.length <= MAX_CHUNK_SAMPLES) {
    return { audio: first, rest: [] }
  }
  const total = pending.reduce((sum, c) => sum + c.length, 0)
  const all = new Float32Array(total)
  let offset = 0
  for (const c of pending) {
    all.set(c, offset)
    offset += c.length
  }
  return {
    audio: all.subarray(0, MAX_CHUNK_SAMPLES),
    rest: all.length > MAX_CHUNK_SAMPLES ? [all.subarray(MAX_CHUNK_SAMPLES)] : []
  }
}
