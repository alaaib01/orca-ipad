/**
 * Client-side reader for `agentSession.subscribe` text-append streams. Pure and framework-free.
 *
 * Mirrors `src/shared/agent-session/view/live-read/agent-session-text-append.ts` in orca-new
 * (`createAgentSessionTextAppendReader`): the host sends a growing reply (or, with
 * `toolOutputAppend`, a running tool call's output head) as only its new text; this reader
 * restores whole items so downstream code never sees a delta.
 *
 * API:
 *   const reader = createTextAppendReader({ toolOutputAppend: true })
 *   // feed EVERY frame of ONE subscription, in order (snapshot, reset, batch, end):
 *   const result = reader.read(frame)
 *   if (!result.ok) { discard the stream and resubscribe with `appends: false` }
 *   else use result.frame (same frame, deltas rebuilt into whole items)
 *   reader.holds(itemId)  // whether a base is held, for diagnostics
 *
 * Rules (must match the host byte for byte or bases drift):
 * - Bases are unfinished assistant/reasoning single-text-block replies, and (toolOutputAppend only)
 *   running tool calls' `output.head`. Shortened rows, finished rows (message `completedAt`, tool
 *   state != running) and other bodies are never bases.
 * - Cap: 8 bases (16 with toolOutputAppend). Past the cap the oldest base (insertion order; a
 *   re-noted row moves to the end) is evicted.
 * - snapshot/reset: clear all bases, take the page epoch, then note every page item.
 * - batch: a cursor epoch change clears all bases; `removedItemIds` drop bases; each item is mapped
 *   (append rebuilt from `base + text`) then noted.
 * - A delta whose `from` differs from the held base length, or with no base, or whose wire text is
 *   not empty, is a mismatch; only a new stream (whole items) can recover.
 */

export interface TextAppendRules {
  toolOutputAppend?: boolean
}

type Obj = Record<string, unknown>

export type TextAppendReadResult<F> = { ok: true; frame: F } | { ok: false }

export interface TextAppendReader {
  read<F extends { type: string }>(frame: F): TextAppendReadResult<F>
  /** Whether this reader currently holds a base for the item. */
  holds(itemId: string): boolean
}

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null
}

// Text-only readers already shipped evict past 8, so the host never holds more for them.
const MAX_REPLY_APPEND_BASES = 8
const MAX_TEXT_APPEND_BASES = 16

function growingText(item: Obj, rules: TextAppendRules): string | null {
  const body = item.body
  if (!isObj(body) || item.shortened) return null
  if (body.kind === 'tool-call') {
    if (!rules.toolOutputAppend) return null
    const output = body.output
    // An empty head still counts (host: `body.output ? body.output.head : null`), so a delta's
    // empty wire text is recognised.
    return isObj(output) && typeof output.head === 'string' ? output.head : null
  }
  if (body.kind !== 'message' || (body.role !== 'assistant' && body.role !== 'reasoning')) {
    return null
  }
  const blocks = body.blocks
  if (!Array.isArray(blocks) || blocks.length !== 1) return null
  const block: unknown = blocks[0]
  return isObj(block) && block.type === 'text' && typeof block.text === 'string' ? block.text : null
}

function isFinished(item: Obj): boolean {
  const body = item.body
  if (!isObj(body)) return false
  if (body.kind === 'tool-call') return body.state !== 'running'
  return body.kind === 'message' && body.completedAt !== undefined
}

function withText(item: Obj, text: string): Obj {
  const body = item.body
  if (!isObj(body)) return item
  if (body.kind === 'tool-call' && isObj(body.output)) {
    return { ...item, body: { ...body, output: { ...body.output, head: text } } }
  }
  const blocks = body.blocks
  if (body.kind !== 'message' || !Array.isArray(blocks)) return item
  const first: unknown = blocks[0]
  if (!isObj(first) || first.type !== 'text') return item
  return { ...item, body: { ...body, blocks: [{ ...first, text }] } }
}

function validAppend(item: Obj): { from: number; text: string } | null {
  const append = item.textAppend
  return isObj(append) && typeof append.from === 'number' && typeof append.text === 'string'
    ? { from: append.from, text: append.text }
    : null
}

export function createTextAppendReader(rules: TextAppendRules = {}): TextAppendReader {
  const limit = rules.toolOutputAppend ? MAX_TEXT_APPEND_BASES : MAX_REPLY_APPEND_BASES
  const bases = new Map<string, string>()
  let epoch: string | null = null

  const note = (item: Obj): void => {
    const id = typeof item.itemId === 'string' ? item.itemId : null
    if (id === null) return
    bases.delete(id)
    const text = growingText(item, rules)
    if (text === null || isFinished(item)) return
    bases.set(id, text)
    const oldest = bases.size > limit ? bases.keys().next().value : undefined
    if (oldest !== undefined) bases.delete(oldest)
  }

  /** Whole item, or null on mismatch. */
  const mapItem = (item: Obj): Obj | null => {
    if (!('textAppend' in item)) return item
    const append = validAppend(item)
    if (!append) return null
    const { textAppend: _dropped, ...rest } = item
    const id = typeof item.itemId === 'string' ? item.itemId : ''
    const base = bases.get(id)
    if (base === undefined || base.length !== append.from || growingText(rest, rules) !== '') {
      return null
    }
    return withText(rest, base + append.text)
  }

  function read<F extends { type: string }>(frame: F): TextAppendReadResult<F> {
    if (frame.type === 'end') return { ok: true, frame }
    const raw = frame as unknown as Obj
    if (frame.type === 'snapshot' || frame.type === 'reset') {
      const page = raw.page
      bases.clear()
      epoch = isObj(page) && typeof page.epoch === 'string' ? page.epoch : null
      const items = isObj(page) && Array.isArray(page.items) ? page.items : []
      for (const item of items) if (isObj(item)) note(item)
      return { ok: true, frame }
    }
    if (frame.type !== 'batch') return { ok: true, frame }
    const batch = raw.batch
    if (!isObj(batch)) return { ok: true, frame }
    const cursor = batch.cursor
    const batchEpoch = isObj(cursor) && typeof cursor.epoch === 'string' ? cursor.epoch : null
    // A new journal epoch renumbers rows, so nothing from the old one is a base.
    if (batchEpoch !== epoch) {
      bases.clear()
      epoch = batchEpoch
    }
    if (Array.isArray(batch.removedItemIds)) {
      for (const id of batch.removedItemIds) if (typeof id === 'string') bases.delete(id)
    }
    const sourceItems = Array.isArray(batch.items) ? batch.items : []
    let changed = false
    const items: unknown[] = []
    for (const item of sourceItems) {
      if (!isObj(item)) {
        items.push(item)
        continue
      }
      const mapped = mapItem(item)
      if (mapped === null) return { ok: false }
      changed ||= mapped !== item
      items.push(mapped)
      note('textAppend' in mapped ? item : mapped)
    }
    if (!changed) return { ok: true, frame }
    return { ok: true, frame: { ...frame, batch: { ...batch, items } } }
  }

  return {
    read,
    holds: (itemId) => bases.has(itemId)
  }
}
