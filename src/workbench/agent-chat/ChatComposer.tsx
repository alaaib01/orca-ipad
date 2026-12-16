import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AtSign, Bookmark, ImagePlus, Loader2, Slash, Sparkles, Wand2, X } from 'lucide-react'
import type { PaneTab } from '@/state'
import type { AgentSessionSlashCommand } from '@/rpc'
import { Button, IconButton, cn } from '@/components/ui'
import { formatAgentName } from './types'
import { ReplyStrip } from './composer/ReplyStrip'
import { clearReplyTarget, getReplyTarget, setReplyTarget, useReplyTarget } from './composer/replyStore'
import { sendCarriesReply, withReplyContext } from './composer/replyQuote'
import { makeRefusedRestorer } from './composer/refusedSend'
import { stashStaleRestore } from './session/staleRefusal'
import { useFollowUpDefault } from './composer/followUpPref'
import { SendControl } from './composer/SendControl'
import { ComposerLibraryModal } from './composer/ComposerLibraryModal'
import { insertSavedPrompt } from './composer/promptLibrary'
import {
  decideChord,
  resolveSendIntent,
  sendAcceptsOptions,
  type ComposerSendFn,
  type SendAction
} from './composer/sendIntent'
import { useChordPreview } from './composer/useChordPreview'
import { useComposerAttachments } from './composer/useComposerAttachments'
import {
  MESSAGE_IMAGE_MAX_COUNT,
  formatBytes
} from './composer/attachmentRules'
import { PromptRefinerPopover } from '@/components/PromptRefinerPopover'
import type { AgentChatSession } from './useAgentChatSession'
import { MentionPickerPopover, SlashPickerPopover, optionId } from './composer/PickerPopover'
import {
  applyPickerPick,
  detectPickerToken,
  movePickerIndex,
  rankSlashItems,
  sameToken,
  type PickerToken
} from './composer/pickerLogic'
import { collectUserHistory, stepHistory } from './composer/historyRecall'
import { draftKey } from './composer/draftStorage'
import { useComposerDraft } from './composer/useComposerDraft'
import { composerBottomPadClass, decideEnter, enterKeyHintFor } from './composer/enterKey'
import { useKeyboardOverlap, useSoftwareKeyboard } from './composer/useSoftwareKeyboard'
import { useConnectionStore, useWorkbenchStore } from '@/state'
import { useDictation } from './composer/dictation/useDictation'
import { insertAtCaret } from './composer/dictation/dictationLogic'
import { DictationButton, DictationStrip } from './composer/dictation/DictationControls'

interface ChatComposerProps {
  session: AgentChatSession
  tab: PaneTab
  /** The pane holding this tab; its active tab decides whether this composer is on screen. */
  paneId?: string
  reserveRight?: number
  /** Docks shown above the input, inside its column so both share one left and right edge. */
  dock?: React.ReactNode
}

/** Whether `tabId` is the tab its pane shows (inactive tabs stay mounted, hidden with CSS). */
function useTabShown(paneId: string | undefined, tabId: string): boolean {
  return useWorkbenchStore((s) => {
    if (!paneId) return true
    const tabs = s.panes[paneId] ?? []
    const active = s.activeTabByPane[paneId]
    // Same fallback as WorkbenchLayout: an unknown active id shows the first tab.
    const shown = tabs.some((t) => t.id === active) ? active : tabs[0]?.id
    return shown === undefined || shown === tabId
  })
}

const DEFAULT_PLACEHOLDER = 'Ask, build, review or debug…'
const MAX_LINES = 8

/** IME safety: a key event during composition must never trigger composer shortcuts. */
const isComposingKey = (e: React.KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229

function useCoarsePointer(): boolean {
  const [coarse, setCoarse] = useState(
    () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true
  )
  useEffect(() => {
    const mq = window.matchMedia?.('(pointer: coarse)')
    if (!mq) return
    const onChange = () => setCoarse(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return coarse
}

/** Prompt suggestion, slash/@ popovers, refiner, attachment chips, textarea and Send/Queue/Stop. */
export function ChatComposer({ session, tab, paneId, reserveRight = 0, dock }: ChatComposerProps) {
  const tabShown = useTabShown(paneId, tab.id)
  const [dragOverComposer, setDragOverComposer] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [caret, setCaret] = useState(0)
  const [activeIndex, setActiveIndex] = useState(0)
  const dismissedRef = useRef<PickerToken | null>(null)
  const pendingCaretRef = useRef<number | null>(null)
  const recallRef = useRef<{ index: number; text: string }>({ index: -1, text: '' })
  const coarse = useCoarsePointer()
  const listId = useId().replace(/:/g, '')
  const {
    agentId,
    sessionId,
    streaming,
    stopping,
    projection,
    promptSuggestion,
    input,
    setInput,
    attachedSkills,
    setAttachedSkills,
    attachedImages,
    setAttachedImages,
    sessionOpts,
    slashCommands,
    slashOpen,
    setSlashOpen,
    mentionOpen,
    setMentionOpen,
    refinerOpen,
    setRefinerOpen,
    mentionQuery,
    setMentionQuery,
    mentionFiles,
    composerRef,
    fileInputRef,
    slashMenuRef,
    mentionMenuRef,
    handleSend,
    handleCancel,
    insertFileMention
  } = session

  const rootRef = useRef<HTMLDivElement>(null)
  const attachments = useComposerAttachments({
    sessionId,
    draftSessionId: session.draftSessionId,
    attachedImages,
    setAttachedImages,
    fileInput: fileInputRef
  })

  // Reply target: set from a transcript message, quoted into the next send, gone with the chat.
  // Only this pane's reply shows or sends; a new chat matches by tab until its first send gives it
  // a session, so a reply chosen meanwhile survives that change.
  const reply = useReplyTarget(sessionId, tab.id)
  const agentLabel = formatAgentName(agentId)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  // The tab going away drops its reply; so does moving this tab to another real session. Other
  // panes' replies are never touched.
  useEffect(() => () => clearReplyTarget({ tabId: tab.id }), [tab.id])
  useEffect(() => {
    if (!sessionId) return
    return () => clearReplyTarget({ sessionId, tabId: tab.id })
  }, [sessionId, tab.id])

  useComposerDraft({
    storageKey: draftKey(sessionId, tab.id),
    input,
    skills: attachedSkills,
    setInput,
    setSkills: setAttachedSkills
  })

  const token = detectPickerToken(input, caret)
  const slashQuery = token?.kind === 'slash' ? token.query : ''
  const slashItems = useMemo(
    () => rankSlashItems(slashCommands, slashQuery),
    [slashCommands, slashQuery]
  )
  const pickerKind = mentionOpen ? 'mention' : slashOpen ? 'slash' : null
  const pickerCount = pickerKind === 'mention' ? mentionFiles.length : slashItems.length
  const safeActive = pickerCount === 0 ? 0 : Math.min(activeIndex, pickerCount - 1)

  const pickerKey = `${pickerKind ?? ''}:${pickerKind === 'mention' ? mentionQuery : slashQuery}`
  useEffect(() => setActiveIndex(0), [pickerKey])

  const history = useMemo(() => collectUserHistory(projection.items), [projection.items])

  // Auto-grow up to MAX_LINES, then scroll; keep the caret visible at the end of the text.
  // Also re-measure when the textarea gets its real size: a chat opened while its pane is hidden or
  // not laid out yet (app relaunch, switching worktree tabs) measures 0 and would stay clipped
  // until the first keystroke.
  useLayoutEffect(() => {
    const el = composerRef.current
    if (!el) return
    const fit = () => {
      if (el.offsetWidth === 0) return
      el.style.height = 'auto'
      const cs = getComputedStyle(el)
      const lh = parseFloat(cs.lineHeight) || 20
      const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
      const max = lh * MAX_LINES + pad
      const next = Math.min(Math.max(el.scrollHeight, lh + pad), max)
      el.style.height = `${next}px`
      el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden'
      if (document.activeElement === el && el.selectionStart === el.value.length) {
        el.scrollTop = el.scrollHeight
      }
    }
    fit()
    if (typeof ResizeObserver === 'undefined') return
    let lastWidth = el.offsetWidth
    const ro = new ResizeObserver(() => {
      if (el.offsetWidth === lastWidth) return
      lastWidth = el.offsetWidth
      fit()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [input, composerRef])

  // Apply a caret requested by a programmatic edit once the new value is rendered.
  useLayoutEffect(() => {
    const pos = pendingCaretRef.current
    const el = composerRef.current
    if (pos === null || !el) return
    pendingCaretRef.current = null
    el.setSelectionRange(pos, pos)
    setCaret(pos)
  }, [input, composerRef])

  const closePickers = useCallback(() => {
    setSlashOpen(false)
    setMentionOpen(false)
  }, [setSlashOpen, setMentionOpen])

  /** Open/close the pickers from the token at the caret; a dismissed token stays dismissed until edited. */
  const syncPickers = (text: string, at: number) => {
    setCaret(at)
    const t = detectPickerToken(text, at)
    if (!t) {
      dismissedRef.current = null
      closePickers()
      return
    }
    if (sameToken(t, dismissedRef.current)) {
      closePickers()
      return
    }
    dismissedRef.current = null
    if (t.kind === 'slash') {
      setMentionOpen(false)
      setSlashOpen(true)
    } else {
      setSlashOpen(false)
      setMentionQuery(t.query)
      setMentionOpen(true)
    }
  }

  const applyEdit = (text: string, at: number) => {
    pendingCaretRef.current = at
    recallRef.current = { index: -1, text: '' }
    dismissedRef.current = null
    setInput(text)
    closePickers()
  }

  const currentCaret = () => composerRef.current?.selectionStart ?? input.length

  const pickSlash = (cmd: AgentSessionSlashCommand) => {
    const at = currentCaret()
    const t = detectPickerToken(input, at)
    const slashToken = t?.kind === 'slash' ? t : null
    if (cmd.kind === 'skill' && cmd.path) {
      const path = cmd.path
      setAttachedSkills((prev) =>
        prev.some((s) => s.path === path) ? prev : [...prev, { name: cmd.name, path }]
      )
      const r = applyPickerPick(input, at, slashToken, '')
      applyEdit(r.text, r.caret)
    } else {
      const r = applyPickerPick(input, at, slashToken, `/${cmd.name}`)
      applyEdit(r.text, r.caret)
    }
    composerRef.current?.focus()
  }

  const pickMention = (filePath: string) => {
    const at = currentCaret()
    const t = detectPickerToken(input, at)
    if (t?.kind !== 'mention') {
      insertFileMention(filePath)
      return
    }
    const r = applyPickerPick(input, at, t, `@${filePath}`)
    applyEdit(r.text, r.caret)
    composerRef.current?.focus()
  }

  const pickActive = () => {
    if (pickerKind === 'mention') {
      const fp = mentionFiles[safeActive]
      if (fp) pickMention(fp)
    } else {
      const cmd = slashItems[safeActive]
      if (cmd) pickSlash(cmd)
    }
  }

  /** Insert a sigil at the caret (toolbar buttons) so the caret-aware token logic takes over. */
  const insertSigil = (sigil: '/' | '@') => {
    const el = composerRef.current
    const at = el?.selectionStart ?? input.length
    const before = input.slice(0, at)
    const lead = before && !/\s$/.test(before) ? ' ' : ''
    const next = `${before}${lead}${sigil}${input.slice(at)}`
    const nextCaret = before.length + lead.length + 1
    pendingCaretRef.current = nextCaret
    recallRef.current = { index: -1, text: '' }
    dismissedRef.current = null
    setInput(next)
    syncPickers(next, nextCaret)
    el?.focus()
  }

  const toggleFromButton = (sigil: '/' | '@') => {
    const open = sigil === '/' ? slashOpen : mentionOpen
    if (open) {
      dismissedRef.current = token
      closePickers()
      return
    }
    insertSigil(sigil)
  }

  // Dictation: the host's final text goes in at the caret (over a selection), spaced from its neighbours.
  // While an IME composition is active the textarea holds uncommitted text: the dictated words wait
  // and go in after compositionend, at the caret the committed text leaves.
  const connected = useConnectionStore((s) => s.status === 'connected')
  const composingRef = useRef(false)
  const pendingDictationRef = useRef<string[]>([])
  const insertDictated = (text: string) => {
    const el = composerRef.current
    // The element holds the truth: this runs later than the render that built the callback.
    const value = el?.value ?? input
    const r = insertAtCaret(value, el?.selectionStart ?? value.length, el?.selectionEnd ?? value.length, text)
    applyEdit(r.value, r.caret)
    el?.focus()
  }
  const insertDictatedRef = useRef(insertDictated)
  insertDictatedRef.current = insertDictated
  const dictation = useDictation({
    connected,
    worktreeId: tab.worktreeId,
    scope: `${tab.id}:${sessionId ?? ''}`,
    active: tabShown,
    onText: (text) => {
      if (composingRef.current) pendingDictationRef.current.push(text)
      else insertDictated(text)
    }
  })
  const flushDictation = () => {
    // After the browser's own input event for the committed text has been applied.
    window.setTimeout(() => {
      const texts = pendingDictationRef.current.splice(0)
      if (!mountedRef.current) return
      for (const t of texts) insertDictatedRef.current(t)
    }, 0)
  }
  // A composition or a chat change that never ends it must not strand text or block the next dictation.
  useEffect(() => {
    composingRef.current = false
    pendingDictationRef.current = []
  }, [tab.id, sessionId])

  const canSend = Boolean(input.trim()) || attachedImages.length > 0
  const sendFn: ComposerSendFn = handleSend
  const [followUp, setFollowUp] = useFollowUpDefault()
  const intent = resolveSendIntent({
    hasSession: Boolean(sessionId),
    streaming,
    steering: sessionOpts?.steering,
    sendAcceptsSteer: sendAcceptsOptions(session),
    followUp
  })
  // Cmd/Ctrl+Shift+Enter, and Cmd/Ctrl+Enter on an empty draft, steer the head queued card: the
  // first waiting card that does not already steer (orca-new `steerHead`).
  const headCard = session.queuedMessages.find(
    (m) => (m.state === undefined || m.state === 'waiting') && !m.held && !m.steers
  )
  const chordPreview = useChordPreview(rootRef, intent.alternate !== null)

  // Software keyboard: Return is a newline and Send sends; hardware keyboard: Enter sends.
  const softwareKeyboard = useSoftwareKeyboard()
  // The home-indicator inset is dropped only while a docked keyboard really covers it.
  const keyboardOverlap = useKeyboardOverlap()

  /** One send: a reply's quote goes into the body and the reply is spent; steer skips the queue. */
  const performSend = (action: SendAction) => {
    if (!session.connected) return
    const options = action === 'steer' ? { steer: true } : undefined
    const text = input.trim()
    if (reply && sendCarriesReply(text, attachedImages.length)) {
      const quoted = withReplyContext(text, reply, agentLabel)
      const scope = { sessionId, tabId: tab.id }
      // The send takes the quoted body; a refusal must give back what was TYPED and the reply
      // chosen, never the quoted body (the next Reply would wrap it again).
      const onRefused = makeRefusedRestorer({
        typed: input,
        target: reply,
        setInput: (update) => setInput(update),
        restoreTarget: (target) => {
          if (!getReplyTarget(scope)) setReplyTarget({ ...target, sessionId, tabId: tab.id })
        },
        isMounted: () => mountedRef.current,
        stash: (typed) => stashStaleRestore(draftKey(sessionId, tab.id), { text: typed })
      })
      clearReplyTarget(scope)
      setInput('')
      void sendFn(quoted, { ...options, restoreInput: false, onRefused, composerAttachments: true })
      return
    }
    void (options ? sendFn(undefined, options) : sendFn())
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isComposingKey(e)) return
    const el = e.currentTarget
    const pickerOpen = pickerKind !== null
    const modifier = e.altKey || e.ctrlKey || e.metaKey

    if (pickerOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (pickerCount > 0) {
          e.preventDefault()
          setActiveIndex(movePickerIndex(safeActive, e.key === 'ArrowDown' ? 1 : -1, pickerCount))
        }
        return
      }
      if ((e.key === 'Enter' && !e.shiftKey && !modifier) || (e.key === 'Tab' && !e.shiftKey)) {
        if (pickerCount > 0) {
          e.preventDefault()
          pickActive()
          return
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        dismissedRef.current = token
        closePickers()
        return
      }
    }

    if (e.key === 'Escape') {
      // A pending reply goes first; Esc stops the turn only when there is none.
      if (reply) {
        e.preventDefault()
        clearReplyTarget({ sessionId, tabId: tab.id })
        return
      }
      if (streaming && !e.repeat) {
        e.preventDefault()
        if (session.connected) void handleCancel()
      }
      return
    }

    // Prompt suggestion: Tab / ArrowRight insert (never send).
    if (
      !pickerOpen &&
      !streaming &&
      !input &&
      promptSuggestion &&
      !modifier &&
      !e.shiftKey &&
      (e.key === 'Tab' || e.key === 'ArrowRight')
    ) {
      e.preventDefault()
      applyEdit(promptSuggestion.text, promptSuggestion.text.length)
      return
    }

    // History recall.
    if (
      !pickerOpen &&
      !modifier &&
      !e.shiftKey &&
      attachedSkills.length === 0 &&
      attachedImages.length === 0 &&
      (e.key === 'ArrowUp' || e.key === 'ArrowDown')
    ) {
      const recall = recallRef.current
      const recalling = recall.index >= 0 && input === recall.text
      const start = el.selectionStart
      const end = el.selectionEnd
      if (e.key === 'ArrowUp' && ((input === '' && !recalling) || (recalling && start === end && !input.slice(0, start).includes('\n')))) {
        const step = stepHistory(history, recalling ? recall.index : -1, 'up')
        if (step) {
          e.preventDefault()
          applyEdit(step.text, 0)
          recallRef.current = step
          dismissedRef.current = detectPickerToken(step.text, 0)
        }
        return
      }
      if (e.key === 'ArrowDown' && recalling && start === end && !input.slice(end).includes('\n')) {
        const step = stepHistory(history, recall.index, 'down')
        if (step) {
          e.preventDefault()
          applyEdit(step.text, step.text.length)
          recallRef.current = step
          dismissedRef.current = detectPickerToken(step.text, step.text.length)
        }
        return
      }
    }

    // Cmd/Ctrl+Shift+Enter steers the head queued card and leaves the draft; Cmd/Ctrl+Enter on an
    // empty draft does the same where it means steer. A held key never repeats either.
    const chord = decideChord({
      event: e,
      intent,
      hasDraft: canSend,
      headCard: Boolean(headCard) && sendAcceptsOptions(session)
    })
    if (chord.kind === 'ignore' || chord.kind === 'steer-head') {
      e.preventDefault()
      if (chord.kind === 'steer-head' && headCard && session.connected) session.handleQueuedSendNow(headCard.messageId)
      return
    }

    const enter = decideEnter({
      key: e.key,
      shiftKey: e.shiftKey,
      metaKey: e.metaKey,
      ctrlKey: e.ctrlKey,
      altKey: e.altKey,
      softwareKeyboard
    })
    if (enter === 'send') {
      e.preventDefault()
      // A held Return would send every line the first send's reply leaves behind.
      if (e.repeat || !canSend || attachments.busy) return
      performSend(chord.kind === 'send' ? chord.action : intent.primary)
    }
  }

  const btnSize = coarse ? 'touch' : 'xs'
  const placeholder = !session.connected
    ? 'Remote host disconnected — your draft is kept locally'
    : streaming
      ? sessionId
        ? intent.primary === 'steer' ? 'Steer the running agent…' : 'Queue a follow-up for after the current turn…'
        : 'Starting chat…'
      : DEFAULT_PLACEHOLDER
  const activeOption =
    pickerKind && pickerCount > 0 ? optionId(listId, safeActive) : undefined

  return (
    <div
      ref={rootRef}
      style={reserveRight > 0 ? { paddingRight: reserveRight } : undefined}
      className={cn(
        'bg-editor-surface px-3 sm:px-5 pt-2 shrink-0 relative',
        composerBottomPadClass(keyboardOverlap)
      )}
    >
      {libraryOpen && <ComposerLibraryModal
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        draft={input}
        commands={slashCommands}
        selectedSkills={attachedSkills}
        onToggleSkill={(skill) => setAttachedSkills((prev) => prev.some((s) => s.path === skill.path) ? prev.filter((s) => s.path !== skill.path) : [...prev, skill])}
        onInsert={(text) => {
          const next = insertSavedPrompt(input, currentCaret(), text)
          applyEdit(next.text, next.caret)
          setLibraryOpen(false)
        }}
        returnFocusRef={composerRef}
      />}
      <div className="orca-chat-reading-column relative">
      {dock}
      {/* Show the suggestion once. Inserting it never sends it. */}
      {promptSuggestion && !streaming && !input && (
        <div className="orca-chat-stream mx-auto mb-2 flex items-center gap-1.5">
          <button
            type="button"
            title="Insert suggestion (Tab)"
            onClick={() => {
              applyEdit(promptSuggestion.text, promptSuggestion.text.length)
              composerRef.current?.focus()
            }}
            className="inline-flex items-center gap-2 px-1.5 py-1 min-h-7 pointer-coarse:min-h-11 rounded-md text-xs text-muted-foreground hover-surface cursor-pointer max-w-full text-left"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0 text-ai-action" />
            <span className="truncate">{promptSuggestion.text}</span>
            <span className="shrink-0 text-ai-action">Insert</span>
          </button>
        </div>
      )}

      {slashOpen && !mentionOpen && (
        <SlashPickerPopover
          menuRef={slashMenuRef}
          listId={listId}
          activeIndex={safeActive}
          onHover={setActiveIndex}
          items={slashItems}
          onPick={pickSlash}
        />
      )}

      {mentionOpen && (
        <MentionPickerPopover
          menuRef={mentionMenuRef}
          listId={listId}
          activeIndex={safeActive}
          onHover={setActiveIndex}
          files={mentionFiles}
          query={mentionQuery}
          onPick={pickMention}
        />
      )}

      {/* Prompt Refiner Popover */}
      <div className="orca-chat-stream mx-auto relative">
        <PromptRefinerPopover
          open={refinerOpen}
          onClose={() => setRefinerOpen(false)}
          cwd={tab.cwd}
          initialPrompt={input}
          defaultTargetAgent={agentId}
          placement="above"
          insertLabel="Insert in Chat"
          onInsert={(refined) => {
            applyEdit(refined, refined.length)
            composerRef.current?.focus()
          }}
        />
      </div>

      <div className="orca-chat-stream mx-auto space-y-1.5">
        <ReplyStrip target={reply} agentLabel={agentLabel} onCancel={() => {
          clearReplyTarget({ sessionId, tabId: tab.id })
          composerRef.current?.focus()
        }} />

        <DictationStrip state={dictation} />

        {attachments.notices.length > 0 && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/28 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              {attachments.notices.map((n) => (
                <p key={n} className="break-words">
                  {n}
                </p>
              ))}
            </div>
            <button
              type="button"
              aria-label="Dismiss attachment message"
              onClick={attachments.dismissNotices}
              className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:w-11"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {(attachedSkills.length > 0 || attachedImages.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {attachedSkills.map((sk) => (
              <span
                key={sk.path}
                className="inline-flex items-center gap-1 pl-2 pr-0.5 py-0.5 rounded-full bg-ai-action/15 text-ai-action text-[11px] font-medium"
              >
                ${sk.name}
                <button
                  type="button"
                  aria-label={`Remove skill ${sk.name}`}
                  onClick={() =>
                    setAttachedSkills((prev) => prev.filter((x) => x.path !== sk.path))
                  }
                  className="cursor-pointer p-1 pointer-coarse:p-2.5 pointer-coarse:min-h-11 pointer-coarse:min-w-11 inline-flex items-center justify-center"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
            {attachedImages.map((img) => {
              const preview = attachments.previewUrl(img.path)
              return (
              <span
                key={img.path}
                className="inline-flex max-w-[16rem] items-center gap-1.5 rounded-full border border-border bg-card py-0.5 pl-0.5 pr-0.5 text-[11px] font-mono text-foreground"
              >
                {preview ? (
                  <img
                    src={preview}
                    alt=""
                    className="h-7 w-7 shrink-0 rounded-full object-cover pointer-coarse:h-9 pointer-coarse:w-9"
                  />
                ) : (
                  <ImagePlus aria-hidden className="ml-1.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="truncate">{img.name}</span>
                <button
                  type="button"
                  aria-label={`Remove attachment ${img.name}`}
                  onClick={() => attachments.remove(img.path)}
                  className="cursor-pointer p-1 pointer-coarse:p-2.5 pointer-coarse:min-h-11 pointer-coarse:min-w-11 inline-flex items-center justify-center text-muted-foreground hover:text-foreground"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
              )
            })}
            {attachedImages.length > 0 && (
              <span
                className={cn(
                  'ml-auto text-[11px] tabular-nums text-muted-foreground',
                  attachedImages.length >= MESSAGE_IMAGE_MAX_COUNT && 'text-destructive'
                )}
                title="Images in this message"
              >
                {attachedImages.length}/{MESSAGE_IMAGE_MAX_COUNT}
                {attachments.totalBytes > 0 && ` · ${formatBytes(attachments.totalBytes)}`}
              </span>
            )}
          </div>
        )}

        {/* Input Box + Actions (supports clipboard image paste & drag-and-drop) */}
        <div
          onDragOver={(e) => {
            if (e.dataTransfer?.types?.includes('Files')) {
              e.preventDefault()
              setDragOverComposer(true)
            }
          }}
          onDragLeave={() => setDragOverComposer(false)}
          onDrop={(e) => {
            setDragOverComposer(false)
            if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
              e.preventDefault()
              void attachments.addFiles(e.dataTransfer.files, 'drop')
            }
          }}
          className={cn(
            'rounded-2xl border bg-card shadow-[0_2px_12px_rgba(0,0,0,0.16)] focus-within:ring-2 focus-within:ring-ai-action/20 focus-within:border-border-strong transition-[border-color,box-shadow] motion-reduce:transition-none flex flex-col',
            dragOverComposer ? 'border-ai-action ring-2 ring-ai-action/40' : 'border-border/80'
          )}
        >
          <textarea
            ref={composerRef}
            value={input}
            role="combobox"
            aria-label="Message"
            aria-autocomplete="list"
            aria-haspopup="listbox"
            aria-expanded={pickerKind !== null}
            aria-controls={pickerKind ? listId : undefined}
            aria-activedescendant={activeOption}
            onChange={(e) => {
              recallRef.current = { index: -1, text: '' }
              setInput(e.target.value)
              syncPickers(e.target.value, e.target.selectionStart)
            }}
            onSelect={(e) => syncPickers(e.currentTarget.value, e.currentTarget.selectionStart)}
            onPaste={(e) => {
              const files: File[] = []
              for (const item of Array.from(e.clipboardData?.items ?? [])) {
                if (item.kind === 'file' && item.type.startsWith('image/')) {
                  const f = item.getAsFile()
                  if (f) files.push(f)
                }
              }
              if (files.length === 0) return
              // Spreadsheets and some editors put a PNG preview next to the text they copied:
              // the text is what was meant, so let it paste normally and attach nothing.
              if ((e.clipboardData?.getData('text/plain') ?? '').trim()) return
              e.preventDefault()
              void attachments.addFiles(files, 'paste')
            }}
            onKeyDown={handleKeyDown}
            onCompositionStart={() => {
              composingRef.current = true
            }}
            onCompositionEnd={() => {
              composingRef.current = false
              if (pendingDictationRef.current.length > 0) flushDictation()
            }}
            onBlur={() => {
              // iOS can drop a composition on blur without compositionend: dictated text must not wait.
              if (!composingRef.current) return
              composingRef.current = false
              if (pendingDictationRef.current.length > 0) flushDictation()
            }}
            enterKeyHint={enterKeyHintFor(softwareKeyboard)}
            rows={1}
            placeholder={placeholder}
            className="w-full bg-transparent px-4 pt-3 pb-1.5 pointer-coarse:min-h-11 text-sm leading-5 text-foreground placeholder:text-muted-foreground focus:outline-none resize-none orca-scroll"
          />
          <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 pb-2 pt-1">
            <div className="flex flex-wrap items-center gap-1 min-w-0">
              <Button variant="ghost" size={btnSize} aria-label="Slash commands (/)" aria-expanded={slashOpen} title="Commands (/)"
                icon={<Slash className="w-3.5 h-3.5" />} onClick={() => toggleFromButton('/')} className={cn(slashOpen && 'bg-surface')}>
                <span className="hidden md:inline">Commands</span>
              </Button>
              <IconButton
                label="Mention workspace file (@)"
                size={btnSize}
                active={mentionOpen}
                onClick={() => toggleFromButton('@')}
              >
                <AtSign className="w-3.5 h-3.5" />
              </IconButton>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.heic,.heif,.tif,.tiff"
                multiple
                className="hidden"
                tabIndex={-1}
                aria-hidden
                onChange={(e) => void attachments.addFiles(e.target.files, 'picker')}
              />
              <IconButton
                label="Attach image (or paste)"
                size={btnSize}
                disabled={attachments.busy || attachedImages.length >= MESSAGE_IMAGE_MAX_COUNT}
                onClick={() => fileInputRef.current?.click()}
              >
                {attachments.busy ? (
                  <Loader2 aria-hidden className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" />
                ) : (
                  <ImagePlus className="w-3.5 h-3.5" />
                )}
              </IconButton>
              <Button variant="ghost" size={btnSize} aria-label="Skills and saved prompts" title="Skills and saved prompts"
                icon={<Bookmark className="w-3.5 h-3.5" />} onClick={() => { closePickers(); setRefinerOpen(false); setLibraryOpen(true) }}>
                <span className="hidden md:inline">Skills</span>
              </Button>
              {dictation.available && <DictationButton state={dictation} size={btnSize} />}
              <IconButton
                label="Refine prompt"
                size={btnSize}
                active={refinerOpen}
                onClick={() => {
                  closePickers()
                  setRefinerOpen((o) => !o)
                }}
              >
                <Wand2 className="w-3.5 h-3.5 text-ai-action" />
              </IconButton>
              {input.length >= 600 && (
                <span
                  className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-surface border border-border/70 text-[10px] font-mono text-muted-foreground tabular-nums"
                  title="Draft size"
                >
                  {input.split('\n').length}L · {input.length}c
                </span>
              )}
            </div>

            <SendControl
              intent={intent}
              canSend={canSend && !attachments.busy && session.connected}
              connected={session.connected}
              streaming={streaming}
              stopping={stopping}
              coarse={coarse}
              chordPreview={chordPreview}
              softwareKeyboard={softwareKeyboard}
              disabledHint={
                !session.connected ? 'Remote host disconnected — draft preserved'
                  : attachments.busy
                    ? 'Waiting for attachments to finish uploading'
                    : 'Type a message or attach an image to send'
              }
              onSend={performSend}
              onStop={() => void handleCancel()}
              onFollowUpChange={setFollowUp}
            />
          </div>
        </div>
      </div>
      </div>
    </div>
  )
}
