import { memo, useEffect, useRef, useState } from 'react'
import { Image as ImageIcon, ImageOff } from 'lucide-react'
import { cn } from '@/components/ui'
import { hostImagePath, imageLabel, inlineImageUri, loadChatImage, type ChatImageRef } from './chatImage'
import { openGallery } from './galleryStore'

/** An image the host can serve (or one inlined as a data URI); anything else stays a plain chip. */
function servable(ref: ChatImageRef): boolean {
  return Boolean(inlineImageUri(ref.url) || hostImagePath(ref))
}

/** True once the element has come near the viewport; thumbnails load only then. */
function useNearViewport<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || near) return
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true)
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true)
          io.disconnect()
        }
      },
      { rootMargin: '300px' }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [near])
  return [ref, near]
}

function Thumb({
  image,
  worktreeSelector,
  onOpen
}: {
  image: ChatImageRef
  worktreeSelector?: string
  onOpen: () => void
}) {
  const [ref, near] = useNearViewport<HTMLButtonElement>()
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const label = imageLabel(image)
  useEffect(() => {
    if (!near) return
    let cancelled = false
    void loadChatImage(image, worktreeSelector).then((uri) => {
      if (cancelled) return
      setSrc(uri)
      setFailed(uri === null)
    })
    return () => {
      cancelled = true
    }
  }, [near, image, worktreeSelector])
  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      aria-label={`Open image ${label}`}
      className={cn(
        'relative overflow-hidden rounded-[8px] border border-border bg-surface/80 cursor-pointer',
        'h-20 min-w-20 pointer-coarse:min-h-11 inline-flex items-center justify-center'
      )}
    >
      {src ? (
        <img src={src} alt={image.alt || label} className="h-20 w-auto max-w-[220px] object-cover" />
      ) : failed ? (
        <span className="flex flex-col items-center gap-1 px-3 text-[10px] text-muted-foreground">
          <ImageOff className="w-4 h-4" aria-hidden />
          <span className="truncate max-w-[140px]">{label}</span>
        </span>
      ) : (
        <span className="w-20 h-20 animate-pulse motion-reduce:animate-none bg-muted/40" aria-hidden />
      )}
    </button>
  )
}

/** A message's images: thumbnails that open the full-screen viewer, chips for images the host does not serve. */
export const ChatImages = memo(function ChatImages({
  images,
  owner,
  worktreeSelector
}: {
  images: ChatImageRef[]
  owner?: string
  worktreeSelector?: string
}) {
  // The viewer steps through the viewable images only; each thumbnail knows its place among them.
  const viewable = images.filter(servable)
  return (
    <div className="flex flex-wrap gap-1.5 mb-2">
      {images.map((img, idx) =>
        owner && servable(img) ? (
          <Thumb
            key={idx}
            image={img}
            worktreeSelector={worktreeSelector}
            onOpen={() =>
              openGallery({
                owner,
                images: viewable,
                index: Math.max(0, viewable.indexOf(img)),
                worktreeSelector
              })
            }
          />
        ) : (
          <div
            key={idx}
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[7px] bg-surface/80 border border-border text-[11px] font-mono text-foreground"
          >
            <ImageIcon className="w-3 h-3 text-ai-action" aria-hidden />
            <span className="truncate max-w-[180px]">{imageLabel(img)}</span>
          </div>
        )
      )}
    </div>
  )
})
