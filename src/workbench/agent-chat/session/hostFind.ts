/**
 * Pure helpers for host-side find (`agentSession.find`, orca-new `FindParams`/`NativeChatFindResult`).
 * The host searches the whole stored session, including pages not loaded here; the client shows
 * "n of m", and next/previous ask the host for the match at a host index (`index`), then load the
 * history that holds it.
 */
import type { AgentSessionFindInput, AgentSessionFindResult } from '../../../rpc/types'

export const FIND_DEBOUNCE_MS = 250
/** The host's own cap (`isTextSearchQueryTooLarge`) is larger; this keeps a request small. */
export const FIND_MAX_QUERY_CHARS = 512

export type FindSupport = 'unknown' | 'supported' | 'unsupported'

/**
 * The capability a host advertises when it takes `agentSession.find` from this client kind.
 * orca-new's mobile allowlist has no `agentSession.find` and defines no capability string for it,
 * so today no host advertises this one and the loaded-transcript search is used without any call;
 * the host path below stays ready for a host that does.
 */
export const HOST_FIND_CAPABILITY = 'agent-session.find.v1' as const

/** Host find is only attempted when the host says it supports it. */
export function hostFindAvailable(hasCapability: (capability: string) => boolean): boolean {
  return hasCapability(HOST_FIND_CAPABILITY)
}

/**
 * Sessions whose host refused `agentSession.find` despite the capability. Remembered so later
 * searches skip the refused call, and cleared on every connection change (`forgetFindRefusals`):
 * a different host, or the same one after an upgrade, may answer.
 */
const refusedFindSessions = new Set<string>()

export function rememberFindRefusal(sessionId: string): void {
  refusedFindSessions.add(sessionId)
}

export function findSupportFor(sessionId: string | null): FindSupport {
  return sessionId !== null && refusedFindSessions.has(sessionId) ? 'unsupported' : 'unknown'
}

export function forgetFindRefusals(): void {
  refusedFindSessions.clear()
}

export interface HostFindView {
  /** `host`: counts come from the host; `local`: the loaded transcript only. */
  mode: 'host' | 'local'
  total: number
  /** 1-based position of the active match; 0 when none. */
  position: number
  /** False while the host is still counting a very large session. */
  complete: boolean
  busy: boolean
  activeId: string | null
}

export function normalizeFindQuery(query: string): string {
  return query.trim().slice(0, FIND_MAX_QUERY_CHARS)
}

/** The first request: the host answers the first match plus the total. */
export function firstFindRequest(query: string): AgentSessionFindInput {
  return { query: normalizeFindQuery(query) }
}

/** Next/previous request at a host index, wrapping at both ends. */
export function stepFindRequest(
  query: string,
  position: number,
  total: number,
  direction: 1 | -1
): AgentSessionFindInput {
  const size = Math.max(1, total)
  const from = position > 0 ? position - 1 : direction === 1 ? -1 : 0
  return { query: normalizeFindQuery(query), index: (((from + direction) % size) + size) % size }
}

/** A host that has no `agentSession.find` (or refuses it to this client kind) is unsupported; matched by error code only. */
export function isFindUnsupportedError(error: unknown): boolean {
  const e = error as { code?: unknown; response?: { error?: { code?: unknown } } } | null
  const code = e?.code ?? e?.response?.error?.code
  return (
    code === 'method_not_found' ||
    code === 'method_not_supported' ||
    code === 'method_not_allowed' ||
    code === 'forbidden' ||
    code === 'structured_agent_session_unsupported'
  )
}

export function readFindResult(value: unknown): AgentSessionFindResult | null {
  if (typeof value !== 'object' || value === null) return null
  const r = value as Partial<AgentSessionFindResult>
  if (typeof r.totalMatches !== 'number' || typeof r.complete !== 'boolean') return null
  const m = r.match
  const match =
    m && typeof m.itemId === 'string' && typeof m.sequence === 'number'
      ? { itemId: m.itemId, sequence: m.sequence, occurrence: Number(m.occurrence) || 0, index: Number(m.index) }
      : null
  return {
    totalMatches: Math.max(0, Math.floor(r.totalMatches)),
    complete: r.complete,
    match,
    before: Number(r.before) || 0,
    covered: Array.isArray(r.covered) ? r.covered : []
  }
}

/** The 1-based "n" of "n of m": a host index (-1 while counting) falls back to 1 for a first hit. */
export function findPosition(result: AgentSessionFindResult | null): number {
  if (!result?.match) return 0
  return result.match.index >= 0 ? result.match.index + 1 : 1
}
