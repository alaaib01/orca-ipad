import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { AlertTriangle, CheckCircle2, Hand, ListChecks, Loader2 } from 'lucide-react';
import type { AgentSessionStatusSummary } from '@/rpc';
import { Badge, Button, Modal, cn } from '@/components/ui';
import { useConnectionStore } from '@/state/connectionStore';
import { useAgentStatusStore } from '@/state/hostSessionSync';
import { useUiStore } from '@/state/uiStore';
import { useWorkbenchStore } from '@/state/workbenchStore';
import { useWorkspaceStore } from '@/state/workspaceStore';
import { PLAN_RUN_ENDED_EVENT, type PlanRunEndedDetail } from '@/pages/fork/plans/usePlanRunWatcher';
import {
  AWAY_MIN_MS,
  buildAwayDigest,
  digestIsEmpty,
  formatAway,
  type AwayDigest,
  type AwayRow,
  type AwayRunEvent,
} from './awayDigest';

const LAST_SEEN_KEY = 'orca:last-seen-at:v1';
const RUN_LOG_KEY = 'orca:away-runs:v1';
const MAX_RUN_LOG = 50;
const HEARTBEAT_MS = 30_000;
/** Time for the status snapshot to arrive after coming back before the digest is built. */
const SETTLE_MS = 4_000;

function readNumber(key: string): number | null {
  try {
    const n = Number(localStorage.getItem(key));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(LAST_SEEN_KEY, String(Date.now()));
  } catch {
    // Private mode: the digest just will not open by itself.
  }
}

function readRunLog(): AwayRunEvent[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RUN_LOG_KEY) ?? '[]');
    return Array.isArray(parsed) ? (parsed as AwayRunEvent[]) : [];
  } catch {
    return [];
  }
}

function logRun(event: AwayRunEvent): void {
  try {
    const next = [...readRunLog().filter((e) => e.runId !== event.runId), event].slice(-MAX_RUN_LOG);
    localStorage.setItem(RUN_LOG_KEY, JSON.stringify(next));
  } catch {
    // Quota: the digest leaves plan runs out.
  }
}

/** Opens the digest on demand (command palette) for a chosen start time. */
export const useAwayDigestStore = create<{ requestedSince: number | null; open: (sinceMs: number) => void; clear: () => void }>(
  (set) => ({
    requestedSince: null,
    open: (sinceMs) => set({ requestedSince: sinceMs }),
    clear: () => set({ requestedSince: null }),
  }),
);

function workspaceKey(raw?: string | null): string {
  if (!raw) return '';
  let s = raw.trim();
  if (s.startsWith('id:')) s = s.slice(3);
  if (s.startsWith('folder:')) s = s.slice(7);
  return s;
}

/**
 * Mounted once in `AppShell`. Remembers when the app was last in front (heartbeat and on hide);
 * coming back after `AWAY_MIN_MS` or more opens a summary of what changed meanwhile.
 */
export function AwayDigestSheet() {
  const connected = useConnectionStore((s) => s.status === 'connected');
  const requestedSince = useAwayDigestStore((s) => s.requestedSince);
  const clearRequest = useAwayDigestStore((s) => s.clear);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const [pendingSince, setPendingSince] = useState<number | null>(null);
  const [digest, setDigest] = useState<AwayDigest | null>(null);
  const launchChecked = useRef(false);

  // Last-seen heartbeat, the away check on return, and the plan-run log.
  useEffect(() => {
    if (!launchChecked.current) {
      launchChecked.current = true;
      const last = readNumber(LAST_SEEN_KEY);
      if (last && Date.now() - last >= AWAY_MIN_MS) setPendingSince(last);
    }
    markSeen();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') markSeen();
    }, HEARTBEAT_MS);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        markSeen();
        return;
      }
      const last = readNumber(LAST_SEEN_KEY);
      if (last && Date.now() - last >= AWAY_MIN_MS) setPendingSince(last);
      markSeen();
    };
    const onRunEnded = (event: Event) => {
      const d = (event as CustomEvent<PlanRunEndedDetail>).detail;
      if (d?.runId) logRun({ runId: d.runId, planId: d.planId, title: d.title, outcome: d.outcome, at: Date.now() });
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener(PLAN_RUN_ENDED_EVENT, onRunEnded);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener(PLAN_RUN_ENDED_EVENT, onRunEnded);
    };
  }, []);

  useEffect(() => {
    if (requestedSince !== null) {
      setPendingSince(requestedSince);
      clearRequest();
    }
  }, [clearRequest, requestedSince]);

  // Build once connected and the status snapshot had time to land; skip an empty digest
  // unless the user asked for it.
  const manual = useRef(false);
  useEffect(() => {
    if (requestedSince !== null) manual.current = true;
  }, [requestedSince]);
  useEffect(() => {
    if (pendingSince === null || !connected) return;
    const timer = window.setTimeout(() => {
      const next = buildAwayDigest(
        pendingSince,
        Date.now(),
        useAgentStatusStore.getState().sessions,
        readRunLog(),
      );
      if (!digestIsEmpty(next) || manual.current) setDigest(next);
      manual.current = false;
      setPendingSince(null);
    }, manual.current ? 0 : SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [connected, pendingSince]);

  const placeOf = useCallback(
    (s: AgentSessionStatusSummary) => {
      const w = worktrees.find((x) => x.id === workspaceKey(s.workspaceId));
      return w ? { id: w.id, name: w.displayName || w.name, path: w.path } : null;
    },
    [worktrees],
  );

  const openSession = (s: AgentSessionStatusSummary) => {
    const place = placeOf(s);
    if (place) useWorkspaceStore.getState().selectWorktree(place.id);
    useWorkbenchStore.getState().openTab({
      kind: 'agent-session',
      title: s.conversationName?.trim() || `${s.agent} · chat`,
      agentId: s.agent || 'claude',
      sessionId: s.sessionId,
      worktreeId: place?.id,
      cwd: place?.path,
    });
    useUiStore.getState().setActiveView('workbench');
    setDigest(null);
  };

  if (!digest) return null;

  const rows = (list: AwayRow[], tone: 'warning' | 'success' | 'danger') =>
    list.map(({ session, at }) => {
      const place = placeOf(session);
      const prompt = typeof session.latestPrompt === 'string' ? session.latestPrompt.trim() : '';
      return (
        <li key={session.sessionId}>
          <button
            type="button"
            onClick={() => openSession(session)}
            className="w-full text-left rounded-lg border border-border px-3 py-2 hover-surface cursor-pointer space-y-0.5"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Badge variant={tone}>{session.agent}</Badge>
              <span className="text-xs font-medium truncate flex-1">
                {session.conversationName?.trim() || place?.name || 'Chat'}
              </span>
              {at && (
                <span className="text-[10.5px] text-muted-foreground orca-tabular shrink-0">
                  {new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>
            {(place?.name || prompt) && (
              <p className="text-[11px] text-muted-foreground truncate">
                {[place?.name, prompt].filter(Boolean).join(' · ')}
              </p>
            )}
          </button>
        </li>
      );
    });

  const section = (icon: ReactNode, label: string, count: number, body: ReactNode) =>
    count > 0 ? (
      <section className="space-y-1.5">
        <h3 className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
          {icon}
          {label} · {count}
        </h3>
        <ul className="space-y-1.5">{body}</ul>
      </section>
    ) : null;

  return (
    <Modal
      open
      onClose={() => setDigest(null)}
      title={`While you were away · ${formatAway(digest.awayMs)}`}
      subtitle={`Since ${new Date(digest.sinceMs).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`}
      footer={
        <Button size="sm" variant="primary" onClick={() => setDigest(null)}>
          Got it
        </Button>
      }
    >
      <div className="space-y-4">
        {digestIsEmpty(digest) && (
          <p className="text-xs text-muted-foreground">Nothing finished, failed or waits on you since then.</p>
        )}
        {section(<Hand className="w-3.5 h-3.5 text-warning-text" />, 'Needs you', digest.waiting.length, rows(digest.waiting, 'warning'))}
        {section(<AlertTriangle className="w-3.5 h-3.5 text-destructive" />, 'Failed', digest.failed.length, rows(digest.failed, 'danger'))}
        {section(<CheckCircle2 className="w-3.5 h-3.5 text-success-text" />, 'Finished', digest.finished.length, rows(digest.finished, 'success'))}
        {section(
          <ListChecks className="w-3.5 h-3.5" />,
          'Plan runs',
          digest.runs.length,
          digest.runs.map((r) => (
            <li key={r.runId}>
              <button
                type="button"
                onClick={() => {
                  useUiStore.getState().setActiveView('fork:plans');
                  setDigest(null);
                }}
                className="w-full flex items-center gap-2 text-left rounded-lg border border-border px-3 py-2 hover-surface cursor-pointer"
              >
                <Badge variant={r.outcome === 'done' ? 'success' : r.outcome === 'failed' ? 'danger' : 'neutral'}>
                  {r.outcome}
                </Badge>
                <span className="text-xs truncate">{r.title}</span>
              </button>
            </li>
          )),
        )}
        {digest.working > 0 && (
          <p className={cn('flex items-center gap-1.5 text-xs text-muted-foreground')}>
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> {digest.working} still working
          </p>
        )}
      </div>
    </Modal>
  );
}
