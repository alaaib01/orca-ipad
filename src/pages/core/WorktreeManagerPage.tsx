import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  FolderGit2,
  GitBranch,
  GitMerge,
  Loader2,
  MessageSquare,
  RefreshCw,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  agentApi,
  forkApi,
  terminalApi,
  type AgentSessionStatusSummary,
  type RepoSummary,
  type TerminalSessionInfo,
  type WorktreeSummary,
} from '@/rpc';
import { useConnectionStore, useWorkspaceStore } from '@/state';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  LoadingState,
  Modal,
  cn,
} from '@/components/ui';
import { PageFrame } from '../PageShell';
import { normalizeCommitsResponse, normalizeRefs, normalizeWorkingStatus } from '../fork/git-control/types';

type MergeState = 'checking' | 'merged' | 'unmerged' | 'unknown';

interface WtSession {
  uid: string;
  kind: 'shell' | 'cli' | 'chat';
  id: string;
  title: string;
  agent?: string;
}

const BASELINE_FALLBACKS = ['origin/main', 'main', 'origin/master', 'master'];
const SELECTED_REPO_KEY = 'orca.worktreeManager.repoId';

/**
 * Are the branch's changes already in the baseline? Works for merges and squash merges.
 * The host rejects `a..b` ranges, so find the merge-base from the two histories, then compare
 * the files the branch changed since the merge-base with the files that still differ from the baseline.
 */
async function branchMergeState(repoPath: string, base: string, branch: string): Promise<MergeState> {
  try {
    const [baseLog, branchLog] = await Promise.all([
      forkApi.gitControl.log(repoPath, { ref: base, limit: 500 }),
      forkApi.gitControl.log(repoPath, { ref: branch, limit: 500 }),
    ]);
    const baseHashes = new Set(normalizeCommitsResponse(baseLog).commits.map((c) => c.hash));
    const branchCommits = normalizeCommitsResponse(branchLog).commits;
    const idx = branchCommits.findIndex((c) => baseHashes.has(c.hash));
    if (idx === 0) return 'merged'; // branch tip is already in the baseline
    if (idx === -1) return 'unknown'; // no common commit within the window
    const files = async (from: string, to: string) => {
      const res = await forkApi.gitControl.call<{ files?: unknown }>({ op: 'compareCommits', cwd: repoPath, fromHash: from, toHash: to });
      return (Array.isArray(res?.files) ? res.files : []).flatMap((f) => {
        const r = f as { path?: unknown; oldPath?: unknown };
        return [r.path, r.oldPath].filter((p): p is string => typeof p === 'string' && p.length > 0);
      });
    };
    const own = await files(branchCommits[idx].hash, branch);
    if (own.length === 0) return 'merged';
    const stillDiffering = new Set(await files(branch, base));
    return own.some((p) => stillDiffering.has(p)) ? 'unmerged' : 'merged';
  } catch {
    return 'unknown';
  }
}

function shortBranch(branch: string | undefined | null): string {
  return (branch ?? '').replace(/^refs\/heads\//, '');
}

function normPath(p: string | undefined): string {
  return (p ?? '').replace(/\/+$/, '');
}

/** The worktree a session belongs to: by id when the host gives one, else the deepest matching path. */
function matchWorktree(
  worktrees: WorktreeSummary[],
  worktreeId: string | undefined,
  cwd: string | undefined
): WorktreeSummary | undefined {
  if (worktreeId) {
    const byId = worktrees.find(
      (w) => w.id === worktreeId || `id:${w.id}` === worktreeId || `id:folder:${w.id}` === worktreeId
    );
    if (byId) return byId;
  }
  const dir = normPath(cwd);
  if (!dir) return undefined;
  let best: WorktreeSummary | undefined;
  for (const w of worktrees) {
    const p = normPath(w.path);
    if (!p || (dir !== p && !dir.startsWith(`${p}/`))) continue;
    if (!best || p.length > normPath(best.path).length) best = w;
  }
  return best;
}

type Confirm =
  | { type: 'kill'; session: WtSession }
  | { type: 'killAll'; worktree: WorktreeSummary; sessions: WtSession[] }
  | { type: 'remove'; worktree: WorktreeSummary; sessions: WtSession[]; merge: MergeState; dirty: number | null };

export function WorktreeManagerPage() {
  const connStatus = useConnectionStore((s) => s.status);
  const repos = useWorkspaceStore((s) => s.repos);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const refreshWorkspaces = useWorkspaceStore((s) => s.refresh);
  const removeWorktree = useWorkspaceStore((s) => s.removeWorktree);

  const gitRepos = useMemo(() => repos.filter((r) => r.kind !== 'folder' && !r.hidden), [repos]);
  const [repoId, setRepoId] = useState<string>(() => {
    try {
      return localStorage.getItem(SELECTED_REPO_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const repo: RepoSummary | undefined = gitRepos.find((r) => r.id === repoId) ?? gitRepos[0];

  const [terminals, setTerminals] = useState<TerminalSessionInfo[]>([]);
  const [chats, setChats] = useState<AgentSessionStatusSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [baseline, setBaseline] = useState<string>('');
  const [merge, setMerge] = useState<Record<string, MergeState>>({});
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [dirty, setDirty] = useState<Record<string, number | null>>({});
  const loadSeq = useRef(0);
  const dirtySeq = useRef(0);

  const repoWorktrees = useMemo(
    () =>
      worktrees
        .filter((w) => w.repoId === repo?.id && !w.archived && !w.isArchived)
        .sort((a, b) => Number(Boolean(b.isMain || b.isMainWorktree)) - Number(Boolean(a.isMain || a.isMainWorktree)) || shortBranch(a.branch).localeCompare(shortBranch(b.branch))),
    [worktrees, repo?.id]
  );

  const loadSessions = useCallback(async () => {
    if (connStatus !== 'connected') {
      setLoading(false);
      return;
    }
    try {
      setTerminals(await terminalApi.list({ includePreview: false, includeAttention: true }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sessions');
    } finally {
      setLoading(false);
    }
  }, [connStatus]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    if (connStatus !== 'connected') {
      setChats([]);
      return;
    }
    const sub = agentApi.subscribeStatus({
      onData: (ev) => {
        if (!ev || typeof ev !== 'object') return;
        if (ev.type === 'snapshot' && Array.isArray(ev.sessions)) {
          setChats(ev.sessions);
        } else if (ev.type === 'status' && ev.session) {
          setChats((prev) => {
            const i = prev.findIndex((s) => s.sessionId === ev.session.sessionId);
            if (i === -1) return [...prev, ev.session];
            const next = [...prev];
            next[i] = ev.session;
            return next;
          });
        } else if (ev.type === 'removed' && Array.isArray(ev.sessionIds)) {
          const drop = new Set(ev.sessionIds);
          setChats((prev) => prev.filter((s) => !drop.has(s.sessionId)));
        }
      },
      onError: () => {},
    });
    return () => sub.unsubscribe();
  }, [connStatus]);

  const sessionsByWorktree = useMemo(() => {
    const map = new Map<string, WtSession[]>();
    const add = (wt: WorktreeSummary | undefined, s: WtSession) => {
      if (!wt) return;
      map.set(wt.id, [...(map.get(wt.id) ?? []), s]);
    };
    for (const t of terminals) {
      const handle = t.handle || t.terminal || t.id;
      if (!handle) continue;
      const raw = t as unknown as Record<string, unknown>;
      const agent = t.launchAgent || t.agentId || undefined;
      const st =
        t.agentStatus && typeof t.agentStatus === 'object'
          ? (t.agentStatus as { isRunningAgent?: boolean })
          : undefined;
      const wtId =
        typeof raw.worktreeId === 'string'
          ? raw.worktreeId
          : typeof raw.workspaceId === 'string'
            ? raw.workspaceId
            : undefined;
      add(matchWorktree(repoWorktrees, wtId, t.cwd), {
        uid: `term:${handle}`,
        kind: agent || st?.isRunningAgent ? 'cli' : 'shell',
        id: handle,
        title: t.paneTitle || t.title || (agent ? `${agent} TUI` : 'Shell'),
        agent,
      });
    }
    for (const c of chats) {
      const raw = c as unknown as Record<string, unknown>;
      add(matchWorktree(repoWorktrees, c.workspaceId, typeof raw.cwd === 'string' ? raw.cwd : undefined), {
        uid: `chat:${c.sessionId}`,
        kind: 'chat',
        id: c.sessionId,
        title: c.conversationName || c.latestPrompt?.slice(0, 64) || `${c.agent} chat`,
        agent: c.agent,
      });
    }
    return map;
  }, [terminals, chats, repoWorktrees]);

  // Baseline = the repo's configured base ref, else the first common default branch that exists.
  // Merge state: a branch is merged when baseline..branch holds no commits. A branch squash-merged
  // into the baseline still has its own commits, so it shows as not merged.
  const checkMerges = useCallback(async () => {
    if (!repo || connStatus !== 'connected') return;
    const seq = ++loadSeq.current;
    // The repo's configured base lives in `worktreeBaseRef` (host raw field) or `defaultBranch`.
    const rawRepo = repo as unknown as Record<string, unknown>;
    const configured = [rawRepo.worktreeBaseRef, repo.baseRef, rawRepo.defaultBranch]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => v.trim());
    let names: Set<string> | null = null;
    try {
      names = new Set(normalizeRefs(await forkApi.gitControl.refs(repo.path)).map((r) => r.name));
    } catch {
      names = null;
    }
    const candidates = [
      ...configured.flatMap((c) => [c, `origin/${c.replace(/^origin\//, '')}`, c.replace(/^origin\//, '')]),
      ...BASELINE_FALLBACKS,
    ];
    let base = names ? (candidates.find((n) => names.has(n)) ?? '') : (configured[0] ?? '');
    if (seq !== loadSeq.current) return;
    setBaseline(base);
    const next: Record<string, MergeState> = {};
    for (const w of repoWorktrees) next[w.id] = base ? 'checking' : 'unknown';
    setMerge(next);
    if (!base) return;
    await Promise.all(
      repoWorktrees.map(async (w) => {
        const branch = shortBranch(w.branch);
        let state: MergeState = 'unknown';
        const known = !names || names.has(branch);
        if (known && branch && !(w.isMain || w.isMainWorktree) && branch !== base.replace(/^origin\//, '')) {
          state = await branchMergeState(repo.path, base, branch);
        }
        if (seq === loadSeq.current) setMerge((prev) => ({ ...prev, [w.id]: state }));
      })
    );
  }, [repo, repoWorktrees, connStatus]);

  // Uncommitted files per worktree, read live from git (null = could not read).
  const checkDirty = useCallback(async () => {
    if (connStatus !== 'connected') return;
    const seq = ++dirtySeq.current;
    await Promise.all(
      repoWorktrees.map(async (w) => {
        let count: number | null = null;
        try {
          const st = normalizeWorkingStatus(await forkApi.gitControl.status(w.path));
          count = st.staged.length + st.unstaged.length + st.untracked.length + st.conflicted.length;
        } catch {
          count = null;
        }
        if (seq === dirtySeq.current) setDirty((prev) => ({ ...prev, [w.id]: count }));
      })
    );
  }, [repoWorktrees, connStatus]);

  useEffect(() => {
    void checkDirty();
  }, [checkDirty]);

  useEffect(() => {
    void checkMerges();
  }, [checkMerges]);

  const refreshAll = async () => {
    setError(null);
    await Promise.all([refreshWorkspaces(), loadSessions()]);
    void checkMerges();
    void checkDirty();
  };

  const killSession = async (s: WtSession) => {
    if (s.kind === 'chat') {
      await agentApi.close(s.id);
      setChats((prev) => prev.filter((c) => c.sessionId !== s.id));
    } else {
      await terminalApi.close(s.id);
      setTerminals((prev) => prev.filter((t) => (t.handle || t.terminal || t.id) !== s.id));
    }
  };

  const runConfirm = async () => {
    if (!confirm) return;
    setBusy(confirm.type);
    setError(null);
    try {
      if (confirm.type === 'kill') {
        await killSession(confirm.session);
      } else if (confirm.type === 'killAll') {
        for (const s of confirm.sessions) await killSession(s);
      } else {
        for (const s of confirm.sessions) await killSession(s);
        await removeWorktree(confirm.worktree.id, force);
      }
      nativeBridge.haptic('success');
      setConfirm(null);
      setForce(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(null);
    }
  };

  const confirmCopy = (c: Confirm): { title: string; body: string; button: string } => {
    if (c.type === 'kill') {
      return {
        title: `Kill "${c.session.title}"?`,
        body: c.session.kind === 'chat' ? 'Ends this agent chat session on the host.' : 'Kills this terminal process on the host.',
        button: 'Kill',
      };
    }
    const name = shortBranch(c.worktree.branch) || c.worktree.name;
    if (c.type === 'killAll') {
      return { title: `Kill all sessions on "${name}"?`, body: `Ends ${c.sessions.length} terminal, agent and chat session(s).`, button: 'Kill all' };
    }
    return {
      title: `Remove worktree "${name}"?`,
      body:
        `Kills ${c.sessions.length} session(s), then deletes the worktree folder at ${c.worktree.path}.` +
        (c.merge === 'unmerged' ? ' This branch is NOT merged into the baseline: its commits stay only in the branch.' : '') +
        (c.merge === 'unknown' ? ' Merge state is unknown.' : '') +
        (c.dirty ? ` It has ${c.dirty} uncommitted file(s) that will be lost.` : ''),
      button: 'Remove worktree',
    };
  };

  return (
    <PageFrame
      title="Worktrees"
      subtitle="Worktrees and branches of a workspace with their sessions, terminals and merge state"
      actions={
        <Button
          size="xs"
          variant="secondary"
          icon={<RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />}
          onClick={() => void refreshAll()}
        >
          Refresh
        </Button>
      }
    >
      <div className="h-full overflow-y-auto orca-scroll overscroll-contain px-4 sm:px-5 pt-3 space-y-4 pb-8">
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Workspace
            <select
              value={repo?.id ?? ''}
              onChange={(e) => {
                setRepoId(e.target.value);
                try {
                  localStorage.setItem(SELECTED_REPO_KEY, e.target.value);
                } catch {
                  /* storage unavailable: selection lasts for this visit */
                }
              }}
              className="h-8 px-2 rounded-[9px] bg-card border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
            >
              {gitRepos.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.displayName || r.name}
                </option>
              ))}
            </select>
          </label>
          <span className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
            <GitMerge className="w-3 h-3" />
            Baseline: <span className="font-mono">{baseline || 'not found'}</span>
          </span>
        </div>

        {gitRepos.length === 0 ? (
          <EmptyState icon={<FolderGit2 className="w-5 h-5" />} title="No workspaces" description="Add a git workspace in Orca and it will appear here." />
        ) : loading && repoWorktrees.length === 0 ? (
          <LoadingState label="Loading worktrees…" />
        ) : repoWorktrees.length === 0 ? (
          <EmptyState icon={<GitBranch className="w-5 h-5" />} title="No worktrees" description="This workspace has no worktrees." />
        ) : (
          <div className="space-y-3">
            {repoWorktrees.map((w) => {
              const isMain = Boolean(w.isMain || w.isMainWorktree);
              const sessions = sessionsByWorktree.get(w.id) ?? [];
              const ms = merge[w.id] ?? 'unknown';
              return (
                <section key={w.id} className="orca-card rounded-xl overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-border/70 bg-surface/60 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <GitBranch className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                        <span className="text-xs font-semibold text-foreground truncate font-mono">
                          {shortBranch(w.branch) || w.displayName || w.name}
                        </span>
                        {isMain && <Badge variant="neutral" className="text-[10px] shrink-0">main checkout</Badge>}
                        {!isMain &&
                          (ms === 'checking' ? (
                            <Badge variant="neutral" className="text-[10px] shrink-0">Checking…</Badge>
                          ) : ms === 'merged' ? (
                            <Badge variant="success" className="text-[10px] shrink-0" title="Its changes already exist in the baseline">Merged</Badge>
                          ) : ms === 'unmerged' ? (
                            <Badge variant="warning" className="text-[10px] shrink-0">Not merged</Badge>
                          ) : (
                            <Badge variant="neutral" className="text-[10px] shrink-0" title={baseline ? 'Could not compare with the baseline' : 'No baseline branch found'}>
                              Merge unknown
                            </Badge>
                          ))}
                        {!isMain && ms === 'merged' && dirty[w.id] === 0 && (
                          <Badge variant="success" className="text-[10px] shrink-0">Safe to delete</Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground">
                        <span className="font-mono truncate max-w-full" title={w.path}>{w.path.split('/').slice(-2).join('/')}</span>
                        {(dirty[w.id] ?? w.dirtyCount) ? (
                          <span className="text-warning">{dirty[w.id] ?? w.dirtyCount} uncommitted</span>
                        ) : null}
                        {Boolean(w.ahead) && <span>↑{w.ahead}</span>}
                        {Boolean(w.behind) && <span>↓{w.behind}</span>}
                        <span>{sessions.length === 0 ? 'idle' : `${sessions.length} session${sessions.length === 1 ? '' : 's'}`}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="xs"
                        variant="ghost"
                        className="hover:text-destructive hover:bg-destructive/10"
                        disabled={sessions.length === 0}
                        onClick={() => setConfirm({ type: 'killAll', worktree: w, sessions })}
                      >
                        Kill all ({sessions.length})
                      </Button>
                      {!isMain && (
                        <Button
                          size="xs"
                          variant="ghost"
                          className="hover:text-destructive hover:bg-destructive/10"
                          icon={<Trash2 className="w-3 h-3" />}
                          onClick={() => {
                            setForce(false);
                            setConfirm({ type: 'remove', worktree: w, sessions, merge: ms, dirty: dirty[w.id] ?? w.dirtyCount ?? null });
                          }}
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  </div>

                  {sessions.length === 0 ? (
                    <div className="px-3.5 py-2.5 text-[11px] text-muted-foreground">No sessions or terminals.</div>
                  ) : (
                    <div className="divide-y divide-border/60">
                      {sessions.map((s) => (
                        <div key={s.uid} className="px-3.5 py-2 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2 min-w-0">
                            {s.kind === 'chat' ? (
                              <MessageSquare className="w-3.5 h-3.5 text-ai-action shrink-0" />
                            ) : s.kind === 'cli' ? (
                              <Bot className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                            ) : (
                              <Terminal className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                            )}
                            <span className="text-xs text-foreground truncate">{s.title}</span>
                            <Badge variant={s.kind === 'shell' ? 'neutral' : 'ai'} className="text-[10px] shrink-0">
                              {s.kind === 'shell' ? 'Shell' : s.kind === 'cli' ? `CLI${s.agent ? ` · ${s.agent}` : ''}` : `Chat${s.agent ? ` · ${s.agent}` : ''}`}
                            </Badge>
                          </div>
                          <Button
                            size="xs"
                            variant="ghost"
                            className="hover:text-destructive hover:bg-destructive/10"
                            icon={<Trash2 className="w-3 h-3" />}
                            onClick={() => setConfirm({ type: 'kill', session: s })}
                          >
                            Kill
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>

      <Modal
        open={Boolean(confirm)}
        onClose={() => {
          if (!busy) setConfirm(null);
        }}
        title={confirm ? confirmCopy(confirm).title : ''}
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="danger" loading={Boolean(busy)} onClick={() => void runConfirm()}>
              {confirm ? confirmCopy(confirm).button : ''}
            </Button>
          </>
        }
      >
        <p className="text-xs text-muted-foreground leading-relaxed">{confirm ? confirmCopy(confirm).body : ''}</p>
        {confirm?.type === 'remove' && (
          <label className="mt-3 flex items-center gap-2 text-xs text-foreground">
            <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
            <span>Force (discard uncommitted changes)</span>
          </label>
        )}
        {busy && <Loader2 className="mt-2 w-3.5 h-3.5 animate-spin text-muted-foreground" />}
      </Modal>
    </PageFrame>
  );
}
