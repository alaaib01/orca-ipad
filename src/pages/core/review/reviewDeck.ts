import type { ReviewHunk } from './reviewHunks';

/** One card: a change block of a file, or the whole file when `hunkIdx` is null. */
export interface ReviewCard {
  fileIdx: number;
  hunkIdx: number | null;
  total?: number;
}

export function cardKey(card: Pick<ReviewCard, 'fileIdx' | 'hunkIdx'>): string {
  return `${card.fileIdx}:${card.hunkIdx ?? 'file'}`;
}

const MAX_NOTE_LINES = 24;

/** The message that sends review notes to an agent chat: each note with the lines it is about. */
export function notesMessage(
  entries: ReadonlyArray<{ path: string; note: string; hunk?: ReviewHunk }>,
): string {
  const parts = entries.map((e, i) => {
    const where = e.hunk ? `${e.path}:${e.hunk.newStart}` : e.path;
    const head = `${i + 1}. ${where}: ${e.note}`;
    if (!e.hunk) return head;
    const lines = e.hunk.lines.slice(0, MAX_NOTE_LINES).map((l) => `${l.type}${l.line}`);
    if (e.hunk.lines.length > MAX_NOTE_LINES) lines.push(`… ${e.hunk.lines.length - MAX_NOTE_LINES} more lines`);
    return `${head}\n\`\`\`diff\n${lines.join('\n')}\n\`\`\``;
  });
  return `Review notes on your changes (from Review Deck). Please address each one:\n\n${parts.join('\n\n')}`;
}
