/**
 * Pure composer picker logic: slash/@ token detection at the caret, ranking, and token
 * replacement. Mirrors orca-new's native-chat-picker-triggers / native-chat-picker-items
 * (re-implemented here; nothing is imported from orca-new).
 */
import type { AgentSessionSlashCommand } from '@/rpc'

/** A draft-leading slash is the only one that can dispatch a command; elsewhere it only completes. */
export const LEADING_SLASH_TRIGGER = /^\/(\S*)$/
export const MID_PROMPT_SLASH_TRIGGER = /\s\/(skill:\S*|[^\s/]*)$/
export const MENTION_TRIGGER = /(?:^|\s)@([^\s]*)$/

export const COMMAND_RESULT_LIMIT = 50
export const SKILL_RESULT_LIMIT = 100

export interface PickerToken {
  kind: 'slash' | 'mention'
  /** Text after the sigil, up to the caret. */
  query: string
  /** Index of the sigil in the draft. */
  start: number
  /** Slash token that begins the draft (can run a command). Always false for mentions. */
  leading: boolean
}

/** Detect the slash/@ token that ends at `caret` (not only at the end of the text). */
export function detectPickerToken(text: string, caret: number): PickerToken | null {
  const c = Math.max(0, Math.min(caret, text.length))
  const before = text.slice(0, c)
  const lead = before.match(LEADING_SLASH_TRIGGER)
  if (lead) return { kind: 'slash', query: lead[1] ?? '', start: 0, leading: true }
  const mid = before.match(MID_PROMPT_SLASH_TRIGGER)
  if (mid) {
    const query = mid[1] ?? ''
    return { kind: 'slash', query, start: c - query.length - 1, leading: false }
  }
  const at = before.match(MENTION_TRIGGER)
  if (at) {
    const query = at[1] ?? ''
    return { kind: 'mention', query, start: c - query.length - 1, leading: false }
  }
  return null
}

export function sameToken(a: PickerToken | null, b: PickerToken | null): boolean {
  return Boolean(a && b && a.kind === b.kind && a.start === b.start && a.query === b.query)
}

export interface ApplyPickResult {
  text: string
  caret: number
}

/**
 * Replace the token at the caret (and the rest of the word after the caret) with `insertion`.
 * `insertion === ''` removes the token (used for skills, which become chips). With no token the
 * insertion goes in at the caret. One trailing space is added/absorbed like orca-new.
 */
export function applyPickerPick(
  text: string,
  caret: number,
  token: PickerToken | null,
  insertion: string
): ApplyPickResult {
  const c = Math.max(0, Math.min(caret, text.length))
  const start = token ? token.start : c
  const restPattern = token?.kind === 'mention' ? /^[^\s]*/ : /^[\w:-]*/
  const rest = token ? (text.slice(c).match(restPattern)?.[0] ?? '') : ''
  let end = c + rest.length
  if (text[end] === ' ') end += 1
  const head = text.slice(0, start)
  const tail = text.slice(end)
  if (!insertion) return { text: head + tail, caret: head.length }
  const lead = !token && head && !/\s$/.test(head) ? ' ' : ''
  const inserted = `${lead}${insertion} `
  return { text: head + inserted + tail, caret: head.length + inserted.length }
}

export type RankableCommand = Pick<AgentSessionSlashCommand, 'name' | 'description' | 'kind'> & {
  aliases?: readonly string[]
}

/** -0.5 exact name, 0 name prefix, 1 name substring, 2 alias, 3 description; -1 no match. Empty query = 0. */
export function commandRank(cmd: RankableCommand, query: string): number {
  const q = query.toLowerCase()
  if (!q) return 0
  const name = cmd.name.replace(/^\//, '').toLowerCase()
  // A fully typed name beats longer names it prefixes (`/review` before `/review-pr`).
  if (name === q.replace(/^\//, '')) return -0.5
  if (name.startsWith(q)) return 0
  if (name.includes(q)) return 1
  if (cmd.aliases?.some((a) => a.replace(/^\//, '').toLowerCase().includes(q))) return 2
  if (cmd.description?.toLowerCase().includes(q)) return 3
  return -1
}

/** Stable ranking: commands first, skills below; each group capped. */
export function rankSlashItems<T extends RankableCommand>(
  commands: readonly T[],
  query: string,
  limits: { commands?: number; skills?: number } = {}
): T[] {
  const ranked = commands
    .map((cmd, order) => ({ cmd, order, rank: commandRank(cmd, query) }))
    .filter((r) => r.rank > -1)
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map((r) => r.cmd)
  const cmds = ranked.filter((c) => c.kind !== 'skill').slice(0, limits.commands ?? COMMAND_RESULT_LIMIT)
  const skills = ranked.filter((c) => c.kind === 'skill').slice(0, limits.skills ?? SKILL_RESULT_LIMIT)
  return [...cmds, ...skills]
}

/** Wrap-around highlight movement. */
export function movePickerIndex(current: number, delta: 1 | -1, length: number): number {
  if (length <= 0) return 0
  return (current + delta + length) % length
}
