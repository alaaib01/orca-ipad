/**
 * Exact 16-byte LE binary TerminalStreamFrame v1 encoder/decoder.
 * Wire-compatible with `orca-new/src/shared/terminal/stream/terminal-stream-protocol.ts`.
 *
 * Header layout (16 bytes, little-endian):
 *   offset 0: kind      (u8 = 0x74)
 *   offset 1: version   (u8 = 1)
 *   offset 2: opcode    (u8 = TerminalStreamOpcode)
 *   offset 3: reserved  (u8 = 0)
 *   offset 4: streamId  (u32 LE)
 *   offset 8: seqHigh   (u32 LE)
 *   offset 12: seqLow   (u32 LE)
 *   offset 16+: payload (Uint8Array)
 */

export const TERMINAL_STREAM_KIND = 0x74
export const TERMINAL_STREAM_VERSION = 1
export const TERMINAL_STREAM_HEADER_BYTES = 16
export const TERMINAL_STREAM_JSON_MAX_BYTES = 8 * 1024 * 1024

export enum TerminalStreamOpcode {
  Output = 1,
  SnapshotStart = 2,
  SnapshotChunk = 3,
  SnapshotEnd = 4,
  Resized = 5,
  Error = 6,
  Input = 7,
  Resize = 8,
  Subscribe = 9,
  Unsubscribe = 10,
  SnapshotRequest = 11,
  Metadata = 12,
  Ack = 13,
  ClaimViewport = 14,
  OutputSpan = 15,
  SetOutputPaused = 16,
  WriteUnavailable = 17,
  InputAck = 18,
  PausedOutputDropped = 19,
  SetOutputCadence = 20
}

export type TerminalInputAckKind = 'applied' | 'delivery-unknown' | 'resend'

const INPUT_ACK_FLAGS: Record<TerminalInputAckKind, number> = {
  applied: 0,
  'delivery-unknown': 1,
  resend: 2
}

export interface TerminalStreamFrame {
  opcode: TerminalStreamOpcode
  streamId: number
  seq: number
  payload: Uint8Array
}

export function encodeTerminalInputAck(kind: TerminalInputAckKind): Uint8Array {
  return kind === 'applied' ? new Uint8Array() : Uint8Array.of(INPUT_ACK_FLAGS[kind])
}

export function decodeTerminalInputAck(payload: Uint8Array): TerminalInputAckKind {
  return payload[0] === INPUT_ACK_FLAGS.resend
    ? 'resend'
    : payload[0] === INPUT_ACK_FLAGS['delivery-unknown']
      ? 'delivery-unknown'
      : 'applied'
}

export function encodeTerminalStreamFrame(frame: TerminalStreamFrame): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(TERMINAL_STREAM_HEADER_BYTES + frame.payload.length)
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength)
  view.setUint8(0, TERMINAL_STREAM_KIND)
  view.setUint8(1, TERMINAL_STREAM_VERSION)
  view.setUint8(2, frame.opcode)
  view.setUint8(3, 0)
  view.setUint32(4, frame.streamId, true)
  const seq = Math.max(0, Math.floor(frame.seq))
  view.setUint32(8, Math.floor(seq / 0x100000000), true)
  view.setUint32(12, seq >>> 0, true)
  out.set(frame.payload, TERMINAL_STREAM_HEADER_BYTES)
  return out
}

export function decodeTerminalStreamFrame(bytes: Uint8Array): TerminalStreamFrame | null {
  if (bytes.length < TERMINAL_STREAM_HEADER_BYTES) {
    return null
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint8(0) !== TERMINAL_STREAM_KIND || view.getUint8(1) !== TERMINAL_STREAM_VERSION) {
    return null
  }
  const opcode = view.getUint8(2)
  if (!isTerminalStreamOpcode(opcode)) {
    return null
  }
  const high = view.getUint32(8, true)
  const low = view.getUint32(12, true)
  return {
    opcode,
    streamId: view.getUint32(4, true),
    seq: high * 0x100000000 + low,
    payload: bytes.subarray(TERMINAL_STREAM_HEADER_BYTES)
  }
}

export function readTerminalStreamFrameId(bytes: Uint8Array): number | null {
  if (
    bytes.length < TERMINAL_STREAM_HEADER_BYTES ||
    bytes[0] !== TERMINAL_STREAM_KIND ||
    bytes[1] !== TERMINAL_STREAM_VERSION
  ) {
    return null
  }
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true)
}

export function writeTerminalStreamFrameId(bytes: Uint8Array, streamId: number): void {
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(4, streamId, true)
}

const TEXT_ENCODER = new TextEncoder()
const TEXT_DECODER = new TextDecoder()

export function encodeTerminalStreamJson(value: unknown): Uint8Array {
  return TEXT_ENCODER.encode(JSON.stringify(value))
}

export function decodeTerminalStreamJson<T>(payload: Uint8Array): T | null {
  if (payload.byteLength > TERMINAL_STREAM_JSON_MAX_BYTES) {
    return null
  }
  try {
    return JSON.parse(TEXT_DECODER.decode(payload)) as T
  } catch {
    return null
  }
}

export function encodeTerminalStreamText(value: string): Uint8Array {
  return TEXT_ENCODER.encode(value)
}

export function decodeTerminalStreamText(payload: Uint8Array): string {
  return TEXT_DECODER.decode(payload)
}

export function isTerminalStreamOpcode(value: number): value is TerminalStreamOpcode {
  return value >= TerminalStreamOpcode.Output && value <= TerminalStreamOpcode.SetOutputCadence
}
