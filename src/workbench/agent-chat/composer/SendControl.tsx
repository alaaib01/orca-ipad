import { useEffect, useRef, useState } from 'react'
import { ChevronUp, Send, Square, Check } from 'lucide-react'
import { Button, cn } from '@/components/ui'
import { sendActionHint, sendActionLabel, type SendAction, type SendIntent } from './sendIntent'

const LONG_PRESS_MS = 450

interface SendControlProps {
  intent: SendIntent
  canSend: boolean
  streaming: boolean
  /** A Stop is pressed or the host is still ending one: the turn has not ended yet. */
  stopping?: boolean
  connected?: boolean
  coarse: boolean
  /** The chord's modifier is held: the button previews what Cmd/Ctrl+Enter would do. */
  chordPreview: boolean
  softwareKeyboard: boolean
  /** Why Send is disabled, shown as its title. */
  disabledHint: string
  onSend: (action: SendAction) => void
  onStop: () => void
  /** Saves which way a plain send follows up (queue or steer); adds a menu entry when given. */
  onFollowUpChange?: (next: 'queue' | 'steer') => void
}

/** Stop, then Send/Queue; while a turn runs and the agent can be steered, a menu picks the other way. */
export function SendControl({
  intent,
  canSend,
  streaming,
  stopping = false,
  connected = true,
  coarse,
  chordPreview,
  softwareKeyboard,
  disabledHint,
  onSend,
  onStop,
  onFollowUpChange
}: SendControlProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const longPressed = useRef(false)
  const size = coarse ? 'touch' : 'xs'
  const { primary, alternate } = intent
  const shown: SendAction = chordPreview && alternate ? alternate : primary

  // Close the menu when the choice goes away, on outside press and on Escape.
  useEffect(() => {
    if (!alternate || !canSend) setMenuOpen(false)
  }, [alternate, canSend])
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setMenuOpen(false)
      }
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [menuOpen])
  useEffect(
    () => () => {
      if (pressTimer.current) clearTimeout(pressTimer.current)
    },
    []
  )

  const cancelPress = () => {
    if (pressTimer.current) clearTimeout(pressTimer.current)
    pressTimer.current = null
  }

  const title = !canSend
    ? disabledHint
    : alternate
      ? `${sendActionHint(shown)} (${coarse ? 'long-press' : 'Cmd/Ctrl+Enter'} for ${sendActionLabel(
          shown === primary ? alternate : primary
        ).toLowerCase()})`
      : shown === 'send'
        ? softwareKeyboard
          ? 'Send (Return inserts a new line)'
          : 'Send (Enter)'
        : sendActionHint(shown)

  return (
    <div ref={rootRef} className="relative flex items-center gap-1.5">
      {streaming && (
        <Button
          size={size}
          variant="danger"
          title={
            stopping
              ? 'Stopping the turn…'
              : connected
                ? 'Stop the current turn (Esc)'
                : 'Reconnect to stop the remote turn'
          }
          aria-label={stopping ? 'Stopping the current turn' : 'Stop the current turn'}
          aria-busy={stopping || undefined}
          disabled={!connected || stopping}
          icon={<Square className="h-3 w-3" />}
          onClick={onStop}
        >
          {stopping ? 'Stopping…' : 'Stop'}
        </Button>
      )}
      <div className="flex items-stretch">
        <Button
          size={size}
          variant="primary"
          disabled={!canSend}
          title={title}
          aria-label={canSend ? sendActionLabel(shown) : `${sendActionLabel(shown)} (unavailable)`}
          aria-haspopup={alternate ? 'menu' : undefined}
          icon={<Send className="h-3 w-3" />}
          className={cn(alternate && 'rounded-r-none')}
          onPointerDown={(e) => {
            longPressed.current = false
            if (!alternate || !canSend || e.pointerType === 'mouse') return
            cancelPress()
            pressTimer.current = setTimeout(() => {
              longPressed.current = true
              setMenuOpen(true)
            }, LONG_PRESS_MS)
          }}
          onPointerUp={cancelPress}
          onPointerLeave={cancelPress}
          onPointerCancel={cancelPress}
          onContextMenu={(e) => {
            if (alternate && canSend) e.preventDefault()
          }}
          onClick={() => {
            if (longPressed.current) {
              longPressed.current = false
              return
            }
            onSend(shown)
          }}
        >
          {sendActionLabel(shown)}
        </Button>
        {alternate && (
          <Button
            size={size}
            variant="primary"
            disabled={!canSend}
            aria-label="More send options"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title="Choose how to send"
            className="rounded-l-none border-l border-primary-foreground/25 px-1.5 pointer-coarse:px-3"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <ChevronUp className={cn('h-3.5 w-3.5 transition-transform motion-reduce:transition-none', menuOpen && 'rotate-180')} />
          </Button>
        )}
      </div>
      {menuOpen && alternate && (
        <div
          role="menu"
          aria-label="Send options"
          className="absolute bottom-full right-0 z-30 mb-1.5 w-60 overflow-hidden rounded-[10px] border border-border bg-card p-1 shadow-lg"
        >
          {[primary, alternate].map((action) => (
            <button
              key={action}
              type="button"
              role="menuitem"
              autoFocus={action === primary}
              onClick={() => {
                setMenuOpen(false)
                onSend(action)
              }}
              className="flex w-full cursor-pointer items-start gap-2 rounded-md px-2.5 py-2 text-left text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 active:bg-muted [@media(hover:hover)]:hover:bg-muted"
            >
              <Check
                aria-hidden
                className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', action === primary ? 'opacity-100' : 'opacity-0')}
              />
              <span className="min-w-0">
                <span className="block font-medium">{sendActionLabel(action)}</span>
                <span className="block text-muted-foreground">{sendActionHint(action)}</span>
              </span>
            </button>
          ))}
          {onFollowUpChange && (alternate === 'steer' || alternate === 'queue') && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false)
                onFollowUpChange(alternate)
              }}
              className="mt-1 flex w-full cursor-pointer items-start gap-2 rounded-md border-t border-border px-2.5 py-2 text-left text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 active:bg-muted [@media(hover:hover)]:hover:bg-muted [@media(hover:hover)]:hover:text-foreground"
            >
              <span aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0">
                Always {sendActionLabel(alternate).toLowerCase()} follow-ups by default
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  )
}
