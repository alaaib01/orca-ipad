import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GitBranch, GitCommitHorizontal, RefreshCw, X } from 'lucide-react';
import type { PaneTab } from '@/state';
import { gitApi, type GitCommitEntry, type GitDiffFile } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { DiffViewer } from '@/components/DiffViewer';
import {
  Badge,
  EmptyState,
  ErrorBanner,
  IconButton,
  LoadingState,
  cn,
} from '@/components/ui';

const LANE_COLORS = ['#60a5fa', '#4ade80', '#fbbf24', '#c084fc', '#f472b6', '#22d3ee'];

interface CommitRowLayout {
  commit: GitCommitEntry;
  lane: number;
  color: string;
  activeLanes: number;
  parentLanes: number[];
}

interface ChangedFileEntry {
  path: string;
  status?: string;
}

function extractCommitFiles(res: unknown): ChangedFileEntry[] {
  const list = Array.isArray(res)
    ? res
    : Array.isArray((res as { files?: unknown[] })?.files)
      ? (res as { files: unknown[] }).files
      : Array.isArray((res as { entries?: unknown[] })?.entries)
        ? (res as { entries: unknown[] }).entries
        : Array.isArray((res as { changedFiles?: unknown[] })?.changedFiles)
          ? (res as { changedFiles: unknown[] }).changedFiles
          : [];

  return list
    .map((item) => {
      if (typeof item === 'string') return { path: item };
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const path = String(obj.path ?? obj.filePath ?? obj.newPath ?? '');
        if (!path) return null;
        return {
          path,
          status: typeof obj.status === 'string' ? obj.status : undefined,
        };
      }
      return null;
    })
    .filter((f): f is ChangedFileEntry => Boolean(f));
}

function computeGraphLayout(commits: GitCommitEntry[]): CommitRowLayout[] {
  const activeHashes: Array<string | null> = [];
  const rows: CommitRowLayout[] = [];

  for (const commit of commits) {
    let lane = activeHashes.indexOf(commit.hash);
    if (lane === -1) {
      lane = activeHashes.indexOf(null);
      if (lane === -1) {
        lane = activeHashes.length;
        activeHashes.push(commit.hash);
      } else {
        activeHashes[lane] = commit.hash;
      }
    }

    const parentLanes: number[] = [];
    const parents = commit.parents ?? [];
    if (parents.length === 0) {
      activeHashes[lane] = null;
    } else {
      activeHashes[lane] = parents[0];
      parentLanes.push(lane);

      for (let i = 1; i < parents.length; i++) {
        const pHash = parents[i];
        let pLane = activeHashes.indexOf(pHash);
        if (pLane === -1) {
          pLane = activeHashes.indexOf(null);
          if (pLane === -1) {
            pLane = activeHashes.length;
            activeHashes.push(pHash);
          } else {
            activeHashes[pLane] = pHash;
          }
        }
        parentLanes.push(pLane);
      }
    }

    while (activeHashes.length > 0 && activeHashes[activeHashes.length - 1] === null) {
      activeHashes.pop();
    }

    rows.push({
      commit,
      lane,
      color: LANE_COLORS[lane % LANE_COLORS.length],
      activeLanes: Math.max(activeHashes.length, lane + 1, ...parentLanes.map((l) => l + 1)),
      parentLanes,
    });
  }

  return rows;
}

function formatRelativeDate(raw: string): string {
  const ts = Date.parse(raw);
  if (Number.isNaN(ts)) return raw;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

export interface GitGraphPaneProps {
  paneId: string;
  tab: PaneTab;
}

export function GitGraphPane({ tab }: GitGraphPaneProps) {
  const worktree = tab.cwd || (tab.worktreeId ? `id:${tab.worktreeId}` : undefined);
  const [commits, setCommits] = useState<GitCommitEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selected, setSelected] = useState<GitCommitEntry | null>(null);
  const [changedFiles, setChangedFiles] = useState<ChangedFileEntry[]>([]);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [activeDiff, setActiveDiff] = useState<GitDiffFile | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [diffLoading, setDiffLoading] = useState(false);
  const diffCacheRef = useRef<Map<string, GitDiffFile>>(new Map());

  const loadHistory = useCallback(async () => {
    if (!worktree) return;
    setLoading(true);
    setError(null);
    try {
      const res = await gitApi.history(worktree, 80, 0);
      setCommits(Array.isArray(res) ? res : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load git history');
    } finally {
      setLoading(false);
    }
  }, [worktree]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const loadFileDiff = useCallback(
    async (commit: GitCommitEntry, filePath: string) => {
      if (!worktree) return;
      const cacheKey = `${commit.hash}:${filePath}`;
      const cached = diffCacheRef.current.get(cacheKey);
      if (cached) {
        setActiveDiff(cached);
        return;
      }
      setDiffLoading(true);
      try {
        const diff = await gitApi.commitDiff(
          worktree,
          filePath,
          commit.hash,
          commit.parents[0]
        );
        diffCacheRef.current.set(cacheKey, diff);
        setActiveDiff(diff);
      } catch {
        setActiveDiff({ path: filePath, patch: '' });
      } finally {
        setDiffLoading(false);
      }
    },
    [worktree]
  );

  const handleSelectCommit = async (commit: GitCommitEntry) => {
    if (!worktree) return;
    nativeBridge.haptic('light');
    setSelected(commit);
    setChangedFiles([]);
    setActiveFilePath(null);
    setActiveDiff(null);
    setCompareLoading(true);
    try {
      const compareRes = await gitApi.commitCompare(worktree, commit.hash);
      const files = extractCommitFiles(compareRes);
      setChangedFiles(files);
      if (files[0]) {
        setActiveFilePath(files[0].path);
        void loadFileDiff(commit, files[0].path);
      }
    } catch {
      setChangedFiles([]);
    } finally {
      setCompareLoading(false);
    }
  };

  const rows = useMemo(() => computeGraphLayout(commits), [commits]);

  if (!worktree) {
    return (
      <div className="h-full flex items-center justify-center bg-editor-surface">
        <EmptyState
          icon={<GitCommitHorizontal className="w-5 h-5" />}
          title="No worktree selected"
          description="Select a worktree to view its commit graph."
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full min-h-0 bg-editor-surface overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-3 h-9 border-b border-border bg-sidebar/80 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <GitCommitHorizontal className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          <span className="text-xs font-semibold tracking-tight text-foreground">
            Git Commit Graph
          </span>
          <span className="text-[11px] text-muted-foreground orca-tabular">
            ({commits.length})
          </span>
        </div>
        <IconButton
          label="Refresh history"
          size="xs"
          onClick={() => void loadHistory()}
        >
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
        </IconButton>
      </div>

      {error && (
        <div className="p-2.5 shrink-0">
          <ErrorBanner message={error} onRetry={() => void loadHistory()} />
        </div>
      )}

      {/* Commit List */}
      <div
        className={cn(
          'flex-1 min-h-0 overflow-y-auto orca-scroll overscroll-contain',
          selected && 'border-b border-border'
        )}
      >
        {loading && commits.length === 0 ? (
          <LoadingState label="Loading commit history…" />
        ) : rows.length === 0 ? (
          <EmptyState compact title="No commits found" />
        ) : (
          <div className="divide-y divide-border/50">
            {rows.map((row) => {
              const { commit, lane, color, activeLanes, parentLanes } = row;
              const isSelected = selected?.hash === commit.hash;
              const svgWidth = Math.max(32, activeLanes * 14 + 14);
              const cx = 10 + lane * 14;

              return (
                <button
                  key={commit.hash}
                  type="button"
                  onClick={() => void handleSelectCommit(commit)}
                  className={cn(
                    'w-full flex items-center gap-2.5 px-3 h-10 text-left cursor-pointer transition-colors',
                    isSelected ? 'bg-surface text-foreground' : 'hover-surface'
                  )}
                >
                  {/* SVG Lane Graph */}
                  <svg
                    width={svgWidth}
                    height={40}
                    className="shrink-0 overflow-visible"
                    aria-hidden="true"
                  >
                    {Array.from({ length: activeLanes }).map((_, i) => (
                      <line
                        key={i}
                        x1={10 + i * 14}
                        y1={0}
                        x2={10 + i * 14}
                        y2={40}
                        stroke={LANE_COLORS[i % LANE_COLORS.length]}
                        strokeOpacity={0.34}
                        strokeWidth={1.5}
                      />
                    ))}
                    {parentLanes.map((pLane, idx) => {
                      if (pLane === lane) return null;
                      const px = 10 + pLane * 14;
                      return (
                        <path
                          key={idx}
                          d={`M ${cx} 20 C ${cx} 32, ${px} 28, ${px} 40`}
                          fill="none"
                          stroke={LANE_COLORS[pLane % LANE_COLORS.length]}
                          strokeWidth={1.5}
                        />
                      );
                    })}
                    <circle
                      cx={cx}
                      cy={20}
                      r={4}
                      fill={color}
                      stroke="var(--editor-surface)"
                      strokeWidth={1.5}
                    />
                  </svg>

                  {/* Subject & Ref Pills */}
                  <div className="flex-1 min-w-0 flex items-center gap-1.5">
                    {commit.refs?.slice(0, 2).map((ref) => (
                      <Badge
                        key={ref}
                        variant="unread"
                        className="font-mono text-[10px] shrink-0"
                      >
                        <GitBranch className="w-2.5 h-2.5" />
                        <span>{ref}</span>
                      </Badge>
                    ))}
                    <span className="text-xs font-medium text-foreground truncate">
                      {commit.subject || commit.message}
                    </span>
                  </div>

                  {/* Metadata */}
                  <div className="flex items-center gap-2.5 shrink-0 text-[11px] text-muted-foreground">
                    <span className="hidden md:inline truncate max-w-[110px]">
                      {commit.author}
                    </span>
                    <span className="font-mono text-[10.5px] orca-tabular">
                      {commit.shortHash || commit.hash.slice(0, 7)}
                    </span>
                    <span className="w-14 text-right hidden sm:inline orca-tabular">
                      {formatRelativeDate(commit.date)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Commit Detail Inspector */}
      {selected && (
        <div className="h-[46%] min-h-[190px] flex flex-col bg-card shrink-0 overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-3 h-9 border-b border-border bg-sidebar shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Badge variant="outline" className="font-mono text-[10.5px]">
                {selected.shortHash || selected.hash.slice(0, 7)}
              </Badge>
              <span className="text-xs font-medium text-foreground truncate">
                {selected.subject || selected.message}
              </span>
              <span className="text-[11px] text-muted-foreground hidden sm:inline shrink-0">
                by {selected.author}
              </span>
            </div>
            <IconButton
              label="Close commit detail"
              size="xs"
              onClick={() => setSelected(null)}
            >
              <X className="w-3.5 h-3.5" />
            </IconButton>
          </div>

          {compareLoading ? (
            <LoadingState compact label="Inspecting commit changes…" />
          ) : changedFiles.length === 0 ? (
            <EmptyState compact title="No changed files for this commit" />
          ) : (
            <div className="flex-1 min-h-0 flex overflow-hidden">
              <div className="w-48 sm:w-60 border-r border-border overflow-y-auto orca-scroll overscroll-contain p-1.5 space-y-0.5 shrink-0 bg-sidebar/50">
                {changedFiles.map((f) => {
                  const isActive = f.path === activeFilePath;
                  return (
                    <button
                      key={f.path}
                      type="button"
                      onClick={() => {
                        setActiveFilePath(f.path);
                        void loadFileDiff(selected, f.path);
                      }}
                      className={cn(
                        'w-full text-left px-2.5 py-1.5 rounded-[8px] font-mono text-[11px] flex items-center gap-1.5 cursor-pointer transition-colors',
                        isActive
                          ? 'bg-card text-foreground border border-border [box-shadow:var(--shadow-card)] font-medium'
                          : 'text-muted-foreground border border-transparent hover-surface'
                      )}
                    >
                      {f.status && (
                        <span className="text-[10px] font-semibold text-warning shrink-0">
                          {f.status}
                        </span>
                      )}
                      <span className="truncate">{f.path}</span>
                    </button>
                  );
                })}
              </div>
              <div className="flex-1 min-w-0 overflow-hidden">
                {diffLoading ? (
                  <LoadingState compact label="Loading file diff…" />
                ) : (
                  <DiffViewer
                    diff={activeDiff?.patch ?? ''}
                    filePath={activeFilePath ?? undefined}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
