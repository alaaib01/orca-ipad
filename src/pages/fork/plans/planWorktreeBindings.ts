/**
 * Plan → worktree bindings, recorded when the Plans page creates a plan
 * worktree so a later rename of the branch does not break the match.
 *
 * The host sidecar contract has no op to store worktree ids yet, so the
 * binding lives in localStorage (bounded); branch-name matching remains the
 * fallback for worktrees created elsewhere.
 */

export const PLAN_WORKTREE_BINDINGS_STORAGE_KEY = 'orca:plan-worktree-bindings:v1';
export const MAX_BOUND_PLANS = 200;

/** planId → repoId → worktreeId. Insertion order = recency (oldest first). */
export type PlanWorktreeBindings = Record<string, Record<string, string>>;

export interface PlanWorktreeCandidate {
  id: string;
  repoId: string;
  branch?: string | null;
  name?: string | null;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadPlanWorktreeBindings(): PlanWorktreeBindings {
  const raw = storage()?.getItem(PLAN_WORKTREE_BINDINGS_STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: PlanWorktreeBindings = {};
    for (const [planId, repos] of Object.entries(parsed as Record<string, unknown>)) {
      if (!repos || typeof repos !== 'object' || Array.isArray(repos)) continue;
      const clean: Record<string, string> = {};
      for (const [repoId, wtId] of Object.entries(repos as Record<string, unknown>)) {
        if (typeof wtId === 'string' && wtId) clean[repoId] = wtId;
      }
      if (Object.keys(clean).length > 0) out[planId] = clean;
    }
    return out;
  } catch {
    return {};
  }
}

export function bindPlanWorktree(planId: string, repoId: string, worktreeId: string): void {
  if (!planId || !repoId || !worktreeId) return;
  const all = loadPlanWorktreeBindings();
  const repos = { ...(all[planId] ?? {}), [repoId]: worktreeId };
  delete all[planId];
  all[planId] = repos;
  const planIds = Object.keys(all);
  for (const stale of planIds.slice(0, Math.max(0, planIds.length - MAX_BOUND_PLANS))) {
    delete all[stale];
  }
  try {
    storage()?.setItem(PLAN_WORKTREE_BINDINGS_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Quota or private mode: branch matching still works.
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * How well a branch/name refers to the plan: 4 when its last segment is the plan id, 3 when it
 * holds the id as a whole token, 2 when its last segment is the title slug, 1 when it holds the
 * slug as a whole token, 0 otherwise. Token bounds keep `pl-4` off `feat/pl-42`.
 */
function planBranchScore(branch: string, planKey: string, slug: string, slugCut: boolean): number {
  const last = branch.slice(branch.lastIndexOf('/') + 1);
  if (last === planKey) return 4;
  if (new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(planKey)}(?![a-z0-9])`).test(branch)) return 3;
  if (slug.length < 4) return 0;
  if (last === slug) return 2;
  // A slug cut at the length limit may end mid-word, so only its start must sit on a boundary.
  const end = slugCut ? '' : '(?![a-z0-9])';
  return new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(slug)}${end}`).test(branch) ? 1 : 0;
}

/**
 * The plan's worktree in `repoId`: the recorded binding when that worktree
 * still exists, otherwise the one whose branch/name best names the plan id or
 * title slug. A tie at the best score is ambiguous and returns null, so a run
 * never starts in another plan's worktree.
 */
export function findPlanWorktree<T extends PlanWorktreeCandidate>(
  plan: { id: string; title: string },
  repoId: string | null | undefined,
  worktrees: readonly T[],
  bindings: PlanWorktreeBindings = loadPlanWorktreeBindings(),
): T | null {
  if (!repoId) return null;
  const repoWorktrees = worktrees.filter((w) => w.repoId === repoId);
  const boundId = bindings[plan.id]?.[repoId];
  if (boundId) {
    const bound = repoWorktrees.find((w) => w.id === boundId);
    if (bound) return bound;
  }
  const planKey = plan.id.toLowerCase();
  const fullSlug = plan.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const slug = fullSlug.slice(0, 24).replace(/-$/, '');
  const slugCut = slug.length < fullSlug.length;
  let best: T | null = null;
  let bestScore = 0;
  let tied = false;
  for (const w of repoWorktrees) {
    const score = planBranchScore((w.branch || w.name || '').toLowerCase(), planKey, slug, slugCut);
    if (score > bestScore) {
      best = w;
      bestScore = score;
      tied = false;
    } else if (score > 0 && score === bestScore) {
      tied = true;
    }
  }
  return tied ? null : best;
}
