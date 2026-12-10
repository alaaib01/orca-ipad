import { useEffect } from 'react';
import { forkApi } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { useConnectionStore } from '@/state/connectionStore';
import { useAgentStatusStore } from '@/state/hostSessionSync';
import { useUiStore } from '@/state/uiStore';
import { useWorkbenchStore } from '@/state/workbenchStore';
import {
  RUN_COMPLETION_REASON,
  deriveRunLiveState,
  planRunTabs,
  runEndOutcome,
  type RunEndOutcome,
} from './runLiveState';

/** Fired on `window` after a run's outcome is recorded; `detail` is `PlanRunEndedDetail`. */
export const PLAN_RUN_ENDED_EVENT = 'orca:plan-run-ended';

export interface PlanRunEndedDetail {
  planId: string;
  runId: string;
  taskId?: string;
  outcome: RunEndOutcome;
  /** The run tab's title ("Task: …" or "Plan: …"). */
  title: string;
}

const RECORDED_STORAGE_KEY = 'orca:plan-runs-recorded:v1';
const MAX_RECORDED = 300;
const MAX_ATTEMPTS = 3;
const TICK_MS = 5_000;

let recorded: string[] | null = null;

function recordedRuns(): string[] {
  if (recorded) return recorded;
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECORDED_STORAGE_KEY) ?? '[]');
    recorded = Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    recorded = [];
  }
  return recorded;
}

/** Remembers a handled run across reloads, so a reopened tab does not record it again. */
function markRecorded(runId: string): void {
  recorded = [...recordedRuns().filter((id) => id !== runId), runId].slice(-MAX_RECORDED);
  try {
    localStorage.setItem(RECORDED_STORAGE_KEY, JSON.stringify(recorded));
  } catch {
    // Quota or private mode: the in-memory list still covers this session.
  }
}

const OUTCOME_TITLE: Record<RunEndOutcome, string> = {
  done: 'Plan run finished',
  failed: 'Plan run failed',
  stopped: 'Plan run stopped',
};

/**
 * Mounts once in `AppShell`. Follows every run the Plans page launched on this device (tabs stamped
 * with `planRunId`) and records its outcome with `runUpdate` once the agent's turn ends, then
 * notifies (when the pet's system notifications are on) and fires `PLAN_RUN_ENDED_EVENT`.
 */
export function usePlanRunWatcher(): void {
  const connStatus = useConnectionStore((s) => s.status);

  useEffect(() => {
    if (connStatus !== 'connected') return;
    const inflight = new Set<string>();
    const failures = new Map<string, number>();

    const check = () => {
      const wb = useWorkbenchStore.getState();
      const tabs = planRunTabs([wb.panes, ...Object.values(wb.workspaces).map((w) => w.panes)]);
      if (tabs.size === 0) return;
      const done = new Set(recordedRuns());
      const sessions = useAgentStatusStore.getState().sessions;
      const now = Date.now();
      for (const [runId, { tab, meta }] of tabs) {
        if (done.has(runId) || inflight.has(runId)) continue;
        const signal =
          tab.kind === 'agent-session' && tab.sessionId
            ? (sessions.find((s) => s.sessionId === tab.sessionId) ?? null)
            : null;
        const running = { outcome: 'running' as const, startedAt: meta.planRunStartedAt };
        const outcome = runEndOutcome(running, deriveRunLiveState(running, tab, signal, now));
        if (!outcome) continue;
        inflight.add(runId);
        forkApi.plans
          .runUpdate(meta.planId, runId, {
            outcome,
            endedAt: now,
            completionReason: RUN_COMPLETION_REASON[outcome],
          })
          .then(() => {
            markRecorded(runId);
            const detail: PlanRunEndedDetail = {
              planId: meta.planId,
              runId,
              outcome,
              title: tab.title,
              ...(meta.taskId ? { taskId: meta.taskId } : {}),
            };
            window.dispatchEvent(new CustomEvent(PLAN_RUN_ENDED_EVENT, { detail }));
            if (useUiStore.getState().petSettings.nativeNotifications) {
              void nativeBridge.sendLocalNotification({
                id: `orca-plan-run-${runId}`,
                title: OUTCOME_TITLE[outcome],
                body:
                  outcome === 'done'
                    ? `${tab.title}. Add evidence in Plans to close the task.`
                    : tab.title,
                worktreeId: tab.worktreeId,
              });
            }
          })
          .catch(() => {
            // A run the host does not hold (read-only project, failed runAdd) stops being retried.
            const n = (failures.get(runId) ?? 0) + 1;
            failures.set(runId, n);
            if (n >= MAX_ATTEMPTS) markRecorded(runId);
          })
          .finally(() => inflight.delete(runId));
      }
    };

    const unsubWorkbench = useWorkbenchStore.subscribe(check);
    const unsubStatus = useAgentStatusStore.subscribe(check);
    const timer = window.setInterval(check, TICK_MS);
    check();
    return () => {
      unsubWorkbench();
      unsubStatus();
      window.clearInterval(timer);
    };
  }, [connStatus]);
}
