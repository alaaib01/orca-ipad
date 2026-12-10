import { agentApi } from '@/rpc';
import { projectJournalItems } from '@/workbench/agent-chat/journalProjection';
import type { PetPendingDetail } from './petBridgeTypes';
import { buildPendingDetail, PET_OPTION_ANSWER_PREFIX } from './petInline';

/** Shared by the pet and hands-free mode: read and answer what a structured chat is waiting on. */

async function pendingOf(sessionId: string) {
  const hist = await agentApi.history(sessionId, 'tail', undefined, 30);
  const rawItems = Array.isArray(hist?.page?.items) ? hist.page.items : [];
  return { proj: projectJournalItems(rawItems), fence: hist?.fence ?? 1 };
}

/** The approval or question the chat waits on, or null when it waits on nothing answerable here. */
export async function loadPendingDetail(sessionId: string): Promise<PetPendingDetail | null> {
  return buildPendingDetail((await pendingOf(sessionId)).proj);
}

/**
 * Answers the chat: `__approve__` / `__deny__` or `PET_OPTION_ANSWER_PREFIX + optionId` for a
 * pending approval, an option label or free text for a pending question, otherwise a queued message.
 * Throws when the host refuses.
 */
export async function answerStructuredSession(sessionId: string, answer: string): Promise<void> {
  const clean = answer.trim();
  if (!clean) throw new Error('Empty answer');
  const { proj, fence } = await pendingOf(sessionId);
  const pendingApp = proj.pendingApprovals[0];
  const pendingQ = proj.pendingQuestions[0];

  if (pendingApp && clean.startsWith(PET_OPTION_ANSWER_PREFIX)) {
    const optionId = clean.slice(PET_OPTION_ANSWER_PREFIX.length);
    if (!pendingApp.options.some((o) => o.id === optionId)) {
      throw new Error('This approval is no longer pending');
    }
    await agentApi.respondToApproval({
      sessionId,
      itemId: pendingApp.itemId,
      expectedRevision: pendingApp.revision,
      optionId,
      expectedRuntimeFence: fence,
    });
  } else if (pendingApp && (clean === '__approve__' || clean === '__deny__')) {
    const wantDeny = clean === '__deny__';
    const opt =
      pendingApp.options.find((o) =>
        wantDeny
          ? o.intent === 'reject_once' ||
            o.intent === 'reject_always' ||
            /deny|reject|decline|no/i.test(o.label)
          : o.intent === 'allow_once' ||
            o.intent === 'allow_always' ||
            /approve|allow|yes|accept/i.test(o.label),
      ) ??
      (wantDeny ? pendingApp.options[pendingApp.options.length - 1] : pendingApp.options[0]);
    await agentApi.respondToApproval({
      sessionId,
      itemId: pendingApp.itemId,
      expectedRevision: pendingApp.revision,
      optionId: opt?.id || (wantDeny ? 'deny' : 'approve'),
      expectedRuntimeFence: fence,
    });
  } else if (pendingQ) {
    const qDef = pendingQ.questions[0];
    const matchedOpt = (qDef?.options ?? pendingQ.options).find(
      (o) => o.label.toLowerCase() === clean.toLowerCase() || o.id === clean,
    );
    await agentApi.respondToQuestion({
      sessionId,
      itemId: pendingQ.itemId,
      expectedRevision: pendingQ.revision,
      ...(matchedOpt
        ? { optionId: matchedOpt.id }
        : { answers: [{ questionId: qDef?.id || 'q1', optionIds: [], other: clean }] }),
    });
  } else {
    await agentApi.send({
      sessionId,
      text: clean === '__approve__' ? 'yes' : clean === '__deny__' ? 'no' : clean,
      delivery: 'queue-if-active',
    });
  }
}
