/**
 * Live state of a plan run launched from this device, read from its workbench tab and, for chat
 * runs, the host's `agentSession.subscribeStatus` row. Runs launched elsewhere (no tab here) are
 * "untracked": their outcome is left to whoever launched them or to the user.
 */

import type { PaneTab } from '@/state/workbenchStore';
import type { ForkPlanRun } from './types';

export type RunLiveState =
  | 'starting'
  | 'working'
  | 'waiting'
  /** The agent's turn ended without a clear verdict; the user decides. */
  | 'idle'
  | 'finished'
  | 'failed'
  | 'stopped'
  | 'untracked';

export type RunEndOutcome = 'done' | 'failed' | 'stopped';

/** The parts of a chat status row this reads (see `AgentSessionStatusSummary`). */
export interface RunStatusSignal {
  status: string | null;
  turnOutcome?: unknown;
  statusStartedAt?: unknown;
  awaitsApproval?: unknown;
  awaitsBlockingQuestion?: unknown;
  awaitsAnswer?: unknown;
}

/** Metadata the Plans page stamps on a tab it opens for a run. */
export interface PlanRunTabMeta {
  planId: string;
  planRunId: string;
  planRunStartedAt: number;
  taskId?: string;
}

/** An agent may report a stale idle state before its first turn starts. */
export const RUN_START_GRACE_MS = 5_000;
/** Host and device clocks differ; a status row older than this before the launch is stale. */
const CLOCK_SKEW_MS = 60_000;

const WAITING = new Set(['attention', 'question', 'permission', 'waiting', 'blocked']);
const WORKING = new Set(['working', 'running', 'streaming']);

export function planRunMetaOf(tab: Pick<PaneTab, 'metadata'>): PlanRunTabMeta | null {
  const m = tab.metadata;
  if (!m) return null;
  const { planId, planRunId, planRunStartedAt, taskId } = m as Record<string, unknown>;
  if (typeof planId !== 'string' || !planId) return null;
  if (typeof planRunId !== 'string' || !planRunId) return null;
  if (typeof planRunStartedAt !== 'number' || !Number.isFinite(planRunStartedAt)) return null;
  return {
    planId,
    planRunId,
    planRunStartedAt,
    ...(typeof taskId === 'string' && taskId ? { taskId } : {}),
  };
}

/** Every tab in `panes` that carries a plan run, keyed by run id (first one wins). */
export function planRunTabs(
  paneSets: ReadonlyArray<Record<string, readonly PaneTab[]>>,
): Map<string, { tab: PaneTab; meta: PlanRunTabMeta }> {
  const out = new Map<string, { tab: PaneTab; meta: PlanRunTabMeta }>();
  for (const panes of paneSets) {
    for (const tabs of Object.values(panes)) {
      for (const tab of tabs) {
        const meta = planRunMetaOf(tab);
        if (meta && !out.has(meta.planRunId)) out.set(meta.planRunId, { tab, meta });
      }
    }
  }
  return out;
}

function hasValue(v: unknown): boolean {
  return v !== undefined && v !== null && v !== false;
}

/**
 * The run's live state. `tab` is its workbench tab here (null when there is none); `signal` is the
 * status row of the tab's chat session, when it is a chat run and the host has reported one.
 */
export function deriveRunLiveState(
  run: Pick<ForkPlanRun, 'outcome' | 'startedAt'>,
  tab: Pick<PaneTab, 'kind' | 'agentState' | 'sessionId'> | null,
  signal: RunStatusSignal | null,
  nowMs: number,
): RunLiveState {
  if (run.outcome === 'done') return 'finished';
  if (run.outcome === 'failed') return 'failed';
  if (run.outcome === 'stopped') return 'stopped';
  if (!tab) return 'untracked';

  const young = nowMs - run.startedAt < RUN_START_GRACE_MS;
  const startedAt = typeof signal?.statusStartedAt === 'number' ? signal.statusStartedAt : null;
  const stale = startedAt !== null && startedAt < run.startedAt - CLOCK_SKEW_MS;
  const usable = signal && !stale ? signal : null;

  if (
    usable &&
    (hasValue(usable.awaitsApproval) ||
      hasValue(usable.awaitsBlockingQuestion) ||
      hasValue(usable.awaitsAnswer))
  ) {
    return 'waiting';
  }
  const state = ((usable ? usable.status : null) ?? tab.agentState ?? '').toLowerCase();
  if (WAITING.has(state)) return 'waiting';
  if (WORKING.has(state)) return 'working';

  if (usable && state === 'idle') {
    if (young) return 'starting';
    switch (usable.turnOutcome) {
      case 'success':
        return 'finished';
      case 'failure':
      case 'interruption':
        return 'failed';
      case 'cancellation':
        return 'stopped';
      default:
        return 'idle';
    }
  }
  // Terminal agents report their own status; only an explicit "done" counts as finished.
  if (state === 'done') return 'finished';
  if (young || state === '') return 'starting';
  return 'idle';
}

/** The outcome to record for a run still marked running, or null while it is not over. */
export function runEndOutcome(
  run: Pick<ForkPlanRun, 'outcome'>,
  state: RunLiveState,
): RunEndOutcome | null {
  if (run.outcome && run.outcome !== 'running') return null;
  if (state === 'finished') return 'done';
  if (state === 'failed') return 'failed';
  if (state === 'stopped') return 'stopped';
  return null;
}

/** The host's completion reason for each outcome (`FORK_COMPLETION_REASONS`). */
export const RUN_COMPLETION_REASON: Record<RunEndOutcome, string> = {
  done: 'completed',
  failed: 'error',
  stopped: 'user_stop',
};

export const RUN_LIVE_LABEL: Record<RunLiveState, string> = {
  starting: 'starting',
  working: 'working',
  waiting: 'needs input',
  idle: 'idle',
  finished: 'done',
  failed: 'failed',
  stopped: 'stopped',
  untracked: 'running',
};
