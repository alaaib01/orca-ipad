/**
 * The words a reply sends: a quote of the message it answers, then the user's text. Mirrors orca-new
 * `native-chat-reply-quote.ts` (the wire has no reply field, the quote is part of the body), so a
 * reply sent from the iPad reads the same on desktop and the transcript can fold it back.
 */

/** Quote length: enough to identify the message without resending it. */
export const REPLY_EXCERPT_MAX = 500

const AGENT_HEAD = /^> Replying to the earlier message from (.+):$/
const OWN_HEAD = '> Replying to my earlier message:'

/** The message's own words: an earlier reply's quote and markdown markers are left out. */
function ownWords(text: string): string {
  const own = replyQuoteOf(text)?.rest ?? text
  return own
    .split(/\r?\n/)
    .filter((line) => !/^\s*(```|~~~)/.test(line))
    .map((line) => line.replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+)/, ''))
    .join('\n')
    .trim()
}

/** The message's own words up to the cap, counted in characters; a cut one ends in "…" within it. */
export function replyExcerpt(text: string): string {
  const trimmed = ownWords(text)
  const characters = Array.from(trimmed)
  if (characters.length <= REPLY_EXCERPT_MAX) return trimmed
  return `${characters
    .slice(0, REPLY_EXCERPT_MAX - 1)
    .join('')
    .trimEnd()}…`
}

/** The first non-empty line of an excerpt, for the strip. */
export function replySnippet(excerpt: string): string {
  return excerpt.split(/\r?\n/).find((line) => line.trim()) ?? ''
}

export function withReplyContext(
  text: string,
  target: { author?: 'agent' | 'user'; text: string } | null,
  agentLabel: string
): string {
  if (!target) return text
  const excerpt = replyExcerpt(target.text)
  if (!excerpt) return text
  const quoted = excerpt
    .split(/\r?\n/)
    .map((line) => (line.trim() ? `> ${line}` : '>'))
    .join('\n')
  const head =
    target.author === 'user' ? OWN_HEAD : `> Replying to the earlier message from ${agentLabel}:`
  return text.trim() ? `${head}\n${quoted}\n\n${text}` : `${head}\n${quoted}`
}

/** A sent reply's quote, read back; `rest` is the user's words as typed. Null when not a reply. */
export function replyQuoteOf(
  text: string
): { author: 'agent' | 'user'; label: string | null; excerpt: string; rest: string } | null {
  if (!text.startsWith('> Replying to ')) return null
  const lines = text.split(/\r?\n/)
  const agentHead = AGENT_HEAD.exec(lines[0] ?? '')
  if (!agentHead && lines[0] !== OWN_HEAD) return null
  let end = 1
  while (end < lines.length && lines[end].startsWith('>')) end += 1
  if (end === 1) return null
  const excerpt = lines
    .slice(1, end)
    .map((line) => line.replace(/^>\s?/, ''))
    .join('\n')
    .trim()
  let offset = 0
  for (let line = 0; line < end; line += 1) {
    const next = text.indexOf('\n', offset)
    offset = next === -1 ? text.length : next + 1
  }
  return {
    author: agentHead ? 'agent' : 'user',
    label: agentHead?.[1] ?? null,
    excerpt,
    rest: text.slice(offset).replace(/^\r?\n/, '')
  }
}

/** A command (`/clear`, `/compact`…) is typed as-is and keeps the reply for the next message. */
export function sendCarriesReply(text: string, imageCount: number): boolean {
  return imageCount > 0 || !text.trim().startsWith('/')
}
