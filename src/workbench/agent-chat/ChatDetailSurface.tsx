import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
import { X } from 'lucide-react'
import { IconButton, Modal } from '@/components/ui'

interface Props {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  footer?: ReactNode
  maxWidthClass?: string
  anchorRef?: RefObject<HTMLButtonElement | null>
}

/** A lightweight, nonmodal detail surface within the chat toolbar's overlay layer.
 * Retains the shared modal for callers without an anchor.
 */
export function ChatDetailSurface({ open, onClose, title, children, footer, maxWidthClass, anchorRef }: Props) {
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    if (!open || !anchorRef) return
    panelRef.current?.focus({ preventScroll: true })
    const outside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!anchorRef.current?.contains(target) && !panelRef.current?.contains(target)) closeRef.current()
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      closeRef.current()
      anchorRef.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', key, true)
    }
  }, [open, anchorRef])

  if (!anchorRef) return <Modal open={open} onClose={onClose} title={title} maxWidthClass={maxWidthClass} footer={footer}>{children}</Modal>
  if (!open) return null
  return (
    <div ref={panelRef} tabIndex={-1} role="dialog" aria-label={title}
      className="absolute right-2 top-full mt-1.5 z-40 w-80 max-w-[calc(100%_-_1rem)] max-h-[min(65vh,30rem)] flex flex-col rounded-xl bg-card border border-border shadow-lg text-foreground normal-case select-text focus:outline-none">
      <div className="flex items-center justify-between gap-2 px-3.5 py-1.5 border-b border-border/70 shrink-0">
        <h3 className="text-sm font-semibold tracking-tight">{title}</h3>
        <IconButton label={`Close ${title.toLowerCase()}`} size="xs" className="pointer-coarse:h-11 pointer-coarse:w-11"
          onClick={() => { onClose(); anchorRef.current?.focus({ preventScroll: true }) }}><X className="w-4 h-4" /></IconButton>
      </div>
      <div className="min-h-0 overflow-y-auto orca-scroll overscroll-contain p-3.5">{children}</div>
      {footer && <div className="flex items-center justify-end gap-2 px-3.5 py-2 border-t border-border/70 shrink-0">{footer}</div>}
    </div>
  )
}
