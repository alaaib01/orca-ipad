import type { BadgeVariant } from '@/components/ui';
import { safeNum, safeStr } from '../plans/types';

export const FORK_RECORD_KINDS = [
  'report',
  'deviation',
  'decision',
  'bug',
  'memory',
  'context',
  'context-pack',
  'knowledge',
] as const;

export type ForkRecordKind = (typeof FORK_RECORD_KINDS)[number];
export type ForkRecordKindFilter = 'all' | ForkRecordKind;

export interface ForkRecordAuthor {
  kind?: string;
  agent?: string;
  clientId?: string;
}

export interface ForkRecordSummary {
  id: string;
  kind: string;
  title: string;
  summary: string;
  status: string;
  version: number;
  keywords: string[];
  archived: boolean;
  placement: string;
  worktreeId: string | null;
  repoId: string | null;
  parentId: string | null;
  author: ForkRecordAuthor | null;
  createdAt: number;
  updatedAt: number;
}

export interface ForkRecordDetail extends ForkRecordSummary {
  body: string;
}

export interface ForkPlanLinkRef {
  id: string;
  title: string;
  archived: boolean;
}

export const RECORD_KIND_LABELS: Record<ForkRecordKind, string> = {
  report: 'Report',
  deviation: 'Deviation',
  decision: 'Decision',
  bug: 'Bug',
  memory: 'Memory',
  context: 'Context',
  'context-pack': 'Context Pack',
  knowledge: 'Knowledge',
};

export const RECORD_KIND_BADGE: Record<string, BadgeVariant> = {
  report: 'ai',
  deviation: 'warning',
  decision: 'unread',
  bug: 'danger',
  memory: 'neutral',
  context: 'outline',
  'context-pack': 'outline',
  knowledge: 'success',
};

export function recordKindLabel(kind: string): string {
  if (kind in RECORD_KIND_LABELS) {
    return RECORD_KIND_LABELS[kind as ForkRecordKind];
  }
  return kind || 'Record';
}

export function recordStatusDot(status: string): string {
  const s = status.toLowerCase();
  if (s === 'done' || s === 'resolved' || s === 'closed' || s === 'approved' || s === 'active') {
    return 'bg-success';
  }
  if (s === 'blocked' || s === 'failed' || s === 'error' || s === 'critical') {
    return 'bg-destructive';
  }
  if (s === 'in-progress' || s === 'pending' || s === 'open' || s === 'draft') {
    return 'bg-warning';
  }
  return 'bg-muted-foreground/60';
}

export function worktreeDisplayName(worktreeId: string | null): string | null {
  if (!worktreeId) return null;
  const stripped = worktreeId.replace(/^path:/, '');
  const parts = stripped.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? stripped;
}

/**
 * Matches desktop `linkedPlanId`: returns `parentId` if it matches a plan ID,
 * else matches the worktree folder basename (`<type>-[<ticket>-]<planId>`).
 */
export function linkedPlanId(
  record: Pick<ForkRecordSummary, 'parentId' | 'worktreeId'>,
  planIds: ReadonlySet<string>,
): string | null {
  if (record.parentId && planIds.has(record.parentId)) {
    return record.parentId;
  }
  if (!record.worktreeId?.startsWith('path:')) return null;
  const folder = worktreeDisplayName(record.worktreeId);
  if (!folder) return null;
  let match: string | null = null;
  for (const id of planIds) {
    if (folder === id || folder.endsWith(`-${id}`)) {
      if (match === null || id.length > match.length) {
        match = id;
      }
    }
  }
  return match;
}

/* -------------------------------------------------------------------------- */
/* Persisted Reading Text Scale (0.8x to 1.75x)                               */
/* -------------------------------------------------------------------------- */

export const RECORD_TEXT_SCALES = [0.8, 0.9, 1, 1.15, 1.3, 1.5, 1.75] as const;
const TEXT_SCALE_KEY = 'fork.reports.textScale';

export function readRecordTextScale(): number {
  try {
    const raw = Number(localStorage.getItem(TEXT_SCALE_KEY));
    if (Number.isFinite(raw)) {
      const nearest = RECORD_TEXT_SCALES.find((s) => Math.abs(s - raw) < 0.01);
      if (nearest !== undefined) return nearest;
    }
  } catch {
    // ignore storage errors
  }
  return 1;
}

export function saveRecordTextScale(scale: number): void {
  try {
    localStorage.setItem(TEXT_SCALE_KEY, String(scale));
  } catch {
    // ignore
  }
}

/* -------------------------------------------------------------------------- */
/* Safe Normalizers                                                           */
/* -------------------------------------------------------------------------- */

function normalizeAuthor(raw: unknown): ForkRecordAuthor | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const kind = typeof obj.kind === 'string' && obj.kind.trim() ? obj.kind.trim() : undefined;
  const agent = typeof obj.agent === 'string' && obj.agent.trim() ? obj.agent.trim() : undefined;
  const clientId =
    typeof obj.clientId === 'string' && obj.clientId.trim() ? obj.clientId.trim() : undefined;
  if (!kind && !agent && !clientId) return null;
  return { kind, agent, clientId };
}

export function normalizeRecordSummary(raw: unknown): ForkRecordSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = safeStr(obj.id).trim();
  if (!id) return null;
  const keywords = Array.isArray(obj.keywords)
    ? obj.keywords.map((k) => safeStr(k).trim()).filter(Boolean)
    : [];
  return {
    id,
    kind: safeStr(obj.kind, 'report'),
    title: safeStr(obj.title, id),
    summary: safeStr(obj.summary, ''),
    status: safeStr(obj.status, 'open'),
    version: Math.max(1, Math.floor(safeNum(obj.version, 1))),
    keywords,
    archived: Boolean(obj.archived),
    placement: safeStr(obj.placement, ''),
    worktreeId: typeof obj.worktreeId === 'string' && obj.worktreeId ? obj.worktreeId : null,
    repoId: typeof obj.repoId === 'string' && obj.repoId ? obj.repoId : null,
    parentId: typeof obj.parentId === 'string' && obj.parentId ? obj.parentId : null,
    author: normalizeAuthor(obj.author),
    createdAt: safeNum(obj.createdAt, 0),
    updatedAt: safeNum(obj.updatedAt, 0),
  };
}

export function normalizeRecordDetail(raw: unknown): ForkRecordDetail | null {
  if (!raw || typeof raw !== 'object') return null;
  const container = raw as Record<string, unknown>;
  const recRaw =
    container.record && typeof container.record === 'object' ? container.record : container;
  const summary = normalizeRecordSummary(recRaw);
  if (!summary) return null;
  const body =
    typeof (recRaw as Record<string, unknown>).body === 'string'
      ? ((recRaw as Record<string, unknown>).body as string)
      : '';
  return { ...summary, body };
}

export function formatRecordMarkdown(
  record: Pick<ForkRecordDetail, 'title' | 'summary' | 'body'>,
  bodyOverride?: string,
): string {
  const parts: string[] = [`# ${record.title}`];
  if (record.summary.trim()) {
    const quoted = record.summary
      .trim()
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
    parts.push(quoted);
  }
  const body = (bodyOverride ?? record.body).trim();
  if (body) {
    parts.push(body);
  }
  return parts.join('\n\n');
}
