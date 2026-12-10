/**
 * Queue versus steer while a turn runs. Mirrors orca-new: follow-ups queue by default (the host
 * holds them as cards and sends them after the turn); the alternate, Cmd/Ctrl+Enter or the Send
 * button's menu, steers the message into the running turn. The choice exists only when the agent
 * can take an injected message (`steering: 'inject'`); otherwise there is one way to send.
 */

export type SendAction = 'send' | 'queue' | 'steer'

/**
 * The session's send as the composer wants to call it. `steer` sends into the running turn instead
 * of queueing; `restoreInput` puts the words back in the box when the send is refused. The session
 * announces the options with `supportsSendOptions`; steering stays withheld from one that does not.
 */
export type ComposerSendFn = (
  overrideText?: string,
  options?: {
    steer?: boolean
    restoreInput?: boolean
    onRefused?: (stale?: boolean) => void
    /**
     * Send the composer's attached images and skills with this text. Defaults to true only for the
     * composer's own text (no `overrideText`); canned prompts (Regenerate, starter cards, auto-submit)
     * never take attachments meant for the next message. The reply path passes true.
     */
    composerAttachments?: boolean
  }
) => Promise<void>

/** Whether the session's send takes `{ steer, restoreInput }`: its explicit `supportsSendOptions` field. */
export function sendAcceptsOptions(session: { supportsSendOptions?: boolean }): boolean {
  return session.supportsSendOptions === true
}

export interface SendIntentInput {
  hasSession: boolean
  streaming: boolean
  /** `AgentSessionOptionsResult.steering`; absent means the agent cannot be steered. */
  steering?: 'inject' | 'queue'
  /** Whether the send path accepts `{ steer: true }`; the choice is withheld until it does. */
  sendAcceptsSteer: boolean
  /** What a plain send does while a turn runs when both ways exist (orca-new's follow-up setting). Default queue. */
  followUp?: 'queue' | 'steer'
}

export interface SendIntent {
  /** What a plain send does now. */
  primary: SendAction
  /** The other way to send, when there is one. */
  alternate: SendAction | null
}

export function resolveSendIntent(input: SendIntentInput): SendIntent {
  if (!input.hasSession || !input.streaming) return { primary: 'send', alternate: null }
  const canSteer = input.steering === 'inject' && input.sendAcceptsSteer
  if (!canSteer) return { primary: 'queue', alternate: null }
  return input.followUp === 'steer'
    ? { primary: 'steer', alternate: 'queue' }
    : { primary: 'queue', alternate: 'steer' }
}

export function sendActionLabel(action: SendAction): string {
  return action === 'queue' ? 'Queue' : action === 'steer' ? 'Steer' : 'Send'
}

export function sendActionHint(action: SendAction): string {
  switch (action) {
    case 'queue':
      return 'Queue as a follow-up, sent after the current turn'
    case 'steer':
      return 'Steer the running turn with this message now'
    default:
      return 'Send'
  }
}

type ChordKey = {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey?: boolean
  repeat?: boolean
}

/** Cmd+Enter on Apple platforms, Ctrl+Enter elsewhere, without Shift (Shift is the steer-head chord) or Alt. */
export function isAlternateChord(e: ChordKey): boolean {
  return e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey
}

/** Cmd/Ctrl+Shift+Enter: steer the head queued card and leave the draft alone (orca-new). */
export function isSteerHeadChord(e: ChordKey): boolean {
  return e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.altKey && e.shiftKey === true
}

export type ChordAction =
  | { kind: 'none' }
  /** Not ours to run (a held key repeating): swallow the key, do nothing. */
  | { kind: 'ignore' }
  | { kind: 'send'; action: SendAction }
  | { kind: 'steer-head' }

/**
 * What a Return key press with a modifier does. Pure so the rules are testable:
 * - Cmd/Ctrl+Shift+Enter steers the head queued card, never touches the draft, never repeats.
 * - Cmd/Ctrl+Enter sends the other way; on an empty draft it steers the head card instead, but
 *   only where the chord means steer (never where it means queue, or a second press would steer
 *   the card the first one queued) and never on a repeat.
 * - Plain Enter and Shift+Enter fall through to `decideEnter`.
 */
export function decideChord(input: {
  event: ChordKey
  intent: SendIntent
  hasDraft: boolean
  /** A waiting queued card exists that Send-now would steer into the running turn. */
  headCard: boolean
}): ChordAction {
  const { event, intent, hasDraft, headCard } = input
  if (isSteerHeadChord(event)) return event.repeat || !headCard ? { kind: 'ignore' } : { kind: 'steer-head' }
  if (!isAlternateChord(event)) return { kind: 'none' }
  if (event.repeat) return { kind: 'ignore' }
  if (hasDraft) return { kind: 'send', action: intent.alternate ?? intent.primary }
  if (intent.alternate === 'steer' && headCard) return { kind: 'steer-head' }
  return { kind: 'ignore' }
}
