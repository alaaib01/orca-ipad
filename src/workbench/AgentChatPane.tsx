import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { SessionInspector } from './agent-chat/SessionInspector'
import { useSessionBookmarks } from './agent-chat/session/bookmarks'
import { outlineLayout, useWideTier } from './agent-chat/transcript/OutlineRail'
import { type PaneTab } from '@/state'
import { Button, ErrorBanner, Modal } from '@/components/ui'
import { RecoveryCards } from './agent-chat/RecoveryCards'
import {
  AccountUsageModal,
  BackgroundTasksDock,
  ChangedFilesDock,
  ChatComposer,
  ChatHeader,
  ChatTranscript,
  ChatVaultModal,
  ContextUsageModal,
  McpServersModal,
  QueuedMessagesRail,
  RewindConfirmModal,
  ThreadGoalModal,
  TodoPlanChecklistDock,
  useAgentChatSession
} from './agent-chat'

export interface AgentChatPaneProps {
  paneId: string
  tab: PaneTab
}

export function AgentChatPane({ paneId, tab }: AgentChatPaneProps) {
  const session = useAgentChatSession({ paneId, tab })
  const {
    sessionId,
    error,
    setError,
    projection,
    backgroundTasks,
    queuedMessages,
    queuePause,
    busyAction,
    threadGoal,
    worktreeTarget,
    activeContextUsage,
    canCompact,
    rewindTarget,
    setRewindTarget,
    contextModalOpen,
    setContextModalOpen,
    mcpModalOpen,
    setMcpModalOpen,
    usageModalOpen,
    setUsageModalOpen,
    goalModalOpen,
    setGoalModalOpen,
    vaultModalOpen,
    setVaultModalOpen,
    renameModalOpen,
    setRenameModalOpen,
    renameDraft,
    setRenameDraft,
    handleOpenChangedFile,
    handleStopBackgroundTask,
    handleStopAllBackgroundTasks,
    handleQueuedSendNow,
    handleQueuedDelete,
    handleQueuedMove,
    handleQueuedEditSave,
    handleQueuedEditStart,
    handleQueuedEditEnd,
    handleResumeQueue,
    handleCompactFromModal,
    handleSaveThreadGoal,
    handleConfirmRewind,
    handleOpenOwnedSession,
    handleImportCliSession,
    handleRenameChat
  } = session
  const paneRef = useRef<HTMLDivElement>(null)
  const wideTier = useWideTier(paneRef)
  const hasPrompts = projection.items.some((item) => item.kind === 'message' && item.role === 'user' && !item.failed && Boolean(item.text.trim() || item.images?.length))
  const reserveRight = outlineLayout({ count: hasPrompts ? 1 : 0, wide: wideTier }).reservePx
  const bookmarks = useSessionBookmarks(sessionId)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [revealRequest, setRevealRequest] = useState<{ itemId: string; sessionId: string | null; nonce: number } | null>(null)
  useEffect(() => {
    setInspectorOpen(false)
    setRevealRequest(null)
  }, [sessionId])
  const jumpToItem = (itemId: string) => {
    setInspectorOpen(false)
    session.setSearchOpen(false)
    session.setSearchQuery('')
    setRevealRequest((prev) => ({ itemId, sessionId, nonce: (prev?.nonce ?? 0) + 1 }))
  }

  return (
    <div ref={paneRef} className="flex flex-col h-full w-full min-h-0 bg-editor-surface overflow-hidden relative">
      <ChatHeader session={session} tab={tab} onOpenInspector={() => setInspectorOpen(true)} />

      {error && (
        <div className="px-3 pt-2 shrink-0">
          <ErrorBanner message={error} onDismiss={() => setError(null)} />
        </div>
      )}

      <ChatTranscript session={session} tab={tab} wideTier={wideTier} bookmarkIds={bookmarks.idSet} onToggleBookmark={bookmarks.toggle} revealRequest={revealRequest} />

      {/* Live Plan / Todo Checklist Dock */}
      <TodoPlanChecklistDock todos={projection.todos} />

      {/* Changed Files Summary Dock */}
      <ChangedFilesDock files={projection.changedFiles} onOpenFile={handleOpenChangedFile} />

      {/* Background Tasks Dock */}
      <BackgroundTasksDock
        tasks={backgroundTasks}
        onStopTask={handleStopBackgroundTask}
        onStopAll={handleStopAllBackgroundTasks}
      />

      {/* Queued Messages Rail */}
      <QueuedMessagesRail
        messages={queuedMessages}
        queuePause={queuePause}
        busy={busyAction}
        onSendNow={handleQueuedSendNow}
        onDelete={handleQueuedDelete}
        onMove={handleQueuedMove}
        onEditSave={handleQueuedEditSave}
        onEditStart={handleQueuedEditStart}
        onEditEnd={handleQueuedEditEnd}
        onResumeQueue={handleResumeQueue}
      />

      <RecoveryCards recovery={session.recovery} />

      <ChatComposer session={session} tab={tab} reserveRight={reserveRight} />

      {/* Modals */}
      <SessionInspector
        open={inspectorOpen}
        onClose={() => setInspectorOpen(false)}
        session={session}
        bookmarkIds={bookmarks.ids}
        onToggleBookmark={bookmarks.toggle}
        onJump={jumpToItem}
      />
      <ContextUsageModal
        key={sessionId ?? tab.id}
        open={contextModalOpen}
        onClose={() => setContextModalOpen(false)}
        usage={activeContextUsage}
        canCompact={canCompact}
        onCompact={handleCompactFromModal}
        onRefresh={session.connected ? session.handleRefreshContext : undefined}
        compactBlocked={!session.connected || session.streaming || session.reconnecting || busyAction || projection.pendingApprovals.length > 0 || projection.pendingQuestions.length > 0}
        supportsInstructions={session.sessionOpts?.compactInstructions !== false}
      />

      <McpServersModal
        open={mcpModalOpen}
        onClose={() => setMcpModalOpen(false)}
        sessionId={sessionId}
      />

      <AccountUsageModal
        open={usageModalOpen}
        onClose={() => setUsageModalOpen(false)}
        sessionId={sessionId}
        providerId={session.agentId}
      />

      <ThreadGoalModal
        open={goalModalOpen}
        onClose={() => setGoalModalOpen(false)}
        goal={threadGoal}
        onSave={handleSaveThreadGoal}
      />

      <RewindConfirmModal
        open={Boolean(rewindTarget)}
        onClose={() => setRewindTarget(null)}
        canRestoreFiles={Boolean(rewindTarget?.canRestoreFiles)}
        reason={rewindTarget?.reason}
        busy={busyAction}
        onConfirm={(restoreFiles) => void handleConfirmRewind(restoreFiles)}
      />

      <ChatVaultModal
        open={vaultModalOpen}
        onClose={() => setVaultModalOpen(false)}
        cwd={tab.cwd}
        worktreeSelector={worktreeTarget}
        onOpenOwnedSession={handleOpenOwnedSession}
        onImportCliSession={handleImportCliSession}
      />

      <Modal
        open={renameModalOpen}
        onClose={() => setRenameModalOpen(false)}
        title="Rename Chat"
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setRenameModalOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon={<Check className="w-3.5 h-3.5" />}
              onClick={async () => {
                const next = renameDraft.trim()
                setRenameModalOpen(false)
                if (!next) return
                await handleRenameChat(next)
              }}
            >
              Save
            </Button>
          </>
        }
      >
        <input
          type="text"
          value={renameDraft}
          onChange={(e) => setRenameDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && renameDraft.trim()) {
              const next = renameDraft.trim()
              setRenameModalOpen(false)
              void handleRenameChat(next)
            }
          }}
          placeholder="Conversation title"
          className="w-full h-10 px-3 rounded-[9px] bg-card border border-border text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
          autoFocus
        />
      </Modal>
    </div>
  )
}
