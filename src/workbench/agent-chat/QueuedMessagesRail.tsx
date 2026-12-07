import React, { useState } from 'react'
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
import { Badge, Button, IconButton } from '@/components/ui'

export interface QueuedMessagesRailProps {
  messages: AgentSessionQueuedMessage[]
  queuePause?: AgentSessionQueuePause | null
  busy?: boolean
  onSendNow: (messageId: string) => void
  onDelete: (messageId: string) => void
  onMove: (messageId: string, direction: 'up' | 'down') => void
  onEditSave: (msg: AgentSessionQueuedMessage, nextText: string) => Promise<void>
  onResumeQueue: () => void
}

export function QueuedMessagesRail({
  messages,
  queuePause,
  busy,
  onSendNow,
  onDelete,
  onMove,
  onEditSave,
  onResumeQueue
}: QueuedMessagesRailProps) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [saving, setSaving] = useState(false)

  if (messages.length === 0 && !queuePause) return null

  return (
    <div className="px-3 sm:px-4 pt-2 pb-1 bg-sidebar/60 border-t border-border space-y-1.5 shrink-0">
      {queuePause && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-[9px] border border-warning/35 bg-warning/10 text-xs">
          <div className="flex items-center gap-1.5 text-warning min-w-0">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              Queue paused{queuePause.reason ? ` (${queuePause.reason})` : ''}
            </span>
          </div>
          <Button
            size="xs"
            variant="secondary"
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
            const hasRejection = Boolean(msg.returnedRejection || msg.returnedReason)
            return (
              <div
                key={msg.messageId}
                className="rounded-[10px] border border-border bg-card px-3 py-2 text-xs space-y-1.5"
              >
                {isEditing ? (
                  <div className="space-y-2">
                    <textarea
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      rows={2}
                      className="w-full px-2.5 py-1.5 rounded-[8px] bg-surface border border-border text-xs text-foreground resize-none focus:outline-none focus:ring-2 focus:ring-ring/40"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <Button
                        size="xs"
                        variant="ghost"
                        icon={<X className="w-3 h-3" />}
                        onClick={() => setEditingId(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="xs"
                        variant="primary"
                        loading={saving}
                        icon={<Check className="w-3 h-3" />}
                        onClick={async () => {
                          if (!editDraft.trim()) return
                          setSaving(true)
                          try {
                            await onEditSave(msg, editDraft.trim())
                            setEditingId(null)
                          } finally {
                            setSaving(false)
                          }
                        }}
                      >
                        Save
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-foreground whitespace-pre-wrap break-words line-clamp-3">
                        {msg.text}
                      </div>
                      {hasRejection && (
                        <Badge variant="danger">
                          {msg.returnedRejection || msg.returnedReason}
                        </Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <IconButton
                        label="Send now"
                        size="xs"
                        disabled={busy}
                        onClick={() => onSendNow(msg.messageId)}
                      >
                        <Send className="w-3 h-3 text-ai-action" />
                      </IconButton>
                      {(msg.fingerprint || msg.bodyFingerprint) && (
                        <IconButton
                          label="Edit queued message"
                          size="xs"
                          disabled={busy}
                          onClick={() => {
                            setEditingId(msg.messageId)
                            setEditDraft(msg.text)
                          }}
                        >
                          <Pencil className="w-3 h-3" />
                        </IconButton>
                      )}
                      {idx > 0 && (
                        <IconButton
                          label="Move up"
                          size="xs"
                          disabled={busy}
                          onClick={() => onMove(msg.messageId, 'up')}
                        >
                          <ArrowUp className="w-3 h-3" />
                        </IconButton>
                      )}
                      {idx < messages.length - 1 && (
                        <IconButton
                          label="Move down"
                          size="xs"
                          disabled={busy}
                          onClick={() => onMove(msg.messageId, 'down')}
                        >
                          <ArrowDown className="w-3 h-3" />
                        </IconButton>
                      )}
                      <IconButton
                        label="Delete queued message"
                        size="xs"
                        disabled={busy}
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
  )
}
