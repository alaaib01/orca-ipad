/** Detect tokens that are clearly workspace file paths (for markdown links and inline code). */

const FILE_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'json', 'jsonc', 'md', 'mdx', 'css', 'scss', 'sass', 'less',
  'html', 'htm', 'vue', 'svelte', 'py', 'rs', 'go', 'java', 'kt', 'kts', 'swift', 'rb', 'php', 'c',
  'h', 'cc', 'cpp', 'hpp', 'cs', 'm', 'mm', 'sh', 'bash', 'zsh', 'fish', 'ps1', 'yml', 'yaml',
  'toml', 'ini', 'xml', 'plist', 'sql', 'txt', 'lock', 'env', 'gradle', 'lua', 'zig', 'dart', 'ex',
  'exs', 'erl', 'hs', 'scala', 'clj', 'r', 'pl', 'proto', 'graphql', 'gql', 'tf', 'csv', 'svg',
  'conf', 'cfg', 'log', 'patch', 'diff'
])
const KNOWN_BARE_NAMES = new Set([
  'makefile', 'dockerfile', 'license', 'readme', 'changelog', 'gemfile', 'rakefile', 'procfile',
  'podfile', 'justfile'
])

/** Trailing `:12`, `:12:4` or `#L12` / `#L12-L20` location suffix. */
const LOCATION_SUFFIX = /(?::\d+(?::\d+)?|#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/

const KNOWN_SCHEMES = new Set([
  'http', 'https', 'mailto', 'javascript', 'data', 'vbscript', 'file', 'ftp', 'ws', 'wss', 'tel',
  'sms', 'blob', 'about'
])

/** True when `raw` starts with a URL scheme; `name.ext:42` / `name.ext:42:7` is a location, not one. */
function hasUrlScheme(raw: string): boolean {
  const m = /^([a-z][a-z0-9+.-]*):(.*)$/is.exec(raw)
  if (!m) return false
  if (m[2].startsWith('//') || KNOWN_SCHEMES.has(m[1].toLowerCase())) return true
  return !/^\d+(?::\d+)?$/.test(m[2])
}

/**
 * Returns the path (location suffix stripped, leading `./` removed) when `token` is clearly a file
 * path, else null. Rejects URLs and other schemes, `..` traversal, `~`, whitespace and bare words.
 * Absolute paths are linked only when they sit inside `worktreeRoot` (returned workspace-relative);
 * without a root they are rejected, because the host only serves files inside a worktree.
 */
export function workspaceFilePath(
  token: string | null | undefined,
  worktreeRoot?: string | null
): string | null {
  if (!token) return null
  let raw = token.trim()
  if (!raw || raw.length > 400 || /\s/.test(raw)) return null
  if (hasUrlScheme(raw)) return null // http:, mailto:, file:, javascript: ...
  if (raw.startsWith('//') || raw.startsWith('~') || raw.includes('\\') || raw.includes('?')) {
    return null
  }
  if (raw.startsWith('/')) {
    const root = worktreeRoot?.trim().replace(/\/+$/, '')
    if (!root || !raw.startsWith(`${root}/`)) return null
    raw = raw.slice(root.length + 1)
    if (raw.startsWith('/') || raw.split('/').some((s, i, a) => s === '' && i < a.length - 1)) {
      return null
    }
  }
  const path = raw.replace(LOCATION_SUFFIX, '').replace(/^\.\//, '')
  if (!path || path.endsWith('/') || /[<>"'`|*{}[\]()$;,]/.test(path)) return null
  const segments = path.split('/')
  if (segments.some((s) => s === '..' || s === '.')) return null
  const base = segments[segments.length - 1]
  if (!base || base === '.') return null
  const dot = base.lastIndexOf('.')
  if (dot > 0 && dot < base.length - 1) {
    const ext = base.slice(dot + 1).toLowerCase()
    return FILE_EXTENSIONS.has(ext) ? path : null
  }
  if (dot === 0 && base.length > 1) {
    // dotfile such as .gitignore / .env; require a directory or a well-known name
    return segments.length > 1 || /^\.(gitignore|env|npmrc|prettierrc|eslintrc|editorconfig)$/i.test(base)
      ? path
      : null
  }
  return segments.length > 1 && KNOWN_BARE_NAMES.has(base.toLowerCase()) ? path : null
}

/** The 1-based line of a trailing `:12`, `:12:4` or `#L12` location suffix, else undefined. */
export function locationLine(token: string): number | undefined {
  const m = /(?::(\d+)(?::\d+)?|#L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/.exec(token.trim())
  const line = m ? Number(m[1] ?? m[2]) : NaN
  return Number.isInteger(line) && line > 0 ? line : undefined
}

let lineRequestCounter = 0

/**
 * Editor tab metadata asking for `line`, merged over `previous`. `lineRequest` is a fresh nonce on
 * every call so opening the same file:line again jumps again (the viewer keys its jump on it).
 */
export function lineRequestMetadata(
  previous: Record<string, unknown> | undefined,
  line: number
): Record<string, unknown> {
  lineRequestCounter += 1
  return { ...previous, line, lineRequest: Date.now() * 1000 + (lineRequestCounter % 1000) }
}

/** `workspaceFilePath` plus the line from the location suffix, for openers that can jump to it. */
export function workspaceFileLocation(
  token: string | null | undefined,
  worktreeRoot?: string | null
): { path: string; line?: number } | null {
  const path = workspaceFilePath(token, worktreeRoot)
  if (!path || !token) return null
  const line = locationLine(token)
  return line === undefined ? { path } : { path, line }
}
