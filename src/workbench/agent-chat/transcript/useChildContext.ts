import { useMemo } from 'react'
import { orcaRpc } from '@/rpc'
import { resolveWorktreeSelector, type PaneTab } from '@/state'
import type { AgentChatSession } from '../useAgentChatSession'
import type { ChildContext } from './TranscriptChild'

/** What a surface adds to the session's own handlers when it draws transcript rows. */
export interface ChildContextExtras {
  isLive?: (itemId: string) => boolean
  bookmarkIds?: ReadonlySet<string>
  onToggleBookmark?: (id: string) => void
  onOpenSubagent?: (agentId: string) => void
  subagentByCall?: ReadonlyMap<string, string>
  readOnly?: boolean
}

/** The memoized context every transcript row reads, shared by the conversation and a subagent's view. */
export function useChildContext(session: AgentChatSession, tab: PaneTab, extras: ChildContextExtras): ChildContext {
  const {
    sessionId,
    busyAction,
    activeProviderMeta,
    canRewind,
    canFork,
    worktreeRoot,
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
  } = session
  const { isLive, bookmarkIds, onToggleBookmark, onOpenSubagent, subagentByCall, readOnly } = extras
  const worktreeSelector = useMemo(
    () => resolveWorktreeSelector({ worktreeId: tab.worktreeId, cwd: tab.cwd }),
    [tab.worktreeId, tab.cwd]
  )
  const imageOwner = tab.id
  const supportsStructuredAnswers = orcaRpc.hasServerCapability('agent-session.question-answers.v1')
  const supportsSkipAsync = orcaRpc.hasServerCapability('agent-session.skip-async-questions.v1')
  return useMemo<ChildContext>(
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
      onOpenSubagent,
      subagentByCall,
      readOnly,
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
      onOpenSubagent,
      subagentByCall,
      readOnly,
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
}
