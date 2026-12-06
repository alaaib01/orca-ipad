import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileCode2,
  Folder,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  History,
  Minus,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import {
  useUiStore,
  useWorkbenchStore,
  useWorkspaceStore,
} from '@/state';
import type { InspectorTabId } from '@/state';
import { agentApi, filesApi, gitApi, workspacesApi } from '@/rpc';
import type {
  FileEntry,
  FileSearchMatch,
  GitStatus,
  ListeningPortInfo,
} from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  IconButton,
  LoadingState,
  cn,
} from '@/components/ui';
import type { ViewportTier } from './useViewportTier';

const INSPECTOR_TABS: Array<{ id: InspectorTabId; label: string; icon: React.ReactNode }> = [
  { id: 'files', label: 'Files', icon: <Folder className="w-3.5 h-3.5" /> },
  { id: 'search', label: 'Search', icon: <Search className="w-3.5 h-3.5" /> },
  { id: 'git', label: 'Git', icon: <GitBranch className="w-3.5 h-3.5" /> },
  { id: 'vault', label: 'Vault', icon: <History className="w-3.5 h-3.5" /> },
  { id: 'ports', label: 'Ports', icon: <Radio className="w-3.5 h-3.5" /> },
  { id: 'checks', label: 'Checks', icon: <CheckCircle2 className="w-3.5 h-3.5" /> },
];

/* ------------------------------ Files Subtab ------------------------------ */

function FilesTab({ cwd, worktreeId, onOpenFile }: { cwd: string | null; worktreeId: string | null; onOpenFile: (entry: FileEntry) => void }) {
  const [entriesByPath, setEntriesByPath] = useState<Record<string, FileEntry[]>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDir = useCallback(async (dirPath: string) => {
    setError(null);
    try {
      const list = await filesApi.readDir(dirPath);
      const sorted = [...(Array.isArray(list) ? list : [])].sort((a, b) => {
        if (a.kind === 'directory' && b.kind !== 'directory') return -1;
        if (a.kind !== 'directory' && b.kind === 'directory') return 1;
        return a.name.localeCompare(b.name);
      });
      setEntriesByPath((prev) => ({ ...prev, [dirPath]: sorted }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to read directory');
    }
  }, []);

  useEffect(() => {
    if (!cwd) return;
    setEntriesByPath({});
    setExpanded({});
    setLoading(true);
    void loadDir(cwd).finally(() => setLoading(false));
  }, [cwd, loadDir]);

  if (!cwd) {
    return (
      <EmptyState
        compact
        icon={<Folder className="w-4 h-4" />}
        title="No worktree selected"
        description="Select a worktree in the sidebar to browse remote files."
      />
    );
  }

  const toggleDir = (dirPath: string) => {
    const next = !expanded[dirPath];
    setExpanded((prev) => ({ ...prev, [dirPath]: next }));
    if (next && !entriesByPath[dirPath]) {
      void loadDir(dirPath);
    }
  };

  const renderTree = (dirPath: string, depth: number): React.ReactNode => {
    const items = entriesByPath[dirPath] ?? [];
    return items.map((entry) => {
      const isDir = entry.kind === 'directory';
      const isOpen = Boolean(expanded[entry.path]);
      return (
        <React.Fragment key={entry.path}>
          <button
            type="button"
            onClick={() => {
              if (isDir) {
                toggleDir(entry.path);
              } else {
                nativeBridge.haptic('light');
                onOpenFile(entry);
              }
            }}
            style={{ paddingLeft: `${8 + depth * 14}px` }}
            className="w-full flex items-center gap-1.5 pr-2.5 min-h-[32px] py-1 rounded-md text-xs text-foreground/90 hover-surface cursor-pointer text-left"
          >
            {isDir ? (
              <>
                {isOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                )}
                {isOpen ? (
                  <FolderOpen className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                ) : (
                  <Folder className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                )}
              </>
            ) : (
              <>
                <span className="w-3.5 shrink-0" />
                <FileCode2 className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
              </>
            )}
            <span className={cn('truncate flex-1', entry.ignored && 'opacity-50')}>
              {entry.name}
            </span>
            {entry.gitStatus && (
              <span className="font-mono text-[10px] text-warning shrink-0">{entry.gitStatus}</span>
            )}
          </button>
          {isDir && isOpen && renderTree(entry.path, depth + 1)}
        </React.Fragment>
      );
    });
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-border/70">
        <span className="font-mono text-[11px] text-muted-foreground truncate" title={cwd}>
          {cwd.split('/').pop() || cwd}
        </span>
        <IconButton
          label="Refresh files"
          size="xs"
          onClick={() => {
            setLoading(true);
            void loadDir(cwd).finally(() => setLoading(false));
          }}
        >
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
        </IconButton>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-1.5">
        {error && <ErrorBanner message={error} onRetry={() => void loadDir(cwd)} className="mb-2" />}
        {loading && !entriesByPath[cwd] ? (
          <LoadingState compact label="Reading remote files…" />
        ) : (entriesByPath[cwd]?.length ?? 0) === 0 ? (
          <EmptyState compact title="Empty directory" />
        ) : (
          renderTree(cwd, 0)
        )}
      </div>
    </div>
  );
}

/* ----------------------------- Search Subtab ------------------------------ */

function SearchTab({ cwd, onOpenPath }: { cwd: string | null; onOpenPath: (path: string) => void }) {
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [results, setResults] = useState<FileSearchMatch[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);

  const runSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!cwd || !query.trim()) return;
    setLoading(true);
    setError(null);
    setSearched(true);
    try {
      const res = await filesApi.search({ cwd, query: query.trim(), caseSensitive, limit: 150 });
      setResults(Array.isArray(res) ? res : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setLoading(false);
    }
  };

  if (!cwd) {
    return (
      <EmptyState
        compact
        icon={<Search className="w-4 h-4" />}
        title="No worktree selected"
        description="Select a worktree to search with remote ripgrep."
      />
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <form onSubmit={(e) => void runSearch(e)} className="p-2 border-b border-border space-y-1.5">
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search in files (ripgrep)…"
            className="flex-1 h-8 px-2.5 rounded-lg bg-surface border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
          <Button size="xs" variant="secondary" type="submit" loading={loading}>
            Find
          </Button>
        </div>
        <label className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer select-none">
          <input
            type="checkbox"
            checked={caseSensitive}
            onChange={(e) => setCaseSensitive(e.target.checked)}
            className="rounded border-border"
          />
          <span>Case sensitive</span>
        </label>
      </form>

      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-1.5 space-y-1">
        {error && <ErrorBanner message={error} />}
        {loading ? (
          <LoadingState compact label="Searching…" />
        ) : results.length === 0 ? (
          <EmptyState
            compact
            title={searched ? 'No matches found' : 'Remote ripgrep search'}
            description={searched ? `No results for “${query}”.` : 'Search symbols, strings, or code across the active worktree.'}
          />
        ) : (
          results.map((m, idx) => {
            const fullPath = m.path.startsWith('/') ? m.path : `${cwd}/${m.path}`;
            return (
              <button
                key={`${m.path}:${m.line}:${idx}`}
                type="button"
                onClick={() => {
                  nativeBridge.haptic('light');
                  onOpenPath(fullPath);
                }}
                className="w-full text-left px-2 py-1.5 rounded-md hover-surface cursor-pointer space-y-0.5"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono text-foreground truncate">{m.path}</span>
                  <span className="font-mono text-[10px] text-muted-foreground shrink-0">:{m.line}</span>
                </div>
                <div className="font-mono text-[11px] text-muted-foreground truncate">{m.text.trim()}</div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

/* ------------------------------- Git Subtab ------------------------------- */

function GitTab({
  cwd,
  worktreeId,
  onOpenDiff,
  onOpenGraph,
}: {
  cwd: string | null;
  worktreeId: string | null;
  onOpenDiff: (filePath: string, staged: boolean) => void;
  onOpenGraph: () => void;
}) {
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [commitMsg, setCommitMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const loadStatus = useCallback(async () => {
    if (!cwd) return;
    setLoading(true);
    setError(null);
    try {
      const res = await gitApi.status(cwd);
      setStatus(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load git status');
    } finally {
      setLoading(false);
    }
  }, [cwd]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  if (!cwd) {
    return (
      <EmptyState
        compact
        icon={<GitBranch className="w-4 h-4" />}
        title="No worktree selected"
        description="Select a worktree to inspect changes, stage files, and commit."
      />
    );
  }

  const entries = status?.entries ?? [];
  const staged = entries.filter((e) => e.staged);
  const unstaged = entries.filter((e) => !e.staged);

  const handleStage = async (path: string) => {
    setBusy(true);
    try {
      await gitApi.stage(cwd, path);
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Stage failed');
    } finally {
      setBusy(false);
    }
  };

  const handleUnstage = async (path: string) => {
    setBusy(true);
    try {
      await gitApi.unstage(cwd, path);
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unstage failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!commitMsg.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await gitApi.commit({ cwd, message: commitMsg.trim() });
      setCommitMsg('');
      nativeBridge.haptic('success');
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Commit failed');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateMsg = async () => {
    setBusy(true);
    try {
      const res = await gitApi.generateCommitMessage(cwd);
      if (res?.message) setCommitMsg(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate commit message');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Branch summary */}
      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-border/70">
        <div className="flex items-center gap-1.5 min-w-0">
          <GitBranch className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          <span className="font-mono text-xs font-medium truncate">{status?.branch ?? '—'}</span>
          {((status?.ahead ?? 0) > 0 || (status?.behind ?? 0) > 0) && (
            <Badge variant="outline" className="font-mono text-[10px]">
              ↑{status?.ahead ?? 0} ↓{status?.behind ?? 0}
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-0.5">
          <IconButton label="Open Git Graph" size="xs" onClick={onOpenGraph}>
            <GitCommitHorizontal className="w-3.5 h-3.5" />
          </IconButton>
          <IconButton label="Refresh Git status" size="xs" onClick={() => void loadStatus()}>
            <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
          </IconButton>
        </div>
      </div>

      {/* Commit box */}
      <div className="p-2 border-b border-border space-y-1.5">
        <textarea
          rows={2}
          value={commitMsg}
          onChange={(e) => setCommitMsg(e.target.value)}
          placeholder="Commit message…"
          className="w-full rounded-lg bg-surface border border-border px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring resize-none"
        />
        <div className="flex items-center gap-1.5">
          <Button
            size="xs"
            variant="primary"
            className="flex-1"
            disabled={!commitMsg.trim() || staged.length === 0}
            loading={busy}
            onClick={() => void handleCommit()}
          >
            Commit ({staged.length})
          </Button>
          <IconButton
            label="Generate commit message with AI"
            size="xs"
            disabled={busy || entries.length === 0}
            onClick={() => void handleGenerateMsg()}
          >
            <Sparkles className="w-3.5 h-3.5 text-ai-action" />
          </IconButton>
        </div>
      </div>

      {/* Changed files */}
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-1.5 space-y-3">
        {error && <ErrorBanner message={error} onRetry={() => void loadStatus()} />}
        {loading && !status ? (
          <LoadingState compact label="Checking git status…" />
        ) : entries.length === 0 ? (
          <EmptyState compact title="Working tree clean" description="No uncommitted changes." />
        ) : (
          <>
            {staged.length > 0 && (
              <div className="space-y-0.5">
                <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Staged ({staged.length})
                </div>
                {staged.map((entry) => (
                  <div
                    key={`staged:${entry.path}`}
                    className="flex items-center gap-1.5 px-2 min-h-[32px] rounded-md hover-surface"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenDiff(entry.path, true)}
                      className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
                    >
                      <span className="font-mono text-[10.5px] font-semibold text-success w-3.5 shrink-0">
                        {entry.status}
                      </span>
                      <span className="font-mono text-xs text-foreground truncate">{entry.path}</span>
                    </button>
                    <IconButton
                      label={`Unstage ${entry.path}`}
                      size="xs"
                      disabled={busy}
                      onClick={() => void handleUnstage(entry.path)}
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </IconButton>
                  </div>
                ))}
              </div>
            )}

            {unstaged.length > 0 && (
              <div className="space-y-0.5">
                <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Changes ({unstaged.length})
                </div>
                {unstaged.map((entry) => (
                  <div
                    key={`unstaged:${entry.path}`}
                    className="flex items-center gap-1.5 px-2 min-h-[32px] rounded-md hover-surface"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenDiff(entry.path, false)}
                      className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
                    >
                      <span className="font-mono text-[10.5px] font-semibold text-warning w-3.5 shrink-0">
                        {entry.status}
                      </span>
                      <span className="font-mono text-xs text-foreground truncate">{entry.path}</span>
                    </button>
                    <IconButton
                      label={`Stage ${entry.path}`}
                      size="xs"
                      disabled={busy}
                      onClick={() => void handleStage(entry.path)}
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </IconButton>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* ------------------------------ Vault Subtab ------------------------------ */

function VaultTab({ cwd, onOpenSession }: { cwd: string | null; onOpenSession: (sessionId: string, title: string) => void }) {
  const [sessions, setSessions] = useState<Array<{ id: string; title?: string; agentId?: string; updatedAt?: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadVault = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await agentApi.listVaultSessions({ cwd: cwd ?? undefined, limit: 40 });
      const list = Array.isArray(res)
        ? res
        : Array.isArray((res as { sessions?: unknown[] })?.sessions)
        ? (res as { sessions: unknown[] }).sessions
        : [];
      setSessions(list as Array<{ id: string; title?: string; agentId?: string; updatedAt?: string }>);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load AI Vault');
    } finally {
      setLoading(false);
    }
  }, [cwd]);

  useEffect(() => {
    void loadVault();
  }, [loadVault]);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-border/70">
        <span className="text-[11px] font-medium text-muted-foreground">AI Session History</span>
        <IconButton label="Refresh vault" size="xs" onClick={() => void loadVault()}>
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
        </IconButton>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-1.5 space-y-1">
        {error && <ErrorBanner message={error} onRetry={() => void loadVault()} />}
        {loading && sessions.length === 0 ? (
          <LoadingState compact label="Loading AI Vault…" />
        ) : sessions.length === 0 ? (
          <EmptyState compact icon={<History className="w-4 h-4" />} title="No saved AI sessions" />
        ) : (
          sessions.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onOpenSession(s.id, s.title || s.agentId || 'AI Session')}
              className="w-full text-left px-2.5 py-2 rounded-lg hover-surface cursor-pointer space-y-1"
            >
              <div className="text-xs font-medium text-foreground truncate">
                {s.title || `Session ${s.id.slice(0, 8)}`}
              </div>
              <div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                {s.agentId && <Badge variant="ai">{s.agentId}</Badge>}
                {s.updatedAt && <span className="truncate">{new Date(s.updatedAt).toLocaleDateString()}</span>}
              </div>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

/* ------------------------------ Ports Subtab ------------------------------ */

function PortsTab({ cwd }: { cwd: string | null }) {
  const [ports, setPorts] = useState<ListeningPortInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPorts = useCallback(async () => {
    if (!cwd) return;
    setLoading(true);
    setError(null);
    try {
      const res = await workspacesApi.scanPorts(cwd);
      setPorts(Array.isArray(res) ? res : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to scan ports');
    } finally {
      setLoading(false);
    }
  }, [cwd]);

  useEffect(() => {
    void loadPorts();
  }, [loadPorts]);

  if (!cwd) {
    return <EmptyState compact icon={<Radio className="w-4 h-4" />} title="No worktree selected" />;
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-border/70">
        <span className="text-[11px] font-medium text-muted-foreground">Listening Ports</span>
        <IconButton label="Scan ports" size="xs" onClick={() => void loadPorts()}>
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
        </IconButton>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-1.5 space-y-1">
        {error && <ErrorBanner message={error} onRetry={() => void loadPorts()} />}
        {loading && ports.length === 0 ? (
          <LoadingState compact label="Scanning host ports…" />
        ) : ports.length === 0 ? (
          <EmptyState compact title="No listening ports" description="Dev servers running in this worktree will appear here." />
        ) : (
          ports.map((p) => (
            <div
              key={`${p.port}-${p.pid ?? ''}`}
              className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-card border border-border"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-xs font-semibold text-foreground">:{p.port}</span>
                  {p.process && <span className="text-xs text-muted-foreground truncate">{p.process}</span>}
                </div>
                {p.pid !== undefined && (
                  <div className="font-mono text-[10px] text-muted-foreground">PID {p.pid}</div>
                )}
              </div>
              {p.pid !== undefined && (
                <IconButton
                  label={`Kill PID ${p.pid}`}
                  size="xs"
                  onClick={() => {
                    void workspacesApi.killPort(p.pid!).then(() => loadPorts());
                  }}
                >
                  <Square className="w-3 h-3 text-destructive" />
                </IconButton>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/* ------------------------------ Checks Subtab ----------------------------- */

function ChecksTab({ cwd }: { cwd: string | null }) {
  const [checks, setChecks] = useState<Array<{ name?: string; status?: string; conclusion?: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadChecks = useCallback(async () => {
    if (!cwd) return;
    setLoading(true);
    setError(null);
    try {
      const res = await gitApi.prChecks(cwd);
      const list = Array.isArray(res)
        ? res
        : Array.isArray((res as { checks?: unknown[] })?.checks)
        ? (res as { checks: unknown[] }).checks
        : [];
      setChecks(list as Array<{ name?: string; status?: string; conclusion?: string }>);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load PR checks');
    } finally {
      setLoading(false);
    }
  }, [cwd]);

  useEffect(() => {
    void loadChecks();
  }, [loadChecks]);

  if (!cwd) {
    return <EmptyState compact icon={<CheckCircle2 className="w-4 h-4" />} title="No worktree selected" />;
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-border/70">
        <span className="text-[11px] font-medium text-muted-foreground">PR &amp; CI Checks</span>
        <IconButton label="Refresh checks" size="xs" onClick={() => void loadChecks()}>
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
        </IconButton>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-1.5 space-y-1">
        {error && <ErrorBanner message={error} onRetry={() => void loadChecks()} />}
        {loading && checks.length === 0 ? (
          <LoadingState compact label="Fetching checks…" />
        ) : checks.length === 0 ? (
          <EmptyState compact title="No PR checks" description="Checks for the active branch pull request will appear here." />
        ) : (
          checks.map((c, idx) => {
            const state = (c.conclusion || c.status || '').toLowerCase();
            const isPass = state === 'success' || state === 'passed';
            const isFail = state === 'failure' || state === 'failed' || state === 'error';
            return (
              <div
                key={`${c.name ?? idx}`}
                className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-card border border-border text-xs"
              >
                {isPass ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" />
                ) : isFail ? (
                  <XCircle className="w-3.5 h-3.5 text-destructive shrink-0" />
                ) : (
                  <Clock className="w-3.5 h-3.5 text-warning shrink-0" />
                )}
                <span className="flex-1 truncate text-foreground">{c.name || 'Check'}</span>
                <Badge variant={isPass ? 'success' : isFail ? 'danger' : 'warning'}>
                  {c.conclusion || c.status || 'pending'}
                </Badge>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

/* ----------------------------- RightInspector ----------------------------- */

export interface RightInspectorProps {
  tier: ViewportTier;
}

export function RightInspector({ tier }: RightInspectorProps) {
  const open = useUiStore((s) => s.inspectorOpen);
  const setOpen = useUiStore((s) => s.setInspectorOpen);
  const tab = useUiStore((s) => s.inspectorTab);
  const setTab = useUiStore((s) => s.setInspectorTab);
  const setActiveView = useUiStore((s) => s.setActiveView);

  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);
  const openTab = useWorkbenchStore((s) => s.openTab);

  if (!open) return null;

  const isOverlay = tier !== 'large';

  const closeIfOverlay = () => {
    if (isOverlay) setOpen(false);
  };

  const handleOpenFile = (entry: FileEntry) => {
    setActiveView('workbench');
    openTab({
      kind: 'editor',
      title: entry.name,
      filePath: entry.path,
      worktreeId: activeWorktreeId ?? undefined,
      cwd: activeWorktreePath ?? undefined,
    });
    closeIfOverlay();
  };

  const handleOpenPath = (fullPath: string) => {
    const name = fullPath.split('/').pop() || fullPath;
    setActiveView('workbench');
    openTab({
      kind: 'editor',
      title: name,
      filePath: fullPath,
      worktreeId: activeWorktreeId ?? undefined,
      cwd: activeWorktreePath ?? undefined,
    });
    closeIfOverlay();
  };

  const handleOpenDiff = (relPath: string, staged: boolean) => {
    const name = relPath.split('/').pop() || relPath;
    setActiveView('workbench');
    openTab({
      kind: 'diff',
      title: `${name} (${staged ? 'staged' : 'diff'})`,
      filePath: relPath,
      staged,
      worktreeId: activeWorktreeId ?? undefined,
      cwd: activeWorktreePath ?? undefined,
    });
    closeIfOverlay();
  };

  const handleOpenGraph = () => {
    setActiveView('workbench');
    openTab({
      kind: 'git-graph',
      title: 'Git Graph',
      worktreeId: activeWorktreeId ?? undefined,
      cwd: activeWorktreePath ?? undefined,
    });
    closeIfOverlay();
  };

  const handleOpenSession = (sessionId: string, title: string) => {
    setActiveView('workbench');
    openTab({
      kind: 'agent-session',
      title,
      sessionId,
      worktreeId: activeWorktreeId ?? undefined,
      cwd: activeWorktreePath ?? undefined,
    });
    closeIfOverlay();
  };

  const panel = (
    <aside
      aria-label="Right Inspector"
      className={cn(
        'h-full bg-sidebar border-l border-border flex flex-col select-none pr-safe',
        isOverlay ? 'w-[340px] max-w-[90vw] shadow-2xl' : 'w-[340px] shrink-0'
      )}
    >
      {/* Inspector Tab Bar */}
      <div className="flex items-center justify-between gap-1 px-1.5 h-10 border-b border-border shrink-0">
        <div className="flex items-center gap-0.5 overflow-x-auto orca-scroll flex-1">
          {INSPECTOR_TABS.map((t) => {
            const active = t.id === tab;
            return (
              <button
                key={t.id}
                type="button"
                title={t.label}
                onClick={() => {
                  nativeBridge.haptic('light');
                  setTab(t.id);
                }}
                className={cn(
                  'flex items-center gap-1 px-2 h-7 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors shrink-0',
                  active
                    ? 'bg-muted text-foreground'
                    : 'text-muted-foreground hover-surface hover-text-fg'
                )}
              >
                {t.icon}
                <span className={active ? 'inline' : 'hidden xl:inline'}>{t.label}</span>
              </button>
            );
          })}
        </div>
        <IconButton label="Close Inspector" size="xs" onClick={() => setOpen(false)}>
          <X className="w-3.5 h-3.5" />
        </IconButton>
      </div>

      {/* Active Tab Content */}
      <div className="flex-1 min-h-0 overflow-hidden pb-safe">
        {tab === 'files' && (
          <FilesTab
            cwd={activeWorktreePath}
            worktreeId={activeWorktreeId}
            onOpenFile={handleOpenFile}
          />
        )}
        {tab === 'search' && (
          <SearchTab cwd={activeWorktreePath} onOpenPath={handleOpenPath} />
        )}
        {tab === 'git' && (
          <GitTab
            cwd={activeWorktreePath}
            worktreeId={activeWorktreeId}
            onOpenDiff={handleOpenDiff}
            onOpenGraph={handleOpenGraph}
          />
        )}
        {tab === 'vault' && (
          <VaultTab cwd={activeWorktreePath} onOpenSession={handleOpenSession} />
        )}
        {tab === 'ports' && <PortsTab cwd={activeWorktreePath} />}
        {tab === 'checks' && <ChecksTab cwd={activeWorktreePath} />}
      </div>
    </aside>
  );

  if (isOverlay) {
    return (
      <div
        className="fixed inset-0 z-40 flex justify-end bg-black/40 backdrop-blur-[1px]"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setOpen(false);
        }}
      >
        {panel}
      </div>
    );
  }

  return panel;
}
