/**
 * Image size and rotation read from a HEIC/HEIF header (ISO BMFF `ispe` and `irot` property boxes),
 * so a decode can ask the browser for a downscaled bitmap instead of the full-resolution one. A
 * 48 MP photo decoded whole costs ~190 MB of RGBA; sized at decode it never exists. Pure: it scans
 * bytes and trusts nothing it cannot find.
 */

export interface HeicHeaderInfo {
  /** Stored (unrotated) size of the largest image property: the primary image or its grid. */
  width: number
  height: number
  /** Counter-clockwise quarter turns the file asks for (`irot`), 0..3. */
  quarterTurns: number
}

/** Bytes of the file to scan; the `meta` box sits at the start of every HEIC written by phones. */
export const HEIC_HEADER_SCAN_BYTES = 512 * 1024

const MAX_DIMENSION = 100_000

function tagAt(bytes: Uint8Array, at: number, tag: string): boolean {
  for (let i = 0; i < 4; i++) if (bytes[at + i] !== tag.charCodeAt(i)) return false
  return true
}

/** The oriented size: width and height swap on an odd number of quarter turns. */
export function orientedSize(info: HeicHeaderInfo): { width: number; height: number } {
  return info.quarterTurns % 2 === 1
    ? { width: info.height, height: info.width }
    : { width: info.width, height: info.height }
}

export function readHeicHeader(bytes: Uint8Array): HeicHeaderInfo | null {
  if (bytes.length < 16 || !tagAt(bytes, 4, 'ftyp')) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let best: { width: number; height: number } | null = null
  let quarterTurns: number | null = null
  // A box type can also occur inside other data by chance; every hit is bounds- and sanity-checked.
  for (let i = 8; i + 4 <= bytes.length; i++) {
    if (tagAt(bytes, i, 'ispe') && i + 4 + 12 <= bytes.length) {
      const width = view.getUint32(i + 8)
      const height = view.getUint32(i + 12)
      if (width > 0 && height > 0 && width <= MAX_DIMENSION && height <= MAX_DIMENSION) {
        if (!best || width * height > best.width * best.height) best = { width, height }
      }
    } else if (quarterTurns === null && tagAt(bytes, i, 'irot') && i + 5 <= bytes.length) {
      // Preceded by the box's 4-byte size, which for `irot` is 9.
      if (i >= 4 && view.getUint32(i - 4) === 9) quarterTurns = bytes[i + 4] & 3
    }
  }
  return best ? { ...best, quarterTurns: quarterTurns ?? 0 } : null
}

/**
 * The bitmap size to request: the oriented size scaled to fit `maxEdge` on its long side, never
 * enlarged. Null when the header cannot be read or already fits (nothing to gain by resizing).
 */
export function decodeTargetSize(
  info: HeicHeaderInfo | null,
  maxEdge: number
): { width: number; height: number } | null {
  if (!info) return null
  const { width, height } = orientedSize(info)
  const longest = Math.max(width, height)
  if (!(longest > maxEdge)) return null
  const scale = maxEdge / longest
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** Whether a decoded bitmap has the shape that was asked for, within rounding (guards engines that rotate after resizing). */
export function sameAspect(a: { width: number; height: number }, b: { width: number; height: number }): boolean {
  if (!(a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0)) return false
  return Math.abs(a.width / a.height - b.width / b.height) <= 0.02 * (b.width / b.height)
}
