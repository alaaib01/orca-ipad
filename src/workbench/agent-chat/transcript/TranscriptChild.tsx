import { memo } from 'react'
import { ApprovalCard, QuestionCard } from '../PromptCards'
import { DiffItemCard, MessageBubbleItem, StatusDividerItem } from '../MessageItems'
import type { AgentChatSession } from '../useAgentChatSession'
import { ToolRunRow } from './ToolRunRow'
import type { TurnChild } from './turns'

type Handlers = Pick<
  AgentChatSession,
  | 'handleLoadFullOutput'
  | 'handleApprovalRespond'
  | 'handleCancelPrompt'
  | 'handleSkipAsyncQuestions'
  | 'handleQuestionRespond'
  | 'handleOpenRewind'
  | 'handleOpenChangedFile'
  | 'handleForkFromItem'
  | 'handleRegenerateForIndex'
  | 'handleEditResend'
  | 'handleQuoteMessage'
  | 'handleResendOptimistic'
  | 'handleEditOptimistic'
>

/** Everything a row needs besides its own data; memoized by the transcript so rows can skip renders. */
export interface ChildContext extends Handlers {
  sessionId: string | null
  bookmarkIds?: ReadonlySet<string>
  onToggleBookmark?: (id: string) => void
  busy: boolean
  agentLabel: string
  agentColor?: string
  canRewind: boolean
  canFork: boolean
  supportsStructuredAnswers: boolean
  supportsSkipAsync: boolean
  /** Session worktree path; absolute file paths inside it become links. */
  worktreeRoot?: string | null
  /** True for items that arrived after the opening history load (only those announce failures). */
  isLive?: (itemId: string) => boolean
  /** The chat pane's id: the image viewer a message's images open belongs to it. */
  imageOwner?: string
  /** Host selector message images are read through. */
  worktreeSelector?: string
  /** A subagent's view: rows keep copy and quote, but not the main chat's retry, edit, rewind and fork (their positions are the conversation's). */
  readOnly?: boolean
  /** Opens a subagent's transcript (roster rows, the tool call that spawned it). */
  onOpenSubagent?: (agentId: string) => void
  /** Spawning tool call id to the subagent it started, so the call's row can open it. */
  subagentByCall?: ReadonlyMap<string, string>
}

/** The search match id if it lives in this child, else null, so a search step re-renders only that row. */
export function childActiveId(child: TurnChild, activeId: string | null): string | null {
  if (!activeId) return null
  if (child.kind === 'run') return child.calls.some((c) => c.itemId === activeId) ? activeId : null
  return child.key === activeId ? activeId : null
}

/** One transcript child (tool run, message, card, divider). */
export const TranscriptChild = memo(function TranscriptChild({
  child,
  ctx,
  activeId,
  turnMeta
}: {
  child: TurnChild
  ctx: ChildContext
  activeId: string | null
  turnMeta?: string
}) {
  if (child.kind === 'run') {
    return (
      <ToolRunRow
        calls={child.calls}
        onLoadFullOutput={ctx.handleLoadFullOutput}
        revealId={activeId}
        onOpenSubagent={ctx.onOpenSubagent}
        subagentByCall={ctx.subagentByCall}
      />
    )
  }
  const item = child.item
  const { sessionId } = ctx
  switch (item.kind) {
    case 'status':
      return <div id={`chat-item-${item.itemId}`}><StatusDividerItem status={item} live={ctx.isLive?.(item.itemId) ?? false} /></div>
    case 'diff':
      return <div id={`chat-item-${item.itemId}`}><DiffItemCard diff={item} onLoadFull={ctx.handleLoadFullOutput} reveal={activeId === item.itemId} /></div>
    case 'approval':
      return (
        <div id={`chat-item-${item.itemId}`}><ApprovalCard
          approval={item}
          busy={ctx.busy}
          onRespond={(optionId, feedback) =>
            ctx.handleApprovalRespond(item.itemId, item.revision, optionId, feedback)
          }
          onCancel={
            sessionId
              ? () => ctx.handleCancelPrompt(sessionId, item.itemId, item.revision)
              : undefined
          }
        /></div>
      )
    case 'question':
      return (
        <div id={`chat-item-${item.itemId}`}><QuestionCard
          question={item}
          busy={ctx.busy}
          supportsStructuredAnswers={ctx.supportsStructuredAnswers}
          onRespond={(payload) => ctx.handleQuestionRespond(item.itemId, item.revision, payload)}
          onSkipAsync={
            sessionId && ctx.supportsSkipAsync
              ? () => ctx.handleSkipAsyncQuestions(sessionId, item.itemId)
              : undefined
          }
        /></div>
      )
    case 'message':
      return (
        <MessageBubbleItem
          msg={item}
          turnMeta={turnMeta}
          agentLabel={ctx.agentLabel}
          agentColor={ctx.agentColor}
          canRewind={ctx.canRewind && !ctx.readOnly}
          canFork={ctx.canFork && !ctx.readOnly}
          searchHighlight={activeId === item.itemId}
          showActions={child.showActions}
          onRewind={(id) => void ctx.handleOpenRewind(id)}
          onFork={(id) => void ctx.handleForkFromItem(id)}
          onRegenerate={ctx.readOnly ? undefined : () => ctx.handleRegenerateForIndex(child.index)}
          onEditResend={ctx.readOnly ? undefined : ctx.handleEditResend}
          onQuote={ctx.handleQuoteMessage}
          onLoadFullOutput={ctx.handleLoadFullOutput}
          onOpenFile={ctx.handleOpenChangedFile}
          worktreeRoot={ctx.worktreeRoot}
          live={ctx.isLive?.(item.itemId) ?? false}
          sessionId={sessionId}
          bookmarked={ctx.bookmarkIds?.has(item.itemId)}
          onToggleBookmark={sessionId ? ctx.onToggleBookmark : undefined}
          imageOwner={ctx.imageOwner}
          worktreeSelector={ctx.worktreeSelector}
          onResendFailed={ctx.handleResendOptimistic}
          onEditFailed={ctx.handleEditOptimistic}
          onOpenSubagent={ctx.onOpenSubagent}
        />
      )
    default:
      return null
  }
})
