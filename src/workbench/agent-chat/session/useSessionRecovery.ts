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
  restartOfferFor,
  sortJournal,
  type InterruptedAttempt,
  type StopCut,
  type SubmissionLike,
  type UsageLimitCut
} from './continuation'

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
  }
  resume: {
    offered: boolean
    pending: boolean
    error: string | null
    resumeNow: () => void
    dismiss: () => void
  }
}

const serverCapsKnown = (): boolean => orcaRpc.serverCapabilities.size > 0

export function useSessionRecovery(args: UseSessionRecoveryArgs): SessionRecovery {
  const { sessionId, connected, journalVersion, working, sendPending, sendContinue } = args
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
  const usageActionable = Boolean(usageCut && !working && !sendPending && !usageSending && connected)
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
  const [resumeError, setResumeError] = useState<string | null>(null)
  // The host's capabilities arrive after `connected` flips (with its status); asking before then
  // would find none and never ask again, so the offer is re-read when they become known.
  const hostInfo = useConnectionStore((s) => s.hostInfo)
  useEffect(() => {
    void hostInfo
    setOffered(false)
    setResumeError(null)
    setRestartPending(false)
    if (!connected || !sessionId || !orcaRpc.hasServerCapability(RESTART_RESUME_PHONE_CAPABILITY)) return
    let cancelled = false
    void agentApi
      .restartResumable()
      .then((res) => {
        if (!cancelled) setOffered(restartOfferFor(res?.sessions, sessionId))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [connected, sessionId, hostInfo])
  // A turn that started (from any client) settles the offer.
  useEffect(() => {
    if (working) setOffered(false)
  }, [working])
  const resumeNow = useCallback(() => {
    if (!sessionId || restartPending) return
    setRestartPending(true)
    setResumeError(null)
    void agentApi
      .restartContinue([sessionId])
      .then((res) => {
        const mine = res?.continued?.find((c) => c.sessionId === sessionId)
        if (!continueOutcomeAccepted(mine?.outcome)) throw new Error("Couldn't resume this chat. Try again, or send a message.")
        setOffered(false)
      })
      .catch((err: unknown) =>
        setResumeError(err instanceof Error ? err.message : "Couldn't resume this chat.")
      )
      .finally(() => setRestartPending(false))
  }, [sessionId, restartPending])
  const dismissResume = useCallback(() => {
    if (!sessionId) return
    setOffered(false)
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
        dismissFailure: () => setUsageFailedOn(null)
      },
      resume: {
        offered: offered && !working,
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
