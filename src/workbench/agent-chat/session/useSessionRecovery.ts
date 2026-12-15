import { useCallback, useEffect, useMemo, useState } from 'react'
import { agentApi, orcaRpc } from '@/rpc'
import { useConnectionStore } from '@/state'
import {
  CONTINUE_INTERRUPTED_CAPABILITIES,
  NO_ATTEMPT,
  RESTART_RESUME_PHONE_CAPABILITY,
  SEND_USAGE_LIMIT_CONTINUATION_CAPABILITY,
  USAGE_LIMIT_CONTINUE_MESSAGE,
  capabilityState,
  continueAccepted,
  continueOutcomeAccepted,
  failAttempt,
  interruptedContinueState,
  latestStopCut,
  latestUsageLimitCut,
  isMethodNotFound,
  restartCardFor,
  sortJournal,
  type InterruptedAttempt,
  type RestartFailure,
  type StopCut,
  type SubmissionLike,
  type UsageLimitCut
} from './continuation'
import {
  USAGE_LIMIT_AUTO_CONTINUE_CAPABILITY,
  usageLimitAutoView,
  type UsageLimitAutoKind,
  type UsageLimitContinuePublished
} from './usageLimitAutoContinue'

export interface UseSessionRecoveryArgs {
  sessionId: string | null
  connected: boolean
  /** Bumps whenever the journal map changed. */
  journalVersion: number
  readJournal: () => Iterable<unknown>
  readSubmissions: () => Iterable<unknown>
  /** A turn runs (or the host may take none): Continue is not offered. */
  working: boolean
  /** A send of this chat is still pending/unconfirmed. */
  sendPending: boolean
  /** The chat's own send, for a usage-limit Continue (an ordinary message). */
  sendContinue: (text: string, turnItemId: string) => Promise<void>
  /** This chat's `usageLimitContinue` from the host status stream (null when absent). */
  usageLimitContinue?: UsageLimitContinuePublished | null
}

export interface SessionRecovery {
  stop: {
    cut: StopCut | null
    /** Set while Continue is offered. */
    offeredTurnItemId: string | null
    /** The host has no Continue for this chat (capability missing). */
    unavailable: boolean
    pending: boolean
    failed: boolean
    continueNow: () => void
    dismissFailure: () => void
  }
  usage: {
    cut: UsageLimitCut | null
    /** Continue can be sent now (nothing pending, no turn running). */
    actionable: boolean
    pending: boolean
    failed: boolean
    continueNow: () => void
    dismissFailure: () => void
    /** When manual Continue applies: the cut's reset, earlier after an account switch (host `continueAt`). */
    continueAt: number | undefined
    /** The account the chat moved to, itself out of quota until `continueAt`. */
    limitedAccount: string | undefined
    /** The host's automatic continue (capability `agent-session.usage-limit-auto-continue.v1`); null hides it. */
    auto: {
      kind: UsageLimitAutoKind
      /** When Orca continues on its own. */
      scheduledAt: number | undefined
      busy: 'cancel' | 'resume' | null
      error: string | null
      cancel: () => void
      reEnable: () => void
    } | null
  }
  resume: {
    offered: boolean
    /** A resume the host recorded as failed (shown when nothing is offered): Retry is `resumeNow`. */
    failure: RestartFailure | null
    pending: boolean
    error: string | null
    resumeNow: () => void
    dismiss: () => void
  }
}

const serverCapsKnown = (): boolean => orcaRpc.serverCapabilities.size > 0

export function useSessionRecovery(args: UseSessionRecoveryArgs): SessionRecovery {
  const { sessionId, connected, journalVersion, working, sendPending, sendContinue } = args
  const usageLimitContinue = args.usageLimitContinue ?? null
  const { readJournal, readSubmissions } = args

  const { items, submissions } = useMemo(() => {
    void journalVersion
    return {
      items: sortJournal(readJournal()),
      submissions: Array.from(readSubmissions()).filter(
        (s): s is SubmissionLike => typeof s === 'object' && s !== null
      )
    }
  }, [journalVersion, readJournal, readSubmissions])

  const stopCut = useMemo(() => latestStopCut(items, submissions), [items, submissions])
  // Retained across unconfirmed pending sends so the card stays (controls disabled).
  const usageCut = useMemo(
    () => latestUsageLimitCut(items, submissions, { ignoreUnconfirmedPending: true }),
    [items, submissions]
  )

  /* ---- Orca-stop interruption: agentSession.continueInterrupted ---- */
  const [attempt, setAttempt] = useState<InterruptedAttempt>(NO_ATTEMPT)
  const [restartPending, setRestartPending] = useState(false)
  useEffect(() => {
    setAttempt(NO_ATTEMPT)
  }, [sessionId])
  const continueCapability = capabilityState(
    (c) => orcaRpc.hasServerCapability(c),
    CONTINUE_INTERRUPTED_CAPABILITIES,
    serverCapsKnown()
  )
  const { offeredTurnItemId, failed: stopFailed } = interruptedContinueState({
    capability: connected ? continueCapability : 'unknown',
    cut: stopCut,
    isWorking: working,
    resuming: restartPending,
    attempt
  })
  const continueInterruptedNow = useCallback(() => {
    if (!sessionId || offeredTurnItemId === null) return
    const turnItemId = offeredTurnItemId
    setAttempt({ asked: turnItemId, failedOn: null })
    void continueAccepted(agentApi.continueInterrupted(sessionId, turnItemId)).then((ok) => {
      if (!ok) setAttempt((cur) => failAttempt(cur, turnItemId))
    })
  }, [sessionId, offeredTurnItemId])

  /* ---- Usage limit: Continue is an ordinary send that names the stopped turn ---- */
  const [usageFailedOn, setUsageFailedOn] = useState<string | null>(null)
  const [usageSending, setUsageSending] = useState(false)
  useEffect(() => {
    setUsageFailedOn(null)
    setUsageSending(false)
  }, [sessionId])
  /* ---- Host auto-continue: the host sends at the reset; Cancel / Re-enable steer it ---- */
  const hostInfo = useConnectionStore((s) => s.hostInfo)
  const autoSupported = connected && orcaRpc.hasServerCapability(USAGE_LIMIT_AUTO_CONTINUE_CAPABILITY)
  const autoView = useMemo(
    () =>
      usageCut
        ? usageLimitAutoView(autoSupported ? usageLimitContinue : null, usageCut, Date.now())
        : null,
    // `hostInfo` re-reads the capability once the host's capabilities are known.
    [usageCut, autoSupported, usageLimitContinue, hostInfo]
  )
  const [autoBusy, setAutoBusy] = useState<'cancel' | 'resume' | null>(null)
  const [autoError, setAutoError] = useState<string | null>(null)
  useEffect(() => {
    setAutoBusy(null)
    setAutoError(null)
  }, [sessionId, usageCut?.turnItemId])
  const autoKind = autoView?.kind ?? null
  const runAuto = useCallback(
    (kind: 'cancel' | 'resume') => {
      const resetsAt = autoView?.resetsAt
      if (!sessionId || !usageCut || resetsAt === undefined || autoBusy !== null) return
      // Read the host's state now: the schedule may have changed since this card last rendered.
      if (kind === 'cancel' ? autoView?.state !== 'scheduled' : autoView?.state !== 'cancelled') return
      const params = { sessionId, turnItemId: usageCut.turnItemId, resetsAt }
      setAutoBusy(kind)
      setAutoError(null)
      void (kind === 'cancel'
        ? agentApi.cancelUsageLimitContinue(params)
        : agentApi.resumeUsageLimitContinue(params)
      )
        .catch(() =>
          setAutoError(
            kind === 'cancel'
              ? "Couldn’t cancel automatic continuation. Try again."
              : "Couldn’t re-enable automatic continuation. Try again."
          )
        )
        .finally(() => setAutoBusy(null))
    },
    [sessionId, usageCut, autoView, autoBusy]
  )
  const cancelAuto = useCallback(() => runAuto('cancel'), [runAuto])
  const reEnableAuto = useCallback(() => runAuto('resume'), [runAuto])

  // A scheduled continue the host cannot match against a manual one (no continuation key) would
  // run twice; the person cancels the schedule first. With the key the host deduplicates.
  const manualDuplicatesSchedule = autoKind === 'scheduled' && !hostTakesUsageContinuation()
  const usageActionable = Boolean(
    usageCut &&
      !working &&
      !sendPending &&
      !usageSending &&
      connected &&
      !manualDuplicatesSchedule
  )
  const continueUsageNow = useCallback(() => {
    if (!usageCut || !usageActionable) return
    const turnItemId = usageCut.turnItemId
    setUsageFailedOn(null)
    setUsageSending(true)
    void sendContinue(USAGE_LIMIT_CONTINUE_MESSAGE, turnItemId)
      .catch(() => setUsageFailedOn(turnItemId))
      .finally(() => setUsageSending(false))
  }, [usageCut, usageActionable, sendContinue])

  /* ---- Host restart: agentSession.restartResumable / restartContinue ---- */
  const [offered, setOffered] = useState(false)
  const [restartFailure, setRestartFailure] = useState<RestartFailure | null>(null)
  const [resumeError, setResumeError] = useState<string | null>(null)
  // The host's capabilities arrive after `connected` flips (with its status); asking before then
  // would find none and never ask again, so the offer is re-read when they become known.
  useEffect(() => {
    void hostInfo
    setOffered(false)
    setRestartFailure(null)
    setResumeError(null)
    setRestartPending(false)
    if (!connected || !sessionId || !orcaRpc.hasServerCapability(RESTART_RESUME_PHONE_CAPABILITY)) return
    let cancelled = false
    void (async () => {
      // The host continues some chats itself at launch; wait until it has reserved them so those
      // are not offered again. An older host has no such step (`method_not_found`: offer as before).
      let taken: unknown = 'unsupported'
      try {
        taken = (await agentApi.restartLaunchSettled())?.sessions ?? []
      } catch (err) {
        taken = isMethodNotFound(err) ? 'unsupported' : []
      }
      if (cancelled) return
      const res = await agentApi.restartResumable()
      if (cancelled) return
      const card = restartCardFor({ sessions: res?.sessions, failed: res?.failed, taken }, sessionId)
      setOffered(card.offered)
      setRestartFailure(card.failure)
      // Then follow the host's own continuation to its end (`until: 'settled'`) and re-read the offers: a
      // chat it continued or failed meanwhile no longer shows a stale Resume card. Any failure (an older
      // host rejects the param, a long wait times out) just leaves the card as it is.
      if (taken === 'unsupported') return
      void agentApi
        .restartLaunchSettledDone()
        .then(async () => {
          if (cancelled) return
          const again = await agentApi.restartResumable()
          if (cancelled) return
          const next = restartCardFor(
            { sessions: again?.sessions, failed: again?.failed, taken },
            sessionId
          )
          setOffered(next.offered)
          setRestartFailure(next.failure)
        })
        .catch(() => {})
    })().catch(() => {})
    return () => {
      cancelled = true
    }
  }, [connected, sessionId, hostInfo])
  // A turn that started (from any client) settles the offer.
  useEffect(() => {
    if (working) {
      setOffered(false)
      setRestartFailure(null)
    }
  }, [working])
  const resumeNow = useCallback(() => {
    if (!sessionId || restartPending) return
    setRestartPending(true)
    setResumeError(null)
    void agentApi
      .restartContinue([sessionId])
      .then((res) => {
        // A skipped or failed chat is left out of `continued`, so a missing entry is not a success.
        const continued = res?.continued?.find((c) => c.sessionId === sessionId)
        const resumed = res?.resumed?.find((c) => c.sessionId === sessionId)
        const accepted = continued
          ? continueOutcomeAccepted(continued.outcome)
          : resumed?.outcome === 'resumed'
        if (!accepted) throw new Error("Couldn't resume this chat. Try again, or send a message.")
        setOffered(false)
        setRestartFailure(null)
      })
      .catch((err: unknown) =>
        setResumeError(err instanceof Error ? err.message : "Couldn't resume this chat.")
      )
      .finally(() => setRestartPending(false))
  }, [sessionId, restartPending])
  const dismissResume = useCallback(() => {
    if (!sessionId) return
    setOffered(false)
    setRestartFailure(null)
    void agentApi.restartResumableDismiss([sessionId]).catch(() => {})
  }, [sessionId])

  return useMemo(
    () => ({
      stop: {
        cut: stopCut,
        offeredTurnItemId,
        unavailable: continueCapability === 'unsupported',
        pending: attempt.asked !== null && attempt.asked === stopCut?.turnItemId,
        failed: stopFailed,
        continueNow: continueInterruptedNow,
        dismissFailure: () => setAttempt((cur) => ({ ...cur, failedOn: null }))
      },
      usage: {
        cut: usageCut,
        actionable: usageActionable,
        pending: usageSending || sendPending,
        failed: usageFailedOn !== null && usageFailedOn === usageCut?.turnItemId,
        continueNow: continueUsageNow,
        dismissFailure: () => setUsageFailedOn(null),
        continueAt: autoView ? autoView.continueAt : usageCut?.resetsAt,
        limitedAccount: autoView?.limitedAccount,
        auto: autoView?.kind
          ? {
              kind: autoView.kind,
              scheduledAt: autoView.scheduledAt,
              busy: autoBusy,
              error: autoError,
              cancel: cancelAuto,
              reEnable: reEnableAuto
            }
          : null
      },
      resume: {
        offered: offered && !working,
        failure: working ? null : restartFailure,
        pending: restartPending,
        error: resumeError,
        resumeNow,
        dismiss: dismissResume
      }
    }),
    [
      stopCut,
      offeredTurnItemId,
      continueCapability,
      attempt,
      stopFailed,
      continueInterruptedNow,
      usageCut,
      usageActionable,
      usageSending,
      sendPending,
      usageFailedOn,
      continueUsageNow,
      autoView,
      autoBusy,
      autoError,
      cancelAuto,
      reEnableAuto,
      restartFailure,
      offered,
      working,
      restartPending,
      resumeError,
      resumeNow,
      dismissResume
    ]
  )
}

/** Whether the host takes a usage-limit continuation key; otherwise Continue is a plain message. */
export const hostTakesUsageContinuation = (): boolean =>
  orcaRpc.hasServerCapability(SEND_USAGE_LIMIT_CONTINUATION_CAPABILITY)
