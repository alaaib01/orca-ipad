import type { ProjectedApproval, ProjectedQuestion } from '@/workbench/agent-chat/types';
import type {
  PetAttentionItem,
  PetPendingDetail,
  PetPendingOption,
} from './petBridgeTypes';

/** Non-question bubbles (working / done) auto-dismiss after this long. */
export const PET_BUBBLE_AUTO_DISMISS_MS = 3_000;
export const PET_MAX_VISIBLE_BUBBLES = 2;

/** Prefix used to answer an approval with one specific option id through onAnswerAttentionItem. */
export const PET_OPTION_ANSWER_PREFIX = '__option__:';

/**
 * Identity of a bubble's *state*. A dismissed bubble stays dismissed until this changes
 * (e.g. working -> done, or a waiting item asks a new question).
 */
export function bubbleSignature(item: PetAttentionItem): string {
  return item.kind === 'waiting'
    ? `${item.id}|waiting|${item.waitingPrompt ?? ''}`
    : `${item.id}|${item.kind}`;
}

export function selectVisibleBubbles(
  items: readonly PetAttentionItem[],
  dismissed: ReadonlySet<string>,
  max = PET_MAX_VISIBLE_BUBBLES
): PetAttentionItem[] {
  return items.filter((i) => !dismissed.has(bubbleSignature(i))).slice(0, max);
}

/** Signatures of visible bubbles that should auto-dismiss (everything except questions/approvals). */
export function autoDismissSignatures(visible: readonly PetAttentionItem[]): string[] {
  return visible.filter((i) => i.kind !== 'waiting').map(bubbleSignature);
}

/** Drop dismissals whose item left the list so a future occurrence shows fresh. */
export function pruneDismissed(
  dismissed: ReadonlySet<string>,
  items: readonly PetAttentionItem[]
): ReadonlySet<string> {
  const active = new Set(items.map(bubbleSignature));
  let changed = false;
  const next = new Set<string>();
  for (const sig of dismissed) {
    if (active.has(sig)) next.add(sig);
    else changed = true;
  }
  return changed ? next : dismissed;
}

const isReject = (o: { intent?: string; label: string }) =>
  o.intent === 'reject_once' || o.intent === 'reject_always' || /^(deny|reject|decline|no)\b/i.test(o.label);

function toOptions(
  raw: ReadonlyArray<{ id: string; label: string; intent?: string }>
): PetPendingOption[] {
  return raw.map((o) => ({ id: o.id, label: o.label, destructive: isReject(o) }));
}

/** Map the oldest pending approval / question of a projected journal to inline answer data. */
export function buildPendingDetail(proj: {
  pendingApprovals: readonly Pick<ProjectedApproval, 'title' | 'detail' | 'description' | 'options'>[];
  pendingQuestions: readonly Pick<
    ProjectedQuestion,
    'question' | 'options' | 'questions' | 'freeTextQuestionId'
  >[];
}): PetPendingDetail | null {
  const a = proj.pendingApprovals[0];
  if (a && a.options.length > 0) {
    return {
      kind: 'approval',
      prompt: [a.title, a.detail || a.description].filter(Boolean).join(': '),
      options: toOptions(a.options),
      allowFreeText: false,
    };
  }
  const q = proj.pendingQuestions[0];
  if (q) {
    const def = q.questions[0];
    const opts = def?.options?.length ? def.options : q.options;
    return {
      kind: 'question',
      prompt: q.question,
      options: opts.map((o) => ({ id: o.id, label: o.label, destructive: false })),
      // The host accepts an `other` answer for any question; hide the field only for multi-question prompts.
      allowFreeText: q.questions.length <= 1 || Boolean(q.freeTextQuestionId),
    };
  }
  return null;
}
