/**
 * "While you were away": what the agents did since the user last looked, from the host's chat
 * status rows (which carry when their current status began) and the plan runs recorded meanwhile.
 * Pure, so it runs under node tests.
 */

import type { AgentSessionStatusSummary } from '@/rpc';
import { isWaiting } from '../handsfree/handsFree';

/** Away at least this long before the digest opens by itself. */
export const AWAY_MIN_MS = 15 * 60_000;

export interface AwayRunEvent {
  runId: string;
  planId: string;
  title: string;
  outcome: 'done' | 'failed' | 'stopped';
  at: number;
}

export interface AwayRow {
  session: AgentSessionStatusSummary;
  /** When its current status began, if the host said. */
  at: number | null;
}

export interface AwayDigest {
  sinceMs: number;
  awayMs: number;
  waiting: AwayRow[];
  finished: AwayRow[];
  failed: AwayRow[];
  working: number;
  runs: AwayRunEvent[];
}

function startedAt(s: AgentSessionStatusSummary): number | null {
  return typeof s.statusStartedAt === 'number' ? s.statusStartedAt : null;
}

export function buildAwayDigest(
  sinceMs: number,
  nowMs: number,
  sessions: readonly AgentSessionStatusSummary[],
  runs: readonly AwayRunEvent[],
): AwayDigest {
  const digest: AwayDigest = {
    sinceMs,
    awayMs: Math.max(0, nowMs - sinceMs),
    waiting: [],
    finished: [],
    failed: [],
    working: 0,
    runs: runs.filter((r) => r.at >= sinceMs).sort((a, b) => b.at - a.at),
  };
  for (const session of sessions) {
    const at = startedAt(session);
    if (isWaiting(session)) digest.waiting.push({ session, at });
    else if (session.status === 'working') digest.working += 1;
    else if (session.status === 'idle' && at !== null && at >= sinceMs) {
      const failed = session.turnOutcome === 'failure' || session.turnOutcome === 'interruption';
      (failed ? digest.failed : digest.finished).push({ session, at });
    }
  }
  const newest = (a: AwayRow, b: AwayRow) => (b.at ?? 0) - (a.at ?? 0);
  digest.finished.sort(newest);
  digest.failed.sort(newest);
  digest.waiting.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  return digest;
}

/** True when the digest has nothing worth interrupting for. */
export function digestIsEmpty(d: AwayDigest): boolean {
  return d.waiting.length + d.finished.length + d.failed.length + d.runs.length === 0;
}

/** "35 min", "2 h 14 min", "3 d 4 h". */
export function formatAway(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}
