import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Image as ImageIcon, ListTree, X } from 'lucide-react'
import { cn } from '@/components/ui'
import { sampleTicks, type OutlineItem } from './outline'

/** The wide tier (>= 800px of pane) shows the slim rail; narrower panes get a toggle and a popover list. */
export const WIDE_TIER_MIN_PX = 800

/** Whether a pane of this width gets the slim rail. */
export function isWidePane(width: number): boolean {
  return width >= WIDE_TIER_MIN_PX
}

/** Space the wide rail's column takes at the transcript's right edge: the touch column (44px + inset), for both pointers. */
export const RAIL_RESERVE_PX = 52

/**
 * How the transcript makes room for the outline: the narrow tier's toggle takes its own row (no
 * padding needed); the wide tier's rail column is reserved on the right so it never overlaps text.
 */
export function outlineLayout(input: { count: number; wide: boolean }): {
  rail: boolean
  toggleRow: boolean
  reservePx: number
} {
  const shown = input.count >= 2
  return {
    rail: shown && input.wide,
    toggleRow: shown && !input.wide,
    reservePx: shown && input.wide ? RAIL_RESERVE_PX : 0
  }
}

/**
 * Measure the chat pane, not the outer window. The rail and composer share this
 * measurement, including split views and resized windows.
 */
export function useWideTier(anchor: React.RefObject<HTMLElement | null>, minimumWidth = WIDE_TIER_MIN_PX): boolean {
  const [wide, setWide] = useState(false)
  useEffect(() => {
    const pane = anchor.current
    if (!pane) return
    const read = () => setWide(pane.clientWidth >= minimumWidth)
    read()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(read)
    ro.observe(pane)
    return () => ro.disconnect()
  }, [anchor, minimumWidth])
  return wide
}

function itemLabel(item: OutlineItem): string {
  return item.text || (item.hasImages ? 'Image' : 'Message')
}

function timeOf(item: OutlineItem): string {
  return item.observedAt > 0
    ? new Date(item.observedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : ''
}

interface Props {
  items: readonly OutlineItem[]
  activeId: string | null
  onJump: (item: OutlineItem) => void
}

/** The wide-tier rail: one tick per prompt (sampled past 20), the active one lit, tap to jump. */
function RailTicks({ items, activeId, onJump }: Props) {
  const ticks = useMemo(() => sampleTicks(items, [activeId]), [items, activeId])
  const wrapRef = useRef<HTMLDivElement>(null)
  // The hovered tick and where it sits in the wrapper, so the tip lines up with it.
  const [hover, setHover] = useState<{ id: string; top: number } | null>(null)
  const shown = ticks.find((t) => t.id === hover?.id) ?? null
  const hoverAt = (id: string, el: HTMLElement) => {
    const wrap = wrapRef.current
    if (!wrap) return
    setHover({ id, top: el.getBoundingClientRect().top - wrap.getBoundingClientRect().top })
  }
  return (
    // The tip is a sibling of the scrolling nav: inside it the nav's overflow would clip it.
    <div
      ref={wrapRef}
      className="absolute right-1 top-14 bottom-2 z-10 flex flex-col justify-center"
      onMouseLeave={() => setHover(null)}
    >
      <nav aria-label="Message outline" className="min-h-0 overflow-y-auto orca-scroll flex flex-col items-end">
        {ticks.map((item) => {
          const active = item.id === activeId
          return (
            <button
              key={item.id}
              type="button"
              aria-label={`Jump to: ${itemLabel(item)}`}
              aria-current={active ? 'true' : undefined}
              onClick={() => onJump(item)}
              onMouseEnter={(e) => hoverAt(item.id, e.currentTarget)}
              onFocus={(e) => hoverAt(item.id, e.currentTarget)}
              onBlur={() => setHover(null)}
              className="group shrink-0 h-6 pointer-coarse:h-11 w-8 pointer-coarse:w-11 flex items-center justify-end pr-1.5 cursor-pointer"
            >
              <span
                className={cn(
                  'block h-[3px] rounded-full transition-all motion-reduce:transition-none',
                  active ? 'w-4 bg-ai-action' : 'w-2.5 bg-muted-foreground/45 group-hover:bg-foreground'
                )}
              />
            </button>
          )
        })}
      </nav>
      {shown && hover && (
        <div
          role="tooltip"
          style={{ top: hover.top }}
          className="pointer-events-none absolute right-9 w-64 rounded-[10px] bg-card border border-border-strong px-3 py-2 text-xs text-foreground shadow-[0_12px_32px_rgba(0,0,0,0.4)]"
        >
          <div className="line-clamp-3 break-words leading-snug">{itemLabel(shown)}</div>
          <div className="mt-1 flex items-center justify-between text-[10px] text-muted-foreground orca-tabular">
            <span>#{items.findIndex((i) => i.id === shown.id) + 1}</span>
            {timeOf(shown) && <span>{timeOf(shown)}</span>}
          </div>
        </div>
      )}
    </div>
  )
}

/** The narrow-tier toggle and the list it opens. */
function OutlinePopover({ items, activeId, onJump, wide = false }: Props & { wide?: boolean }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? items.filter((item) => itemLabel(item).toLowerCase().includes(q)) : items
  }, [items, query])
  const searchRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const activeRef = useRef<HTMLButtonElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    activeRef.current?.scrollIntoView({ block: 'center' })
    // Focus moves into the list on open and back to the toggle on close.
    const target = items.length > 8 ? searchRef.current ?? activeRef.current ?? panelRef.current : activeRef.current ?? panelRef.current
    target?.focus({ preventScroll: true })
    const toggle = toggleRef.current
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (toggle?.isConnected) toggle.focus({ preventScroll: true })
    }
  }, [open])

  return (
    <>
      {/* Its own row above the transcript (the parent is a column): the toggle never floats over a message's actions. */}
      <div className={wide ? 'absolute top-2 right-1 z-20' : 'order-first shrink-0 flex justify-end px-3 pt-1.5'}>
        <button
          ref={toggleRef}
          type="button"
          aria-label="Message outline"
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => { setQuery(''); setOpen((o) => !o) }}
          title={`Browse all ${items.length} messages`}
          className={cn('h-8 gap-1.5 pointer-coarse:h-11 rounded-[8px] bg-card border border-border text-muted-foreground inline-flex items-center justify-center cursor-pointer hover:text-foreground', wide ? 'w-8 pointer-coarse:w-11' : 'px-2.5')}
        >
          <ListTree className="w-4 h-4" aria-hidden />
          <span className={wide ? 'sr-only' : 'text-xs'}>Messages · {items.length}</span>
        </button>
      </div>
      {open && (
        <>
          <div className="absolute inset-0 z-20" aria-hidden onClick={() => setOpen(false)} />
          <div
            ref={panelRef}
            role="dialog"
            tabIndex={-1}
            aria-label="Message outline"
            className="absolute right-3 top-14 z-30 w-[min(22rem,calc(100%-1.5rem))] max-h-[60%] flex flex-col rounded-[12px] bg-card border border-border shadow-lg overflow-hidden"
          >
            <div className="flex items-center justify-between px-3 h-10 border-b border-border text-xs font-semibold text-foreground">
              <span>Outline · {items.length} prompts</span>
              <button
                type="button"
                aria-label="Close outline"
                onClick={() => setOpen(false)}
                className="h-8 w-8 pointer-coarse:h-11 pointer-coarse:w-11 -mr-1.5 inline-flex items-center justify-center rounded-[8px] text-muted-foreground cursor-pointer hover-surface"
              >
                <X className="w-4 h-4" aria-hidden />
              </button>
            </div>
            {items.length > 6 && <div className="px-2 py-1.5 border-b border-border">
              <input ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filter message outline" placeholder="Find a prompt…" className="w-full h-8 pointer-coarse:h-11 px-2 rounded-md border border-border bg-surface text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring" />
            </div>}
            <ul className="overflow-y-auto orca-scroll py-1">
              {filtered.length === 0 && <li className="p-3 text-xs text-muted-foreground">No matching prompts.</li>}
              {filtered.map((item) => {
                const active = item.id === activeId
                return (
                  <li key={item.id}>
                    <button
                      ref={active ? activeRef : undefined}
                      type="button"
                      aria-current={active ? 'true' : undefined}
                      onClick={() => {
                        setOpen(false)
                        onJump(item)
                      }}
                      className={cn(
                        'w-full min-h-11 px-3 py-2 text-left flex items-start gap-2 cursor-pointer hover-surface',
                        active && 'bg-ai-action/10'
                      )}
                    >
                      <span
                        className={cn(
                          'mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full',
                          active ? 'bg-ai-action' : 'bg-muted-foreground/40'
                        )}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 break-words text-xs text-foreground">
                          {item.hasImages && !item.text && (
                            <ImageIcon className="inline w-3 h-3 mr-1 align-[-2px]" aria-hidden />
                          )}
                          {itemLabel(item)}
                        </span>
                        {timeOf(item) && (
                          <span className="block text-[10px] text-muted-foreground orca-tabular">
                            {timeOf(item)}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        </>
      )}
    </>
  )
}

/** Outline of the chat's prompts: a slim rail on the wide tier, a toggle and list on narrower ones. */
export const OutlineRail = memo(function OutlineRail({ wide, ...props }: Props & { wide: boolean }) {
  return props.items.length < 2 ? null : wide ? <><RailTicks {...props} /><OutlinePopover {...props} wide /></> : <OutlinePopover {...props} />
})
