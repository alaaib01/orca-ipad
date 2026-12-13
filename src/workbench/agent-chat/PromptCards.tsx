import React, { useEffect, useState } from 'react'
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
import type { AgentSessionPromptOption, AgentSessionQuestionAnswer } from '@/rpc'
import { nativeBridge } from '@/native/bridge'
import { MarkdownView } from '@/components/MarkdownView'
import { safeHttpUrl } from '@/components/safeUrl'
import { Badge, Button, IconButton, cn } from '@/components/ui'
import type { ProjectedApproval, ProjectedQuestion } from './types'

/* Host limits (orca-new src/shared/rpc-contract/structured-agent-session). */
/** Decline words: z.string().max(16 * 1024). */
const DECLINE_FEEDBACK_MAX = 16 * 1024
/** respondToQuestion `answers`: array max 4 questions. */
const MAX_ANSWER_QUESTIONS = 4
/** Per-question `optionIds` max. */
const MAX_ANSWER_OPTION_IDS = 64
/** Per-question `other`: 64 KiB UTF-8. */
const MAX_ANSWER_OTHER_BYTES = 64 * 1024
/** JSON.stringify(answers) must stay under 256 KiB. */
const MAX_ANSWERS_JSON_BYTES = 256 * 1024

type MaybePromise = void | Promise<unknown>

const TOUCH_MIN = 'min-h-9 pointer-coarse:min-h-11 pointer-coarse:min-w-11'
const INPUT_CLASS =
  'w-full h-9 pointer-coarse:h-11 px-3 rounded-[9px] bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 disabled:opacity-60'

function utf8Bytes(s: string): number {
  return new TextEncoder().encode(s).length
}

/** Enter during IME composition (incl. WKWebView keyCode 229) must not submit. */
function isImeComposing(e: React.KeyboardEvent): boolean {
  return e.nativeEvent.isComposing || e.keyCode === 229
}

type OptionTone = 'allow' | 'reject' | 'neutral'

const REJECT_WORDS = new Set([
  'deny', 'denied', 'reject', 'rejected', 'decline', 'disallow', 'never', 'block', 'refuse',
  'no', 'don', 'dont', 'cancel', 'abort'
])
const ALLOW_WORDS = new Set(['allow', 'approve', 'approved', 'accept', 'yes', 'proceed', 'always'])

function wordsOf(text: string): string[] {
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/** True only when the host's intent, or (without an intent) the option id, says reject. */
export function isRejectOption(opt: AgentSessionPromptOption): boolean {
  if (opt.intent === 'reject_once' || opt.intent === 'reject_always') return true
  if (opt.intent) return false
  return wordsOf(opt.id).some((w) => REJECT_WORDS.has(w))
}

/** Intent first; id/label word heuristics only when the host sent no intent. */
export function classifyOption(opt: AgentSessionPromptOption): OptionTone {
  if (opt.intent === 'allow_once' || opt.intent === 'allow_always') return 'allow'
  if (opt.intent === 'reject_once' || opt.intent === 'reject_always') return 'reject'
  // A label that starts with an allow word ("Yes, and don't ask again") is an allow.
  const labelWords = wordsOf(opt.label)
  if (labelWords.length > 0 && ALLOW_WORDS.has(labelWords[0]) && !isRejectOption(opt)) return 'allow'
  const words = [...wordsOf(opt.id), ...labelWords]
  if (words.some((w) => REJECT_WORDS.has(w))) return 'reject'
  if (words.some((w) => ALLOW_WORDS.has(w))) return 'allow'
  return 'neutral'
}

/** How long a card stays locked after a response before it is answerable again. */
export const SUBMIT_LATCH_TIMEOUT_MS = 15_000

/**
 * Per-card "response sent" latch. Locks the card until the journal resolves the
 * item (the cards remount when the item's revision changes) or SUBMIT_LATCH_TIMEOUT_MS
 * passes; a rejected promise from `fn` unlocks it so the user can retry.
 */
function useSubmitLatch(busy?: boolean) {
  const [submitted, setSubmitted] = useState(false)
  useEffect(() => {
    if (!submitted) return
    const t = window.setTimeout(() => setSubmitted(false), SUBMIT_LATCH_TIMEOUT_MS)
    return () => window.clearTimeout(t)
  }, [submitted])
  const locked = Boolean(busy) || submitted
  const send = (fn: () => MaybePromise) => {
    if (locked) return
    setSubmitted(true)
    try {
      const r = fn()
      if (r && typeof (r as Promise<unknown>).then === 'function') {
        ;(r as Promise<unknown>).then(undefined, () => setSubmitted(false))
      }
    } catch {
      setSubmitted(false)
    }
  }
  return { locked, send }
}

/* ------------------------------ Approval Card ----------------------------- */

export interface ApprovalCardProps {
  approval: ProjectedApproval
  busy?: boolean
  onRespond: (optionId: string, feedback?: string) => MaybePromise
  onCancel?: () => MaybePromise
}

export function ApprovalCard(props: ApprovalCardProps) {
  // Remount (resets submitted + feedback) whenever the approval changes.
  return (
    <ApprovalCardInner
      key={`${props.approval.itemId}:${props.approval.revision}`}
      {...props}
    />
  )
}

function ApprovalCardInner({ approval, busy, onRespond, onCancel }: ApprovalCardProps) {
  const [feedback, setFeedback] = useState('')
  const { locked, send } = useSubmitLatch(busy)
  const resolved = approval.resolution.state !== 'pending'

  if (resolved) {
    const chosen = approval.options.find((o) => o.id === approval.resolution.selectedOptionId)
    return (
      <div className="orca-chat-reading-column rounded-xl border border-border/80 bg-surface/65 px-3.5 py-2.5 text-xs flex items-center justify-between gap-2">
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

  const subjectUrl = approval.subject?.kind === 'url' ? approval.subject.url : undefined
  const safeUrl = safeHttpUrl(subjectUrl)

  return (
    <div
      role="group"
      aria-label={`Approval needed: ${approval.title}`}
      className="orca-chat-reading-column rounded-2xl border border-warning/45 bg-warning/8 p-3.5 sm:p-4 space-y-3 animate-orca-in"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle aria-hidden className="w-4 h-4 text-warning shrink-0 mt-0.5" />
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
            <div className="text-[11px] font-mono text-warning-text break-all">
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
          <IconButton
            label="Cancel approval prompt"
            size="sm"
            className="min-h-9 min-w-9 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            disabled={locked}
            onClick={() => send(() => onCancel())}
          >
            <X className="w-3.5 h-3.5" />
          </IconButton>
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

      {/* URL Sign-in Subject: link only for http(s), otherwise plain text */}
      {subjectUrl &&
        (safeUrl ? (
          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              TOUCH_MIN,
              'inline-flex items-center gap-1.5 px-3 py-1.5 pointer-coarse:min-h-11 rounded-[8px] border border-border bg-card text-xs font-medium text-ai-action hover:bg-surface'
            )}
          >
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate max-w-xs">{safeUrl}</span>
          </a>
        ) : (
          <div className="px-3 py-1.5 rounded-[8px] border border-border bg-card text-xs font-mono text-muted-foreground break-all">
            {subjectUrl}
          </div>
        ))}

      {/* Command / Input Detail */}
      {approval.detail && (
        <pre className="p-2.5 rounded-[10px] bg-card border border-border text-[11px] font-mono text-foreground overflow-x-auto max-h-44 orca-scroll whitespace-pre-wrap break-words">
          {approval.detail}
        </pre>
      )}

      {/* Optional Decline Feedback Input */}
      {approval.declineFeedback && (
        <div className="space-y-1">
          <input
            type="text"
            value={feedback}
            maxLength={DECLINE_FEEDBACK_MAX}
            disabled={locked}
            onChange={(e) => setFeedback(e.target.value)}
            aria-label="Optional note sent with a decline"
            placeholder="Optional note, sent only if you decline..."
            className={INPUT_CLASS}
          />
          <p className="text-[10.5px] text-muted-foreground">
            This note is sent only with a decline, not with an allow.
          </p>
        </div>
      )}

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2">
        {approval.options.map((opt) => {
          const tone = classifyOption(opt)
          const isAllow = tone === 'allow'
          const isReject = tone === 'reject'
          return (
            <Button
              key={opt.id}
              size="sm"
              // Long option labels wrap inside the card instead of overflowing a narrow pane.
              className={cn(TOUCH_MIN, 'h-auto! whitespace-normal! text-left max-w-full py-1.5')}
              disabled={locked}
              variant={isAllow ? 'primary' : isReject ? 'danger' : 'secondary'}
              icon={
                isAllow ? (
                  <Check className="w-3.5 h-3.5" />
                ) : isReject ? (
                  <X className="w-3.5 h-3.5" />
                ) : undefined
              }
              onClick={() => {
                if (locked) return
                nativeBridge.haptic(isAllow ? 'success' : 'warning')
                const note = isRejectOption(opt) && feedback.trim() ? feedback.trim() : undefined
                send(() => onRespond(opt.id, note))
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
  onRespond: (payload: { optionId?: string; answers?: AgentSessionQuestionAnswer[] }) => MaybePromise
  onSkipAsync?: () => MaybePromise
}

export function QuestionCard(props: QuestionCardProps) {
  return (
    <QuestionCardInner
      key={`${props.question.itemId}:${props.question.revision}`}
      {...props}
    />
  )
}

const OPTION_BUTTON_CLASS =
  'w-full text-left px-3 py-2.5 min-h-10 pointer-coarse:min-h-11 rounded-[10px] border transition-colors cursor-pointer space-y-1 disabled:opacity-60 disabled:cursor-not-allowed'

function QuestionCardInner({
  question,
  busy,
  supportsStructuredAnswers,
  onRespond,
  onSkipAsync
}: QuestionCardProps) {
  const [selectedByQ, setSelectedByQ] = useState<Record<string, string[]>>({})
  const [otherByQ, setOtherByQ] = useState<Record<string, string>>({})
  const [step, setStep] = useState(0)
  const { locked, send } = useSubmitLatch(busy)

  const resolved = question.resolution.state !== 'pending'
  if (resolved) {
    return (
      <div className="orca-chat-reading-column rounded-xl border border-border/80 bg-surface/65 px-3.5 py-2.5 text-xs flex items-center justify-between gap-2">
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

  const skipButton = onSkipAsync && (
    <Button
      size="xs"
      variant="ghost"
      className={TOUCH_MIN}
      disabled={locked}
      icon={<SkipForward className="w-3 h-3" />}
      onClick={() => send(() => onSkipAsync())}
    >
      Skip
    </Button>
  )

  const questions = question.questions

  // Empty `questions`: fall back to the top-level options (legacy optionId path).
  if (questions.length === 0) {
    return (
      <div className="orca-chat-reading-column rounded-2xl border border-ai-action/40 bg-ai-action/8 p-4 space-y-3 animate-orca-in">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0">
            <HelpCircle className="w-4 h-4 text-ai-action shrink-0 mt-0.5" />
            <p className="text-xs text-foreground/90 leading-relaxed">
              {question.question || 'Agent Question'}
            </p>
          </div>
          {skipButton}
        </div>
        {question.options.length > 0 ? (
          <div className="space-y-1.5">
            {question.options.map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={locked}
                onClick={() => {
                  nativeBridge.haptic('success')
                  send(() => onRespond({ optionId: opt.id }))
                }}
                className={cn(
                  OPTION_BUTTON_CLASS,
                  'border-border bg-card hover:bg-surface text-foreground'
                )}
              >
                <span className="text-xs font-medium">{opt.label}</span>
                {opt.description && (
                  <p className="text-[11px] text-muted-foreground leading-snug">{opt.description}</p>
                )}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            This question has no answer choices. Skip it to continue.
          </p>
        )}
      </div>
    )
  }

  const isMultiStep = questions.length > 1
  const currentQ = questions[Math.min(step, questions.length - 1)] ?? questions[0]
  const currentSelected = selectedByQ[currentQ.id] ?? []
  const currentOther = otherByQ[currentQ.id] ?? ''
  const anyMulti = questions.some((q) => q.multiSelect)

  // Capability / limit gating.
  let unsupported: string | null = null
  if (!supportsStructuredAnswers) {
    if (isMultiStep) unsupported = 'This host cannot accept multi-step answers. Skip to continue.'
    else if (anyMulti) unsupported = 'This host cannot accept multi-select answers. Skip to continue.'
  } else if (questions.length > MAX_ANSWER_QUESTIONS) {
    unsupported = `The host accepts at most ${MAX_ANSWER_QUESTIONS} questions at once. Skip to continue.`
  }
  const freeTextAllowed = supportsStructuredAnswers && !unsupported
  const legacyFreeTextHidden = !supportsStructuredAnswers && Boolean(currentQ.freeTextInput)

  const toggleOption = (qId: string, optId: string, multi: boolean) => {
    nativeBridge.haptic('light')
    setSelectedByQ((prev) => {
      const cur = prev[qId] ?? []
      if (multi) {
        if (cur.includes(optId)) return { ...prev, [qId]: cur.filter((x) => x !== optId) }
        if (cur.length >= MAX_ANSWER_OPTION_IDS) return prev
        return { ...prev, [qId]: [...cur, optId] }
      }
      return { ...prev, [qId]: [optId] }
    })
  }

  const buildAnswers = (): AgentSessionQuestionAnswer[] =>
    questions.map((q) => {
      const optionIds = selectedByQ[q.id] ?? []
      const other = (otherByQ[q.id] ?? '').trim()
      return { questionId: q.id, optionIds, ...(other ? { other } : {}) }
    })

  const answers = freeTextAllowed ? buildAnswers() : []
  const tooLarge =
    freeTextAllowed &&
    (answers.some((a) => a.other !== undefined && utf8Bytes(a.other) > MAX_ANSWER_OTHER_BYTES) ||
      utf8Bytes(JSON.stringify(answers)) > MAX_ANSWERS_JSON_BYTES)

  const submitAll = () => {
    if (locked || !freeTextAllowed || tooLarge) return
    nativeBridge.haptic('success')
    send(() => onRespond({ answers }))
  }

  const hasCurrentAnswer = currentSelected.length > 0 || currentOther.trim().length > 0
  const canSubmitAll = questions.every((q) => {
    if (q.skippable) return true
    const sel = selectedByQ[q.id] ?? []
    const oth = (otherByQ[q.id] ?? '').trim()
    return sel.length > 0 || oth.length > 0
  })

  return (
    <div className="orca-chat-reading-column rounded-2xl border border-ai-action/40 bg-ai-action/8 p-4 space-y-3 animate-orca-in">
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
        {skipButton}
      </div>

      {unsupported && (
        <p className="text-[11px] text-warning-text" role="status">
          {unsupported}
        </p>
      )}

      {/* Options */}
      {currentQ.options.length > 0 && (
        <div className="space-y-1.5">
          {currentQ.options.map((opt) => {
            const isSel = currentSelected.includes(opt.id)
            return (
              <button
                key={opt.id}
                type="button"
                disabled={locked || Boolean(unsupported)}
                aria-pressed={isSel}
                onClick={() => {
                  if (locked || unsupported) return
                  toggleOption(currentQ.id, opt.id, Boolean(currentQ.multiSelect))
                  if (!isMultiStep && !currentQ.multiSelect) {
                    if (supportsStructuredAnswers) {
                      // A typed answer needs an explicit Reply; otherwise send now.
                      if (currentQ.freeTextInput) return
                      nativeBridge.haptic('success')
                      send(() =>
                        onRespond({ answers: [{ questionId: currentQ.id, optionIds: [opt.id] }] })
                      )
                    } else {
                      // Legacy host: optionId only (never answers). No free text exists here.
                      nativeBridge.haptic('success')
                      send(() => onRespond({ optionId: opt.id }))
                    }
                  }
                }}
                className={cn(
                  OPTION_BUTTON_CLASS,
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

      {legacyFreeTextHidden && !unsupported && (
        <p className="text-[11px] text-muted-foreground" role="status">
          This host cannot accept typed answers. Choose an option or skip.
        </p>
      )}

      {/* Free-text / Other Answer (structured hosts only) */}
      {freeTextAllowed && (
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={currentOther}
            disabled={locked}
            maxLength={MAX_ANSWER_OTHER_BYTES}
            aria-label={currentQ.freeTextInput?.placeholder || 'Custom answer'}
            onChange={(e) =>
              setOtherByQ((prev) => ({ ...prev, [currentQ.id]: e.target.value }))
            }
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              if (isImeComposing(e) || locked) return
              if (!isMultiStep && hasCurrentAnswer) {
                e.preventDefault()
                submitAll()
              }
            }}
            placeholder={currentQ.freeTextInput?.placeholder || 'Type a custom answer...'}
            className={cn(INPUT_CLASS, 'flex-1 w-auto')}
          />
          {isMultiStep ? (
            <div className="flex items-center gap-1.5 shrink-0">
              {step > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  className={TOUCH_MIN}
                  disabled={locked}
                  onClick={() => setStep((s) => s - 1)}
                >
                  Back
                </Button>
              )}
              {step < questions.length - 1 ? (
                <Button
                  size="sm"
                  variant="primary"
                  className={TOUCH_MIN}
                  disabled={locked || (!hasCurrentAnswer && !currentQ.skippable)}
                  onClick={() => setStep((s) => s + 1)}
                >
                  Next
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  className={TOUCH_MIN}
                  disabled={locked || !canSubmitAll || tooLarge}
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
              className={TOUCH_MIN}
              disabled={locked || !hasCurrentAnswer || tooLarge}
              icon={<Send className="w-3.5 h-3.5" />}
              onClick={submitAll}
            >
              Reply
            </Button>
          )}
        </div>
      )}
      {tooLarge && (
        <p className="text-[11px] text-destructive" role="alert">
          Your answer is too large for the host. Shorten it to continue.
        </p>
      )}
    </div>
  )
}
