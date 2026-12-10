const STORAGE_KEY = 'orca-ipad.sidebar.worktreeExpanded';

export type WorktreeExpansion = Record<string, boolean>;

export function readWorktreeExpansion(): WorktreeExpansion {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: WorktreeExpansion = {};
    for (const [id, v] of Object.entries(parsed)) if (typeof v === 'boolean') out[id] = v;
    return out;
  } catch {
    return {};
  }
}

export function writeWorktreeExpansion(state: WorktreeExpansion): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage unavailable (private mode, quota): the toggle just lasts for this session.
  }
}

/** The user's stored toggle wins; otherwise a worktree with active sessions starts expanded. */
export function isWorktreeExpanded(
  stored: WorktreeExpansion,
  worktreeId: string,
  sessionCount: number
): boolean {
  const v = stored[worktreeId];
  return typeof v === 'boolean' ? v : sessionCount > 0;
}

/** Short relative time ("now", "5m", "3h", "2d") for a millisecond timestamp. */
export function formatRelativeShort(ts: number, now: number = Date.now()): string {
  const s = Math.max(0, Math.floor((now - ts) / 1000));
  if (s < 60) return 'now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}
