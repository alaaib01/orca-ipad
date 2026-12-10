import { useEffect, useState } from 'react';
import { Bot, Check, CircleHelp, Loader2, MessageSquare, Terminal } from 'lucide-react';
import { agentApi, sessionTabsApi, terminalApi, type WorktreeSummary } from '@/rpc';
import { buildSyncedHostTabs, resolveWorktreeSelector, type SyncedHostTabInput } from '@/state';
import { cn } from '@/components/ui';
import { formatRelativeShort } from './worktreeExpansion';

/** While a worktree is expanded its sessions are re-read at this pace, besides every sidebar refresh. */
const SESSIONS_POLL_MS = 15_000;

type SessionDot = 'working' | 'question' | 'unread' | null;

/** Terminal and agent-chat sessions of one worktree, in the host's tab order. */
export function worktreeSessionRows(tabs: SyncedHostTabInput[]): SyncedHostTabInput[] {
  return tabs.filter(
    (t) =>
      (t.kind === 'terminal' && (t.terminalId || t.pendingHostTab)) ||
      (t.kind === 'agent-session' && t.sessionId)
  );
}

export function sessionDot(tab: SyncedHostTabInput): SessionDot {
  const state = (tab.agentState || '').toLowerCase();
  if (state === 'working' || state === 'running' || state === 'streaming') return 'working';
  if (state === 'permission' || state === 'question' || state === 'waiting') return 'question';
  return tab.unread ? 'unread' : null;
}

interface WorktreeSessionsListProps {
  worktree: WorktreeSummary;
  depth: number;
  onOpen: (tab: SyncedHostTabInput) => void;
}

/**
 * Expanded body of a sidebar worktree row: its live host sessions (`session.tabs.list`
 * plus running PTYs from `terminal.list`), each one click from its tab in the workbench.
 * The `worktree` object is replaced on every sidebar refresh, which re-reads the list.
 */
export function WorktreeSessionsList({ worktree, depth, onOpen }: WorktreeSessionsListProps) {
  const [rows, setRows] = useState<SyncedHostTabInput[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Chat model by session id (agentSession.subscribeStatus) and terminal last-output time (terminal.list).
  const [models, setModels] = useState<Record<string, string>>({});
  const [times, setTimes] = useState<Record<string, number>>({});

  useEffect(() => {
    let sub: { unsubscribe: () => void } | null = null;
    try {
      sub = agentApi.subscribeStatus({
        onData: (event: unknown) => {
          const ev = event as {
            type?: string;
            sessions?: Array<{ sessionId?: string; model?: unknown }>;
            session?: { sessionId?: string; model?: unknown };
          };
          const rows = ev?.type === 'snapshot' ? ev.sessions : ev?.type === 'status' && ev.session ? [ev.session] : [];
          const next: Record<string, string> = {};
          for (const r of rows ?? []) {
            if (typeof r?.sessionId === 'string' && typeof r.model === 'string' && r.model) next[r.sessionId] = r.model;
          }
          if (Object.keys(next).length) setModels((cur) => ({ ...cur, ...next }));
        },
        onError: () => {},
      });
    } catch {
      // Older host or closed connection: rows just omit the model.
    }
    return () => sub?.unsubscribe();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const selector = resolveWorktreeSelector({ worktreeId: worktree.id }) ?? worktree.id;
    const load = async () => {
      const [tabsRes, termsRes] = await Promise.allSettled([
        sessionTabsApi.list(selector),
        terminalApi.list({ worktree: selector, includePreview: false, includeAttention: true }),
      ]);
      if (cancelled) return;
      if (tabsRes.status === 'rejected' && termsRes.status === 'rejected') {
        const reason = tabsRes.reason;
        setError(reason instanceof Error ? reason.message : 'Could not load sessions');
        return;
      }
      const synced = buildSyncedHostTabs({
        worktreeId: worktree.id,
        worktreePath: worktree.path,
        sessionTabs: tabsRes.status === 'fulfilled' ? tabsRes.value?.tabs ?? [] : [],
        terminals: termsRes.status === 'fulfilled' ? termsRes.value : [],
      });
      setError(null);
      if (termsRes.status === 'fulfilled') {
        const t: Record<string, number> = {};
        for (const term of termsRes.value) {
          const at = term.lastOutputAt;
          if (typeof at !== 'number') continue;
          for (const k of [term.handle, term.terminal, term.id]) if (k) t[k] = at;
        }
        setTimes(t);
      }
      setRows(worktreeSessionRows(synced));
    };
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void load();
    }, SESSIONS_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [worktree]);

  const indent = { paddingLeft: `${30 + depth * 12}px` };

  if (rows === null && !error) {
    return (
      <div className="flex items-center gap-1.5 py-1 text-[10.5px] text-muted-foreground" style={indent}>
        <Loader2 className="w-3 h-3 animate-spin" />
        <span>Loading sessions…</span>
      </div>
    );
  }
  if (error && !rows) {
    return (
      <div className="py-1 text-[10.5px] text-destructive truncate" style={indent} title={error}>
        {error}
      </div>
    );
  }
  if (!rows || rows.length === 0) {
    return (
      <div className="py-1 text-[10.5px] text-muted-foreground" style={indent}>
        No active sessions
      </div>
    );
  }

  return (
    <ul className="py-0.5 space-y-px" aria-label={`Sessions in ${worktree.branch || worktree.name}`}>
      {rows.map((tab) => {
        const dot = sessionDot(tab);
        const isChat = tab.kind === 'agent-session';
        const model = tab.sessionId ? models[tab.sessionId] : undefined;
        const at = tab.terminalId ? times[tab.terminalId] : undefined;
        return (
          <li key={tab.hostTabId ?? tab.terminalId ?? tab.sessionId}>
            <button
              type="button"
              onClick={() => onOpen(tab)}
              disabled={!tab.terminalId && !tab.sessionId}
              className={cn(
                'w-full flex items-center gap-1.5 pr-2 py-1 min-h-[26px] rounded-[7px] text-left text-[11px]',
                'text-foreground/85 hover-surface cursor-pointer disabled:cursor-default disabled:opacity-60'
              )}
              style={indent}
              title={tab.title}
            >
              <span className="w-3.5 h-3.5 shrink-0 flex items-center justify-center" aria-label={dot ?? 'done'}>
                {dot === 'working' ? (
                  <Loader2 className="w-3 h-3 animate-spin text-ai-action" />
                ) : dot === 'question' ? (
                  <CircleHelp className="w-3 h-3 text-amber-500" />
                ) : dot === 'unread' ? (
                  <span className="w-1.5 h-1.5 rounded-full bg-ai-action" />
                ) : (
                  <Check className="w-3 h-3 text-emerald-500" />
                )}
              </span>
              {isChat ? (
                <MessageSquare className="w-3 h-3 shrink-0 text-ai-action" />
              ) : tab.agentId ? (
                <Bot className="w-3 h-3 shrink-0 text-ai-action" />
              ) : (
                <Terminal className="w-3 h-3 shrink-0 text-muted-foreground" />
              )}
              <span className="flex-1 min-w-0 truncate">{tab.title}</span>
              {model && (
                <span className="max-w-[72px] truncate text-[9.5px] font-mono text-muted-foreground shrink-0">{model}</span>
              )}
              {at !== undefined && (
                <span className="text-[9.5px] text-muted-foreground shrink-0 orca-tabular">{formatRelativeShort(at)}</span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
