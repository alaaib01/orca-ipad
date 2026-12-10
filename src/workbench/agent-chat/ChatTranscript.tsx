import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown } from 'lucide-react'
import { orcaRpc } from '@/rpc'
import { resolveWorktreeSelector, useUiStore } from '@/state'
import { ImageGallery } from './transcript/ImageGallery'
import { closeGalleryOf } from './transcript/galleryStore'
import { OutlineRail, outlineLayout } from './transcript/OutlineRail'
import { readingPositions, type ReadingPosition } from './transcript/readingPosition'
import {
  activeOutlineId,
  buildOutline,
  rowIndexOfItem,
  sameOutline,
  type OutlineItem
} from './transcript/outline'
import { useRowWindow } from './transcript/useRowWindow'
import { ROW_GAP_PX, gapBefore, shouldVirtualize } from './transcript/windowing'
import { Button, cn } from '@/components/ui'
import { TranscriptSkeleton } from './transcript/TranscriptSkeleton'
import { formatAgentName } from './types'
import { ChatSetupCard } from './ChatSetupCard'
import { WorkingAnnouncer, WorkingStatusLine } from './transcript/LiveElapsed'
import { TranscriptChild, childActiveId, type ChildContext } from './transcript/TranscriptChild'
import { TurnBlock } from './transcript/TurnBlock'
import { createLiveTracker, trackLiveItems, type LiveTracker } from './transcript/liveItems'
import { stabilizeRows } from './transcript/stable'
import { buildTranscript, type TranscriptRow } from './transcript/turns'
import {
  anchorScrollDelta,
  distanceFromBottom,
  nextStick,
  shouldShowJumpToLatest,
  wasPrepended
} from './transcript/scroll'
import type { AgentChatSession } from './useAgentChatSession'
import type { PaneTab } from '@/state'

interface ChatTranscriptProps {
  session: AgentChatSession
  tab: PaneTab
  wideTier?: boolean
  bookmarkIds?: ReadonlySet<string>
  onToggleBookmark?: (id: string) => void
  revealRequest?: { itemId: string; sessionId: string | null; nonce: number } | null
}

/** How long after a wheel/touch/key gesture a scroll still counts as the reader's own. */
const GESTURE_WINDOW_MS = 700
/** iOS momentum scrolling keeps firing scroll events after the finger lifts. */
const TOUCH_MOMENTUM_MS = 1500

function rowKey(row: TranscriptRow): string {
  return row.key
}

/** Scroll container with timeline, load-earlier, streaming indicator and the jump-to-latest pill. */
export function ChatTranscript({ session, tab, wideTier = false, bookmarkIds, onToggleBookmark, revealRequest }: ChatTranscriptProps) {
  const chatMatchTerminal = useUiStore((s) => s.appearanceSettings.chatMatchTerminal)
  const [showJumpToLatest, setShowJumpToLatest] = useState(false)
  const [unreadBelowCount, setUnreadBelowCount] = useState(0)
  const seenLiveWhenPinnedRef = useRef<{ sessionId: string | null; count: number }>({ sessionId: null, count: 0 })
  const {
    agentId,
    sessionId,
    projection,
    visibleTimelineItems,
    streaming,
    hasOlder,
    loadingOlder,
    loading,
    busyAction,
    activityLabel,
    activeTurnStartedAt,
    activeProviderMeta,
    activeSearchMatchId,
    worktreeRoot,
    canRewind,
    canFork,
    scrollRef,
    stickToBottomRef,
    scrollToBottom,
    handleLoadOlder,
    handleLoadFullOutput,
    handleApprovalRespond,
    handleCancelPrompt,
    handleSkipAsyncQuestions,
    handleQuestionRespond,
    handleOpenRewind,
    handleOpenChangedFile,
    handleForkFromItem,
    handleRegenerateForIndex,
    handleEditResend,
    handleQuoteMessage,
    handleResendOptimistic,
    handleEditOptimistic,
    stopping
  } = session

  // Rows keep their identity while their content is unchanged, so memoized rows skip re-rendering.
  const prevRowsRef = useRef<TranscriptRow[]>([])
  const rows = useMemo(() => {
    const next = stabilizeRows(prevRowsRef.current, buildTranscript(projection.items).rows)
    prevRowsRef.current = next
    return next
  }, [projection.items])

  // Items that arrived after the opening history load: only those may announce failures to screen
  // readers. Decided once per id, so the memoized rows never see it change.
  const liveRef = useRef<{ sessionId: string | null; tracker: LiveTracker }>({
    sessionId,
    tracker: createLiveTracker()
  })
  useMemo(() => {
    if (liveRef.current.sessionId !== sessionId) {
      liveRef.current = { sessionId, tracker: createLiveTracker() }
    }
    // Only the host's real (sequence, sequenceIndex) orders items; the projected `sequence` of an
    // item without one is a positional fallback that shifts when older pages are prepended.
    const meta = projection.sequenceMeta
    trackLiveItems(
      liveRef.current.tracker,
      projection.items.map((i) => i.itemId),
      loading,
      projection.items.map((i) => meta?.get(i.itemId)?.sequence),
      projection.items.map((i) => meta?.get(i.itemId)?.sequenceIndex)
    )
  }, [projection.items, loading, sessionId])
  const isLive = useCallback((itemId: string) => liveRef.current.tracker.live.has(itemId), [])
  // Count journal events rather than top-level rows: a turn can grow without adding a row,
  // and loading older history must not increase the unread counter.
  const liveEventCount = liveRef.current.tracker.live.size
  useEffect(() => {
    if (!showJumpToLatest || seenLiveWhenPinnedRef.current.sessionId !== sessionId) {
      seenLiveWhenPinnedRef.current = { sessionId, count: liveEventCount }
      setUnreadBelowCount(0)
    } else {
      setUnreadBelowCount(Math.max(0, liveEventCount - seenLiveWhenPinnedRef.current.count))
    }
  }, [sessionId, showJumpToLatest, liveEventCount])

  const worktreeSelector = useMemo(
    () => resolveWorktreeSelector({ worktreeId: tab.worktreeId, cwd: tab.cwd }),
    [tab.worktreeId, tab.cwd]
  )
  const imageOwner = tab.id
  // The viewer belongs to this pane's session: it closes when the pane goes or the chat changes.
  useEffect(() => () => closeGalleryOf(imageOwner), [imageOwner, sessionId])

  const supportsStructuredAnswers = orcaRpc.hasServerCapability('agent-session.question-answers.v1')
  const supportsSkipAsync = orcaRpc.hasServerCapability('agent-session.skip-async-questions.v1')
  const ctx = useMemo<ChildContext>(
    () => ({
      sessionId,
      busy: busyAction,
      agentLabel: activeProviderMeta.label,
      agentColor: activeProviderMeta.color,
      canRewind,
      canFork,
      supportsStructuredAnswers,
      supportsSkipAsync,
      worktreeRoot,
      isLive,
      bookmarkIds,
      onToggleBookmark,
      imageOwner,
      worktreeSelector,
      handleLoadFullOutput,
      handleApprovalRespond,
      handleCancelPrompt,
      handleSkipAsyncQuestions,
      handleQuestionRespond,
      handleOpenRewind,
      handleOpenChangedFile,
      handleForkFromItem,
      handleRegenerateForIndex,
      handleEditResend,
      handleQuoteMessage,
      handleResendOptimistic,
      handleEditOptimistic
    }),
    [
      imageOwner,
      worktreeSelector,
      worktreeRoot,
      isLive,
      bookmarkIds,
      onToggleBookmark,
      sessionId,
      busyAction,
      activeProviderMeta.label,
      activeProviderMeta.color,
      canRewind,
      canFork,
      supportsStructuredAnswers,
      supportsSkipAsync,
      handleLoadFullOutput,
      handleApprovalRespond,
      handleCancelPrompt,
      handleSkipAsyncQuestions,
      handleQuestionRespond,
      handleOpenRewind,
      handleOpenChangedFile,
      handleForkFromItem,
      handleRegenerateForIndex,
      handleEditResend,
      handleQuoteMessage,
      handleResendOptimistic,
      handleEditOptimistic
    ]
  )

  /* ------------------------------- scrolling ------------------------------ */

  const contentRef = useRef<HTMLDivElement>(null)
  const stackRef = useRef<HTMLDivElement>(null)
  const gestureUntilRef = useRef(0)
  const touchActiveRef = useRef(false)
  const anchorRef = useRef<{ id: string; top: number } | null>(null)
  const prevKeysRef = useRef<string[]>([])
  const readingKey = sessionId ? `${tab.id}:${sessionId}` : null
  const restoreRef = useRef<{ key: string | null; done: boolean; position: ReadingPosition | null }>({
    key: readingKey, done: false, position: readingPositions.read(readingKey)
  })
  if (restoreRef.current.key !== readingKey) {
    restoreRef.current = { key: readingKey, done: false, position: readingPositions.read(readingKey) }
    anchorRef.current = null
    prevKeysRef.current = []
  }
  /** A row kept mounted whatever the scroll position (the reveal target of search or the outline). */
  const [pinnedKey, setPinnedKey] = useState<string | null>(null)
  /** Index of the first top-level row in view, for the outline's active tick. */
  const [firstRow, setFirstRow] = useState(-1)

  // Stable while the rows' keys are, so streaming text never recomputes the window layout.
  const rowKeysSig = rows.map(rowKey).join('\u0000')
  const rowKeys = useMemo(() => (rowKeysSig ? rowKeysSig.split('\u0000') : []), [rowKeysSig])
  const virtual = shouldVirtualize(rows.length)
  const win = useRowWindow({
    keys: rowKeys,
    enabled: virtual,
    scrollRef,
    stackRef,
    stickToBottomRef,
    pinnedKeys: [pinnedKey, anchorRef.current?.id],
    resetKey: sessionId
  })
  const { syncView, scrollToIndex } = win

  const markGesture = useCallback(() => {
    gestureUntilRef.current = Date.now() + GESTURE_WINDOW_MS
  }, [])

  /** The first row still (partly) in view and where it sits, so a prepend can restore the position. */
  const recordAnchor = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const top = el.getBoundingClientRect().top
    for (const node of el.querySelectorAll<HTMLElement>('[data-top-row]')) {
      const rect = node.getBoundingClientRect()
      if (rect.bottom > top + 1) {
        anchorRef.current = { id: node.dataset.rowId ?? '', top: rect.top - top }
        setFirstRow(Number(node.dataset.topRow))
        return
      }
    }
    anchorRef.current = null
  }, [scrollRef])

  const handleScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const distance = distanceFromBottom(el)
    const byReader = touchActiveRef.current || Date.now() < gestureUntilRef.current
    const stick = nextStick(stickToBottomRef.current, distance, byReader)
    stickToBottomRef.current = stick
    setShowJumpToLatest(shouldShowJumpToLatest(stick, distance, projection.items.length > 0))
    recordAnchor()
    if (restoreRef.current.done && readingKey) {
      if (byReader && stick) readingPositions.remember(readingKey, null)
      else if (!stick && anchorRef.current) readingPositions.remember(readingKey, anchorRef.current)
    }
  }, [scrollRef, stickToBottomRef, projection.items.length, recordAnchor, readingKey])

  // Older history prepended: keep the reader's row where it was. Otherwise keep the bottom pinned.
  useLayoutEffect(() => {
    const el = scrollRef.current
    const prev = prevKeysRef.current
    prevKeysRef.current = rowKeys
    if (!el) return
    const restore = restoreRef.current
    if (!restore.done && !loading && rowKeys.length > 0) {
      restore.done = true
      const saved = restore.position
      const index = saved ? rowKeys.indexOf(saved.id) : -1
      if (saved && index >= 0) {
        stickToBottomRef.current = false
        setPinnedKey(saved.id)
        if (virtual) scrollToIndex(index, -saved.top)
        const node = Array.from(el.querySelectorAll<HTMLElement>('[data-top-row]')).find((n) => n.dataset.rowId === saved.id)
        if (node) el.scrollTop += anchorScrollDelta(saved.top, node.getBoundingClientRect().top - el.getBoundingClientRect().top)
        syncView()
        recordAnchor()
        setShowJumpToLatest(shouldShowJumpToLatest(false, distanceFromBottom(el), true))
        return
      }
      // A saved anchor may be outside the fetched history window. Fall back to the live tail.
    }
    if (wasPrepended(prev, rowKeys) && anchorRef.current) {
      const anchorEl = [...el.querySelectorAll<HTMLElement>('[data-top-row]')].find(
        (n) => n.dataset.rowId === anchorRef.current?.id
      )
      if (anchorEl) {
        const delta = anchorScrollDelta(
          anchorRef.current.top,
          anchorEl.getBoundingClientRect().top - el.getBoundingClientRect().top
        )
        if (delta !== 0) el.scrollTop += delta
      }
    } else if (stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight
    }
    // The window follows the corrected position before paint, so no blank rows flash.
    syncView()
    recordAnchor()
    // `rows` re-pins a streaming tail whose content grew without a key change.
  }, [rows, rowKeys, scrollRef, stickToBottomRef, recordAnchor, syncView, loading, readingKey, virtual, scrollToIndex])

  // Bring an item into view, mounting its row first when the transcript is windowed: the outline's
  // jump and the active search match both land here. Detaches from the live tail so streaming
  // content does not pull the reader back down.
  const revealItem = useCallback(
    (itemId: string, block: 'start' | 'center', smooth: boolean) => {
      const index = rowIndexOfItem(rows, itemId)
      if (index < 0) return undefined
      stickToBottomRef.current = false
      markGesture()
      setPinnedKey(rows[index].key)
      if (virtual) scrollToIndex(index)
      const land = () =>
        scrollRef.current
          ?.querySelector<HTMLElement>(`#${CSS.escape(`chat-item-${itemId}`)}`)
          ?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block })
      // The row mounts (and a fold expands) after this render; correct once it has real geometry.
      const first = window.setTimeout(land, 60)
      const second = window.setTimeout(land, 320)
      return () => {
        window.clearTimeout(first)
        window.clearTimeout(second)
      }
    },
    [rows, virtual, scrollToIndex, stickToBottomRef, markGesture, scrollRef]
  )

  // The active search match scrolls into view even when its row is not mounted.
  const revealRef = useRef(revealItem)
  revealRef.current = revealItem
  useEffect(() => {
    if (!activeSearchMatchId) return
    return revealRef.current(activeSearchMatchId, 'center', true)
  }, [activeSearchMatchId])
  const inspectorRevealId = revealRequest?.sessionId === sessionId ? revealRequest?.itemId ?? null : null
  useEffect(() => {
    if (!inspectorRevealId) return
    return revealRef.current(inspectorRevealId, 'center', true)
  }, [inspectorRevealId, revealRequest?.nonce])
  const highlightedId = activeSearchMatchId ?? inspectorRevealId

  // The outline keeps its identity until a prompt or its row changes, not on every streamed token.
  const outlineRef = useRef<OutlineItem[]>([])
  const outline = useMemo(() => {
    const next = buildOutline(rows)
    if (sameOutline(outlineRef.current, next)) return outlineRef.current
    outlineRef.current = next
    return next
  }, [rows])
  const outlineSpace = outlineLayout({ count: outline.length, wide: wideTier })
  const jumpToOutline = useCallback((item: OutlineItem) => {
    revealRef.current(item.id, 'start', true)
  }, [])
  const activeOutline = activeOutlineId(
    outline,
    firstRow < 0 ? rows.length - 1 : firstRow,
    stickToBottomRef.current === true && !showJumpToLatest
  )

  // Content that grows after layout (expanded rows, streaming text) keeps a pinned reader at the bottom.
  useEffect(() => {
    const content = contentRef.current
    if (!content || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const el = scrollRef.current
      if (el && stickToBottomRef.current) el.scrollTop = el.scrollHeight
    })
    ro.observe(content)
    return () => ro.disconnect()
  }, [scrollRef, stickToBottomRef])

  /* ------------------------------- rendering ------------------------------ */

  const empty = visibleTimelineItems.length === 0

  const renderRow = (row: TranscriptRow) =>
    row.kind === 'turn' ? (
      <TurnBlock
        row={row}
        ctx={ctx}
        revealKey={
          row.children.some((c) => childActiveId(c, highlightedId) !== null)
            ? highlightedId
            : null
        }
      />
    ) : (
      <TranscriptChild child={row} ctx={ctx} activeId={childActiveId(row, highlightedId)} />
    )

  return (
    // The transcript's own positioning context: the jump pill and outline controls sit inside it,
    // never over the header or the composer, whatever height those take.
    <div className="relative isolate z-0 flex min-h-0 flex-1 flex-col">
      {/* Message Timeline */}
      <div
        ref={scrollRef}
        tabIndex={0}
        onScroll={handleScroll}
        onWheel={markGesture}
        onPointerDown={(e) => { if (e.pointerType === 'mouse') markGesture() }}
        onTouchStart={() => {
          touchActiveRef.current = true
        }}
        onTouchEnd={() => {
          touchActiveRef.current = false
          gestureUntilRef.current = Date.now() + TOUCH_MOMENTUM_MS
        }}
        onTouchCancel={() => {
          touchActiveRef.current = false
        }}
        onKeyDown={(e) => {
          if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(e.key)) markGesture()
        }}
        // The window owns row anchoring when virtualized; the browser's own would fight it.
        style={{
          ...(virtual ? { overflowAnchor: 'none', WebkitOverflowScrolling: 'touch' } : {}),
          // The wide tier's outline rail has its own column at the right edge.
          ...(outlineSpace.reservePx > 0 ? { paddingRight: outlineSpace.reservePx } : {})
        }}
        role="feed"
        aria-busy={loading || loadingOlder}
        aria-label="Conversation"
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain orca-scroll px-3.5 sm:px-5 py-4 focus:outline-none"
      >
        <div
          ref={contentRef}
          className={cn('orca-chat-stream mx-auto space-y-3', chatMatchTerminal && 'font-mono')}
        >
          {hasOlder && (
            <div className="flex justify-center">
              <Button
                size="xs"
                variant="secondary"
                loading={loadingOlder}
                onClick={() => {
                  markGesture()
                  stickToBottomRef.current = false
                  void handleLoadOlder()
                }}
              >
                Load earlier messages
              </Button>
            </div>
          )}

          {loading && empty ? (
            <TranscriptSkeleton label="Loading agent session…" />
          ) : empty && !streaming ? (
            <ChatSetupCard session={session} tab={tab} />
          ) : (
            <div ref={stackRef} className={win.slice ? undefined : 'space-y-3'}>
              {win.slice ? (
                <>
                  <div aria-hidden style={{ height: win.slice.topSpace }} />
                  {win.slice.indexes.map((i, n) => {
                    const row = rows[i]
                    if (!row) return null
                    const gap = n > 0 ? gapBefore(win.layout, win.slice!.indexes[n - 1], i) : 0
                    return (
                      <Fragment key={row.key}>
                        {gap > 0 && <div aria-hidden style={{ height: gap }} />}
                        <div
                          data-row-id={row.key}
                          data-top-row={i}
                          role="article"
                          aria-posinset={i + 1}
                          aria-setsize={rows.length}
                          ref={win.measureRef(row.key)}
                          style={{ marginBottom: ROW_GAP_PX }}
                        >
                          {renderRow(row)}
                        </div>
                      </Fragment>
                    )
                  })}
                  <div aria-hidden style={{ height: win.slice.bottomSpace }} />
                </>
              ) : (
                rows.map((row, i) => (
                  <div
                    key={row.key}
                    data-row-id={row.key}
                    data-top-row={i}
                    role="article"
                    aria-posinset={i + 1}
                    aria-setsize={rows.length}
                  >
                    {renderRow(row)}
                  </div>
                ))
              )}
            </div>
          )}

          <WorkingAnnouncer working={Boolean(streaming)} sessionId={sessionId} />
          {/* Live Streaming Activity Indicator */}
          {streaming && (
            <WorkingStatusLine
              label={stopping ? 'Stopping…' : projection.pendingApprovals.length ? 'Waiting for approval' : projection.pendingQuestions.length ? 'Waiting for your answer' : activityLabel || `${formatAgentName(agentId)} is working`}
              waiting={!stopping && projection.pendingApprovals.length + projection.pendingQuestions.length > 0}
              startedAt={activeTurnStartedAt}
            />
          )}
        </div>
      </div>

      {/* Floating Jump-to-Latest Pill: indicates new events or live streaming below viewport */}
      {showJumpToLatest && (
        <button
          type="button"
          onClick={() => {
            stickToBottomRef.current = true
            readingPositions.remember(readingKey, null)
            setShowJumpToLatest(false)
            setUnreadBelowCount(0)
            scrollToBottom(true)
          }}
          aria-label="Jump to latest message"
          className="animate-orca-in absolute right-4 bottom-3 z-20 h-8 pointer-coarse:h-11 px-3 pointer-coarse:px-4 rounded-full bg-card border border-border-strong text-xs font-medium text-foreground inline-flex items-center gap-1.5 cursor-pointer shadow-[0_8px_24px_rgba(0,0,0,0.35)] active:scale-95 transition-transform motion-reduce:transition-none"
        >
          {streaming ? (
            <span className="w-1.5 h-1.5 rounded-full bg-ai-action animate-pulse shrink-0" aria-hidden />
          ) : null}
          <ArrowDown className="w-3.5 h-3.5 shrink-0" aria-hidden />
          <span>
            {streaming
              ? 'Working · Latest'
              : unreadBelowCount > 0
                ? `${unreadBelowCount} new events · Latest`
                : 'Latest'}
          </span>
        </button>
      )}

      <OutlineRail items={outline} activeId={activeOutline} onJump={jumpToOutline} wide={wideTier} />
      <ImageGallery owner={imageOwner} />
    </div>
  )
}
