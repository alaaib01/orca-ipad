/**
 * Orchestra helpers for the designer and run views: per-workflow run statistics, list
 * search/sort, which steps a validation problem names, the designer's undo history, and a
 * Markdown report of a run. Pure, so they run under node tests.
 */

import {
  formatDuration,
  stepDisplayName,
  type ForkWorkflowNode,
  type ForkWorkflowRun,
  type ForkWorkflowRunStatus,
  type ForkWorkflowTemplate,
} from './types';

export interface TemplateStats {
  runs: number;
  completed: number;
  failed: number;
  active: number;
  /** Completed share of finished runs (0..1), null before any run finished. */
  successRate: number | null;
  avgDurationMs: number | null;
  lastRun: { id: string; status: ForkWorkflowRunStatus; at: number } | null;
}

export function templateStats(runs: readonly ForkWorkflowRun[]): Map<string, TemplateStats> {
  const out = new Map<string, TemplateStats>();
  const durations = new Map<string, number[]>();
  for (const run of runs) {
    const s = out.get(run.templateId) ?? {
      runs: 0,
      completed: 0,
      failed: 0,
      active: 0,
      successRate: null,
      avgDurationMs: null,
      lastRun: null,
    };
    s.runs += 1;
    if (run.status === 'completed') s.completed += 1;
    else if (run.status === 'failed') s.failed += 1;
    else if (run.status === 'starting' || run.status === 'running') s.active += 1;
    if (run.finishedAt && run.startedAt && run.status === 'completed') {
      const list = durations.get(run.templateId) ?? [];
      list.push(run.finishedAt - run.startedAt);
      durations.set(run.templateId, list);
    }
    const at = run.startedAt || run.updatedAt;
    if (!s.lastRun || at > s.lastRun.at) s.lastRun = { id: run.id, status: run.status, at };
    out.set(run.templateId, s);
  }
  for (const [id, s] of out) {
    const finished = s.completed + s.failed;
    s.successRate = finished > 0 ? s.completed / finished : null;
    const list = durations.get(id);
    s.avgDurationMs = list?.length ? list.reduce((a, b) => a + b, 0) / list.length : null;
  }
  return out;
}

export type TemplateSort = 'recent' | 'name' | 'runs';

/** Workflows matching `query` (name, id or a step title), in the chosen order. */
export function filterTemplates(
  templates: readonly ForkWorkflowTemplate[],
  query: string,
  sort: TemplateSort,
  stats: ReadonlyMap<string, TemplateStats>,
): ForkWorkflowTemplate[] {
  const q = query.trim().toLowerCase();
  const matches = q
    ? templates.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.id.toLowerCase().includes(q) ||
          t.nodes.some((n) => stepDisplayName(n).toLowerCase().includes(q)),
      )
    : [...templates];
  const byName = (a: ForkWorkflowTemplate, b: ForkWorkflowTemplate) => a.name.localeCompare(b.name);
  if (sort === 'name') return matches.sort(byName);
  if (sort === 'runs') {
    return matches.sort((a, b) => (stats.get(b.id)?.runs ?? 0) - (stats.get(a.id)?.runs ?? 0) || byName(a, b));
  }
  const recent = (t: ForkWorkflowTemplate) => Math.max(t.updatedAt ?? 0, stats.get(t.id)?.lastRun?.at ?? 0);
  return matches.sort((a, b) => recent(b) - recent(a));
}

/** Ids of the steps a validation problem names (by id or by display name, in quotes). */
export function problemNodeIds(problems: readonly string[], nodes: readonly ForkWorkflowNode[]): Set<string> {
  const ids = new Set<string>();
  for (const p of problems) {
    for (const n of nodes) {
      if (p.includes(`"${n.id}"`) || p.includes(`"${stepDisplayName(n)}"`)) ids.add(n.id);
    }
  }
  return ids;
}

/** The first step a problem names, to jump to it. */
export function problemTarget(problem: string, nodes: readonly ForkWorkflowNode[]): string | null {
  return nodes.find((n) => problem.includes(`"${n.id}"`) || problem.includes(`"${stepDisplayName(n)}"`))?.id ?? null;
}

export const MAX_UNDO = 60;

export interface DraftHistory<T> {
  past: T[];
  future: T[];
}

/** Records `previous` before an edit; a new edit clears redo. */
export function recordEdit<T>(h: DraftHistory<T>, previous: T): DraftHistory<T> {
  return { past: [...h.past, previous].slice(-MAX_UNDO), future: [] };
}

export function undoDraft<T>(h: DraftHistory<T>, current: T): { history: DraftHistory<T>; draft: T } | null {
  const prev = h.past[h.past.length - 1];
  if (prev === undefined) return null;
  return { history: { past: h.past.slice(0, -1), future: [current, ...h.future] }, draft: prev };
}

export function redoDraft<T>(h: DraftHistory<T>, current: T): { history: DraftHistory<T>; draft: T } | null {
  const next = h.future[0];
  if (next === undefined) return null;
  return { history: { past: [...h.past, current].slice(-MAX_UNDO), future: h.future.slice(1) }, draft: next };
}

/** Snaps a canvas coordinate to the 8 px grid. */
export function snap(v: number): number {
  return Math.round(v / 8) * 8;
}

const MAX_RESULT_CHARS = 1_200;

/** A shareable Markdown report of a workflow run: status, inputs, every step's state and output. */
export function runReportMarkdown(run: ForkWorkflowRun): string {
  const lines: string[] = [
    `# ${run.templateName || run.templateId}: ${run.status}`,
    '',
    `- Run: \`${run.id}\` (${run.trigger})`,
    `- Started: ${new Date(run.startedAt).toISOString()}`,
    `- Duration: ${formatDuration(run.startedAt, run.finishedAt)}`,
  ];
  if (run.objective?.trim()) lines.push(`- Objective: ${run.objective.trim()}`);
  if (run.error) lines.push(`- Error: ${run.error}`);
  const inputs = Object.entries(run.inputs ?? {});
  if (inputs.length) {
    lines.push('', '## Inputs', '');
    for (const [k, v] of inputs) lines.push(`- \`${k}\`: ${v}`);
  }
  lines.push('', '## Steps', '', '| Step | Type | Status |', '| --- | --- | --- |');
  for (const node of run.template.nodes) {
    const state = run.nodes[node.id];
    lines.push(`| ${stepDisplayName(node).replace(/\|/g, '\\|')} | ${node.type} | ${state?.status ?? 'waiting'} |`);
  }
  for (const node of run.template.nodes) {
    const state = run.nodes[node.id];
    const text = (state?.error || state?.result || '').trim();
    if (!text) continue;
    const clipped = text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}…` : text;
    lines.push('', `### ${stepDisplayName(node)}${state?.error ? ' (error)' : ''}`, '', clipped);
  }
  return `${lines.join('\n')}\n`;
}
