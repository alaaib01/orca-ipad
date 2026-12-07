/**
 * A small preview of an attached image for its chip, made without holding the full picture: the
 * decoder is asked for a bitmap near the thumbnail size, which is then cropped square onto a tiny
 * canvas. An engine that cannot do that, or an image it cannot decode (SVG is never rendered), gets
 * no preview and the chip keeps its icon.
 */

/** Pixels of the square thumbnail; the chip shows it at 28-36 CSS px, so this covers 2x displays. */
export const THUMBNAIL_EDGE = 96

/** Source rectangle that covers a square of side `min(width, height)` centred in the image. */
export function squareCrop(width: number, height: number): { sx: number; sy: number; side: number } {
  const side = Math.max(1, Math.min(width, height))
  return { sx: Math.floor((width - side) / 2), sy: Math.floor((height - side) / 2), side }
}

export function canThumbnail(file: { name: string; type: string }): boolean {
  const type = file.type.toLowerCase()
  if (type === 'image/svg+xml' || /\.svgz?$/i.test(file.name)) return false
  return type.startsWith('image/') || /\.(png|jpe?g|gif|webp)$/i.test(file.name)
}

/** An object URL for a JPEG thumbnail, or null. The caller revokes it. */
export async function makeThumbnailUrl(file: File): Promise<string | null> {
  if (!canThumbnail(file) || typeof createImageBitmap !== 'function') return null
  let bitmap: ImageBitmap | null = null
  try {
    // One side only: the other follows the image's own aspect, so a header-sized decode is enough.
    bitmap = await createImageBitmap(file, {
      imageOrientation: 'from-image',
      resizeWidth: THUMBNAIL_EDGE * 2,
      resizeQuality: 'low'
    })
    // An engine that ignored the hint returned the whole picture; do not keep a huge bitmap around.
    if (bitmap.width > 8192 || bitmap.height > 8192) return null
    const canvas = document.createElement('canvas')
    canvas.width = THUMBNAIL_EDGE
    canvas.height = THUMBNAIL_EDGE
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    const { sx, sy, side } = squareCrop(bitmap.width, bitmap.height)
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, THUMBNAIL_EDGE, THUMBNAIL_EDGE)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.7))
    canvas.width = 0
    canvas.height = 0
    return blob ? URL.createObjectURL(blob) : null
  } catch {
    return null
  } finally {
    bitmap?.close()
  }
}
