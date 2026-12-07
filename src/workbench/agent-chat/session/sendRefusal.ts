/**
 * What a refused send gives back. Attachments always return to the composer. The typed text returns
 * when `restoreInput` is true. `onRefused` lets the composer restore more than the hook knows about
 * (its own text, the reply target): it runs on every refusal, and a caller that passes it together
 * with `restoreInput: false` owns the restore.
 */
export function applyRefusedSend(args: {
  restoreInput: boolean
  onRefused?: () => void
  restoreText: () => void
  restoreAttachments: () => void
}): void {
  if (args.restoreInput) args.restoreText()
  args.restoreAttachments()
  args.onRefused?.()
}

/**
 * A send's outcome as a promise: the recovery card marks its Continue as failed from a rejection,
 * and `dispatchSend` reports a refusal as `false` instead of throwing.
 */
export function requireAccepted(accepted: boolean, what: string): void {
  if (!accepted) throw new Error(`The host refused ${what}.`)
}
