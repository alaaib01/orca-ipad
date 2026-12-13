import React, { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  Clock,
  Pencil,
  Play,
  Send,
  Trash2,
  X
} from 'lucide-react'
import type { AgentSessionQueuedMessage, AgentSessionQueuePause } from '@/rpc'
import { Badge, Button, IconButton, cn } from '@/components/ui'

export interface QueuedMessagesRailProps {
  messages: AgentSessionQueuedMessage[]
  queuePause?: AgentSessionQueuePause | null
  busy?: boolean
  onSendNow: (messageId: string) => void
  onDelete: (messageId: string) => void
  onMove: (messageId: string, direction: 'up' | 'down') => void
  /** Rejects on failure; the rail shows the error inline and keeps edit mode open. */
  onEditSave: (msg: AgentSessionQueuedMessage, nextText: string) => Promise<void>
  /** Acquire the host edit hold when editing starts (rejects if the card can't be edited). */
  onEditStart?: (msg: AgentSessionQueuedMessage) => Promise<void>
  /** Release the edit hold on cancel, save and unmount. */
  onEditEnd?: (messageId: string) => void
  onResumeQueue: () => void
}

/** 44 pt touch targets on coarse pointers (iPad); the compact desktop sizes stay otherwise. */
const TOUCH_ICON = 'pointer-coarse:h-11 pointer-coarse:w-11'
const TOUCH_BUTTON = 'pointer-coarse:h-11 pointer-coarse:min-w-[44px]'

const PAUSE_REASON_LABELS: Record<string, string> = {
  stopped: 'you stopped the turn',
  failed: 'the last message failed',
  'turn-failed': 'the last turn failed',
  'turn-stopped': 'you stopped the turn',
  'usage-limit': 'usage limit reached',
  'provider-switch': 'the provider is switching'
}

/** A readable pause reason: known codes get words, anything else is shown as the host wrote it. */
export function describePauseReason(pause: AgentSessionQueuePause): string {
  if (typeof pause.message === 'string' && pause.message.trim()) return pause.message.trim()
  const reason = typeof pause.reason === 'string' ? pause.reason : ''
  if (!reason) return ''
  return PAUSE_REASON_LABELS[reason] ?? reason.replace(/[-_]+/g, ' ')
}

/** Edit only waiting, non-steering cards that carry a body. */
export function canEditQueuedMessage(msg: AgentSessionQueuedMessage): boolean {
  return (msg.state === undefined || msg.state === 'waiting') && !msg.steers && Boolean(msg.body)
}

/** True when a card's text is long enough that the 3-line clamp may hide part of it. */
export function isClampable(text: string): boolean {
  return text.length > 160 || text.split('\n').length > 3
}

export function QueuedMessagesRail({
  messages,
  queuePause,
  busy,
  onSendNow,
  onDelete,
  onMove,
  onEditSave,
  onEditStart,
  onEditEnd,
  onResumeQueue
}: QueuedMessagesRailProps) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [savingId, setSavingId] = useState<string | null>(null)
  const [startingId, setStartingId] = useState<string | null>(null)
  const [editError, setEditError] = useState<{ id: string; message: string } | null>(null)
  const editingRef = useRef<string | null>(null)
  editingRef.current = editingId
  const onEditEndRef = useRef(onEditEnd)
  onEditEndRef.current = onEditEnd

  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set())
  const mountedRef = useRef(true)

  // Release a held edit when the rail unmounts.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (editingRef.current) onEditEndRef.current?.(editingRef.current)
    }
  }, [])

  // The card being edited vanished (sent, deleted, replaced): leave edit mode.
  useEffect(() => {
    if (editingId && !messages.some((m) => m.messageId === editingId)) {
      onEditEnd?.(editingId)
      setEditingId(null)
      setEditError(null)
    }
  }, [messages, editingId, onEditEnd])

  if (messages.length === 0 && !queuePause) return null

  const startEdit = async (msg: AgentSessionQueuedMessage) => {
    setEditError(null)
    setStartingId(msg.messageId)
    try {
      await onEditStart?.(msg)
      if (!mountedRef.current) {
        // Unmounted while acquiring the hold: nothing will release it later, so do it now.
        onEditEndRef.current?.(msg.messageId)
        return
      }
      setEditingId(msg.messageId)
      setEditDraft(msg.text)
    } catch (err) {
      if (!mountedRef.current) return
      setEditError({
        id: msg.messageId,
        message: err instanceof Error ? err.message : 'Could not start editing'
      })
    } finally {
      if (mountedRef.current) setStartingId(null)
    }
  }

  const cancelEdit = (messageId: string) => {
    onEditEnd?.(messageId)
    setEditingId(null)
    setEditError(null)
  }

  const saveEdit = async (msg: AgentSessionQueuedMessage) => {
    const next = editDraft.trim()
    if (!next) return
    setEditError(null)
    setSavingId(msg.messageId)
    try {
      await onEditSave(msg, next)
      onEditEnd?.(msg.messageId)
      setEditingId(null)
    } catch (err) {
      // Keep edit mode (and the hold) open so the text isn't lost.
      setEditError({
        id: msg.messageId,
        message: err instanceof Error ? err.message : 'Could not save the message'
      })
    } finally {
      setSavingId(null)
    }
  }

  const pauseReason = queuePause ? describePauseReason(queuePause) : ''

  return (
    <div
      role="region"
      aria-label="Queued messages"
      // Bounded so a long queue (or the keyboard) never pushes the transcript out of the pane.
      className="px-3 sm:px-5 pt-2 pb-1 bg-sidebar/60 border-t border-border/70 shrink-0 max-h-[34dvh] overflow-y-auto orca-scroll"
    >
      <div className="orca-chat-reading-column space-y-1.5">
      {queuePause && (
        <div className="animate-orca-in flex items-center justify-between gap-2 px-3 py-1.5 rounded-[9px] border border-warning/35 bg-warning/10 text-xs">
          <div className="flex items-center gap-1.5 text-warning-text min-w-0" role="status">
            <AlertCircle aria-hidden className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              Queue paused{pauseReason ? ` — ${pauseReason}` : ''}
            </span>
          </div>
          <Button
            size="xs"
            variant="secondary"
            className={TOUCH_BUTTON}
            icon={<Play className="w-3 h-3" />}
            disabled={busy}
            onClick={onResumeQueue}
          >
            Resume
          </Button>
        </div>
      )}

      {messages.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground px-1">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              Queued Messages ({messages.length})
            </span>
          </div>
          {messages.map((msg, idx) => {
            const isEditing = editingId === msg.messageId
            const isSaving = savingId === msg.messageId
            const anySaving = savingId !== null
            const rejection = msg.returnedRejection || msg.returnedReason
            const errorHere = editError?.id === msg.messageId ? editError.message : null
            return (
              <div
                key={msg.messageId}
                className="animate-orca-in rounded-[10px] border border-border bg-card px-3 py-2 text-xs space-y-1.5"
              >
                {isEditing ? (
                  <div className="space-y-2">
                    <textarea
                      // Focus on open so the iPad keyboard comes up without a second tap.
                      autoFocus
                      onFocus={(e) => {
                        const end = e.currentTarget.value.length
                        e.currentTarget.setSelectionRange(end, end)
                      }}
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      aria-label="Edit queued message"
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing) return
                        if (e.key === 'Escape' && !isSaving) {
                          e.preventDefault()
                          e.stopPropagation()
                          cancelEdit(msg.messageId)
                        } else if (
                          e.key === 'Enter' &&
                          (e.metaKey || e.ctrlKey) &&
                          !isSaving &&
                          editDraft.trim()
                        ) {
                          // Cmd/Ctrl+Enter saves, as in the composer.
                          e.preventDefault()
                          e.stopPropagation()
                          void saveEdit(msg)
                        }
                      }}
                      rows={2}
                      disabled={isSaving}
                      className="w-full px-2.5 py-1.5 rounded-[8px] bg-surface border border-border text-xs text-foreground resize-none focus:outline-none focus:ring-2 focus:ring-ring/40"
                    />
                    {errorHere && (
                      <div role="alert" className="text-[11px] text-destructive">
                        {errorHere}
                      </div>
                    )}
                    <div className="flex items-center justify-end gap-1.5">
                      <Button
                        size="xs"
                        variant="ghost"
                        className={TOUCH_BUTTON}
                        icon={<X className="w-3 h-3" />}
                        disabled={isSaving}
                        onClick={() => cancelEdit(msg.messageId)}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="xs"
                        variant="primary"
                        className={TOUCH_BUTTON}
                        loading={isSaving}
                        disabled={!editDraft.trim()}
                        icon={<Check className="w-3 h-3" />}
                        onClick={() => void saveEdit(msg)}
                      >
                        Save
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div
                        className={cn(
                          'text-foreground whitespace-pre-wrap break-words',
                          !expandedIds.has(msg.messageId) && 'line-clamp-3'
                        )}
                      >
                        {msg.text}
                      </div>
                      {isClampable(msg.text) && (
                        <button
                          type="button"
                          aria-expanded={expandedIds.has(msg.messageId)}
                          onClick={() =>
                            setExpandedIds((prev) => {
                              const next = new Set(prev)
                              if (!next.delete(msg.messageId)) next.add(msg.messageId)
                              return next
                            })
                          }
                          className="text-[11px] text-ai-action cursor-pointer pointer-coarse:min-h-11"
                        >
                          {expandedIds.has(msg.messageId) ? 'Show less' : 'Show more'}
                        </button>
                      )}
                      {rejection && <Badge variant="danger">{rejection}</Badge>}
                      {errorHere && (
                        <div role="alert" className="text-[11px] text-destructive">
                          {errorHere}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-nowrap justify-end items-center gap-0.5 shrink-0">
                      <IconButton
                        label="Send now"
                        size="xs"
                        className={TOUCH_ICON}
                        disabled={busy || anySaving}
                        onClick={() => onSendNow(msg.messageId)}
                      >
                        <Send className="w-3 h-3 text-ai-action" />
                      </IconButton>
                      {canEditQueuedMessage(msg) && (
                        <IconButton
                          label="Edit queued message"
                          size="xs"
                          className={TOUCH_ICON}
                          disabled={busy || anySaving || startingId !== null || editingId !== null}
                          onClick={() => void startEdit(msg)}
                        >
                          <Pencil className="w-3 h-3" />
                        </IconButton>
                      )}
                      {idx > 0 && (
                        <IconButton
                          label="Move up"
                          size="xs"
                          className={TOUCH_ICON}
                          disabled={busy || anySaving}
                          onClick={() => onMove(msg.messageId, 'up')}
                        >
                          <ArrowUp className="w-3 h-3" />
                        </IconButton>
                      )}
                      {idx < messages.length - 1 && (
                        <IconButton
                          label="Move down"
                          size="xs"
                          className={TOUCH_ICON}
                          disabled={busy || anySaving}
                          onClick={() => onMove(msg.messageId, 'down')}
                        >
                          <ArrowDown className="w-3 h-3" />
                        </IconButton>
                      )}
                      <IconButton
                        label="Delete queued message"
                        size="xs"
                        className={TOUCH_ICON}
                        disabled={busy || anySaving}
                        onClick={() => onDelete(msg.messageId)}
                      >
                        <Trash2 className="w-3 h-3 text-destructive" />
                      </IconButton>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      </div>
    </div>
  )
}
