import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { LayoutDashboard, Maximize2, RotateCcw, Share2 } from 'lucide-react'
import { Modal } from '@/components/ui'
import { agentApi } from '@/rpc'
import { VisualFrame } from './VisualFrame'
import { VISUAL_RESERVED_HEIGHT } from './visualShell'
import {
  VISUAL_FAILURE_TEXT,
  VISUAL_RETRY_DELAYS_MS,
  isRetryableVisualFailure,
  peekVisualDocument,
  readVisualDocument,
  type VisualDocument,
  type VisualReadFailure,
  type VisualTransport
} from './visualReader'

const hostTransport: VisualTransport = {
  readVisual: (sessionId, file, knownRevision) => agentApi.readVisual(sessionId, file, knownRevision),
  readVisualImage: async (sessionId, params) => {
    try {
      return await agentApi.readVisualImage({ sessionId, ...params })
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      return code === 'method_not_found' ? 'unsupported' : 'unreachable'
    }
  }
}

export type VisualState =
  | { status: 'loading' }
  | { status: 'ready'; document: VisualDocument }
  | { status: 'error'; reason: VisualReadFailure }

function waitFor(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(!signal.aborted), ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        resolve(false)
      },
      { once: true }
    )
  })
}

/** Loads (and revalidates) a visual; retries a read that may yet succeed, then shows the failure. */
export function useVisualDocument(
  sessionId: string,
  file: string,
  attempt: number
): VisualState {
  const [state, setState] = useState<VisualState>(() => {
    const cached = peekVisualDocument(sessionId, file)
    return cached ? { status: 'ready', document: cached } : { status: 'loading' }
  })

  useEffect(() => {
    const abort = new AbortController()
    const { signal } = abort
    // A manual Retry shows the loading skeleton again instead of the old failure.
    setState((shown) => (shown.status === 'error' ? { status: 'loading' } : shown))
    void (async () => {
      for (let retry = 0; ; retry += 1) {
        const outcome = await readVisualDocument(hostTransport, sessionId, file)
        if (signal.aborted) return
        if (outcome.ok) {
          setState((shown) =>
            shown.status === 'ready' &&
            shown.document.revision === outcome.document.revision &&
            shown.document.hasLocalImages === outcome.document.hasLocalImages
              ? shown
              : { status: 'ready', document: outcome.document }
          )
          return
        }
        const delay = VISUAL_RETRY_DELAYS_MS[retry]
        if (!isRetryableVisualFailure(outcome.reason) || delay === undefined) {
          // Losing contact says nothing about the file: keep a page already shown.
          setState((shown) =>
            shown.status === 'ready' && outcome.reason === 'unavailable'
              ? shown
              : { status: 'error', reason: outcome.reason }
          )
          return
        }
        if (!(await waitFor(delay, signal))) return
      }
    })()
    return () => abort.abort()
  }, [sessionId, file, attempt])

  return state
}

/** One `::orca-visual` directive as a titled card; the page runs in a sandboxed frame, never in the app. */
export function VisualCard({
  sessionId,
  file,
  title
}: {
  sessionId: string | null | undefined
  file: string
  title: string | null
}) {
  const [attempt, setAttempt] = useState(0)
  const [retired, setRetired] = useState(false)
  const retry = useCallback(() => {
    setRetired(false)
    setAttempt((n) => n + 1)
  }, [])
  const label = title ?? file
  if (!sessionId) {
    return <VisualPlaceholder label={label} message="Visualization unavailable." />
  }
  return <LoadedVisual sessionId={sessionId} file={file} label={label} attempt={attempt} retired={retired} onRetired={() => setRetired(true)} onRetry={retry} />
}

function LoadedVisual({
  sessionId,
  file,
  label,
  attempt,
  retired,
  onRetired,
  onRetry
}: {
  sessionId: string
  file: string
  label: string
  attempt: number
  retired: boolean
  onRetired: () => void
  onRetry: () => void
}) {
  const state = useVisualDocument(sessionId, file, attempt)
  const [expanded, setExpanded] = useState(false)
  const [shareNote, setShareNote] = useState('')
  const ready = state.status === 'ready' ? state.document : null
  if (retired) {
    return <VisualPlaceholder label={label} message="Visualization stopped." onRetry={onRetry} />
  }
  if (state.status === 'error') {
    return (
      <VisualPlaceholder label={label} message={VISUAL_FAILURE_TEXT[state.reason]} onRetry={onRetry} />
    )
  }
  return (
    <figure
      data-orca-visual={file}
      className="my-3 last:mb-0 rounded-[10px] border border-border bg-card overflow-hidden"
    >
      <figcaption className="flex items-center gap-1.5 px-2.5 py-1.5 border-b border-border bg-surface/70 text-[11px] font-medium text-muted-foreground">
        <LayoutDashboard className="w-3.5 h-3.5 shrink-0 text-ai-action" aria-hidden />
        <span className="truncate min-w-0 flex-1">{label}</span>
        {shareNote && (
          <span role="status" className="shrink-0 font-normal">
            {shareNote}
          </span>
        )}
        {ready && (
          <span className="-my-1 -mr-1.5 flex shrink-0 items-center">
            <VisualCardAction
              label="Share visualization"
              onClick={() => {
                void shareVisual(ready.html, file, label).then((outcome) => {
                  setShareNote(SHARE_NOTE[outcome])
                  if (SHARE_NOTE[outcome]) setTimeout(() => setShareNote(''), 2_500)
                })
              }}
            >
              <Share2 className="w-3.5 h-3.5" aria-hidden />
            </VisualCardAction>
            <VisualCardAction label="Expand visualization" onClick={() => setExpanded(true)}>
              <Maximize2 className="w-3.5 h-3.5" aria-hidden />
            </VisualCardAction>
          </span>
        )}
      </figcaption>
      {ready ? (
        <VisualFrame
          key={ready.revision}
          html={ready.html}
          revision={ready.revision}
          hasLocalImages={ready.hasLocalImages}
          title={label}
          onRetired={onRetired}
        />
      ) : (
        <div
          role="status"
          aria-label="Loading visualization"
          className="w-full animate-pulse motion-reduce:animate-none bg-muted/30"
          style={{ height: VISUAL_RESERVED_HEIGHT }}
        />
      )}
      {ready && expanded && createPortal(
        <Modal open onClose={() => setExpanded(false)} title={label} maxWidthClass="max-w-5xl">
          {/* A second sandboxed frame of the same page, at full width; it never shares the inline one's channel. */}
          <VisualFrame
            key={`expanded:${ready.revision}`}
            html={ready.html}
            revision={`expanded:${ready.revision}`}
            hasLocalImages={ready.hasLocalImages}
            title={label}
            onRetired={() => setExpanded(false)}
          />
        </Modal>,
        document.body
      )}
    </figure>
  )
}

type ShareOutcome = 'shared' | 'downloaded' | 'cancelled' | 'failed'

const SHARE_NOTE: Record<ShareOutcome, string> = {
  shared: '',
  cancelled: '',
  downloaded: 'Saved',
  failed: 'Couldn’t share'
}

/**
 * The page as a standalone `.html` file (its local images already inlined as data: URLs) through the
 * system share sheet; where files can't be shared, a download. The blob is never navigated to, so
 * the page never runs in the app's origin.
 */
async function shareVisual(html: string, file: string, title: string): Promise<ShareOutcome> {
  const page = new File([html], file, { type: 'text/html' })
  try {
    if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [page] }) === true) {
      await navigator.share({ files: [page], title })
      return 'shared'
    }
  } catch (error) {
    return (error as { name?: unknown } | null)?.name === 'AbortError' ? 'cancelled' : 'failed'
  }
  try {
    const url = URL.createObjectURL(page)
    const link = document.createElement('a')
    link.href = url
    link.download = file
    link.rel = 'noopener'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
    return 'downloaded'
  } catch {
    return 'failed'
  }
}

function VisualCardAction({
  label,
  onClick,
  children
}: {
  label: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="h-7 w-7 pointer-coarse:h-11 pointer-coarse:w-11 rounded-[6px] inline-flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-surface active:bg-surface cursor-pointer"
    >
      {children}
    </button>
  )
}

function VisualPlaceholder({
  label,
  message,
  onRetry
}: {
  label: string
  message: string
  onRetry?: () => void
}) {
  return (
    <div
      role="status"
      className="my-3 last:mb-0 rounded-[10px] border border-dashed border-border bg-surface/40 px-3 py-2.5 flex items-center justify-between gap-2 text-xs text-muted-foreground"
    >
      <div className="min-w-0">
        <div className="font-medium text-foreground truncate">{label}</div>
        <div>{message}</div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="shrink-0 h-8 pointer-coarse:h-11 px-3 rounded-[8px] border border-border bg-card text-foreground text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer active:bg-surface"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden />
          Retry
        </button>
      )}
    </div>
  )
}
