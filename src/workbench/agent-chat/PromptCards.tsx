import React, { useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  FileText,
  HelpCircle,
  Send,
  SkipForward,
  X
} from 'lucide-react'
import type { AgentSessionQuestionAnswer } from '@/rpc'
import { nativeBridge } from '@/native/bridge'
import { MarkdownView } from '@/components/MarkdownView'
import { Badge, Button, cn } from '@/components/ui'
import type { ProjectedApproval, ProjectedQuestion } from './types'

/* ------------------------------ Approval Card ----------------------------- */

export interface ApprovalCardProps {
  approval: ProjectedApproval
  busy?: boolean
  onRespond: (optionId: string, feedback?: string) => void
  onCancel?: () => void
}

export function ApprovalCard({ approval, busy, onRespond, onCancel }: ApprovalCardProps) {
  const [feedback, setFeedback] = useState('')
  const resolved = approval.resolution.state !== 'pending'

  if (resolved) {
    const chosen = approval.options.find((o) => o.id === approval.resolution.selectedOptionId)
    return (
      <div className="rounded-[12px] border border-border bg-surface/65 px-3.5 py-2.5 text-xs flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" />
          <span className="font-medium text-foreground truncate">{approval.title}</span>
          {approval.toolName && (
            <Badge variant="neutral" className="font-mono text-[10px]">
              {approval.toolName}
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0 text-[11px] text-muted-foreground">
          <span>
            {approval.resolution.state === 'cancelled'
              ? 'Cancelled'
              : chosen?.label || approval.resolution.selectedOptionId || 'Resolved'}
          </span>
          {approval.resolution.resolvedByDevice?.kind === 'named' && (
            <Badge variant="outline" className="text-[10px]">
              {approval.resolution.resolvedByDevice.name}
            </Badge>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="rounded-[14px] border border-warning/45 bg-warning/8 p-4 space-y-3 animate-orca-in">
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-semibold text-foreground">{approval.title}</span>
            {approval.toolName && (
              <Badge variant="warning" className="font-mono">
                {approval.toolName}
              </Badge>
            )}
          </div>
          {approval.description && (
            <p className="text-xs text-muted-foreground leading-relaxed">{approval.description}</p>
          )}
          {approval.decisionReason && (
            <p className="text-[11px] text-muted-foreground">{approval.decisionReason}</p>
          )}
          {approval.blockedPath && (
            <div className="text-[11px] font-mono text-warning truncate">
              Path: {approval.blockedPath}
            </div>
          )}
          {approval.matchedAskRule?.toolName && (
            <div className="text-[10.5px] font-mono text-muted-foreground">
              Rule: {approval.matchedAskRule.toolName}
              {approval.matchedAskRule.ruleContent ? ` (${approval.matchedAskRule.ruleContent})` : ''}
            </div>
          )}
        </div>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel approval prompt"
            className="p-1 rounded-md text-muted-foreground hover:text-foreground hover-surface cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Plan Subject Preview */}
      {approval.subject?.kind === 'plan' && approval.subject.text && (
        <div className="rounded-[10px] border border-border bg-card p-3 max-h-60 overflow-y-auto orca-scroll space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <FileText className="w-3.5 h-3.5" />
            <span>{approval.subject.filePath || 'Proposed Plan'}</span>
          </div>
          <MarkdownView content={approval.subject.text} />
        </div>
      )}

      {/* URL Sign-in Subject */}
      {approval.subject?.kind === 'url' && approval.subject.url && (
        <a
          href={approval.subject.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-border bg-card text-xs font-medium text-ai-action hover:bg-surface"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          <span className="truncate max-w-xs">{approval.subject.url}</span>
        </a>
      )}

      {/* Command / Input Detail */}
      {approval.detail && (
        <pre className="p-2.5 rounded-[10px] bg-card border border-border text-[11px] font-mono text-foreground overflow-x-auto max-h-44 orca-scroll whitespace-pre-wrap break-words">
          {approval.detail}
        </pre>
      )}

      {/* Optional Decline Feedback Input */}
      {approval.declineFeedback && (
        <input
          type="text"
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
          placeholder="Optional note / reason if declining..."
          className="w-full h-9 px-3 rounded-[9px] bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
        />
      )}

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2">
        {approval.options.map((opt) => {
          const isAllow =
            opt.intent === 'allow_once' ||
            opt.intent === 'allow_always' ||
            opt.id.toLowerCase().includes('allow') ||
            opt.id.toLowerCase().includes('approv')
          const isReject =
            opt.intent === 'reject_once' ||
            opt.intent === 'reject_always' ||
            opt.id.toLowerCase().includes('deny') ||
            opt.id.toLowerCase().includes('reject')
          return (
            <Button
              key={opt.id}
              size="sm"
              disabled={busy}
              variant={isAllow ? 'primary' : isReject ? 'danger' : 'secondary'}
              icon={
                isAllow ? (
                  <Check className="w-3.5 h-3.5" />
                ) : isReject ? (
                  <X className="w-3.5 h-3.5" />
                ) : undefined
              }
              onClick={() => {
                nativeBridge.haptic(isAllow ? 'success' : 'warning')
                onRespond(opt.id, isReject && feedback.trim() ? feedback.trim() : undefined)
              }}
            >
              {opt.label}
            </Button>
          )
        })}
      </div>
    </div>
  )
}

/* ------------------------------ Question Card ----------------------------- */

export interface QuestionCardProps {
  question: ProjectedQuestion
  busy?: boolean
  supportsStructuredAnswers: boolean
  onRespond: (payload: { optionId?: string; answers?: AgentSessionQuestionAnswer[] }) => void
  onSkipAsync?: () => void
}

export function QuestionCard({
  question,
  busy,
  supportsStructuredAnswers,
  onRespond,
  onSkipAsync
}: QuestionCardProps) {
  const [selectedByQ, setSelectedByQ] = useState<Record<string, string[]>>({})
  const [otherByQ, setOtherByQ] = useState<Record<string, string>>({})
  const [step, setStep] = useState(0)

  const resolved = question.resolution.state !== 'pending'
  if (resolved) {
    return (
      <div className="rounded-[12px] border border-border bg-surface/65 px-3.5 py-2.5 text-xs flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" />
          <span className="text-foreground truncate">{question.question}</span>
        </div>
        <Badge variant="neutral">
          {question.resolution.state === 'cancelled' ? 'Skipped' : 'Answered'}
        </Badge>
      </div>
    )
  }

  const questions = question.questions
  const isMultiStep = questions.length > 1
  const currentQ = questions[Math.min(step, questions.length - 1)]!
  const currentSelected = selectedByQ[currentQ.id] ?? []
  const currentOther = otherByQ[currentQ.id] ?? ''

  const toggleOption = (qId: string, optId: string, multi: boolean) => {
    nativeBridge.haptic('light')
    setSelectedByQ((prev) => {
      const cur = prev[qId] ?? []
      if (multi) {
        return {
          ...prev,
          [qId]: cur.includes(optId) ? cur.filter((x) => x !== optId) : [...cur, optId]
        }
      }
      return { ...prev, [qId]: [optId] }
    })
  }

  const submitAll = () => {
    nativeBridge.haptic('success')
    if (supportsStructuredAnswers || isMultiStep || currentQ.multiSelect) {
      const answers: AgentSessionQuestionAnswer[] = questions.map((q) => {
        const optionIds = selectedByQ[q.id] ?? []
        const other = (otherByQ[q.id] ?? '').trim()
        return {
          questionId: q.id,
          optionIds,
          ...(other ? { other } : {})
        }
      })
      onRespond({ answers })
    } else {
      const firstId = currentSelected[0]
      const other = currentOther.trim()
      if (firstId) {
        onRespond({ optionId: firstId })
      } else if (other) {
        onRespond({
          answers: [{ questionId: currentQ.id, optionIds: [], other }]
        })
      }
    }
  }

  const hasCurrentAnswer = currentSelected.length > 0 || currentOther.trim().length > 0
  const canSubmitAll = questions.every((q) => {
    if (q.skippable) return true
    const sel = selectedByQ[q.id] ?? []
    const oth = (otherByQ[q.id] ?? '').trim()
    return sel.length > 0 || oth.length > 0
  })

  return (
    <div className="rounded-[14px] border border-ai-action/40 bg-ai-action/8 p-4 space-y-3 animate-orca-in">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          <HelpCircle className="w-4 h-4 text-ai-action shrink-0 mt-0.5" />
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-foreground">
                {currentQ.header || 'Agent Question'}
              </span>
              {isMultiStep && (
                <Badge variant="ai">
                  {step + 1} / {questions.length}
                </Badge>
              )}
              {currentQ.multiSelect && <Badge variant="outline">Multi-select</Badge>}
            </div>
            <p className="text-xs text-foreground/90 leading-relaxed">{currentQ.question}</p>
          </div>
        </div>
        {onSkipAsync && (
          <Button
            size="xs"
            variant="ghost"
            icon={<SkipForward className="w-3 h-3" />}
            onClick={onSkipAsync}
          >
            Skip
          </Button>
        )}
      </div>

      {/* Options */}
      {currentQ.options.length > 0 && (
        <div className="space-y-1.5">
          {currentQ.options.map((opt) => {
            const isSel = currentSelected.includes(opt.id)
            return (
              <button
                key={opt.id}
                type="button"
                disabled={busy}
                onClick={() => {
                  toggleOption(currentQ.id, opt.id, Boolean(currentQ.multiSelect))
                  if (!isMultiStep && !currentQ.multiSelect && !currentQ.freeTextInput) {
                    nativeBridge.haptic('success')
                    if (supportsStructuredAnswers) {
                      onRespond({
                        answers: [{ questionId: currentQ.id, optionIds: [opt.id] }]
                      })
                    } else {
                      onRespond({ optionId: opt.id })
                    }
                  }
                }}
                className={cn(
                  'w-full text-left px-3 py-2.5 rounded-[10px] border transition-colors cursor-pointer space-y-1',
                  isSel
                    ? 'border-ai-action bg-ai-action/14 text-foreground'
                    : 'border-border bg-card hover:bg-surface text-foreground'
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium">{opt.label}</span>
                  {isSel && <Check className="w-3.5 h-3.5 text-ai-action shrink-0" />}
                </div>
                {opt.description && (
                  <p className="text-[11px] text-muted-foreground leading-snug">
                    {opt.description}
                  </p>
                )}
                {opt.preview && (
                  <pre className="mt-1 p-2 rounded-[7px] bg-surface border border-border text-[10.5px] font-mono overflow-x-auto orca-scroll">
                    {opt.preview}
                  </pre>
                )}
              </button>
            )
          })}
        </div>
      )}

      {/* Free-text / Other Answer */}
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={currentOther}
          onChange={(e) =>
            setOtherByQ((prev) => ({ ...prev, [currentQ.id]: e.target.value }))
          }
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isMultiStep && hasCurrentAnswer) {
              e.preventDefault()
              submitAll()
            }
          }}
          placeholder={currentQ.freeTextInput?.placeholder || 'Type a custom answer...'}
          className="flex-1 h-9 px-3 rounded-[9px] bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
        />
        {isMultiStep ? (
          <div className="flex items-center gap-1.5 shrink-0">
            {step > 0 && (
              <Button size="sm" variant="secondary" onClick={() => setStep((s) => s - 1)}>
                Back
              </Button>
            )}
            {step < questions.length - 1 ? (
              <Button
                size="sm"
                variant="primary"
                disabled={!hasCurrentAnswer && !currentQ.skippable}
                onClick={() => setStep((s) => s + 1)}
              >
                Next
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                disabled={busy || !canSubmitAll}
                icon={<Send className="w-3.5 h-3.5" />}
                onClick={submitAll}
              >
                Submit
              </Button>
            )}
          </div>
        ) : (
          <Button
            size="sm"
            variant="primary"
            disabled={busy || !hasCurrentAnswer}
            icon={<Send className="w-3.5 h-3.5" />}
            onClick={submitAll}
          >
            Reply
          </Button>
        )}
      </div>
    </div>
  )
}
