/** HEIC/HEIF/TIFF to JPEG in the WebView (WKWebView decodes them natively); no native code needed. */
import { CONVERTED_IMAGE_MAX_EDGE, jpegName, scaledSize } from './attachmentRules'
import {
  HEIC_HEADER_SCAN_BYTES,
  decodeTargetSize,
  readHeicHeader,
  sameAspect
} from './heicHeader'

const JPEG_QUALITY = 0.9
export const DECODE_TIMEOUT_MS = 60_000

interface Decoded {
  source: CanvasImageSource
  width: number
  height: number
  release: () => void
}

async function decodeWithImageElement(blob: Blob): Promise<Decoded> {
  const url = URL.createObjectURL(blob)
  const img = new Image()
  img.decoding = 'async'
  img.src = url
  try {
    await img.decode()
  } catch (err) {
    URL.revokeObjectURL(url)
    throw err
  }
  return {
    source: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    release: () => {
      img.src = ''
      URL.revokeObjectURL(url)
    }
  }
}

function bitmapDecoded(bitmap: ImageBitmap): Decoded {
  return {
    source: bitmap,
    width: bitmap.width,
    height: bitmap.height,
    release: () => bitmap.close()
  }
}

/** The size to request from the decoder, read from a HEIC header; null when it cannot be known. */
async function requestedSize(blob: Blob): Promise<{ width: number; height: number } | null> {
  try {
    const head = new Uint8Array(await blob.slice(0, HEIC_HEADER_SCAN_BYTES).arrayBuffer())
    return decodeTargetSize(readHeicHeader(head), CONVERTED_IMAGE_MAX_EDGE)
  } catch {
    return null
  }
}

async function decode(blob: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    // Ask for the final size up front so a 48 MP photo is never held at full resolution. Engines
    // that ignore the resize options, or rotate after resizing, return another shape: decode whole.
    const target = await requestedSize(blob)
    if (target) {
      try {
        const bitmap = await createImageBitmap(blob, {
          imageOrientation: 'from-image',
          resizeWidth: target.width,
          resizeHeight: target.height,
          resizeQuality: 'high'
        })
        if (sameAspect(bitmap, target)) return bitmapDecoded(bitmap)
        bitmap.close()
      } catch {
        // Fall through to the whole-image decode.
      }
    }
    try {
      return bitmapDecoded(await createImageBitmap(blob, { imageOrientation: 'from-image' }))
    } catch {
      // Some WebKit versions refuse HEIC here but decode it in an <img> (which applies EXIF itself).
    }
  }
  return decodeWithImageElement(blob)
}

function toJpegBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The image could not be encoded'))),
      'image/jpeg',
      JPEG_QUALITY
    )
  })
}

/** A JPEG copy of `file` (long edge capped), named `<stem>.jpg`. Rejects when it cannot be decoded. */
export async function convertToJpeg(file: File): Promise<File> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let timedOut = false
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true
      reject(new Error('Image conversion timed out'))
    }, DECODE_TIMEOUT_MS)
  })
  const decoding = decode(file)
  // A decode that finishes after the timeout has no owner: free it here.
  decoding.then(
    (d) => {
      if (timedOut) d.release()
    },
    () => undefined
  )
  try {
    const decoded = await Promise.race([decoding, timeout])
    try {
      const { width, height } = scaledSize(decoded.width, decoded.height, CONVERTED_IMAGE_MAX_EDGE)
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('The image could not be drawn')
      // JPEG has no alpha: a white ground keeps transparent scans readable.
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, width, height)
      ctx.drawImage(decoded.source, 0, 0, width, height)
      const jpeg = await toJpegBlob(canvas)
      canvas.width = 0
      canvas.height = 0
      return new File([jpeg], jpegName(file.name), { type: 'image/jpeg', lastModified: Date.now() })
    } finally {
      decoded.release()
    }
  } finally {
    if (timer) clearTimeout(timer)
  }
}
