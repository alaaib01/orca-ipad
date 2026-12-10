/**
 * Sandbox document for a visual, ported (reduced) from orca-new
 * `native-chat-visual-shell.ts` / `native-chat-visual-csp.ts` / `native-chat-visual-height-governor.ts`.
 * The CSP is parsed before any visual markup so later HTML cannot loosen it. A page with host-resolved
 * local images drops every external origin and may run only the shell's own nonce'd script; any other
 * page may load pinned CDN assets. Never fetch/socket/frame/form; the iframe has no allow-same-origin.
 */

export const VISUAL_CDN_ORIGINS = [
  'https://cdn.jsdelivr.net',
  'https://unpkg.com',
  'https://cdnjs.cloudflare.com',
  'https://esm.sh',
  'https://fonts.googleapis.com',
  'https://fonts.gstatic.com'
] as const

const CDN_ASSET_SOURCES = `'unsafe-inline' data: blob: ${VISUAL_CDN_ORIGINS.join(' ')}`
const CDN_MEDIA_SOURCES = `data: blob: ${VISUAL_CDN_ORIGINS.join(' ')}`
const ISOLATED_STYLE_SOURCES = "'unsafe-inline' data: blob:"
const ISOLATED_MEDIA_SOURCES = 'data: blob:'
const NONCE_PATTERN = /^[A-Za-z0-9+/=_-]{16,128}$/

export function visualCsp(options: { allowExternalOrigins: boolean; scriptNonce?: string }): string {
  const external = options.allowExternalOrigins
  const scriptSrc = external
    ? CDN_ASSET_SOURCES
    : options.scriptNonce && NONCE_PATTERN.test(options.scriptNonce)
      ? `'nonce-${options.scriptNonce}'`
      : "'none'"
  const media = external ? CDN_MEDIA_SOURCES : ISOLATED_MEDIA_SOURCES
  return [
    "default-src 'none'",
    `script-src ${scriptSrc}`,
    `style-src ${external ? CDN_ASSET_SOURCES : ISOLATED_STYLE_SOURCES}`,
    `font-src ${media}`,
    `img-src ${media}`,
    "connect-src 'none'",
    "frame-src 'none'",
    "child-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "media-src 'none'",
    "manifest-src 'none'",
    "form-action 'none'",
    "base-uri 'none'"
  ].join('; ')
}

export const VISUAL_SIZE_TYPE = 'orca-visual-size'
export const VISUAL_PING_TYPE = 'orca-visual-ping'
export const VISUAL_PONG_TYPE = 'orca-visual-pong'
export const VISUAL_OPEN_LINK_TYPE = 'orca-visual-open-link'
export const VISUAL_THEME_TYPE = 'orca-visual-theme'
const MAX_LINK_LENGTH = 2048
/** A later load that goes unanswered this long retires the frame (a tripwire, not a security boundary). */
export const VISUAL_PONG_TIMEOUT_MS = 5_000
export const VISUAL_MIN_HEIGHT = 80
export const VISUAL_MAX_HEIGHT = 2000
/** Height reserved before a visual reports its own, so the reply below does not jump far. */
export const VISUAL_RESERVED_HEIGHT = 160

export type VisualTheme = { colorScheme: 'light' | 'dark'; tokens: Readonly<Record<string, string>> }

/** Theme variables a visual may style against. */
export const VISUAL_THEME_TOKENS = [
  '--background',
  '--foreground',
  '--card',
  '--card-foreground',
  '--muted',
  '--muted-foreground',
  '--border',
  '--primary',
  '--primary-foreground',
  '--destructive',
  '--success',
  '--warning',
  '--ai-action',
  '--font-sans',
  '--font-mono'
] as const

const TOKEN_NAME_PATTERN = /^--[a-z0-9-]+$/

/** Token values land inside a <style> block, so structural characters are stripped. */
function sanitizeTokenValue(value: string): string {
  return value.replaceAll(/[{}<>;\\]/g, '').trim()
}

export function visualThemeCss(theme: VisualTheme): string {
  const declarations = [`color-scheme:${theme.colorScheme === 'dark' ? 'dark' : 'light'}`]
  for (const [name, value] of Object.entries(theme.tokens)) {
    const clean = sanitizeTokenValue(value)
    if (TOKEN_NAME_PATTERN.test(name) && clean.length > 0) declarations.push(`${name}:${clean}`)
  }
  return `:root{${declarations.join(';')}}`
}

const BASE_CSS =
  'html{background:var(--background);color:var(--foreground);font-family:var(--font-sans);font-size:14px;line-height:1.5;scrollbar-width:none}html::-webkit-scrollbar{display:none}body{margin:0}code,pre,kbd,samp{font-family:var(--font-mono)}'

// Set about:srcdoc base before CSP so #links stay inside the frame; base-uri none then rejects overrides.
const INERT_BASE = '<base href="about:srcdoc">'

function bootstrapScript(channel: string): string {
  const constants = JSON.stringify({
    channel,
    size: VISUAL_SIZE_TYPE,
    link: VISUAL_OPEN_LINK_TYPE,
    theme: VISUAL_THEME_TYPE,
    ping: VISUAL_PING_TYPE,
    pong: VISUAL_PONG_TYPE
  })
  // Plain ES5 so it runs before, and independent of, anything the visual loads.
  return `(function () {
'use strict'
var cs = document.currentScript
if (cs) { cs.removeAttribute('nonce'); try { cs.nonce = '' } catch (_) {} }
var cspMeta = document.querySelector('meta[http-equiv="Content-Security-Policy"]')
if (cspMeta && cspMeta.parentNode) cspMeta.parentNode.removeChild(cspMeta)
var C = ${constants}
var host = window.parent
function send(message) {
  message.channel = C.channel
  try { host.postMessage(message, '*') } catch (_) {}
}
if (window.navigation && typeof window.navigation.addEventListener === 'function') {
  window.navigation.addEventListener('navigate', function (event) {
    if (!event.hashChange && event.cancelable) event.preventDefault()
  })
}
try { window.open = function () { return null } } catch (_) {}
var rtcNames = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection']
for (var r = 0; r < rtcNames.length; r++) {
  try { Object.defineProperty(window, rtcNames[r], { value: undefined, writable: false, configurable: false }) } catch (_) {}
}
// A visual is a document, never a browsing context: #links scroll in-page; a user's tap on an
// http(s) link asks the host to open it outside the frame.
document.addEventListener('click', function (event) {
  var node = event.target
  while (node && node.nodeType !== 1) node = node.parentNode
  var anchor = node && node.closest ? node.closest('a[href]') : null
  if (!anchor) return
  var href = anchor.getAttribute('href') || ''
  if (href.charAt(0) === '#') return
  event.preventDefault()
  if (!event.isTrusted) return
  var url
  try { url = new URL(href, document.baseURI) } catch (_) { return }
  if (url.protocol === 'http:' || url.protocol === 'https:') send({ type: C.link, url: url.href })
}, true)
document.addEventListener('submit', function (event) { event.preventDefault() }, true)
// Only the host window may restyle the visual, or ask whether this document still runs the shell.
var themeStyle = document.getElementById('orca-visual-theme')
window.addEventListener('message', function (event) {
  var data = event.data
  if (event.source !== host || !data || data.channel !== C.channel) return
  if (data.type === C.ping) return send({ type: C.pong, id: data.id })
  if (data.type !== C.theme || typeof data.css !== 'string' || !themeStyle) return
  themeStyle.textContent = data.css
  document.documentElement.classList.toggle('dark', data.colorScheme === 'dark')
  document.documentElement.classList.toggle('light', data.colorScheme !== 'dark')
})
var reported = -1
var pending = false
function measure() {
  pending = false
  var height = document.documentElement.getBoundingClientRect().height
  var body = document.body
  if (body && body.scrollHeight > body.clientHeight) height += body.scrollHeight - body.clientHeight
  height = Math.ceil(height)
  if (height !== reported && height > 0) {
    reported = height
    send({ type: C.size, height: height })
  }
}
function schedule() {
  if (pending) return
  pending = true
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(measure)
  else setTimeout(measure, 16)
}
if (typeof ResizeObserver === 'function') {
  var observer = new ResizeObserver(schedule)
  observer.observe(document.documentElement)
  document.addEventListener('DOMContentLoaded', function () { if (document.body) observer.observe(document.body) })
}
if (typeof MutationObserver === 'function') {
  document.addEventListener('DOMContentLoaded', function () {
    if (document.body) new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true })
  })
}
document.addEventListener('DOMContentLoaded', schedule)
window.addEventListener('load', schedule)
if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule)
})()`
}

/** A fresh channel (also usable as a nonce) for one visual document. */
export function newVisualChannel(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The `srcdoc` for a visual; the unique channel tags every shell message so other documents' traffic is rejected. */
export function buildVisualDocument(args: {
  html: string
  channel: string
  theme: VisualTheme
  /** Only true when no local host images were resolved for this page; defaults false (fail-closed). */
  allowExternalOrigins?: boolean
}): string {
  const scheme = args.theme.colorScheme === 'dark' ? 'dark' : 'light'
  const allowExternal = args.allowExternalOrigins === true
  const scriptNonce = allowExternal ? null : newVisualChannel()
  const csp = visualCsp({ allowExternalOrigins: allowExternal, scriptNonce: scriptNonce ?? undefined })
  const scriptOpen = scriptNonce ? `<script nonce="${scriptNonce}">` : '<script>'
  return `<!doctype html>
<html class="${scheme}">
<head>
<meta charset="utf-8">
${INERT_BASE}
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style id="orca-visual-theme">${visualThemeCss(args.theme)}</style>
<style>${BASE_CSS}</style>
${scriptOpen}${bootstrapScript(args.channel)}</script>
</head>
${args.html}`
}

export type VisualFrameMessage =
  | { kind: 'size'; height: number }
  | { kind: 'pong'; id: number }
  | { kind: 'open-link'; url: string }

/** A message from a visual's shell, validated; null for anything else. */
export function readVisualFrameMessage(data: unknown, channel: string): VisualFrameMessage | null {
  if (typeof data !== 'object' || data === null) return null
  const d = data as Record<string, unknown>
  if (d.channel !== channel) return null
  if (d.type === VISUAL_SIZE_TYPE) {
    const height = d.height
    return typeof height === 'number' && Number.isFinite(height) && height > 0
      ? { kind: 'size', height }
      : null
  }
  if (d.type === VISUAL_PONG_TYPE) {
    return typeof d.id === 'number' && Number.isSafeInteger(d.id) ? { kind: 'pong', id: d.id } : null
  }
  if (d.type === VISUAL_OPEN_LINK_TYPE) {
    if (typeof d.url !== 'string' || d.url.length > MAX_LINK_LENGTH) return null
    try {
      const parsed = new URL(d.url)
      return parsed.protocol === 'http:' || parsed.protocol === 'https:'
        ? { kind: 'open-link', url: parsed.href }
        : null
    } catch {
      return null
    }
  }
  return null
}

export function visualThemeMessage(
  theme: VisualTheme,
  channel: string
): { type: string; channel: string; css: string; colorScheme: 'light' | 'dark' } {
  return {
    type: VISUAL_THEME_TYPE,
    channel,
    css: visualThemeCss(theme),
    colorScheme: theme.colorScheme
  }
}

export function clampVisualHeight(height: number): number {
  return Math.min(VISUAL_MAX_HEIGHT, Math.max(VISUAL_MIN_HEIGHT, Math.round(height)))
}

export function visualPingMessage(
  id: number,
  channel: string
): { type: string; channel: string; id: number } {
  return { type: VISUAL_PING_TYPE, channel, id }
}

/* --------------------------------- governor -------------------------------- */

const WINDOW_MS = 1_000
const MAX_CHANGES_PER_WINDOW = 20
// Repeated equal small growth reveals frame-relative sizing loops; variable-step animation is allowed.
const RUNAWAY_STEP_PX = 64
const RUNAWAY_STEP_TOLERANCE_PX = 1
const RUNAWAY_GAP_MS = 500
const RUNAWAY_STREAK = 10

export type VisualHeightDecision =
  | { kind: 'apply'; height: number }
  | { kind: 'defer'; retryInMs: number }
  | { kind: 'ignore' }

/** Clamp/rate-limit heights and freeze repeated frame-induced growth; shrinkage always continues. */
export function createVisualHeightGovernor(): {
  decide: (reported: number, now: number) => VisualHeightDecision
} {
  let applied: number | null = null
  let windowStart = 0
  let changes = 0
  let lastGrowthAt = -Infinity
  let lastStep = 0
  let streak = 0
  let growthFrozen = false

  return {
    decide(reported, now) {
      const height = clampVisualHeight(reported)
      if (height === applied) return { kind: 'ignore' }
      const grows = applied !== null && height > applied
      if (grows && growthFrozen) return { kind: 'ignore' }
      if (now - windowStart >= WINDOW_MS) {
        windowStart = now
        changes = 0
      }
      if (changes >= MAX_CHANGES_PER_WINDOW) {
        return { kind: 'defer', retryInMs: windowStart + WINDOW_MS - now }
      }
      if (grows && applied !== null) {
        const step = height - applied
        const sameSmallStep =
          step <= RUNAWAY_STEP_PX && Math.abs(step - lastStep) <= RUNAWAY_STEP_TOLERANCE_PX
        streak = sameSmallStep && now - lastGrowthAt < RUNAWAY_GAP_MS ? streak + 1 : 0
        lastGrowthAt = now
        lastStep = step
        if (streak >= RUNAWAY_STREAK) {
          growthFrozen = true
          return { kind: 'ignore' }
        }
      } else {
        streak = 0
      }
      changes += 1
      applied = height
      return { kind: 'apply', height }
    }
  }
}
