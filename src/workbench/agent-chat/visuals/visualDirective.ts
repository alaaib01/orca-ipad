/**
 * `::orca-visual{file="chart.html" title="Usage"}` grammar, ported from orca-new
 * `src/shared/native-chat/visuals/native-chat-visual-directive.ts`. A directive occupies a whole
 * case-sensitive line (up to three leading spaces, trailing horizontal whitespace or CR); attribute
 * values are plain quoted strings (no quote, backslash or control character); `file` is required;
 * duplicate keys reject the line; unknown keys are ignored.
 */

export const VISUAL_DIRECTIVE_MARKER = '::orca-visual{'
/** Longest line the grammar considers. */
export const VISUAL_DIRECTIVE_MAX_LINE_LENGTH = 512
export const VISUAL_FILE_MAX_LENGTH = 128
export const VISUAL_TITLE_MAX_LENGTH = 120
/** Visuals mounted per message; later directive lines stay as authored text. */
export const VISUAL_MAX_PER_MESSAGE = 8
/** Largest visual file the host reads, in UTF-8 bytes. */
export const VISUAL_MAX_BYTES = 512 * 1024

export type VisualDirective = { file: string; title: string | null }

/** `::orca-webhook{hook="wh_…"}`: a bot's webhook card. Only the hook id is in the line. */
export const WEBHOOK_DIRECTIVE_MARKER = '::orca-webhook{'
export const WEBHOOK_HOOK_ID_PATTERN = /^wh_[A-Za-z0-9]{16}$/
export type WebhookDirective = { hookId: string }
const DIRECTIVE_MARKERS = [VISUAL_DIRECTIVE_MARKER, WEBHOOK_DIRECTIVE_MARKER] as const

const FILE_NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}._-]*\.html$/u
// Windows maps these base names to devices whatever the extension.
const WINDOWS_DEVICE_BASE_NAME =
  /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$/i
const ATTRIBUTE_PATTERN = /^([a-z]+)="([^"]*)"/
const LINE_SPACE = /^[ \t]*/

/** One scratch-folder `.html` basename; rejects directories, traversal, drive/UNC/device/stream forms. */
export function isVisualFileName(name: string): boolean {
  if (
    name.length === 0 ||
    name.length > VISUAL_FILE_MAX_LENGTH ||
    !FILE_NAME_PATTERN.test(name) ||
    name.includes('..')
  ) {
    return false
  }
  const baseName = name.slice(0, name.indexOf('.'))
  return !WINDOWS_DEVICE_BASE_NAME.test(baseName)
}

function isPlainAttributeValue(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x20 || code === 0x7f || code === 0x5c) return false
  }
  return true
}

function stripLineEnding(line: string): string {
  if (line.endsWith('\r\n')) return line.slice(0, -2)
  return line.endsWith('\n') || line.endsWith('\r') ? line.slice(0, -1) : line
}

function leadingSpaceCount(line: string): number {
  let count = 0
  while (line[count] === ' ') count += 1
  return count
}

function parseAttributes(body: string): Map<string, string> | null {
  const attributes = new Map<string, string>()
  let rest = body.replace(LINE_SPACE, '')
  while (rest.length > 0) {
    const match = ATTRIBUTE_PATTERN.exec(rest)
    if (!match) return null
    const [whole, key, value] = match
    if (attributes.has(key) || !isPlainAttributeValue(value)) return null
    attributes.set(key, value)
    rest = rest.slice(whole.length)
    const separator = LINE_SPACE.exec(rest)?.[0] ?? ''
    if (rest.length > 0 && separator.length === 0) return null
    rest = rest.slice(separator.length)
  }
  return attributes
}

/** The attributes of a whole-line `marker…}` directive, or null when the line is anything else. */
function directiveAttributes(rawLine: string, marker: string): Map<string, string> | null {
  const line = stripLineEnding(rawLine)
  if (line.length > VISUAL_DIRECTIVE_MAX_LINE_LENGTH || /[\r\n]/.test(line)) return null
  const indent = leadingSpaceCount(line)
  if (indent > 3 || !line.startsWith(marker, indent)) return null
  const trimmedEnd = line.replace(/[ \t]+$/, '')
  if (!trimmedEnd.endsWith('}')) return null
  return parseAttributes(trimmedEnd.slice(indent + marker.length, -1))
}

/** The webhook a whole line names, or null when the line is anything else. */
export function parseWebhookDirectiveLine(rawLine: string): WebhookDirective | null {
  const hookId = directiveAttributes(rawLine, WEBHOOK_DIRECTIVE_MARKER)?.get('hook')
  return hookId !== undefined && WEBHOOK_HOOK_ID_PATTERN.test(hookId) ? { hookId } : null
}

/** The directive a whole line spells, or null when the line is anything else. */
export function parseVisualDirectiveLine(rawLine: string): VisualDirective | null {
  const attributes = directiveAttributes(rawLine, VISUAL_DIRECTIVE_MARKER)
  const file = attributes?.get('file')
  if (!attributes || file === undefined || !isVisualFileName(file)) return null
  const title = attributes.get('title')?.trim() ?? ''
  if (title.length > VISUAL_TITLE_MAX_LENGTH) return null
  return { file, title: title.length > 0 ? title : null }
}

/** A last line that may still grow into a directive (only while the reply streams). */
export function isPendingVisualDirectiveTail(lastLine: string): boolean {
  const line = stripLineEnding(lastLine)
  if (line.length === 0 || line.length > VISUAL_DIRECTIVE_MAX_LINE_LENGTH) return false
  const indent = leadingSpaceCount(line)
  if (indent > 3 || indent === line.length) return false
  const rest = line.slice(indent)
  return DIRECTIVE_MARKERS.some((marker) =>
    rest.length <= marker.length
      ? marker.startsWith(rest)
      : rest.startsWith(marker) && !/[\r\n]/.test(rest)
  )
}

/** Drops a pending directive tail from streaming reply text so raw syntax never flashes. */
export function withoutPendingVisualDirectiveTail(text: string): string {
  const lineStart = text.lastIndexOf('\n') + 1
  return isPendingVisualDirectiveTail(text.slice(lineStart)) ? text.slice(0, lineStart) : text
}

// CommonMark fences: a backtick opener's info string has no backtick; a closer has no info string.
const FENCE_OPEN = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/

function fenceStep(fence: string | null, bare: string): { fence: string | null; code: boolean } {
  if (fence) {
    const closer = FENCE_CLOSE.exec(bare)?.[1]
    const closes = closer !== undefined && closer[0] === fence[0] && closer.length >= fence.length
    return { fence: closes ? null : fence, code: true }
  }
  const opener = FENCE_OPEN.exec(bare)?.[1]
  return opener ? { fence: opener, code: true } : { fence: null, code: false }
}

export type VisualTextSegment =
  | { kind: 'markdown'; text: string }
  | { kind: 'visual'; file: string; title: string | null }
  | { kind: 'webhook'; hookId: string }

const BLANK_EDGES = /^(?:[ \t]*\r?\n)+|(?:\r?\n[ \t]*)+$/g

/**
 * Splits reply text into ordered markdown runs and visual cards. Directive lines inside fenced code
 * stay code; past {@link VISUAL_MAX_PER_MESSAGE} they stay authored text. While `streaming`, a
 * partial directive on the last line is held back. Blank edge lines each directive leaves go.
 */
export function splitVisualDirectives(
  text: string,
  options?: { streaming?: boolean }
): VisualTextSegment[] {
  const source = options?.streaming ? withoutPendingVisualDirectiveTail(text) : text
  if (!DIRECTIVE_MARKERS.some((marker) => source.includes(marker))) {
    return source.length > 0 ? [{ kind: 'markdown', text: source }] : []
  }
  const segments: VisualTextSegment[] = []
  let buffer: string[] = []
  let fence: string | null = null
  let mounted = 0
  const flush = (): void => {
    const joined = buffer.join('\n').replace(BLANK_EDGES, '')
    buffer = []
    if (joined.trim().length > 0) segments.push({ kind: 'markdown', text: joined })
  }
  for (const line of source.split('\n')) {
    const step = fenceStep(fence, line.replace(/\r$/, ''))
    fence = step.fence
    const directive =
      !step.code && mounted < VISUAL_MAX_PER_MESSAGE ? parseVisualDirectiveLine(line) : null
    const webhook = !step.code && !directive ? parseWebhookDirectiveLine(line) : null
    if (directive) {
      flush()
      mounted += 1
      segments.push({ kind: 'visual', ...directive })
    } else if (webhook) {
      flush()
      segments.push({ kind: 'webhook', ...webhook })
    } else {
      buffer.push(line)
    }
  }
  flush()
  return segments
}

/** Plain text of a reply without its visual and webhook directive lines (copy, previews). Fenced code is kept. */
export function withoutVisualDirectiveLines(text: string): string {
  if (!DIRECTIVE_MARKERS.some((marker) => text.includes(marker))) return text
  let fence: string | null = null
  const kept: string[] = []
  for (const line of text.split('\n')) {
    const step = fenceStep(fence, line.replace(/\r$/, ''))
    fence = step.fence
    if (!step.code && (parseVisualDirectiveLine(line) || parseWebhookDirectiveLine(line))) continue
    kept.push(line)
  }
  return kept.join('\n').replace(BLANK_EDGES, '')
}
