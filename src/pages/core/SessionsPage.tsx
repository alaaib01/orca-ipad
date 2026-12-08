import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Clock,
  ExternalLink,
  FolderGit2,
  Layers,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  agentApi,
  terminalApi,
  type AgentSessionStatusSummary,
  type TerminalSessionInfo,
} from '@/rpc';
import {
  useConnectionStore,
  useUiStore,
  useWorkbenchStore,
  useWorkspaceStore,
} from '@/state';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  LoadingState,
  Modal,
  SegmentedControl,
  StatusDot,
  cn,
} from '@/components/ui';
import { PageFrame } from '../PageShell';

type SessionKind = 'shell' | 'cli' | 'chat';
type KindFilter = 'all' | SessionKind;

interface UnifiedSessionRow {
  uid: string;
  kind: SessionKind;
  id: string;
  title: string;
  agent?: string;
  model?: string;
  projectLabel: string;
  worktreeLabel: string;
  worktreeId?: string;
  cwd?: string;
  status: 'working' | 'waiting' | 'idle';
  statusLabel: string;
  lastUsedAt: number | null;
}

function readTimestamp(raw: Record<string, unknown>): number | null {
  for (const key of [
    'lastActivityAt',
    'lastActiveAt',
    'updatedAt',
    'lastOutputAt',
    'lastEventAt',
    'lastUsedAt',
    'startedAt',
    'createdAt',
  ]) {
    const val = raw[key];
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return val > 1e12 ? val : val * 1000;
    }
    if (typeof val === 'string' && val.trim()) {
      const parsed = Date.parse(val);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function formatRelativeAgo(ts: number | null, now: number): string {
  if (!ts) return 'Active';
  const diffMs = Math.max(0, now - ts);
  const secs = Math.floor(diffMs / 1000);
  if (secs < 45) return 'Just now';
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs < 24) return remMins > 0 ? `${hrs}h ${remMins}m ago` : `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  const remHrs = hrs % 24;
  return remHrs > 0 ? `${days}d ${remHrs}h ago` : `${days}d ago`;
}

export function SessionsPage() {
  const connStatus = useConnectionStore((s) => s.status);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const openTab = useWorkbenchStore((s) => s.openTab);
  const repos = useWorkspaceStore((s) => s.repos);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const selectWorktree = useWorkspaceStore((s) => s.selectWorktree);

  const [terminals, setTerminals] = useState<TerminalSessionInfo[]>([]);
  const [chatSessions, setChatSessions] = useState<AgentSessionStatusSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [search, setSearch] = useState('');
  const [killingUid, setKillingUid] = useState<string | null>(null);
  const [confirmKill, setConfirmKill] = useState<UnifiedSessionRow | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Tick relative durations every 30s
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const loadTerminals = useCallback(async () => {
    if (connStatus !== 'connected') {
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const list = await terminalApi.list({ includePreview: false, includeAttention: true });
      setTerminals(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load remote sessions');
    } finally {
      setLoading(false);
    }
  }, [connStatus]);

  useEffect(() => {
    void loadTerminals();
  }, [loadTerminals]);

  // Live subscription to all active structured Agent Chats across every project
  useEffect(() => {
    if (connStatus !== 'connected') {
      setChatSessions([]);
      return;
    }
    const sub = agentApi.subscribeStatus({
      onData: (ev) => {
        if (!ev || typeof ev !== 'object') return;
        if (ev.type === 'snapshot' && Array.isArray(ev.sessions)) {
          setChatSessions(ev.sessions);
        } else if (ev.type === 'status' && ev.session) {
          setChatSessions((prev) => {
            const idx = prev.findIndex((s) => s.sessionId === ev.session.sessionId);
            if (idx === -1) return [...prev, ev.session];
            const next = [...prev];
            next[idx] = ev.session;
            return next;
          });
        } else if (ev.type === 'removed' && Array.isArray(ev.sessionIds)) {
          const drop = new Set(ev.sessionIds);
          setChatSessions((prev) => prev.filter((s) => !drop.has(s.sessionId)));
        }
      },
      onError: () => {},
    });
    return () => {
      sub.unsubscribe();
    };
  }, [connStatus]);

  const resolveProject = useCallback(
    (worktreeId?: string, cwd?: string) => {
      const wt =
        (worktreeId
          ? worktrees.find(
              (w) =>
                w.id === worktreeId ||
                `id:${w.id}` === worktreeId ||
                `id:folder:${w.id}` === worktreeId
            )
          : undefined) ??
        (cwd ? worktrees.find((w) => w.path && cwd.startsWith(w.path)) : undefined);
      const repo = wt ? repos.find((r) => r.id === wt.repoId) : undefined;
      const projectLabel =
        repo?.displayName ||
        repo?.name ||
        wt?.displayName ||
        wt?.name ||
        (cwd ? cwd.split('/').filter(Boolean).slice(-2, -1)[0] || cwd : 'Floating / Host');
      const worktreeLabel = wt?.branch || wt?.displayName || wt?.name || (cwd ? cwd.split('/').pop() || cwd : 'default');
      return { projectLabel, worktreeLabel, resolvedWtId: wt?.id, resolvedCwd: cwd || wt?.path };
    },
    [repos, worktrees]
  );

  const unifiedRows = useMemo<UnifiedSessionRow[]>(() => {
    const out: UnifiedSessionRow[] = [];

    for (const t of terminals) {
      const handle = t.handle || t.terminal || t.id;
      if (!handle) continue;
      const raw = t as unknown as Record<string, unknown>;
      const agent = t.launchAgent || t.agentId || undefined;
      const agentStatusObj =
        t.agentStatus && typeof t.agentStatus === 'object'
          ? (t.agentStatus as { isRunningAgent?: boolean; status?: string })
          : undefined;
      const isCli = Boolean(agent || agentStatusObj?.isRunningAgent);
      const { projectLabel, worktreeLabel, resolvedWtId, resolvedCwd } = resolveProject(
        typeof raw.worktreeId === 'string'
          ? raw.worktreeId
          : typeof raw.workspaceId === 'string'
            ? raw.workspaceId
            : undefined,
        t.cwd
      );
      const st = agentStatusObj?.status;
      const status: UnifiedSessionRow['status'] =
        st === 'working' ? 'working' : st === 'permission' ? 'waiting' : 'idle';
      out.push({
        uid: `term:${handle}`,
        kind: isCli ? 'cli' : 'shell',
        id: handle,
        title: t.paneTitle || t.title || (agent ? `${agent} TUI` : 'Shell Terminal'),
        agent,
        projectLabel,
        worktreeLabel,
        worktreeId: resolvedWtId,
        cwd: resolvedCwd,
        status,
        statusLabel: st === 'working' ? 'Working' : st === 'permission' ? 'Needs input' : 'Running',
        lastUsedAt: readTimestamp(raw),
      });
    }

    for (const c of chatSessions) {
      const raw = c as unknown as Record<string, unknown>;
      const { projectLabel, worktreeLabel, resolvedWtId, resolvedCwd } = resolveProject(
        c.workspaceId,
        typeof raw.cwd === 'string' ? raw.cwd : undefined
      );
      const rawSt = (c.status || '').toLowerCase();
      const status: UnifiedSessionRow['status'] =
        c.awaitsApproval || c.awaitsBlockingQuestion || c.awaitsAnswer || rawSt === 'permission' || rawSt === 'question'
          ? 'waiting'
          : rawSt === 'working' || rawSt === 'running' || rawSt === 'streaming'
            ? 'working'
            : 'idle';
      out.push({
        uid: `chat:${c.sessionId}`,
        kind: 'chat',
        id: c.sessionId,
        title: c.conversationName || c.latestPrompt?.slice(0, 64) || `${c.agent} Chat`,
        agent: c.agent,
        model: c.model,
        projectLabel,
        worktreeLabel,
        worktreeId: resolvedWtId,
        cwd: resolvedCwd,
        status,
        statusLabel:
          status === 'waiting' ? 'Waiting' : status === 'working' ? 'Working' : 'Idle',
        lastUsedAt: readTimestamp(raw),
      });
    }

    return out.sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0));
  }, [terminals, chatSessions, resolveProject]);

  const counts = useMemo(() => {
    let shell = 0;
    let cli = 0;
    let chat = 0;
    for (const r of unifiedRows) {
      if (r.kind === 'shell') shell += 1;
      else if (r.kind === 'cli') cli += 1;
      else chat += 1;
    }
    return { all: unifiedRows.length, shell, cli, chat };
  }, [unifiedRows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return unifiedRows.filter((row) => {
      if (kindFilter !== 'all' && row.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        row.title.toLowerCase().includes(q) ||
        row.projectLabel.toLowerCase().includes(q) ||
        row.worktreeLabel.toLowerCase().includes(q) ||
        (row.agent || '').toLowerCase().includes(q) ||
        row.id.toLowerCase().includes(q)
      );
    });
  }, [unifiedRows, kindFilter, search]);

  const groupedByProject = useMemo(() => {
    const map = new Map<string, UnifiedSessionRow[]>();
    for (const row of filteredRows) {
      const list = map.get(row.projectLabel) ?? [];
      list.push(row);
      map.set(row.projectLabel, list);
    }
    return Array.from(map.entries());
  }, [filteredRows]);

  const handleOpenRow = (row: UnifiedSessionRow) => {
    nativeBridge.haptic('light');
    if (row.worktreeId) {
      selectWorktree(row.worktreeId);
    }
    if (row.kind === 'chat') {
      openTab({
        kind: 'agent-session',
        title: row.title,
        sessionId: row.id,
        agentId: row.agent,
        worktreeId: row.worktreeId,
        cwd: row.cwd,
      });
    } else {
      openTab({
        kind: 'terminal',
        title: row.title,
        terminalId: row.id,
        agentId: row.kind === 'cli' ? row.agent : undefined,
        worktreeId: row.worktreeId,
        cwd: row.cwd,
      });
    }
    setActiveView('workbench');
  };

  const handleKillRow = async (row: UnifiedSessionRow) => {
    setKillingUid(row.uid);
    setError(null);
    try {
      if (row.kind === 'chat') {
        await agentApi.close(row.id);
        setChatSessions((prev) => prev.filter((c) => c.sessionId !== row.id));
      } else {
        await terminalApi.close(row.id);
        setTerminals((prev) =>
          prev.filter((t) => (t.handle || t.terminal || t.id) !== row.id)
        );
      }
      nativeBridge.haptic('success');
      setConfirmKill(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to kill "${row.title}"`);
    } finally {
      setKillingUid(null);
    }
  };

  return (
    <PageFrame
      title="Sessions"
      subtitle="All active terminals, agent CLIs, and chats across every project"
      actions={
        <Button
          size="xs"
          variant="secondary"
          icon={<RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />}
          onClick={() => void loadTerminals()}
        >
          Refresh
        </Button>
      }
    >
      <div className="h-full overflow-y-auto orca-scroll overscroll-contain px-4 sm:px-5 pt-3 space-y-4 pb-8">
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="orca-card rounded-xl px-3.5 py-2.5">
            <div className="text-[11px] text-muted-foreground">Total Active</div>
            <div className="text-lg font-semibold text-foreground orca-tabular">{counts.all}</div>
          </div>
          <div className="orca-card rounded-xl px-3.5 py-2.5">
            <div className="text-[11px] text-muted-foreground">Shell Terminals</div>
            <div className="text-lg font-semibold text-foreground orca-tabular">{counts.shell}</div>
          </div>
          <div className="orca-card rounded-xl px-3.5 py-2.5">
            <div className="text-[11px] text-muted-foreground">Agent CLIs</div>
            <div className="text-lg font-semibold text-ai-action orca-tabular">{counts.cli}</div>
          </div>
          <div className="orca-card rounded-xl px-3.5 py-2.5">
            <div className="text-[11px] text-muted-foreground">Agent Chats</div>
            <div className="text-lg font-semibold text-ai-action orca-tabular">{counts.chat}</div>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <SegmentedControl<KindFilter>
            size="sm"
            value={kindFilter}
            onChange={setKindFilter}
            options={[
              { value: 'all', label: `All (${counts.all})` },
              { value: 'shell', label: `Shells (${counts.shell})` },
              { value: 'cli', label: `CLIs (${counts.cli})` },
              { value: 'chat', label: `Chats (${counts.chat})` },
            ]}
          />

          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by project, title, agent…"
              className="w-full h-8 pl-8 pr-3 rounded-[9px] bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
            />
          </div>
        </div>

        {/* Grouped Sessions List */}
        {loading && unifiedRows.length === 0 ? (
          <LoadingState label="Loading remote terminals, CLIs, and chats…" />
        ) : groupedByProject.length === 0 ? (
          <EmptyState
            icon={<Layers className="w-5 h-5" />}
            title="No matching active sessions"
            description="Start a Shell Terminal, Agent CLI, or Agent Chat from the Workbench and it will appear here."
          />
        ) : (
          <div className="space-y-4">
            {groupedByProject.map(([projectName, items]) => (
              <section key={projectName} className="orca-card rounded-xl overflow-hidden">
                <div className="px-3.5 py-2 border-b border-border/70 bg-surface/60 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <FolderGit2 className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                    <span className="text-xs font-semibold text-foreground truncate">
                      {projectName}
                    </span>
                  </div>
                  <Badge variant="neutral" className="orca-tabular shrink-0">
                    {items.length}
                  </Badge>
                </div>

                <div className="divide-y divide-border/60">
                  {items.map((row) => {
                    const isKilling = killingUid === row.uid;
                    return (
                      <div
                        key={row.uid}
                        className="px-3.5 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 hover:bg-surface/40 transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <span
                            className={cn(
                              'w-7 h-7 rounded-[8px] border flex items-center justify-center shrink-0',
                              row.kind === 'chat'
                                ? 'bg-ai-action/12 text-ai-action border-ai-action/30'
                                : row.kind === 'cli'
                                  ? 'bg-sky-500/12 text-sky-400 border-sky-500/30'
                                  : 'bg-surface text-foreground/80 border-border'
                            )}
                          >
                            {row.kind === 'chat' ? (
                              <MessageSquare className="w-3.5 h-3.5" />
                            ) : row.kind === 'cli' ? (
                              <Bot className="w-3.5 h-3.5" />
                            ) : (
                              <Terminal className="w-3.5 h-3.5" />
                            )}
                          </span>

                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-xs font-medium text-foreground truncate">
                                {row.title}
                              </span>
                              <Badge
                                variant={row.kind === 'shell' ? 'neutral' : 'ai'}
                                className="text-[10px] shrink-0"
                              >
                                {row.kind === 'shell'
                                  ? 'Shell'
                                  : row.kind === 'cli'
                                    ? `CLI${row.agent ? ` · ${row.agent}` : ''}`
                                    : `Chat${row.agent ? ` · ${row.agent}` : ''}`}
                              </Badge>
                              <span className="inline-flex items-center gap-1 text-[10.5px] text-muted-foreground shrink-0">
                                <StatusDot
                                  kind={
                                    row.status === 'working'
                                      ? 'working'
                                      : row.status === 'waiting'
                                        ? 'question'
                                        : 'connected'
                                  }
                                  pulse={row.status === 'working'}
                                  size="xs"
                                />
                                <span>{row.statusLabel}</span>
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                              <span className="font-mono truncate max-w-[200px]">
                                {row.worktreeLabel}
                              </span>
                              {row.model && (
                                <span className="font-mono text-[10.5px] opacity-80 truncate">
                                  · {row.model}
                                </span>
                              )}
                              <span
                                className="inline-flex items-center gap-1 orca-tabular"
                                title={
                                  row.lastUsedAt
                                    ? new Date(row.lastUsedAt).toLocaleString()
                                    : 'Active on host'
                                }
                              >
                                <Clock className="w-3 h-3 shrink-0" />
                                <span>{formatRelativeAgo(row.lastUsedAt, now)}</span>
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            size="xs"
                            variant="ghost"
                            icon={<ExternalLink className="w-3 h-3" />}
                            onClick={() => handleOpenRow(row)}
                          >
                            Open
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            className="hover:text-destructive hover:bg-destructive/10"
                            disabled={isKilling}
                            icon={
                              isKilling ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Trash2 className="w-3 h-3" />
                              )
                            }
                            onClick={() => setConfirmKill(row)}
                          >
                            Kill
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {/* Confirm Kill Modal */}
      <Modal
        open={Boolean(confirmKill)}
        onClose={() => {
          if (!killingUid) setConfirmKill(null);
        }}
        title={`Kill "${confirmKill?.title ?? 'Session'}"?`}
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={Boolean(killingUid)}
              onClick={() => setConfirmKill(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              loading={Boolean(killingUid)}
              onClick={() => confirmKill && void handleKillRow(confirmKill)}
            >
              Kill Session
            </Button>
          </>
        }
      >
        <p className="text-xs text-muted-foreground leading-relaxed">
          {confirmKill?.kind === 'chat'
            ? 'This will terminate the active Agent Chat session on the remote host.'
            : 'This will kill the remote PTY process on the host immediately.'}
        </p>
      </Modal>
    </PageFrame>
  );
}
