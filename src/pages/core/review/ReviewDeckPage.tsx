import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  GitCommitHorizontal,
  Layers3,
  MessageSquarePlus,
  Send,
  Sparkles,
  Trash2,
  Undo2,
} from 'lucide-react';
import { agentApi, filesApi, gitApi, type GitStatusEntry } from '@/rpc';
import { Badge, Button, EmptyState, LoadingState, cn } from '@/components/ui';
import { nativeBridge } from '@/native/bridge';
import { useAgentStatusStore } from '@/state/hostSessionSync';
import { useConnectionStore } from '@/state/connectionStore';
import { useWorkspaceStore } from '@/state/workspaceStore';
import { PageFrame } from '../../PageShell';
import {
  buildFileReview,
  contentWithDecisions,
  planForFile,
  type FileReview,
  type HunkDecision,
} from './reviewHunks';
import { cardKey, notesMessage, type ReviewCard } from './reviewDeck';

/** Past this many change blocks a file is reviewed as one card. */
const MAX_HUNKS_PER_FILE = 60;
const SWIPE_PX = 90;

interface DeckFile {
  entry: GitStatusEntry;
  /** Null for a file reviewed as a whole (new, binary, very large or unreadable). */
  review: FileReview | null;
  wholeReason?: string;
}

interface ApplyResult {
  path: string;
  outcome: 'staged' | 'discarded' | 'partial' | 'skipped' | 'changed' | 'failed';
  detail?: string;
}

function worktreeSelector(id: string | null, path: string | null): string | null {
  return path || (id ? `id:${id}` : null);
}

function normalizeWorkspace(raw?: string | null): string {
  if (!raw) return '';
  let s = raw.trim();
  if (s.startsWith('id:')) s = s.slice(3);
  if (s.startsWith('folder:')) s = s.slice(7);
  return s;
}

/**
 * Review Deck: the active worktree's unstaged changes as one swipeable card per change block.
 * Keep (swipe right) stages it, Discard (swipe left) reverts it in the working copy, a note goes
 * back to an agent chat; then commit what was kept.
 */
export function ReviewDeckPage() {
  const connStatus = useConnectionStore((s) => s.status);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const sessions = useAgentStatusStore((s) => s.sessions);
  const worktree = worktreeSelector(activeWorktreeId, activeWorktreePath);
  const worktreeName = worktrees.find((w) => w.id === activeWorktreeId)?.displayName ??
    worktrees.find((w) => w.id === activeWorktreeId)?.name ?? null;

  const [files, setFiles] = useState<DeckFile[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<Map<string, HunkDecision>>(new Map());
  const [notes, setNotes] = useState<Map<string, string>>(new Map());
  const [history, setHistory] = useState<string[]>([]);
  const [noteDraft, setNoteDraft] = useState<string | null>(null);
  const [dragX, setDragX] = useState(0);
  const [applying, setApplying] = useState(false);
  const [results, setResults] = useState<ApplyResult[] | null>(null);
  const [commitMsg, setCommitMsg] = useState('');
  const [committing, setCommitting] = useState(false);
  const [committed, setCommitted] = useState<string | null>(null);
  const [notesSessionId, setNotesSessionId] = useState('');
  const [notesSent, setNotesSent] = useState(false);
  const dragStart = useRef<number | null>(null);
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    if (!worktree || connStatus !== 'connected') return;
    const seq = ++loadSeq.current;
    setLoading(true);
    setError(null);
    setResults(null);
    setCommitted(null);
    setNotesSent(false);
    setDecisions(new Map());
    setNotes(new Map());
    setHistory([]);
    try {
      const status = await gitApi.status(worktree);
      const entries = status.entries.filter((e) => !e.staged && e.area !== 'conflicted');
      const loaded = await Promise.all(
        entries.map(async (entry): Promise<DeckFile> => {
          if (entry.area === 'untracked' || entry.status === '?') {
            return { entry, review: null, wholeReason: 'New file' };
          }
          try {
            const diff = await gitApi.diff(worktree, entry.path, false);
            if (diff.kind !== 'text' || diff.binary) {
              return { entry, review: null, wholeReason: diff.binary ? 'Binary file' : 'Whole-file change' };
            }
            const review = buildFileReview(entry.path, diff.originalContent ?? '', diff.modifiedContent ?? '');
            if (review.hunks.length === 0) return { entry, review: null, wholeReason: 'Mode or rename only' };
            if (review.hunks.length > MAX_HUNKS_PER_FILE) {
              return { entry, review: null, wholeReason: `${review.hunks.length} change blocks` };
            }
            return { entry, review };
          } catch {
            return { entry, review: null, wholeReason: 'Diff unavailable' };
          }
        }),
      );
      if (seq === loadSeq.current) setFiles(loaded);
    } catch (err) {
      if (seq === loadSeq.current) setError(err instanceof Error ? err.message : 'Failed to load changes');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [connStatus, worktree]);

  useEffect(() => {
    setFiles(null);
    void load();
  }, [load]);

  const cards = useMemo<ReviewCard[]>(() => {
    if (!files) return [];
    return files.flatMap((f, fileIdx): ReviewCard[] =>
      f.review
        ? f.review.hunks.map((h) => ({ fileIdx, hunkIdx: h.index, total: f.review!.hunks.length }))
        : [{ fileIdx, hunkIdx: null, total: 1 }],
    );
  }, [files]);

  const current = cards.find((c) => !decisions.has(cardKey(c))) ?? null;
  const decidedCount = decisions.size;

  const decide = useCallback(
    (decision: HunkDecision) => {
      if (!current) return;
      const key = cardKey(current);
      setDecisions((prev) => new Map(prev).set(key, decision));
      setHistory((prev) => [...prev, key]);
      setDragX(0);
      nativeBridge.haptic(decision === 'keep' ? 'success' : 'medium');
    },
    [current],
  );

  const undo = useCallback(() => {
    setHistory((prev) => {
      const last = prev[prev.length - 1];
      if (!last) return prev;
      setDecisions((d) => {
        const next = new Map(d);
        next.delete(last);
        return next;
      });
      return prev.slice(0, -1);
    });
  }, []);

  // Arrow keys decide, Z or Backspace undoes, N adds a note (hardware keyboard).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (noteDraft !== null || results) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (e.key === 'ArrowRight') decide('keep');
      else if (e.key === 'ArrowLeft') decide('discard');
      else if (e.key === 'z' || e.key === 'Backspace') undo();
      else if (e.key === 'n' && current) setNoteDraft(notes.get(cardKey(current)) ?? '');
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, decide, noteDraft, notes, results, undo]);

  const worktreeSessions = useMemo(
    () => sessions.filter((s) => activeWorktreeId && normalizeWorkspace(s.workspaceId) === activeWorktreeId),
    [sessions, activeWorktreeId],
  );
  useEffect(() => {
    if (!notesSessionId && worktreeSessions[0]) setNotesSessionId(worktreeSessions[0].sessionId);
  }, [notesSessionId, worktreeSessions]);

  const apply = async () => {
    if (!worktree || !files) return;
    setApplying(true);
    setError(null);
    const out: ApplyResult[] = [];
    for (const [fileIdx, f] of files.entries()) {
      const path = f.entry.path;
      try {
        if (!f.review) {
          const d = decisions.get(cardKey({ fileIdx, hunkIdx: null }));
          if (d === 'keep') {
            await gitApi.stage(worktree, path);
            out.push({ path, outcome: 'staged' });
          } else if (d === 'discard') {
            await gitApi.discard(worktree, path);
            out.push({ path, outcome: 'discarded' });
          } else out.push({ path, outcome: 'skipped' });
          continue;
        }
        const byHunk = new Map<number, HunkDecision>();
        for (const h of f.review.hunks) {
          const d = decisions.get(cardKey({ fileIdx, hunkIdx: h.index }));
          if (d) byHunk.set(h.index, d);
        }
        const plan = planForFile(f.review, byHunk);
        if (plan.action === 'none') {
          out.push({ path, outcome: 'skipped', detail: 'not every block was decided' });
        } else if (plan.action === 'stage') {
          await gitApi.stage(worktree, path);
          out.push({ path, outcome: 'staged' });
        } else if (plan.action === 'discard') {
          await gitApi.discard(worktree, path);
          out.push({ path, outcome: 'discarded' });
        } else {
          // Never overwrite edits an agent made after the cards were dealt.
          const fresh = await gitApi.diff(worktree, path, false);
          if (fresh.kind !== 'text' || (fresh.modifiedContent ?? '') !== f.review.modified) {
            out.push({ path, outcome: 'changed', detail: 'the file changed since the review; reload' });
            continue;
          }
          const discarded = new Set([...byHunk].filter(([, d]) => d === 'discard').map(([i]) => i));
          await filesApi.write(worktree, path, contentWithDecisions(f.review, discarded));
          await gitApi.stage(worktree, path);
          out.push({ path, outcome: 'partial', detail: `${plan.kept} kept, ${plan.discarded} reverted` });
        }
      } catch (err) {
        out.push({ path, outcome: 'failed', detail: err instanceof Error ? err.message : String(err) });
      }
    }
    setResults(out);
    setApplying(false);
  };

  const noteEntries = useMemo(() => {
    if (!files) return [];
    return cards
      .filter((c) => notes.get(cardKey(c))?.trim())
      .map((c) => {
        const f = files[c.fileIdx]!;
        const hunk = c.hunkIdx !== null ? f.review?.hunks[c.hunkIdx] : undefined;
        return { path: f.entry.path, note: notes.get(cardKey(c))!.trim(), hunk };
      });
  }, [cards, files, notes]);

  const sendNotes = async () => {
    if (!notesSessionId || noteEntries.length === 0) return;
    try {
      await agentApi.send({ sessionId: notesSessionId, text: notesMessage(noteEntries), delivery: 'queue-if-active' });
      setNotesSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send notes');
    }
  };

  const commit = async () => {
    if (!worktree || !commitMsg.trim()) return;
    setCommitting(true);
    try {
      await gitApi.commit(worktree, commitMsg.trim());
      setCommitted(commitMsg.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Commit failed');
    } finally {
      setCommitting(false);
    }
  };

  const generate = async () => {
    if (!worktree) return;
    try {
      const res = await gitApi.generateCommitMessage(worktree);
      if (res?.message) setCommitMsg(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate a message');
    }
  };

  const keptCount = [...decisions.values()].filter((d) => d === 'keep').length;
  const discardCount = decidedCount - keptCount;
  const stagedSomething = results?.some((r) => r.outcome === 'staged' || r.outcome === 'partial');

  const subtitle = worktreeName ? `Unstaged changes in ${worktreeName}` : 'Unstaged changes in the active worktree';

  return (
    <PageFrame
      title="Review Deck"
      subtitle={subtitle}
      icon={<Layers3 className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
    >
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll">
        <div className="mx-auto w-full max-w-3xl px-4 py-5 space-y-4">
          {!worktree ? (
            <EmptyState icon={<Layers3 className="w-6 h-6" />} title="Pick a worktree" description="Review Deck reviews the active worktree's changes." />
          ) : files === null ? (
            loading ? <LoadingState label="Dealing the cards…" /> : null
          ) : cards.length === 0 ? (
            <EmptyState icon={<Check className="w-6 h-6" />} title="Nothing to review" description="This worktree has no unstaged changes." />
          ) : results ? (
            <section className="space-y-3">
              <div className="orca-card rounded-xl p-4 space-y-2">
                <h3 className="text-sm font-semibold">Applied</h3>
                <ul className="space-y-1 text-xs">
                  {results.map((r) => (
                    <li key={r.path} className="flex items-center gap-2">
                      <Badge
                        variant={
                          r.outcome === 'failed' || r.outcome === 'changed'
                            ? 'danger'
                            : r.outcome === 'skipped'
                              ? 'neutral'
                              : r.outcome === 'discarded'
                                ? 'warning'
                                : 'success'
                        }
                      >
                        {r.outcome}
                      </Badge>
                      <span className="truncate font-mono">{r.path}</span>
                      {r.detail && <span className="text-muted-foreground truncate">{r.detail}</span>}
                    </li>
                  ))}
                </ul>
              </div>
              {stagedSomething && !committed && (
                <div className="orca-card rounded-xl p-4 space-y-2">
                  <h3 className="text-sm font-semibold">Commit what you kept</h3>
                  <textarea
                    value={commitMsg}
                    onChange={(e) => setCommitMsg(e.target.value)}
                    rows={3}
                    placeholder="feat: …"
                    className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs font-mono"
                  />
                  <div className="flex gap-2">
                    <Button size="xs" variant="outline" icon={<Sparkles className="w-3 h-3" />} onClick={() => void generate()}>
                      Generate
                    </Button>
                    <Button
                      size="xs"
                      variant="primary"
                      loading={committing}
                      disabled={!commitMsg.trim()}
                      icon={<GitCommitHorizontal className="w-3 h-3" />}
                      onClick={() => void commit()}
                    >
                      Commit
                    </Button>
                  </div>
                </div>
              )}
              {committed && <p className="text-xs text-success-text">Committed: {committed.split('\n')[0]}</p>}
              <Button size="xs" variant="ghost" onClick={() => void load()}>
                Review again
              </Button>
            </section>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="orca-tabular font-medium text-foreground">
                  {Math.min(decidedCount + 1, cards.length)} / {cards.length}
                </span>
                <Badge variant="success">{keptCount} keep</Badge>
                <Badge variant="warning">{discardCount} discard</Badge>
                {noteEntries.length > 0 && <Badge variant="neutral">{noteEntries.length} notes</Badge>}
                <span className="ml-auto hidden md:inline">← discard · → keep · Z undo · N note</span>
              </div>
              <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                <div className="h-full bg-primary transition-all" style={{ width: `${(decidedCount / cards.length) * 100}%` }} />
              </div>

              {current ? (
                <HunkCard
                  file={files[current.fileIdx]!}
                  card={current}
                  dragX={dragX}
                  note={notes.get(cardKey(current))}
                  onPointerDown={(x) => (dragStart.current = x)}
                  onPointerMove={(x) => dragStart.current !== null && setDragX(x - dragStart.current)}
                  onPointerUp={() => {
                    dragStart.current = null;
                    if (dragX > SWIPE_PX) decide('keep');
                    else if (dragX < -SWIPE_PX) decide('discard');
                    else setDragX(0);
                  }}
                />
              ) : (
                <div className="orca-card rounded-xl p-5 space-y-3 text-center">
                  <p className="text-sm font-semibold">All {cards.length} cards decided</p>
                  <p className="text-xs text-muted-foreground">
                    Kept blocks are staged; discarded blocks are reverted in the working copy (a discarded new file is deleted).
                  </p>
                </div>
              )}

              {noteDraft !== null && current && (
                <div className="orca-card rounded-xl p-3 space-y-2">
                  <textarea
                    autoFocus
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    rows={3}
                    placeholder="What should the agent change here?"
                    className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs"
                  />
                  <div className="flex gap-2 justify-end">
                    <Button size="xs" variant="ghost" onClick={() => setNoteDraft(null)}>
                      Cancel
                    </Button>
                    <Button
                      size="xs"
                      variant="primary"
                      onClick={() => {
                        const key = cardKey(current);
                        setNotes((prev) => {
                          const next = new Map(prev);
                          if (noteDraft.trim()) next.set(key, noteDraft);
                          else next.delete(key);
                          return next;
                        });
                        setNoteDraft(null);
                      }}
                    >
                      Save note
                    </Button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" variant="outline" disabled={history.length === 0} icon={<Undo2 className="w-3.5 h-3.5" />} onClick={undo}>
                  Undo
                </Button>
                {current && (
                  <>
                    <Button size="sm" variant="danger" icon={<Trash2 className="w-3.5 h-3.5" />} onClick={() => decide('discard')}>
                      Discard
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      icon={<MessageSquarePlus className="w-3.5 h-3.5" />}
                      onClick={() => setNoteDraft(notes.get(cardKey(current)) ?? '')}
                    >
                      Note
                    </Button>
                    <Button size="sm" variant="primary" icon={<Check className="w-3.5 h-3.5" />} onClick={() => decide('keep')}>
                      Keep
                    </Button>
                  </>
                )}
                {decidedCount > 0 && (
                  <Button size="sm" variant="primary" loading={applying} onClick={() => void apply()}>
                    Apply {decidedCount}
                  </Button>
                )}
              </div>
            </>
          )}

          {noteEntries.length > 0 && !notesSent && (
            <div className="orca-card rounded-xl p-3 flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium">Send {noteEntries.length} notes to</span>
              {worktreeSessions.length > 0 ? (
                <>
                  <select
                    value={notesSessionId}
                    onChange={(e) => setNotesSessionId(e.target.value)}
                    className="min-w-0 max-w-[16rem] rounded-md border border-border bg-surface px-2 py-1 text-xs pointer-coarse:min-h-11"
                  >
                    {worktreeSessions.map((s) => (
                      <option key={s.sessionId} value={s.sessionId}>
                        {s.conversationName?.trim() || `${s.agent} chat`}
                      </option>
                    ))}
                  </select>
                  <Button size="xs" variant="primary" icon={<Send className="w-3 h-3" />} onClick={() => void sendNotes()}>
                    Send
                  </Button>
                </>
              ) : (
                <span className="text-xs text-muted-foreground">no agent chat is open in this worktree</span>
              )}
            </div>
          )}
          {notesSent && <p className="text-xs text-success-text">Notes sent to the agent.</p>}
        </div>
      </div>
    </PageFrame>
  );
}

function HunkCard({
  file,
  card,
  dragX,
  note,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: {
  file: DeckFile;
  card: ReviewCard;
  dragX: number;
  note?: string;
  onPointerDown: (x: number) => void;
  onPointerMove: (x: number) => void;
  onPointerUp: () => void;
}) {
  const hunk = card.hunkIdx !== null ? file.review?.hunks[card.hunkIdx] : undefined;
  const tint = dragX > SWIPE_PX / 2 ? 'border-success/60' : dragX < -SWIPE_PX / 2 ? 'border-destructive/60' : 'border-border';
  return (
    <article
      className={cn('orca-card rounded-2xl border-2 overflow-hidden touch-pan-y select-none transition-colors', tint)}
      style={{ transform: `translateX(${dragX}px) rotate(${dragX / 40}deg)` }}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        onPointerDown(e.clientX);
      }}
      onPointerMove={(e) => onPointerMove(e.clientX)}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <header className="flex items-center gap-2 px-4 py-2.5 border-b border-border bg-surface/50">
        <span className="font-mono text-xs truncate flex-1" title={file.entry.path}>
          {file.entry.path}
        </span>
        {hunk ? (
          <>
            <span className="text-[11px] text-muted-foreground orca-tabular shrink-0">
              block {card.hunkIdx! + 1}/{card.total} · line {hunk.newStart}
            </span>
            <Badge variant="success">+{hunk.added}</Badge>
            <Badge variant="danger">−{hunk.removed}</Badge>
          </>
        ) : (
          <Badge variant="neutral">{file.wholeReason ?? 'Whole file'}</Badge>
        )}
      </header>
      {hunk ? (
        <pre className="max-h-[55vh] overflow-auto orca-scroll text-[11.5px] leading-[1.5] font-mono py-2">
          {hunk.lines.map((l, i) => (
            <div
              key={i}
              className={cn(
                'px-4 whitespace-pre',
                l.type === '+' && 'bg-success/12 text-success-text',
                l.type === '-' && 'bg-destructive/12 text-destructive',
                l.type === ' ' && 'text-muted-foreground',
              )}
            >
              {l.type === ' ' ? ' ' : l.type} {l.line}
            </div>
          ))}
        </pre>
      ) : (
        <p className="px-4 py-6 text-xs text-muted-foreground">
          {file.entry.area === 'untracked' || file.entry.status === '?'
            ? 'A new file. Keep stages it; Discard deletes it.'
            : 'Reviewed as one card. Keep stages the file; Discard restores it from the index.'}
        </p>
      )}
      {note && <p className="px-4 py-2 border-t border-border text-xs bg-ai-action/8">Note: {note}</p>}
    </article>
  );
}
