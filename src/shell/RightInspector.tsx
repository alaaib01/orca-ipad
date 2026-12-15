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
import { agentApi, filesApi, gitApi, tasksApi, workspacesApi } from '@/rpc';
import type {
  FileEntry,
  GitStatus,
  ListeningPortInfo,
  SearchMatch,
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
import { TaskFolderChanges } from './TaskFolderChanges';

const INSPECTOR_TABS: Array<{
  id: InspectorTabId;
  label: string;
  icon: React.ReactNode;
}> = [
  { id: 'files', label: 'Files', icon: <Folder className="w-3.5 h-3.5" /> },
  { id: 'search', label: 'Search', icon: <Search className="w-3.5 h-3.5" /> },
  { id: 'git', label: 'Git', icon: <GitBranch className="w-3.5 h-3.5" /> },
  { id: 'vault', label: 'Vault', icon: <History className="w-3.5 h-3.5" /> },
  { id: 'ports', label: 'Ports', icon: <Radio className="w-3.5 h-3.5" /> },
  { id: 'checks', label: 'Checks', icon: <CheckCircle2 className="w-3.5 h-3.5" /> },
];

/* ------------------------------ Files Subtab ------------------------------ */

function FilesTab({
  worktree,
  cwd,
  onOpenFile,
}: {
  worktree: string | null;
  cwd: string | null;
  onOpenFile: (entry: FileEntry) => void;
}) {
  const [entriesByRel, setEntriesByRel] = useState<Record<string, FileEntry[]>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDir = useCallback(
    async (relativePath: string) => {
      if (!worktree) return;
      setError(null);
      try {
        const list = await filesApi.readDir(worktree, relativePath);
        const sorted = [...(Array.isArray(list) ? list : [])].sort((a, b) => {
          if (a.isDirectory && !b.isDirectory) return -1;
          if (!a.isDirectory && b.isDirectory) return 1;
          return a.name.localeCompare(b.name);
        });
        setEntriesByRel((prev) => ({ ...prev, [relativePath]: sorted }));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to read directory');
      }
    },
    [worktree]
  );

  useEffect(() => {
    if (!worktree) return;
    setEntriesByRel({});
    setExpanded({});
    setLoading(true);
    void loadDir('').finally(() => setLoading(false));
  }, [worktree, loadDir]);

  if (!worktree) {
    return (
      <EmptyState
        compact
        icon={<Folder className="w-4 h-4" />}
        title="No worktree selected"
        description="Select a worktree in the sidebar to browse remote files."
      />
    );
  }

  const toggleDir = (relPath: string) => {
    const next = !expanded[relPath];
    setExpanded((prev) => ({ ...prev, [relPath]: next }));
    if (next && !entriesByRel[relPath]) {
      void loadDir(relPath);
    }
  };

  const renderTree = (relPath: string, depth: number): React.ReactNode => {
    const items = entriesByRel[relPath] ?? [];
    return items.map((entry) => {
      const isDir = entry.isDirectory;
      const key = entry.relativePath || entry.name;
      const isOpen = Boolean(expanded[key]);
      return (
        <React.Fragment key={key}>
          <button
            type="button"
            onClick={() => {
              if (isDir) {
                toggleDir(key);
              } else {
                nativeBridge.haptic('light');
                onOpenFile(entry);
              }
            }}
            style={{ paddingLeft: `${8 + depth * 14}px` }}
            className="w-full flex items-center gap-1.5 pr-2.5 min-h-[34px] py-1 rounded-[8px] text-xs text-foreground/90 hover-surface cursor-pointer text-left transition-colors"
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
              <span className="font-mono text-[10px] text-warning shrink-0">
                {entry.gitStatus}
              </span>
            )}
          </button>
          {isDir && isOpen && renderTree(key, depth + 1)}
        </React.Fragment>
      );
    });
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border/70">
        <span
          className="font-mono text-[11px] text-muted-foreground truncate"
          title={cwd ?? worktree}
        >
          {(cwd ?? worktree).split('/').pop() || worktree}
        </span>
        <IconButton
          label="Refresh files"
          size="xs"
          onClick={() => {
            setLoading(true);
            void loadDir('').finally(() => setLoading(false));
          }}
        >
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
        </IconButton>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll overscroll-contain p-1.5">
        {error && (
          <ErrorBanner
            message={error}
            onRetry={() => void loadDir('')}
            className="mb-2"
          />
        )}
        {loading && !entriesByRel[''] ? (
          <LoadingState compact label="Reading remote files…" />
        ) : (entriesByRel['']?.length ?? 0) === 0 ? (
          <EmptyState compact title="Empty directory" />
        ) : (
          renderTree('', 0)
        )}
      </div>
    </div>
  );
}

/* ----------------------------- Search Subtab ------------------------------ */

function SearchTab({
  worktree,
  onOpenRelativePath,
}: {
  worktree: string | null;
  onOpenRelativePath: (relativePath: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [results, setResults] = useState<SearchMatch[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);

  const runSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!worktree || !query.trim()) return;
    setLoading(true);
    setError(null);
    setSearched(true);
    try {
      const res = await filesApi.search(worktree, query.trim(), {
        caseSensitive,
        maxResults: 150,
      });
      setResults(Array.isArray(res) ? res : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setLoading(false);
    }
  };

  if (!worktree) {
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
      <form
        onSubmit={(e) => void runSearch(e)}
        className="p-2.5 border-b border-border space-y-2"
      >
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search in files (ripgrep)…"
            className="flex-1 h-9 px-3 rounded-[9px] bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
          />
          <Button size="sm" variant="secondary" type="submit" loading={loading}>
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

      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll overscroll-contain p-1.5 space-y-1">
        {error && <ErrorBanner message={error} />}
        {loading ? (
          <LoadingState compact label="Searching…" />
        ) : results.length === 0 ? (
          <EmptyState
            compact
            title={searched ? 'No matches found' : 'Remote ripgrep search'}
            description={
              searched
                ? `No results for “${query}”.`
                : 'Search symbols, strings, or code across the active worktree.'
            }
          />
        ) : (
          results.map((m, idx) => {
            const rel = m.relativePath || m.path || m.filePath;
            return (
              <button
                key={`${rel}:${m.line}:${idx}`}
                type="button"
                onClick={() => {
                  nativeBridge.haptic('light');
                  onOpenRelativePath(rel);
                }}
                className="w-full text-left px-2.5 py-2 rounded-[9px] hover-surface cursor-pointer space-y-0.5 transition-colors"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono text-foreground truncate">{rel}</span>
                  <span className="font-mono text-[10px] text-muted-foreground shrink-0 orca-tabular">
                    :{m.line}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-muted-foreground truncate">
                  {m.text.trim()}
                </div>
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
  worktree,
  onOpenDiff,
  onOpenGraph,
}: {
  worktree: string | null;
  onOpenDiff: (filePath: string, staged: boolean) => void;
  onOpenGraph: () => void;
}) {
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [commitMsg, setCommitMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const loadStatus = useCallback(async () => {
    if (!worktree) return;
    setLoading(true);
    setError(null);
    try {
      const res = await gitApi.status(worktree);
      setStatus(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load git status');
    } finally {
      setLoading(false);
    }
  }, [worktree]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  if (!worktree) {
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
  const staged = entries.filter((e) => e.area === 'staged' || e.staged);
  const unstaged = entries.filter((e) => !(e.area === 'staged' || e.staged));

  const handleStage = async (filePaths: string[]) => {
    if (filePaths.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      if (filePaths.length === 1) {
        await gitApi.stage(worktree, filePaths[0]);
      } else {
        await gitApi.bulkStage(worktree, filePaths);
      }
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Stage failed');
    } finally {
      setBusy(false);
    }
  };

  const handleUnstage = async (filePaths: string[]) => {
    if (filePaths.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      if (filePaths.length === 1) {
        await gitApi.unstage(worktree, filePaths[0]);
      } else {
        await gitApi.bulkUnstage(worktree, filePaths);
      }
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
      await gitApi.commit(worktree, commitMsg.trim());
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
      const res = await gitApi.generateCommitMessage(worktree);
      if (res?.message) setCommitMsg(res.message);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to generate commit message'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Branch summary */}
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border/70">
        <div className="flex items-center gap-1.5 min-w-0">
          <GitBranch className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          <span className="font-mono text-xs font-medium truncate">
            {status?.branch ?? '—'}
          </span>
          {((status?.ahead ?? 0) > 0 || (status?.behind ?? 0) > 0) && (
            <Badge variant="outline" className="font-mono text-[10px] orca-tabular">
              ↑{status?.ahead ?? 0} ↓{status?.behind ?? 0}
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-0.5">
          <IconButton label="Open Git Graph" size="xs" onClick={onOpenGraph}>
            <GitCommitHorizontal className="w-3.5 h-3.5" />
          </IconButton>
          <IconButton
            label="Refresh Git status"
            size="xs"
            onClick={() => void loadStatus()}
          >
            <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
          </IconButton>
        </div>
      </div>

      {/* Commit box */}
      <div className="p-2.5 border-b border-border space-y-2">
        <textarea
          rows={2}
          value={commitMsg}
          onChange={(e) => setCommitMsg(e.target.value)}
          placeholder="Commit message…"
          className="w-full rounded-[10px] bg-card border border-border px-2.5 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 resize-none"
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
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll overscroll-contain p-1.5 space-y-3">
        {error && (
          <ErrorBanner message={error} onRetry={() => void loadStatus()} />
        )}
        {loading && !status ? (
          <LoadingState compact label="Checking git status…" />
        ) : entries.length === 0 ? (
          <EmptyState
            compact
            title="Working tree clean"
            description="No uncommitted changes."
          />
        ) : (
          <>
            {staged.length > 0 && (
              <div className="space-y-0.5">
                <div className="flex items-center justify-between px-2 py-0.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground orca-tabular">
                    Staged ({staged.length})
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleUnstage(staged.map((e) => e.path))}
                    className="text-[10.5px] text-muted-foreground hover-text-fg cursor-pointer"
                  >
                    Unstage all
                  </button>
                </div>
                {staged.map((entry) => (
                  <div
                    key={`staged:${entry.path}`}
                    className="flex items-center gap-1.5 px-2 min-h-[34px] rounded-[8px] hover-surface"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenDiff(entry.path, true)}
                      className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
                    >
                      <span className="font-mono text-[10.5px] font-semibold text-success w-3.5 shrink-0">
                        {entry.status}
                      </span>
                      <span className="font-mono text-xs text-foreground truncate">
                        {entry.path}
                      </span>
                    </button>
                    <IconButton
                      label={`Unstage ${entry.path}`}
                      size="xs"
                      disabled={busy}
                      onClick={() => void handleUnstage([entry.path])}
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </IconButton>
                  </div>
                ))}
              </div>
            )}

            {unstaged.length > 0 && (
              <div className="space-y-0.5">
                <div className="flex items-center justify-between px-2 py-0.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground orca-tabular">
                    Changes ({unstaged.length})
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleStage(unstaged.map((e) => e.path))}
                    className="text-[10.5px] text-muted-foreground hover-text-fg cursor-pointer"
                  >
                    Stage all
                  </button>
                </div>
                {unstaged.map((entry) => (
                  <div
                    key={`unstaged:${entry.path}`}
                    className="flex items-center gap-1.5 px-2 min-h-[34px] rounded-[8px] hover-surface"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenDiff(entry.path, false)}
                      className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
                    >
                      <span className="font-mono text-[10.5px] font-semibold text-warning w-3.5 shrink-0">
                        {entry.status}
                      </span>
                      <span className="font-mono text-xs text-foreground truncate">
                        {entry.path}
                      </span>
                    </button>
                    <IconButton
                      label={`Stage ${entry.path}`}
                      size="xs"
                      disabled={busy}
                      onClick={() => void handleStage([entry.path])}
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

function VaultTab({
  cwd,
  onOpenSession,
}: {
  cwd: string | null;
  onOpenSession: (sessionId: string, title: string) => void;
}) {
  const [sessions, setSessions] = useState<
    Array<{ id: string; title?: string; agentId?: string; updatedAt?: string }>
  >([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadVault = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await agentApi.listVaultSessions(cwd ? [cwd] : undefined, 40);
      const list = Array.isArray(res)
        ? res
        : Array.isArray((res as { sessions?: unknown[] })?.sessions)
          ? (res as { sessions: unknown[] }).sessions
          : [];
      setSessions(
        list as Array<{
          id: string;
          title?: string;
          agentId?: string;
          updatedAt?: string;
        }>
      );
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
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border/70">
        <span className="text-[11px] font-medium text-muted-foreground">
          AI Session History
        </span>
        <IconButton label="Refresh vault" size="xs" onClick={() => void loadVault()}>
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
        </IconButton>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll overscroll-contain p-1.5 space-y-1.5">
        {error && (
          <ErrorBanner message={error} onRetry={() => void loadVault()} />
        )}
        {loading && sessions.length === 0 ? (
          <LoadingState compact label="Loading AI Vault…" />
        ) : sessions.length === 0 ? (
          <EmptyState
            compact
            icon={<History className="w-4 h-4" />}
            title="No saved AI sessions"
          />
        ) : (
          sessions.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() =>
                onOpenSession(s.id, s.title || s.agentId || 'AI Session')
              }
              className="w-full text-left px-3 py-2.5 rounded-[10px] orca-card orca-interactive-card cursor-pointer space-y-1"
            >
              <div className="text-xs font-medium text-foreground truncate">
                {s.title || `Session ${s.id.slice(0, 8)}`}
              </div>
              <div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                {s.agentId && <Badge variant="ai">{s.agentId}</Badge>}
                {s.updatedAt && (
                  <span className="truncate orca-tabular">
                    {new Date(s.updatedAt).toLocaleDateString()}
                  </span>
                )}
              </div>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

/* ------------------------------ Ports Subtab ------------------------------ */

function PortsTab({
  repoId,
  worktree,
}: {
  repoId: string | null;
  worktree: string | null;
}) {
  const [ports, setPorts] = useState<ListeningPortInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPorts = useCallback(async () => {
    if (!repoId && !worktree) return;
    setLoading(true);
    setError(null);
    try {
      const res = await workspacesApi.ports({
        ...(repoId ? { repoId } : {}),
        ...(worktree ? { worktree } : {}),
      });
      setPorts(Array.isArray(res) ? res : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to scan ports');
    } finally {
      setLoading(false);
    }
  }, [repoId, worktree]);

  useEffect(() => {
    void loadPorts();
  }, [loadPorts]);

  if (!repoId && !worktree) {
    return (
      <EmptyState
        compact
        icon={<Radio className="w-4 h-4" />}
        title="No worktree selected"
      />
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border/70">
        <span className="text-[11px] font-medium text-muted-foreground">
          Listening Ports
        </span>
        <IconButton label="Scan ports" size="xs" onClick={() => void loadPorts()}>
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
        </IconButton>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll overscroll-contain p-2 space-y-1.5">
        {error && (
          <ErrorBanner message={error} onRetry={() => void loadPorts()} />
        )}
        {loading && ports.length === 0 ? (
          <LoadingState compact label="Scanning host ports…" />
        ) : ports.length === 0 ? (
          <EmptyState
            compact
            title="No listening ports"
            description="Dev servers running in this workspace will appear here."
          />
        ) : (
          ports.map((p) => (
            <div
              key={`${p.port}-${p.pid ?? ''}`}
              className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-[10px] orca-card"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-xs font-semibold text-foreground orca-tabular">
                    :{p.port}
                  </span>
                  {p.process && (
                    <span className="text-xs text-muted-foreground truncate">
                      {p.process}
                    </span>
                  )}
                </div>
                {p.pid !== undefined && (
                  <div className="font-mono text-[10px] text-muted-foreground orca-tabular">
                    PID {p.pid}
                  </div>
                )}
              </div>
              {p.pid !== undefined && (
                <IconButton
                  label={`Kill PID ${p.pid}`}
                  size="xs"
                  onClick={() => {
                    void workspacesApi
                      .killPort(p.pid!, p.port)
                      .then(() => loadPorts());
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

function ChecksTab({
  repoId,
  branch,
}: {
  repoId: string | null;
  branch: string | null;
}) {
  const [prTitle, setPrTitle] = useState<string | null>(null);
  const [prNum, setPrNum] = useState<number | null>(null);
  const [checks, setChecks] = useState<
    Array<{ name?: string; status?: string; conclusion?: string }>
  >([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadChecks = useCallback(async () => {
    if (!repoId || !branch) return;
    setLoading(true);
    setError(null);
    try {
      const prRes = (await tasksApi.prForBranch(repoId, branch)) as Record<
        string,
        unknown
      > | null;
      const num =
        typeof prRes?.number === 'number'
          ? prRes.number
          : typeof prRes?.prNumber === 'number'
            ? prRes.prNumber
            : null;
      setPrNum(num);
      setPrTitle(typeof prRes?.title === 'string' ? prRes.title : null);
      if (!num) {
        setChecks([]);
        return;
      }
      const res = await tasksApi.prChecks(repoId, num);
      const list = Array.isArray(res)
        ? res
        : Array.isArray((res as { checks?: unknown[] })?.checks)
          ? (res as { checks: unknown[] }).checks
          : Array.isArray((res as { statusCheckRollup?: unknown[] })?.statusCheckRollup)
            ? (res as { statusCheckRollup: unknown[] }).statusCheckRollup
            : [];
      setChecks(
        list as Array<{ name?: string; status?: string; conclusion?: string }>
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load PR checks'
      );
    } finally {
      setLoading(false);
    }
  }, [repoId, branch]);

  useEffect(() => {
    void loadChecks();
  }, [loadChecks]);

  if (!repoId || !branch) {
    return (
      <EmptyState
        compact
        icon={<CheckCircle2 className="w-4 h-4" />}
        title="No branch selected"
        description="Select a worktree to inspect pull request CI checks."
      />
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border/70">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[11px] font-medium text-muted-foreground truncate">
            {prNum ? `PR #${prNum}` : 'PR & CI Checks'}
          </span>
          {prTitle && (
            <span className="text-[11px] text-foreground truncate">
              {prTitle}
            </span>
          )}
        </div>
        <IconButton label="Refresh checks" size="xs" onClick={() => void loadChecks()}>
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
        </IconButton>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll overscroll-contain p-2 space-y-1.5">
        {error && (
          <ErrorBanner message={error} onRetry={() => void loadChecks()} />
        )}
        {loading && checks.length === 0 ? (
          <LoadingState compact label="Fetching PR checks…" />
        ) : checks.length === 0 ? (
          <EmptyState
            compact
            title={prNum ? 'No checks reported' : 'No open pull request'}
            description={
              prNum
                ? `No CI check runs found on PR #${prNum}.`
                : `No pull request found for branch "${branch}".`
            }
          />
        ) : (
          checks.map((c, idx) => {
            const state = (c.conclusion || c.status || '').toLowerCase();
            const isPass = state === 'success' || state === 'passed';
            const isFail =
              state === 'failure' || state === 'failed' || state === 'error';
            return (
              <div
                key={`${c.name ?? idx}`}
                className="flex items-center gap-2 px-3 py-2.5 rounded-[10px] orca-card text-xs"
              >
                {isPass ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" />
                ) : isFail ? (
                  <XCircle className="w-3.5 h-3.5 text-destructive shrink-0" />
                ) : (
                  <Clock className="w-3.5 h-3.5 text-warning shrink-0" />
                )}
                <span className="flex-1 truncate text-foreground">
                  {c.name || 'Check'}
                </span>
                <Badge
                  variant={isPass ? 'success' : isFail ? 'danger' : 'warning'}
                >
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

  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);
  const activeWorktree = worktrees.find((w) => w.id === activeWorktreeId);
  const worktreeTarget =
    activeWorktreePath || (activeWorktreeId ? `id:${activeWorktreeId}` : null);

  const openTab = useWorkbenchStore((s) => s.openTab);

  // A Task Folder workspace (several member repositories under one folder) has no repo at its root, so its
  // Git tab lists the members instead (`git.taskFolderStatus`, read-only).
  const isTaskFolder =
    Array.isArray(activeWorktree?.taskFolderMembers) &&
    (activeWorktree?.taskFolderMembers as unknown[]).length > 0;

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
      filePath: entry.relativePath || entry.path,
      worktreeId: activeWorktreeId ?? undefined,
      cwd: activeWorktreePath ?? undefined,
      metadata: { relativePath: entry.relativePath },
    });
    closeIfOverlay();
  };

  const handleOpenRelativePath = (relativePath: string) => {
    const name = relativePath.split('/').pop() || relativePath;
    setActiveView('workbench');
    openTab({
      kind: 'editor',
      title: name,
      filePath: relativePath,
      worktreeId: activeWorktreeId ?? undefined,
      cwd: activeWorktreePath ?? undefined,
      metadata: { relativePath },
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
        'h-full orca-glass border-l border-border flex flex-col select-none pr-safe',
        isOverlay ? 'w-[356px] max-w-[90vw] shadow-2xl' : 'w-[348px] shrink-0'
      )}
    >
      {/* Inspector Tab Bar */}
      <div className="flex items-center justify-between gap-1 px-2 h-10 border-b border-border shrink-0">
        <div
          role="tablist"
          aria-label="Inspector sections"
          className="flex items-center gap-0.5 overflow-x-auto orca-scroll flex-1 py-1"
        >
          {INSPECTOR_TABS.map((t) => {
            const active = t.id === tab;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                title={t.label}
                onClick={() => {
                  nativeBridge.haptic('light');
                  setTab(t.id);
                }}
                className={cn(
                  'flex items-center gap-1 px-2.5 h-7 rounded-[8px] text-[11.5px] font-medium cursor-pointer transition-all shrink-0',
                  active
                    ? 'bg-card text-foreground border border-transparent [box-shadow:var(--shadow-card),var(--highlight-rim)]'
                    : 'text-muted-foreground border border-transparent hover-surface hover-text-fg'
                )}
              >
                {t.icon}
                <span className={active ? 'inline' : 'hidden xl:inline'}>
                  {t.label}
                </span>
              </button>
            );
          })}
        </div>
        <IconButton
          label="Close Inspector"
          size="xs"
          onClick={() => setOpen(false)}
        >
          <X className="w-3.5 h-3.5" />
        </IconButton>
      </div>

      {/* Active Tab Content */}
      <div className="flex-1 min-h-0 overflow-hidden pb-safe">
        {tab === 'files' && (
          <FilesTab
            worktree={worktreeTarget}
            cwd={activeWorktreePath}
            onOpenFile={handleOpenFile}
          />
        )}
        {tab === 'search' && (
          <SearchTab
            worktree={worktreeTarget}
            onOpenRelativePath={handleOpenRelativePath}
          />
        )}
        {tab === 'git' &&
          (isTaskFolder && worktreeTarget ? (
            <TaskFolderChanges worktree={worktreeTarget} />
          ) : (
            <GitTab
              worktree={worktreeTarget}
              onOpenDiff={handleOpenDiff}
              onOpenGraph={handleOpenGraph}
            />
          ))}
        {tab === 'vault' && (
          <VaultTab
            cwd={activeWorktreePath}
            onOpenSession={handleOpenSession}
          />
        )}
        {tab === 'ports' && (
          <PortsTab
            repoId={activeWorktree?.repoId ?? null}
            worktree={worktreeTarget}
          />
        )}
        {tab === 'checks' && (
          <ChecksTab
            repoId={activeWorktree?.repoId ?? null}
            branch={activeWorktree?.branch ?? null}
          />
        )}
      </div>
    </aside>
  );

  if (isOverlay) {
    return (
      <div
        className="fixed inset-0 z-40 flex justify-end bg-black/50 backdrop-blur-[4px] animate-orca-fade"
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) setOpen(false);
        }}
      >
        {panel}
      </div>
    );
  }

  return panel;
}
