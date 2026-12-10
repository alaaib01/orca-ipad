/**
 * Review Deck model: one card per change block of a file (changes closer than 2 × context lines
 * share a card, as in a unified diff). A discarded card is reverted in the working copy; kept
 * cards stay and get staged. Pure, so it runs under node tests.
 */

import { diffLineOps, type LineDiffOp } from '@/rpc';

export const REVIEW_CONTEXT_LINES = 3;

export interface ReviewHunk {
  /** Position within its file, from 0. */
  index: number;
  /** First old/new line number the card shows. */
  oldStart: number;
  newStart: number;
  added: number;
  removed: number;
  /** The change with up to `REVIEW_CONTEXT_LINES` unchanged lines around it. */
  lines: LineDiffOp[];
}

export interface FileReview {
  path: string;
  /** The file content the review was built from (the working copy); applying checks it is unchanged. */
  modified: string;
  ops: LineDiffOp[];
  hunks: ReviewHunk[];
  /** For each op, the hunk it belongs to; -1 for unchanged lines outside every hunk. */
  hunkOfOp: number[];
}

function splitLines(text: string): string[] {
  return text === '' ? [] : text.split('\n');
}

export function buildFileReview(
  path: string,
  original: string,
  modified: string,
  context = REVIEW_CONTEXT_LINES,
): FileReview {
  const ops = original === modified ? [] : diffLineOps(splitLines(original), splitLines(modified));
  const ranges: Array<[number, number]> = [];
  ops.forEach((op, idx) => {
    if (op.type === ' ') return;
    const start = Math.max(0, idx - context);
    const end = Math.min(ops.length - 1, idx + context);
    const prev = ranges[ranges.length - 1];
    if (prev && start <= prev[1] + 1) prev[1] = Math.max(prev[1], end);
    else ranges.push([start, end]);
  });
  const hunkOfOp = ops.map(() => -1);
  const hunks = ranges.map(([start, end], index): ReviewHunk => {
    const lines = ops.slice(start, end + 1);
    for (let i = start; i <= end; i++) hunkOfOp[i] = index;
    const first = lines[0];
    return {
      index,
      oldStart: first ? (first.type === '+' ? first.oldLine + 1 : first.oldLine) : 0,
      newStart: first ? (first.type === '-' ? first.newLine + 1 : first.newLine) : 0,
      added: lines.filter((l) => l.type === '+').length,
      removed: lines.filter((l) => l.type === '-').length,
      lines,
    };
  });
  return { path, modified, ops, hunks, hunkOfOp };
}

/** The working copy with every hunk in `discarded` put back to the original text. */
export function contentWithDecisions(review: FileReview, discarded: ReadonlySet<number>): string {
  const out: string[] = [];
  review.ops.forEach((op, idx) => {
    const reverted = discarded.has(review.hunkOfOp[idx] ?? -1);
    if (op.type === ' ') out.push(op.line);
    else if (op.type === '-' && reverted) out.push(op.line);
    else if (op.type === '+' && !reverted) out.push(op.line);
  });
  return out.join('\n');
}

export type HunkDecision = 'keep' | 'discard';

export interface FilePlan {
  path: string;
  /** stage: keep everything; discard: drop the whole file (git restore, or delete a new file);
   * partial: write the working copy with the discarded hunks reverted, then stage the rest. */
  action: 'stage' | 'discard' | 'partial' | 'none';
  kept: number;
  discarded: number;
}

/** What applying the decisions does to one file; undecided hunks leave the file untouched. */
export function planForFile(review: FileReview, decisions: ReadonlyMap<number, HunkDecision>): FilePlan {
  const total = review.hunks.length;
  let kept = 0;
  let discarded = 0;
  for (const h of review.hunks) {
    const d = decisions.get(h.index);
    if (d === 'keep') kept++;
    else if (d === 'discard') discarded++;
  }
  const action =
    total === 0 || kept + discarded < total
      ? 'none'
      : discarded === 0
        ? 'stage'
        : kept === 0
          ? 'discard'
          : 'partial';
  return { path: review.path, action, kept, discarded };
}
