/**
 * Hands-free supervisor logic: which chats wait on the user, what to say about them, and what a
 * spoken reply means. Pure, so it runs under node tests.
 */

import type { AgentSessionStatusSummary } from '@/rpc';
import type { PetPendingDetail } from '../pet/petBridgeTypes';
import { PET_OPTION_ANSWER_PREFIX } from '../pet/petInline';

export type HandsFreeIntent =
  | { kind: 'answer'; value: string; spoken: string }
  | { kind: 'skip' }
  | { kind: 'repeat'; hint?: string }
  | { kind: 'stop' };

function present(v: unknown): boolean {
  return v !== undefined && v !== null && v !== false;
}

export function isWaiting(s: AgentSessionStatusSummary): boolean {
  return (
    present(s.awaitsApproval) ||
    present(s.awaitsBlockingQuestion) ||
    present(s.awaitsAnswer) ||
    s.status === 'attention'
  );
}

/** Identifies one wait, so the same question is asked once and a new one on the chat is asked again. */
export function waitKey(s: AgentSessionStatusSummary): string {
  const started = typeof s.statusStartedAt === 'number' ? s.statusStartedAt : '';
  return `${s.sessionId}:${started}`;
}

/** Chats waiting on the user that were not handled yet, oldest wait first. */
export function nextWaiting(
  sessions: readonly AgentSessionStatusSummary[],
  handled: ReadonlySet<string>,
): AgentSessionStatusSummary | null {
  const started = (s: AgentSessionStatusSummary) =>
    typeof s.statusStartedAt === 'number' ? s.statusStartedAt : Number.POSITIVE_INFINITY;
  return (
    [...sessions]
      .filter((s) => isWaiting(s) && !handled.has(waitKey(s)))
      .sort((a, b) => started(a) - started(b))[0] ?? null
  );
}

/** Sessions whose turn ended between two status snapshots: working before, idle now. */
export function endedTurns(
  before: ReadonlyMap<string, string | null>,
  now: readonly AgentSessionStatusSummary[],
): AgentSessionStatusSummary[] {
  return now.filter((s) => before.get(s.sessionId) === 'working' && s.status === 'idle');
}

export function speakerName(s: Pick<AgentSessionStatusSummary, 'agent' | 'conversationName'>, place?: string | null): string {
  const agent = s.agent ? s.agent.charAt(0).toUpperCase() + s.agent.slice(1) : 'The agent';
  const where = s.conversationName?.trim() || place || '';
  return where ? `${agent} in ${where}` : agent;
}

const MAX_SPOKEN = 280;

function clip(text: string): string {
  const flat = text.replace(/[`*_#>]+/g, '').replace(/\s+/g, ' ').trim();
  return flat.length > MAX_SPOKEN ? `${flat.slice(0, MAX_SPOKEN)}…` : flat;
}

function listOptions(labels: string[]): string {
  if (labels.length <= 1) return labels.join('');
  return `${labels.slice(0, -1).join(', ')}, or ${labels[labels.length - 1]}`;
}

/** What is read aloud for a waiting chat. */
export function spokenPrompt(who: string, detail: PetPendingDetail | null): string {
  if (!detail) return `${who} is waiting for you. Say your reply, or say skip.`;
  if (detail.kind === 'approval') {
    return `${who} asks for approval: ${clip(detail.prompt)}. Say approve or deny.`;
  }
  const labels = detail.options.map((o) => o.label).slice(0, 5);
  const options = labels.length ? ` Options: ${listOptions(labels)}.` : '';
  return `${who} asks: ${clip(detail.prompt)}.${options}`;
}

const APPROVE = /^(yes|yeah|yep|approve|approved|allow|ok|okay|go ahead|sure|do it|accept)\b/;
const DENY = /^(no|nope|deny|denied|reject|decline|don't|do not)\b/;
const SKIP = /^(skip|later|next|not now|pass)\b/;
const REPEAT = /^(repeat|say (that )?again|what|pardon|sorry)\b/;
const STOP = /^(stop listening|hands[- ]?free off|turn off|stop hands[- ]?free|goodbye)\b/;
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth'];

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,!?;:"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The option a reply names: its label, "option 2", "the second one" or a bare number. */
function matchOption(said: string, options: PetPendingDetail['options']) {
  const byLabel = options.find((o) => normalize(o.label) === said) ??
    options.find((o) => said.includes(normalize(o.label)) && normalize(o.label).length >= 3);
  if (byLabel) return byLabel;
  const num = /^(?:option |number )?(\d)$/.exec(said);
  if (num) return options[Number(num[1]) - 1];
  const ordinal = ORDINALS.findIndex((w) => said.startsWith(w) || said.startsWith(`the ${w}`));
  return ordinal >= 0 ? options[ordinal] : undefined;
}

/** What a spoken reply asks for, given what the chat waits on. */
export function interpretSpokenAnswer(raw: string, detail: PetPendingDetail | null): HandsFreeIntent {
  const said = normalize(raw);
  if (!said) return { kind: 'repeat', hint: 'I did not catch that.' };
  if (STOP.test(said)) return { kind: 'stop' };
  if (SKIP.test(said)) return { kind: 'skip' };
  if (REPEAT.test(said)) return { kind: 'repeat' };

  if (detail?.kind === 'approval') {
    const option = matchOption(said, detail.options);
    if (option) return { kind: 'answer', value: `${PET_OPTION_ANSWER_PREFIX}${option.id}`, spoken: option.label };
    if (APPROVE.test(said)) return { kind: 'answer', value: '__approve__', spoken: 'approved' };
    if (DENY.test(said)) return { kind: 'answer', value: '__deny__', spoken: 'denied' };
    return { kind: 'repeat', hint: 'Say approve or deny.' };
  }
  if (detail?.kind === 'question') {
    const option = matchOption(said, detail.options);
    if (option) return { kind: 'answer', value: option.label, spoken: option.label };
    if (!detail.allowFreeText) return { kind: 'repeat', hint: 'Pick one of the options.' };
  }
  return { kind: 'answer', value: raw.trim(), spoken: 'your reply' };
}
