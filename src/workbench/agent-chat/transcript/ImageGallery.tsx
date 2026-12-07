import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronLeft, ChevronRight, Copy, Loader2, Share2, X, ImageOff } from 'lucide-react'
import { isTopModal, modalKeyAction, pushModal } from '@/components/modalStack'
import { cn } from '@/components/ui'
import { dataUriToBlob, imageLabel, loadChatImage } from './chatImage'
import {
  DOUBLE_TAP_SCALE,
  MIN_SCALE,
  TAP_SLOP_PX,
  classifySwipe,
  clampPan,
  clampScale,
  distance,
  galleryKeyAction,
  pinchScale,
  stepIndex,
  trapTabIndex
} from './galleryMath'
import { closeGallery, setGalleryIndex, useGallery } from './galleryStore'

type Point = { x: number; y: number }
const DOUBLE_TAP_MS = 300

function canShareFiles(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false
  try {
    return navigator.canShare?.({ files: [new File([], 'x.png', { type: 'image/png' })] }) === true
  } catch {
    return false
  }
}

function canCopyImage(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof ClipboardItem !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function'
  )
}

const iconBtn =
  'h-11 w-11 rounded-full inline-flex items-center justify-center text-white/90 bg-white/10 hover:bg-white/20 disabled:opacity-40 cursor-pointer'

/** Full-screen viewer of the chat's images: swipe or arrows, pinch/double-tap zoom, Escape/tap/swipe-down to close. */
export function ImageGallery({ owner }: { owner: string }) {
  const gallery = useGallery(owner)
  if (!gallery) return null
  return createPortal(<GalleryView owner={owner} />, document.body)
}

function GalleryView({ owner }: { owner: string }) {
  const gallery = useGallery(owner)
  const images = gallery?.images ?? []
  const index = gallery?.index ?? 0
  const current = images[index]
  const selector = gallery?.worktreeSelector

  const [src, setSrc] = useState<string | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [notice, setNotice] = useState('')
  const [scale, setScale] = useState(MIN_SCALE)
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 })
  const [drag, setDrag] = useState<Point>({ x: 0, y: 0 })
  const [gesturing, setGesturing] = useState(false)

  const dialogRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const start = useRef<{ p: Point; pan: Point; scale: number; pinch: number; moved: boolean }>({
    p: { x: 0, y: 0 },
    pan: { x: 0, y: 0 },
    scale: MIN_SCALE,
    pinch: 0,
    moved: false
  })
  const lastTapAt = useRef(0)
  const downOnImage = useRef(false)

  const reset = useCallback(() => {
    setScale(MIN_SCALE)
    setPan({ x: 0, y: 0 })
    setDrag({ x: 0, y: 0 })
  }, [])

  // Load the image on show; a quick flick through the set drops reads it has left behind.
  useEffect(() => {
    if (!current) return
    let cancelled = false
    setStatus('loading')
    setSrc(null)
    setNotice('')
    reset()
    void loadChatImage(current, selector).then((uri) => {
      if (cancelled) return
      setSrc(uri)
      setStatus(uri ? 'ready' : 'failed')
    })
    return () => {
      cancelled = true
    }
  }, [current, selector, reset])

  const go = useCallback(
    (step: 1 | -1) => {
      const next = stepIndex(index, images.length, step)
      if (next !== index) setGalleryIndex(next)
    },
    [index, images.length]
  )

  const zoomBy = useCallback((factor: number) => {
    setScale((s) => {
      const next = clampScale(s * factor)
      if (next <= MIN_SCALE) setPan({ x: 0, y: 0 })
      return next
    })
  }, [])

  // The key handler lives in a ref so stepping through the images never re-runs the mount effect
  // below (its cleanup returns focus to the opener, which would scroll the transcript).
  const keyRef = useRef<(e: KeyboardEvent, isTop: boolean) => void>(() => {})
  keyRef.current = (e, isTop) => {
    const modal = modalKeyAction({ isTop, key: e.key, blockClose: false })
    if (modal === 'ignore') {
      if (!isTop) return
      const action = galleryKeyAction(e.key, e)
      if (!action || action === 'close') return
      e.preventDefault()
      if (action === 'prev') go(-1)
      else if (action === 'next') go(1)
      else zoomBy(action === 'zoom-in' ? 1.5 : 1 / 1.5)
      return
    }
    e.preventDefault()
    if (modal === 'close') {
      closeGallery()
      return
    }
    const controls = [
      ...(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [])
    ]
    const at = controls.indexOf(document.activeElement as HTMLElement)
    controls[trapTabIndex(controls.length, at, e.shiftKey)]?.focus({ preventScroll: true })
  }

  // Mount only: take the top of the modal stack, remember the opener, give focus back on close.
  useEffect(() => {
    const id = Symbol('image-gallery')
    const pop = pushModal(id)
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => keyRef.current(e, isTopModal(id))
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      pop()
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])

  const bounds = useCallback(() => {
    const stage = stageRef.current
    const img = imgRef.current
    return {
      viewport: { w: stage?.clientWidth ?? 0, h: stage?.clientHeight ?? 0 },
      content: { w: img?.clientWidth ?? 0, h: img?.clientHeight ?? 0 }
    }
  }, [])

  // Zooming out leaves the picture panned past its new edge: pull it back inside.
  useEffect(() => {
    if (scale <= MIN_SCALE + 0.01) return
    const { viewport, content } = bounds()
    setPan((p) => {
      const c = clampPan(p, content, viewport, scale)
      return c.x === p.x && c.y === p.y ? p : c
    })
  }, [scale, bounds])

  // Trackpad pinch arrives as ctrl+wheel; React's wheel listener is passive, so this one is native.
  const wheelRef = useRef<(e: WheelEvent) => void>(() => {})
  wheelRef.current = (e) => {
    if (!e.ctrlKey) return
    e.preventDefault()
    zoomBy(Math.exp(-e.deltaY * 0.01))
  }
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const onWheel = (e: WheelEvent) => wheelRef.current(e)
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [])

  const noticeTimer = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current)
    },
    []
  )

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return
    e.currentTarget.setPointerCapture(e.pointerId)
    downOnImage.current = e.target === imgRef.current
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    setGesturing(true)
    const pts = [...pointers.current.values()]
    start.current = {
      p: { x: e.clientX, y: e.clientY },
      pan,
      scale,
      pinch: pts.length >= 2 ? distance(pts[0], pts[1]) : 0,
      moved: false
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = [...pointers.current.values()]
    const s = start.current
    if (pts.length >= 2) {
      s.moved = true
      if (s.pinch === 0) {
        s.pinch = distance(pts[0], pts[1])
        s.scale = scale
      }
      const next = pinchScale(s.scale, s.pinch, distance(pts[0], pts[1]))
      setScale(next)
      if (next <= MIN_SCALE) setPan({ x: 0, y: 0 })
      return
    }
    const dx = e.clientX - s.p.x
    const dy = e.clientY - s.p.y
    if (Math.hypot(dx, dy) > TAP_SLOP_PX) s.moved = true
    if (scale > MIN_SCALE + 0.01) {
      const { viewport, content } = bounds()
      setPan(clampPan({ x: s.pan.x + dx, y: s.pan.y + dy }, content, viewport, scale))
    } else {
      setDrag({ x: dx, y: Math.max(0, dy) })
    }
  }

  const onPointerEnd = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return
    const wasPinch = pointers.current.size >= 2
    pointers.current.delete(e.pointerId)
    if (pointers.current.size > 0) {
      // One finger of a pinch lifted: carry on panning from where the other is.
      const [rest] = [...pointers.current.values()]
      start.current = { ...start.current, p: rest, pan, scale, pinch: 0, moved: true }
      return
    }
    setGesturing(false)
    const s = start.current
    const dx = e.clientX - s.p.x
    const dy = e.clientY - s.p.y
    setDrag({ x: 0, y: 0 })
    if (wasPinch || (s.moved && scale > MIN_SCALE + 0.01)) {
      if (scale <= MIN_SCALE + 0.01) reset()
      return
    }
    if (s.moved) {
      const action = classifySwipe(dx, dy, scale)
      if (action === 'close') closeGallery()
      else if (action === 'next') go(1)
      else if (action === 'prev') go(-1)
      return
    }
    // A tap: twice on the image zooms; once on the backdrop closes.
    if (downOnImage.current) {
      const now = Date.now()
      if (now - lastTapAt.current < DOUBLE_TAP_MS) {
        lastTapAt.current = 0
        if (scale > MIN_SCALE + 0.01) reset()
        else setScale(DOUBLE_TAP_SCALE)
      } else {
        lastTapAt.current = now
      }
    } else {
      closeGallery()
    }
  }

  const announce = (text: string) => {
    setNotice(text)
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => {
      noticeTimer.current = null
      setNotice('')
    }, 2000)
  }

  const copyImage = async () => {
    const blob = src ? dataUriToBlob(src) : null
    if (!blob) return
    try {
      await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })])
      announce('Image copied')
    } catch {
      announce('Could not copy the image')
    }
  }

  const shareImage = async () => {
    const blob = src ? dataUriToBlob(src) : null
    if (!blob || !current) return
    const ext = blob.type.split('/')[1]?.replace('svg+xml', 'svg') || 'png'
    try {
      await navigator.share({ files: [new File([blob], `${imageLabel(current)}.${ext}`.replace(/[\\/]/g, '_'), { type: blob.type })] })
    } catch {
      // A dismissed share sheet rejects; nothing to report.
    }
  }

  if (!current) return null
  const label = imageLabel(current)
  const dragFade = Math.min(0.6, drag.y / 400)
  const transform =
    scale > MIN_SCALE + 0.01
      ? `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`
      : `translate3d(${drag.x}px, ${drag.y}px, 0) scale(${1 - dragFade / 3})`

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Image viewer, ${index + 1} of ${images.length}: ${label}`}
      tabIndex={-1}
      className="fixed inset-0 z-[300] flex flex-col bg-black/90 text-white outline-none"
      style={{ backgroundColor: `rgba(0,0,0,${0.92 - dragFade})` }}
    >
      <div
        className="flex items-center gap-2 px-3 pb-2"
        style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 0.5rem)' }}
      >
        <button type="button" aria-label="Close image viewer" onClick={closeGallery} className={iconBtn}>
          <X className="w-5 h-5" aria-hidden />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <div className="truncate text-sm font-medium">{label}</div>
          {images.length > 1 && (
            <div className="text-[11px] text-white/70 orca-tabular">
              {index + 1} / {images.length}
            </div>
          )}
        </div>
        {canCopyImage() && (
          <button
            type="button"
            aria-label="Copy image"
            disabled={status !== 'ready'}
            onClick={() => void copyImage()}
            className={iconBtn}
          >
            {notice === 'Image copied' ? <Check className="w-5 h-5" aria-hidden /> : <Copy className="w-5 h-5" aria-hidden />}
          </button>
        )}
        {canShareFiles() && (
          <button
            type="button"
            aria-label="Share image"
            disabled={status !== 'ready'}
            onClick={() => void shareImage()}
            className={iconBtn}
          >
            <Share2 className="w-5 h-5" aria-hidden />
          </button>
        )}
      </div>

      <div
        ref={stageRef}
        className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden select-none"
        style={{ touchAction: 'none' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        {status === 'ready' && src ? (
          <img
            ref={imgRef}
            src={src}
            alt={current.alt || label}
            draggable={false}
            className={cn(
              'max-w-full max-h-full object-contain',
              !gesturing && 'transition-transform duration-150 motion-reduce:transition-none'
            )}
            style={{ transform }}
          />
        ) : status === 'loading' ? (
          <div role="status" className="flex items-center gap-2 text-sm text-white/80">
            <Loader2 className="w-5 h-5 animate-spin motion-reduce:animate-none" aria-hidden />
            <span>Loading image…</span>
          </div>
        ) : (
          <div role="status" className="flex flex-col items-center gap-2 text-sm text-white/80 px-6 text-center">
            <ImageOff className="w-8 h-8" aria-hidden />
            <span>This image can’t be shown. The host didn’t serve it.</span>
          </div>
        )}

        {index > 0 && (
          <button
            type="button"
            aria-label="Previous image"
            onClick={() => go(-1)}
            className={cn(iconBtn, 'absolute left-3 top-1/2 -translate-y-1/2')}
          >
            <ChevronLeft className="w-6 h-6" aria-hidden />
          </button>
        )}
        {index < images.length - 1 && (
          <button
            type="button"
            aria-label="Next image"
            onClick={() => go(1)}
            className={cn(iconBtn, 'absolute right-3 top-1/2 -translate-y-1/2')}
          >
            <ChevronRight className="w-6 h-6" aria-hidden />
          </button>
        )}
      </div>

      <div
        className="sr-only"
        role="status"
        aria-live="polite"
      >
        {notice}
      </div>
      <div style={{ height: 'env(safe-area-inset-bottom, 0px)' }} />
    </div>
  )
}
