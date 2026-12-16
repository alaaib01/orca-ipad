import { useEffect, useMemo, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { SessionInspector } from './agent-chat/SessionInspector'
import { SubagentSheet } from './agent-chat/SubagentSheet'
import { WorkerDock, WorkerSheet, useWorkerDock, type WorkerDockRow } from './agent-chat/WorkerDock'
import { stableStringMap, subagentIdByCall } from './agent-chat/session/subagents'
import { useSessionBookmarks } from './agent-chat/session/bookmarks'
import { outlineLayout, useWideTier } from './agent-chat/transcript/OutlineRail'
import { useWorkbenchStore, type PaneTab } from '@/state'
import { orcaRpc } from '@/rpc'
import { Button, ErrorBanner, Modal } from '@/components/ui'
import { RecoveryCards } from './agent-chat/RecoveryCards'
import {
  BackgroundTasksDock,
  ChangedFileDiffModal,
  ChangedFilesDock,
  ChatComposer,
  ChatHeader,
  ChatTranscript,
  ChatVaultModal,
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
  const [diffPath, setDiffPath] = useState<string | null>(null)
  const paneRef = useRef<HTMLDivElement>(null)
  const chatRef = useRef<HTMLDivElement>(null)
  const dockedInspector = useWideTier(paneRef, 1120)
  const wideTier = useWideTier(chatRef)
  const promptCount = projection.items.filter((item) => item.kind === 'message' && item.role === 'user' && !item.failed && Boolean(item.text.trim() || item.images?.length)).length
  const reserveRight = outlineLayout({ count: promptCount, wide: wideTier }).reservePx
  const bookmarks = useSessionBookmarks(sessionId)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [revealRequest, setRevealRequest] = useState<{ itemId: string; sessionId: string | null; nonce: number } | null>(null)
  // The subagent whose transcript is open over the chat (null: the chat itself).
  const [openSubagentId, setOpenSubagentId] = useState<string | null>(null)
  // Workers delegated through Orca orchestration, listed beside the chat's own subagents.
  const workerRows = useWorkerDock(sessionId)
  const [openWorkerId, setOpenWorkerId] = useState<string | null>(null)
  const openWorker: WorkerDockRow | null = workerRows.find((r) => r.id === openWorkerId) ?? null
  const openWorkbenchTab = useWorkbenchStore((s) => s.openTab)
  // A worker runs in its own terminal session: open that session as a tab beside this chat. A worker
  // with no live terminal (finished, never started) falls back to its output sheet.
  const onOpenWorker = async (row: WorkerDockRow) => {
    try {
      const shown = await orcaRpc.call<{
        terminal?: { handle?: string; worktreeId?: string } | null
        observation?: { terminalHandle?: string | null } | null
      }>('orchestration.workerShow', { dispatch: row.dispatchId })
      const handle = shown?.terminal?.handle || shown?.observation?.terminalHandle
      if (handle) {
        openWorkbenchTab(
          {
            kind: 'terminal',
            title: row.title || row.name || 'Worker',
            worktreeId: shown?.terminal?.worktreeId || tab.worktreeId,
            cwd: tab.cwd,
            terminalId: handle,
            agentId: row.agent || undefined
          },
          paneId
        )
        return
      }
    } catch {
      // fall through to the output sheet
    }
    setOpenWorkerId(row.id)
  }
  const subagentByCallRef =useRef<ReadonlyMap<string, string>>(new Map())
  const subagentByCall = useMemo(() => {
    void session.journalVersion
    const next = stableStringMap(subagentByCallRef.current, subagentIdByCall(session.readJournal() as Iterable<Record<string, unknown>>))
    subagentByCallRef.current = next
    return next
  }, [session.journalVersion, session.readJournal])
  useEffect(() => {
    setInspectorOpen(false)
    setRevealRequest(null)
    setOpenSubagentId(null)
    setOpenWorkerId(null)
  }, [sessionId])
  const jumpToItem = (itemId: string) => {
    if (!dockedInspector) setInspectorOpen(false)
    session.setSearchOpen(false)
    session.setSearchQuery('')
    setRevealRequest((prev) => ({ itemId, sessionId, nonce: (prev?.nonce ?? 0) + 1 }))
  }

  return (
    <div ref={paneRef} className="flex flex-col h-full w-full min-h-0 bg-editor-surface overflow-hidden relative">
      <ChatHeader session={session} tab={tab} inspectorOpen={inspectorOpen} onOpenInspector={() => setInspectorOpen((value) => !value)} />
      <div className="flex flex-1 min-h-0 min-w-0">
      <div ref={chatRef} className="relative flex flex-1 min-h-0 min-w-0 flex-col">
      {error && (
        <div className="px-3 pt-2 shrink-0">
          <ErrorBanner message={error} onDismiss={() => setError(null)} />
        </div>
      )}

      <ChatTranscript session={session} tab={tab} wideTier={wideTier} bookmarkIds={bookmarks.idSet} onToggleBookmark={bookmarks.toggle} revealRequest={revealRequest} onOpenSubagent={setOpenSubagentId} subagentByCall={subagentByCall} />

      {/* Live Plan / Todo Checklist Dock */}
      <TodoPlanChecklistDock todos={projection.todos} />

      {/* Changed Files Summary Dock */}
      <ChangedFilesDock
        files={projection.changedFiles}
        onOpenFile={handleOpenChangedFile}
        onShowDiff={setDiffPath}
      />
      <ChangedFileDiffModal
        worktree={worktreeTarget ?? null}
        worktreeRoot={session.worktreeRoot}
        files={projection.changedFiles}
        path={diffPath}
        onSelect={setDiffPath}
        onClose={() => setDiffPath(null)}
        onOpenFile={(p) => {
          setDiffPath(null)
          handleOpenChangedFile(p)
        }}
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

      <ChatComposer
        session={session}
        tab={tab}
        paneId={paneId}
        reserveRight={reserveRight}
        dock={
          <>
            <BackgroundTasksDock
              bare
              tasks={backgroundTasks}
              onStopTask={handleStopBackgroundTask}
              onStopAll={handleStopAllBackgroundTasks}
              onOpenSubagent={setOpenSubagentId}
            />
            <WorkerDock bare rows={workerRows} onOpen={onOpenWorker} />
          </>
        }
      />

      {openWorker && <WorkerSheet row={openWorker} onClose={() => setOpenWorkerId(null)} />}
      {openSubagentId && (
        <SubagentSheet
          session={session}
          tab={tab}
          agentId={openSubagentId}
          subagentByCall={subagentByCall}
          onOpen={setOpenSubagentId}
          onClose={() => setOpenSubagentId(null)}
        />
      )}
      </div>
      <SessionInspector docked={dockedInspector}
        open={inspectorOpen}
        onClose={() => setInspectorOpen(false)}
        session={session}
        bookmarkIds={bookmarks.ids}
        onToggleBookmark={bookmarks.toggle}
        onJump={jumpToItem}
      />
      </div>

      {/* Other session dialogs retain the shared modal interaction. */}
      <McpServersModal
        open={mcpModalOpen}
        onClose={() => setMcpModalOpen(false)}
        sessionId={sessionId}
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
