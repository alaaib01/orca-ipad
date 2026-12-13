import { memo, useEffect, useState } from 'react'
import { Clock, Play, RotateCcw, X } from 'lucide-react'
import { Button, IconButton } from '@/components/ui'
import {
  USAGE_LIMIT_WINDOW_LABEL,
  formatCountdown,
  formatResetClock,
  usageLimitPhase
} from './session/continuation'
import type { SessionRecovery } from './session/useSessionRecovery'

const CARD =
  'orca-chat-reading-column animate-orca-in mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-warning/35 bg-warning/8 px-3.5 py-2 text-xs text-foreground'
const TOUCH = 'pointer-coarse:min-h-11 pointer-coarse:px-4'
const TOUCH_ICON = 'pointer-coarse:h-11 pointer-coarse:w-11'

/** Re-renders once a second, only while `at` is in the future (and not under reduced motion's concern: text only). */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [active])
  return now
}

function UsageLimitCard({ usage }: { usage: SessionRecovery['usage'] }) {
  const cut = usage.cut
  // Continue applies at the host's `continueAt` (earlier than the reset after an account switch).
  const continueAt = usage.continueAt
  const auto = usage.auto
  const initial = Date.now()
  const scheduledAt = auto?.kind === 'scheduled' ? auto.scheduledAt : undefined
  const waiting = continueAt !== undefined && continueAt > initial
  const now = useNow(waiting || (scheduledAt !== undefined && scheduledAt > initial))
  if (!cut) return null
  const phase = usageLimitPhase(continueAt, now)
  const blocked = phase === 'waiting' || !usage.actionable
  return (
    <div className={CARD} role="group" aria-label="Usage limit reached">
      <Clock className="w-3.5 h-3.5 text-warning shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="font-medium">Usage limit reached</div>
        <div className="text-muted-foreground" role="status" aria-live="polite">
          {phase === 'unknown' && 'Reset time unknown. You can try continuing.'}
          {phase === 'waiting' &&
            continueAt !== undefined &&
            `Resets at ${formatResetClock(continueAt, now)} · in ${formatCountdown(continueAt - now)}`}
          {phase === 'ready' && 'Usage should be available again.'}
          {usage.failed && ' Couldn’t continue. Try again, or send a message.'}
        </div>
        {usage.limitedAccount !== undefined && continueAt !== undefined && phase === 'waiting' && (
          <div className="text-muted-foreground">
            {usage.limitedAccount
              ? `The account it moved to (${usage.limitedAccount}) is out of quota until then.`
              : 'The account it moved to is out of quota until then.'}
          </div>
        )}
        {auto?.kind === 'scheduled' && scheduledAt !== undefined && (
          <div className="text-muted-foreground" role="status" aria-live="polite">
            {`Will continue automatically at ${formatResetClock(scheduledAt, now)}`}
          </div>
        )}
        {auto?.kind === 'cancelled' && (
          <div className="text-muted-foreground" role="status" aria-live="polite">
            Automatic continue cancelled. Continue yourself, or turn it back on.
          </div>
        )}
        {auto?.kind === 'failed' && (
          <div className="text-muted-foreground" role="status" aria-live="polite">
            Automatic continue failed. Continue yourself.
          </div>
        )}
        {auto?.error && (
          <div className="text-destructive" role="alert">
            {auto.error}
          </div>
        )}
      </div>
      {auto?.kind === 'scheduled' && (
        <Button
          size="xs"
          variant="secondary"
          className={TOUCH}
          disabled={auto.busy !== null}
          loading={auto.busy === 'cancel'}
          onClick={auto.cancel}
        >
          Cancel
        </Button>
      )}
      {auto?.kind === 'cancelled' && (
        <Button
          size="xs"
          variant="secondary"
          className={TOUCH}
          disabled={auto.busy !== null}
          loading={auto.busy === 'resume'}
          onClick={auto.reEnable}
        >
          Re-enable
        </Button>
      )}
      <Button
        size="xs"
        variant="primary"
        className={TOUCH}
        disabled={phase === 'waiting' || !usage.actionable}
        loading={usage.pending}
        aria-label={
          phase === 'waiting' ? 'Continue (available after the usage limit resets)' : 'Continue'
        }
        onClick={usage.continueNow}
      >
        <Play className="w-3 h-3" aria-hidden />
        Continue
      </Button>
      <span className="sr-only">{blocked ? '' : USAGE_LIMIT_WINDOW_LABEL.session}</span>
    </div>
  )
}

function InterruptedCard({ stop }: { stop: SessionRecovery['stop'] }) {
  if (stop.offeredTurnItemId === null && !stop.failed && !stop.pending) return null
  return (
    <div className={CARD} role="group" aria-label="Chat interrupted">
      <RotateCcw className="w-3.5 h-3.5 text-warning shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="font-medium">Nexora stopped this turn</div>
        <div className="text-muted-foreground" role="status" aria-live="polite">
          {stop.failed
            ? 'Couldn’t continue this chat. Try again, or send a message.'
            : 'Continue, and the agent first checks whether its last step finished.'}
        </div>
      </div>
      <Button
        size="xs"
        variant="primary"
        className={TOUCH}
        disabled={stop.offeredTurnItemId === null}
        loading={stop.pending && !stop.failed}
        onClick={stop.continueNow}
      >
        <Play className="w-3 h-3" aria-hidden />
        Continue
      </Button>
      {stop.failed && (
        <IconButton
          label="Dismiss continue error"
          size="xs"
          className={TOUCH_ICON}
          onClick={stop.dismissFailure}
        >
          <X className="w-3.5 h-3.5" aria-hidden />
        </IconButton>
      )}
    </div>
  )
}

function ResumeCard({ resume }: { resume: SessionRecovery['resume'] }) {
  const failedOnly = !resume.offered && resume.failure !== null
  if (!resume.offered && !failedOnly) return null
  return (
    <div
      className={CARD}
      role="group"
      aria-label={failedOnly ? 'Resume failed after restart' : 'Resume after restart'}
    >
      <RotateCcw className="w-3.5 h-3.5 text-warning shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="font-medium">
          {failedOnly ? 'Couldn’t resume this chat' : 'Interrupted by a host restart'}
        </div>
        <div className="text-muted-foreground" role={resume.error || failedOnly ? 'alert' : 'status'}>
          {resume.error ??
            (failedOnly
              ? resume.failure?.retryable
                ? 'The agent did not carry on after the host restarted. Try again, or send a message.'
                : 'The agent did not carry on after the host restarted. Send a message to continue.'
              : 'Resume this chat where it left off.')}
        </div>
      </div>
      {(!failedOnly || resume.failure?.retryable) && (
        <Button
          size="xs"
          variant="primary"
          className={TOUCH}
          loading={resume.pending}
          disabled={resume.pending}
          onClick={resume.resumeNow}
        >
          {failedOnly ? 'Retry' : 'Resume'}
        </Button>
      )}
      <IconButton
        label={failedOnly ? 'Dismiss resume failure' : 'Dismiss resume offer'}
        size="xs"
        className={TOUCH_ICON}
        disabled={resume.pending}
        onClick={resume.dismiss}
      >
        <X className="w-3.5 h-3.5" aria-hidden />
      </IconButton>
    </div>
  )
}

/** Usage-limit, interrupted-turn and restart-resume cards, shown above the composer. */
export const RecoveryCards = memo(function RecoveryCards({
  recovery
}: {
  recovery: SessionRecovery
}) {
  return (
    <div className="px-3 sm:px-5 shrink-0 empty:hidden">
      <ResumeCard resume={recovery.resume} />
      {recovery.usage.cut ? (
        <UsageLimitCard usage={recovery.usage} />
      ) : (
        <InterruptedCard stop={recovery.stop} />
      )}
    </div>
  )
})
