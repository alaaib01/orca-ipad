/**
 * `agentSession.currentRequests` client (capability `agent-session.current-requests.v1`).
 * Mirrors orca-new `shared/agent-session/requests/agent-session-current-requests{,-reader}.ts`:
 * with the capability the host stops carrying pending approvals/questions in journal frames and
 * instead publishes a marker; the full pending set is read in cursor-paged JSON pieces.
 */

export const CURRENT_REQUESTS_CAPABILITY = 'agent-session.current-requests.v1' as const

export interface CurrentRequestsMarker {
  contract: typeof CURRENT_REQUESTS_CAPABILITY
  sessionId: string
  epoch: string
  publisher: string
  revision: number
  owner: string
  version: string
}

export interface CurrentRequestsPiece {
  marker: CurrentRequestsMarker
  json: string
  nextCursor: number | null
  restart?: true
}

export type CurrentRequestItem = Record<string, unknown>

export interface CurrentRequestsState {
  items: CurrentRequestItem[] | undefined
  marker: CurrentRequestsMarker | undefined
  /** Qualification survives contact loss alongside the last complete answer. */
  authority: CurrentRequestsMarker | undefined
  epoch: string | null
  fence: number | null
}

export const EMPTY_CURRENT_REQUESTS: CurrentRequestsState = {
  items: undefined,
  marker: undefined,
  authority: undefined,
  epoch: null,
  fence: null
}

export function readMarker(value: unknown): CurrentRequestsMarker | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const m = value as Record<string, unknown>
  if (
    m.contract !== CURRENT_REQUESTS_CAPABILITY ||
    typeof m.sessionId !== 'string' ||
    typeof m.epoch !== 'string' ||
    typeof m.publisher !== 'string' ||
    typeof m.revision !== 'number' ||
    typeof m.owner !== 'string' ||
    typeof m.version !== 'string'
  ) {
    return undefined
  }
  return m as unknown as CurrentRequestsMarker
}

/** An older revision of the same publisher is ignored; a different owner/epoch drops the held items. */
export function applyMarker(
  state: CurrentRequestsState,
  marker: CurrentRequestsMarker
): CurrentRequestsState {
  const prior = state.marker ?? state.authority
  if (prior?.publisher === marker.publisher && marker.revision <= prior.revision) return state
  const sameOwner =
    prior?.publisher === marker.publisher &&
    prior.owner === marker.owner &&
    prior.epoch === marker.epoch &&
    prior.sessionId === marker.sessionId
  return {
    ...state,
    items: sameOwner ? state.items : [],
    authority: sameOwner ? state.authority : undefined,
    marker
  }
}

/**
 * Folds one stream frame (`snapshot` | `reset` | `batch`). The first frame of a stream asserts
 * support (no marker = cleared); an omitted marker later only means unchanged, unless the epoch or
 * fence moved.
 */
export function currentRequestsAfterFrame(
  state: CurrentRequestsState,
  frame: Record<string, unknown>,
  opensStream: boolean
): CurrentRequestsState {
  const page = frame.page as { epoch?: unknown } | undefined
  const batch = frame.batch as { cursor?: { epoch?: unknown } } | undefined
  const epoch =
    typeof (frame.type === 'batch' ? batch?.cursor?.epoch : page?.epoch) === 'string'
      ? ((frame.type === 'batch' ? batch?.cursor?.epoch : page?.epoch) as string)
      : state.epoch
  const fence = typeof frame.fence === 'number' ? frame.fence : state.fence
  const marker = readMarker(frame.currentRequests)
  let next: CurrentRequestsState = { ...state, epoch, fence }
  if (marker) return applyMarker(next, marker)
  if (opensStream) return { ...EMPTY_CURRENT_REQUESTS, epoch, fence }
  if (state.marker && (epoch !== state.epoch || (frame.fence !== undefined && fence !== state.fence))) {
    next = { ...EMPTY_CURRENT_REQUESTS, items: [], epoch, fence }
  }
  return next
}

export function applyComplete(
  state: CurrentRequestsState,
  marker: CurrentRequestsMarker,
  items: CurrentRequestItem[]
): CurrentRequestsState {
  return marker.version === state.marker?.version
    ? { ...state, items, authority: marker }
    : state
}

/** Only a pending approval/question is an acceptable current request. */
export function isPendingRequestItem(value: unknown): value is CurrentRequestItem {
  if (typeof value !== 'object' || value === null) return false
  const body = (value as { body?: { kind?: unknown; resolution?: { state?: unknown } } }).body
  return (
    typeof (value as { itemId?: unknown }).itemId === 'string' &&
    (body?.kind === 'approval' || body?.kind === 'question') &&
    body.resolution?.state === 'pending'
  )
}

export function parseRequestsJson(json: string): CurrentRequestItem[] {
  const value: unknown = JSON.parse(json)
  if (!Array.isArray(value) || !value.every(isPendingRequestItem)) {
    throw new Error('Invalid current requests')
  }
  return value
}

function errorCode(error: unknown): string | undefined {
  const e = error as { code?: unknown; response?: { error?: { code?: unknown } } } | null
  const code = e?.code ?? e?.response?.error?.code
  return typeof code === 'string' ? code : undefined
}

/** The host's refusal reference (`data.refusal`) of a thrown RPC error, if it carries one. */
function errorRefusal(error: unknown): { code?: unknown; details?: { reason?: unknown } } | undefined {
  const e = error as {
    data?: { refusal?: unknown }
    response?: { error?: { data?: { refusal?: unknown } } }
  } | null
  const refusal = e?.data?.refusal ?? e?.response?.error?.data?.refusal
  return typeof refusal === 'object' && refusal !== null ? (refusal as { code?: unknown }) : undefined
}

/**
 * Contract-breaking answers repeat; only transport and host failures are retried. Mirrors orca-new
 * `isPermanentCurrentRequestsReadRefusal`: a method the host lacks, or a journal it can never read
 * (damaged, or written by a newer Orca; any other unreadable reason may clear and keeps retrying).
 * `session_not_found` is retried there too: a session still attaching is transitional.
 */
export function isPermanentReadRefusal(error: unknown): boolean {
  const refusal = errorRefusal(error)
  if (
    refusal?.code === 'agent_session_journal_unreadable' &&
    (refusal.details?.reason === 'journalCorrupt' || refusal.details?.reason === 'journalWrittenByNewerOrca')
  ) {
    return true
  }
  const code = errorCode(error)
  return code === 'method_not_found' || code === 'method_not_supported'
}

const RETRY_FIRST_MS = 750
const RETRY_MAX_MS = 30_000

/** orca-new's reconnect wait (750 ms doubling to 30 s) with up to 25% random spread so many panes do not retry in step. */
export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(RETRY_FIRST_MS * 2 ** Math.max(0, attempt), RETRY_MAX_MS)
  return Math.round(base * (0.75 + random() * 0.25))
}

export interface CurrentRequestsReader {
  observe(marker: CurrentRequestsMarker | undefined): void
  invalidate(): void
}

/**
 * One in-flight read per owner. Pages are fetched until `nextCursor === null`; a `restart` piece
 * swaps in the newer marker and re-reads from 0; a transport failure retries the same version.
 */
export function createCurrentRequestsReader(args: {
  read: (req: { sessionId: string; version: string; cursor: number }) => Promise<CurrentRequestsPiece>
  complete: (marker: CurrentRequestsMarker, items: CurrentRequestItem[]) => void
  replaceMarker: (marker: CurrentRequestsMarker) => void
  error: (error: unknown) => void
  retryDelayMs?: (attempt: number) => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}): CurrentRequestsReader {
  const setTimer = args.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = args.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const delay = args.retryDelayMs ?? retryDelayMs
  let generation = 0
  let desired: CurrentRequestsMarker | undefined
  let running = false
  let attempted: string | undefined
  let failedVersion: string | undefined
  let attempts = 0
  let timer: unknown

  async function pump(): Promise<void> {
    if (running || !desired || attempted === desired.version) return
    running = true
    const owned = generation
    let marker = desired
    attempted = marker.version
    let cursor = 0
    const chunks: string[] = []
    const current = () => generation === owned && desired?.version === marker.version
    let reading = false
    try {
      while (current()) {
        reading = true
        const piece = await args.read({ sessionId: marker.sessionId, version: marker.version, cursor })
        reading = false
        if (!current()) return
        if (piece.restart) {
          const next = readMarker(piece.marker)
          if (!next || next.sessionId !== marker.sessionId || next.version === marker.version) {
            throw new Error('Invalid request owner')
          }
          desired = marker = next
          attempted = next.version
          args.replaceMarker(next)
          chunks.length = 0
          cursor = 0
          continue
        }
        const got = piece.marker
        if (
          got.version !== marker.version ||
          got.owner !== marker.owner ||
          got.epoch !== marker.epoch ||
          got.sessionId !== marker.sessionId
        ) {
          throw new Error('Current-request version changed')
        }
        chunks.push(piece.json)
        if (piece.nextCursor === null) {
          const items = parseRequestsJson(chunks.join(''))
          attempts = 0
          args.complete(marker, items)
          return
        }
        if (!Number.isSafeInteger(piece.nextCursor) || piece.nextCursor <= cursor) {
          throw new Error('Invalid current-request cursor')
        }
        cursor = piece.nextCursor
      }
    } catch (error) {
      if (!current()) return
      if (reading && !isPermanentReadRefusal(error)) {
        failedVersion = marker.version
        clearTimer(timer)
        timer = setTimer(() => {
          if (!desired || desired.version !== failedVersion) return
          attempted = undefined
          void pump()
        }, delay(attempts++))
      } else {
        args.error(error)
      }
    } finally {
      running = false
      void pump()
    }
  }

  return {
    observe(marker) {
      if (marker && marker.contract !== CURRENT_REQUESTS_CAPABILITY) return
      if (desired?.version === marker?.version) return
      if (marker && desired?.publisher === marker.publisher && marker.revision <= desired.revision) {
        return
      }
      desired = marker
      void pump()
    },
    invalidate() {
      generation += 1
      desired = undefined
      attempted = undefined
      attempts = 0
      clearTimer(timer)
    }
  }
}

/**
 * Overlays the complete pending set onto the journal map: items missing from `held` are added
 * (unless the stream already holds that id settled), and ones this overlay added earlier that are
 * no longer pending are removed. Returns the ids now owned by the overlay.
 */
export function overlayCurrentRequests(
  map: Map<string, unknown>,
  previouslyOwned: ReadonlySet<string>,
  items: readonly CurrentRequestItem[]
): { owned: Set<string>; changed: boolean } {
  const owned = new Set<string>()
  let changed = false
  const next = new Set(items.map((i) => String(i.itemId)))
  for (const id of previouslyOwned) {
    if (!next.has(id) && map.delete(id)) changed = true
  }
  for (const item of items) {
    const id = String(item.itemId)
    const held = map.get(id) as { body?: { resolution?: { state?: unknown } } } | undefined
    const heldState = held?.body?.resolution?.state
    if (held && heldState !== undefined && heldState !== 'pending') continue
    map.set(id, item)
    owned.add(id)
    changed = true
  }
  return { owned, changed }
}
