import { useEffect, useMemo, useRef, useState } from 'react'
import {
  VISUAL_PONG_TIMEOUT_MS as PONG_TIMEOUT_MS,
  VISUAL_THEME_TOKENS,
  VISUAL_RESERVED_HEIGHT,
  buildVisualDocument,
  createVisualHeightGovernor,
  newVisualChannel,
  readVisualFrameMessage,
  visualPingMessage,
  visualThemeMessage,
  type VisualTheme
} from './visualShell'

const KEPT_HEIGHTS = 64
const keptHeights = new Map<string, number>()

function rememberHeight(revision: string, height: number): void {
  keptHeights.delete(revision)
  keptHeights.set(revision, height)
  while (keptHeights.size > KEPT_HEIGHTS) {
    const oldest = keptHeights.keys().next().value
    if (oldest === undefined) break
    keptHeights.delete(oldest)
  }
}

/** The app's current palette; the sandbox only ever gets these strings, at build and on each theme change. */
export function readVisualTheme(): VisualTheme {
  if (typeof document === 'undefined') return { colorScheme: 'dark', tokens: {} }
  const root = document.documentElement
  const style = getComputedStyle(root)
  const tokens: Record<string, string> = {}
  for (const name of VISUAL_THEME_TOKENS) {
    const value = style.getPropertyValue(name).trim()
    if (value) tokens[name] = value
  }
  // The app has no chart series; borrow its git lane hues so charts get a distinct palette.
  for (let i = 0; i < 5; i += 1) {
    const value = style.getPropertyValue(`--git-lane-${i}`).trim()
    if (value) tokens[`--chart-${i + 1}`] = value
  }
  return { colorScheme: root.classList.contains('dark') ? 'dark' : 'light', tokens }
}

/**
 * An opaque, script-only frame for agent-authored HTML: `sandbox` without `allow-same-origin`, so the
 * page can never reach the app's DOM or storage. A later load that goes unanswered retires the frame.
 */
export function VisualFrame({
  html,
  revision,
  hasLocalImages,
  title,
  onRetired
}: {
  html: string
  revision: string
  hasLocalImages: boolean
  title: string
  onRetired: () => void
}) {
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  const [height, setHeight] = useState(() => keptHeights.get(revision) ?? VISUAL_RESERVED_HEIGHT)
  const loadsRef = useRef(0)
  const unansweredRef = useRef<{ id: number; timer: ReturnType<typeof setTimeout> } | null>(null)
  const revisionRef = useRef(revision)
  const onRetiredRef = useRef(onRetired)
  useEffect(() => {
    revisionRef.current = revision
    onRetiredRef.current = onRetired
  }, [revision, onRetired])

  // Fail closed: only pages verified to have no host-resolved local images get CDN access.
  const allowExternalOrigins = hasLocalImages === false
  const built = useMemo(() => {
    const channel = newVisualChannel()
    return {
      channel,
      srcDoc: buildVisualDocument({
        html,
        channel,
        theme: readVisualTheme(),
        allowExternalOrigins
      })
    }
  }, [html, allowExternalOrigins])

  useEffect(() => {
    const frame = frameRef.current
    loadsRef.current = 0
    const governor = createVisualHeightGovernor()
    let deferred: ReturnType<typeof setTimeout> | null = null
    let latestReported: number | null = null
    const applyHeight = (): void => {
      deferred = null
      if (latestReported === null) return
      const decision = governor.decide(latestReported, performance.now())
      if (decision.kind === 'apply') {
        rememberHeight(revisionRef.current, decision.height)
        setHeight(decision.height)
      } else if (decision.kind === 'defer') {
        deferred = setTimeout(applyHeight, decision.retryInMs)
      }
    }
    const onMessage = (event: MessageEvent): void => {
      if (!frame || event.source !== frame.contentWindow) return
      const message = readVisualFrameMessage(event.data, built.channel)
      if (!message) return
      if (message.kind === 'open-link') {
        // Outside the frame, in a new browser context that can't reach back into the app.
        window.open(message.url, '_blank', 'noopener,noreferrer')
        return
      }
      if (message.kind === 'pong') {
        if (message.id === unansweredRef.current?.id) {
          clearTimeout(unansweredRef.current.timer)
          unansweredRef.current = null
        }
        return
      }
      latestReported = message.height
      if (!deferred) applyHeight()
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
      if (deferred) clearTimeout(deferred)
      if (unansweredRef.current) {
        clearTimeout(unansweredRef.current.timer)
        unansweredRef.current = null
      }
    }
  }, [built.channel])

  // A theme or appearance change restyles the open page in place instead of rebuilding it.
  useEffect(() => {
    const root = document.documentElement
    let sentCss: string | null = null
    let frameId: number | null = null
    const publish = (): void => {
      frameId = null
      const message = visualThemeMessage(readVisualTheme(), built.channel)
      if (message.css === sentCss) return
      sentCss = message.css
      frameRef.current?.contentWindow?.postMessage(message, '*')
    }
    const schedule = (): void => {
      if (frameId === null) frameId = requestAnimationFrame(publish)
    }
    sentCss = visualThemeMessage(readVisualTheme(), built.channel).css
    const observer = new MutationObserver(schedule)
    observer.observe(root, { attributes: true, attributeFilter: ['class', 'style', 'data-surface-style', 'data-accent-color'] })
    const scheme = window.matchMedia?.('(prefers-color-scheme: dark)')
    scheme?.addEventListener('change', schedule)
    return () => {
      observer.disconnect()
      scheme?.removeEventListener('change', schedule)
      if (frameId !== null) cancelAnimationFrame(frameId)
    }
  }, [built.channel])

  return (
    <div className="w-full" style={{ height }}>
      <iframe
        key={built.channel}
        ref={frameRef}
        title={title}
        srcDoc={built.srcDoc}
        // Never allow-same-origin: the opaque origin keeps the page away from the app's own.
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        className="block size-full border-0 bg-transparent"
        onLoad={(event) => {
          loadsRef.current += 1
          if (loadsRef.current > 1) {
            // A tripwire for a frame gone blank or to another page (WebKit also loads on `#x`).
            if (unansweredRef.current) clearTimeout(unansweredRef.current.timer)
            unansweredRef.current = {
              id: loadsRef.current,
              timer: setTimeout(() => onRetiredRef.current(), PONG_TIMEOUT_MS)
            }
            event.currentTarget.contentWindow?.postMessage(
              visualPingMessage(loadsRef.current, built.channel),
              '*'
            )
          }
        }}
      />
    </div>
  )
}
