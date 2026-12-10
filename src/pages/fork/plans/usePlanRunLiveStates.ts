import { useEffect, useMemo, useState } from 'react';
import { useAgentStatusStore } from '@/state/hostSessionSync';
import { useWorkbenchStore } from '@/state/workbenchStore';
import { deriveRunLiveState, planRunTabs, type RunLiveState } from './runLiveState';
import type { ForkPlanRun } from './types';

const TICK_MS = 5_000;

/** Live state of each still-running run, by run id; re-read as tabs and chat statuses change. */
export function usePlanRunLiveStates(runs: readonly ForkPlanRun[]): Record<string, RunLiveState> {
  const panes = useWorkbenchStore((s) => s.panes);
  const workspaces = useWorkbenchStore((s) => s.workspaces);
  const sessions = useAgentStatusStore((s) => s.sessions);
  const [now, setNow] = useState(() => Date.now());
  const anyRunning = runs.some((r) => r.outcome === 'running');

  // The start grace ends on its own, so tick while something is running.
  useEffect(() => {
    if (!anyRunning) return;
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, [anyRunning]);

  return useMemo(() => {
    const out: Record<string, RunLiveState> = {};
    if (!anyRunning) return out;
    const tabs = planRunTabs([panes, ...Object.values(workspaces).map((w) => w.panes)]);
    for (const run of runs) {
      if (run.outcome !== 'running') continue;
      const tab = tabs.get(run.runId)?.tab ?? null;
      const signal =
        tab?.kind === 'agent-session' && tab.sessionId
          ? (sessions.find((s) => s.sessionId === tab.sessionId) ?? null)
          : null;
      out[run.runId] = deriveRunLiveState(run, tab, signal, now);
    }
    return out;
  }, [anyRunning, runs, panes, workspaces, sessions, now]);
}
