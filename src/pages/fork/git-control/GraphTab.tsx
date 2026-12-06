import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequestDraft,
  RotateCcw,
  Search,
  Tag,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  cn,
} from '@/components/ui';
import { DiffViewer } from '@/components/DiffViewer';
import {
  formatRelativeEpoch,
  normalizeCommitDetail,
  normalizeCommitsResponse,
  type GitCommitDetail,
  type GitCommitSummary,
} from './types';

type SearchMode = 'all' | 'message' | 'author' | 'file' | 'hash';

const PAGE_SIZE = 60;

export interface GraphTabProps {
  cwd: string;
  refreshTick: number;
  onMutated: () => void;
  onError: (msg: string | null) => void;
}

export function GraphTab({ cwd, refreshTick, onMutated, onError }: GraphTabProps) {
  const [commits, setCommits] = useState<GitCommitSummary[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [allRefs, setAllRefs] = useState(true);
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [searchMode, setSearchMode] = useState<SearchMode>('all');

  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [detail, setDetail] = useState<GitCommitDetail | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileDiff, setFileDiff] = useState('');

  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const selectedHashRef = useRef(selectedHash);
  selectedHashRef.current = selectedHash;

  const loadFileDiff = useCallback(
    async (hash: string, file: string) => {
      if (!cwd) return;
      setLoadingDiff(true);
      try {
        const res = await forkApi.gitControl.commitFileDiff(cwd, hash, file);
        setFileDiff(res && typeof res.diff === 'string' ? res.diff : '');
      } catch (err) {
        setFileDiff('');
        onError(err instanceof Error ? err.message : 'Failed to load commit file diff');
      } finally {
        setLoadingDiff(false);
      }
    },
    [cwd, onError],
  );

  const loadCommitDetail = useCallback(
    async (hash: string) => {
      if (!cwd) return;
      setLoadingDetail(true);
      setFileDiff('');
      setSelectedFile(null);
      try {
        const res = await forkApi.gitControl.commitShow(cwd, hash);
        const parsed = normalizeCommitDetail(res);
        setDetail(parsed);
        if (parsed && parsed.files[0]) {
          setSelectedFile(parsed.files[0].path);
          void loadFileDiff(hash, parsed.files[0].path);
        }
      } catch (err) {
        setDetail(null);
        onError(err instanceof Error ? err.message : 'Failed to inspect commit');
      } finally {
        setLoadingDetail(false);
      }
    },
    [cwd, loadFileDiff, onError],
  );

  const loadLog = useCallback(
    async (skip = 0, append = false) => {
      if (!cwd) return;
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const res = await forkApi.gitControl.log(cwd, {
          limit: PAGE_SIZE,
          skip,
          all: allRefs,
          search: activeSearch || undefined,
          searchMode,
        });
        const parsed = normalizeCommitsResponse(res);
        setHasMore(parsed.hasMore);
        if (append) {
          setCommits((prev) => [...prev, ...parsed.commits]);
        } else {
          setCommits(parsed.commits);
          const cur = selectedHashRef.current;
          const stillThere = cur && parsed.commits.some((c) => c.hash === cur);
          const target = stillThere ? cur : parsed.commits[0]?.hash ?? null;
          setSelectedHash(target);
          if (target) {
            void loadCommitDetail(target);
          } else {
            setDetail(null);
          }
        }
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Failed to load commit graph');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [cwd, allRefs, activeSearch, searchMode, loadCommitDetail, onError],
  );

  useEffect(() => {
    void loadLog(0, false);
  }, [loadLog, refreshTick]);

  const handleAction = async (kind: 'cherryPick' | 'revert' | 'checkout', hash: string) => {
    setBusyAction(kind);
    onError(null);
    try {
      if (kind === 'cherryPick') await forkApi.gitControl.cherryPick(cwd, hash);
      else if (kind === 'revert') await forkApi.gitControl.revert(cwd, hash);
      else await forkApi.gitControl.checkout(cwd, hash);
      onMutated();
      await loadLog(0, false);
    } catch (err) {
      onError(err instanceof Error ? err.message : `Failed to ${kind} commit`);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Search Toolbar */}
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-border bg-card/55 shrink-0">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') setActiveSearch(searchInput.trim());
            }}
            placeholder="Search commits…"
            className="w-full h-8 pl-8 pr-3 rounded-lg bg-surface border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
          />
        </div>
        <select
          value={searchMode}
          onChange={(e) => setSearchMode(e.target.value as SearchMode)}
          className="h-8 px-2.5 rounded-lg bg-surface border border-border text-xs text-foreground focus:outline-none"
        >
          <option value="all">All</option>
          <option value="message">Message</option>
          <option value="author">Author</option>
          <option value="file">File</option>
          <option value="hash">Hash</option>
        </select>
        <Button size="xs" variant="secondary" onClick={() => setActiveSearch(searchInput.trim())}>
          Search
        </Button>
        {activeSearch && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              setSearchInput('');
              setActiveSearch('');
            }}
          >
            Clear
          </Button>
        )}
        <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none ml-auto">
          <input
            type="checkbox"
            checked={allRefs}
            onChange={(e) => setAllRefs(e.target.checked)}
            className="rounded accent-primary"
          />
          <span>All refs</span>
        </label>
      </div>

      {/* Master-Detail Split */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[400px_1fr] divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
        {/* Left: Commit List */}
        <div className="flex flex-col min-h-0 overflow-hidden bg-sidebar/25">
          <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-2.5 space-y-1">
            {loading && commits.length === 0 ? (
              <LoadingState compact label="Loading commit history…" />
            ) : commits.length === 0 ? (
              <EmptyState
                compact
                icon={<GitCommitHorizontal className="w-5 h-5" />}
                title="No commits found"
                description={activeSearch ? 'Try clearing or adjusting your search filter.' : 'This repository has no commits yet.'}
              />
            ) : (
              <>
                {commits.map((c, idx) => {
                  const active = c.hash === selectedHash;
                  const isMerge = c.parents.length > 1;
                  return (
                    <button
                      key={c.hash}
                      type="button"
                      onClick={() => {
                        setSelectedHash(c.hash);
                        void loadCommitDetail(c.hash);
                      }}
                      className={cn(
                        'w-full text-left flex items-start gap-2.5 px-2.5 py-2 rounded-lg transition-colors cursor-pointer',
                        active
                          ? 'bg-surface border border-border [box-shadow:var(--highlight-rim)]'
                          : 'border border-transparent hover-surface',
                      )}
                    >
                      {/* Visual rail dot */}
                      <div className="flex flex-col items-center pt-1.5 shrink-0">
                        <span
                          className={cn(
                            'w-2.5 h-2.5 rounded-full border-2',
                            isMerge
                              ? 'border-ai-action bg-ai-action/25'
                              : idx === 0
                                ? 'border-success bg-success'
                                : 'border-unread bg-background',
                          )}
                        />
                        {idx < commits.length - 1 && (
                          <span className="w-px h-6 bg-border mt-1" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        {c.refs.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {c.refs.map((r, rIdx) => (
                              <Badge
                                key={`${r.kind}-${r.name}-${rIdx}`}
                                variant={
                                  r.kind === 'head' || r.current
                                    ? 'success'
                                    : r.kind === 'tag'
                                      ? 'warning'
                                      : r.kind === 'remote'
                                        ? 'unread'
                                        : 'neutral'
                                }
                                className="text-[10px] py-0 px-1.5"
                              >
                                {r.kind === 'tag' ? (
                                  <Tag className="w-2.5 h-2.5" />
                                ) : (
                                  <GitBranch className="w-2.5 h-2.5" />
                                )}
                                {r.name}
                              </Badge>
                            ))}
                          </div>
                        )}
                        <div className="text-xs font-medium text-foreground line-clamp-1">
                          {c.subject || '(no message)'}
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground orca-tabular">
                          <span className="truncate">
                            <span className="font-mono text-foreground/80">{c.shortHash}</span> ·{' '}
                            {c.authorName}
                          </span>
                          <span className="shrink-0">{formatRelativeEpoch(c.authorTime)}</span>
                        </div>
                      </div>
                    </button>
                  );
                })}

                {hasMore && (
                  <div className="pt-2 flex justify-center">
                    <Button
                      size="xs"
                      variant="secondary"
                      loading={loadingMore}
                      icon={<ChevronDown className="w-3.5 h-3.5" />}
                      onClick={() => void loadLog(commits.length, true)}
                    >
                      Load More
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Right: Commit Detail + File Diff */}
        <div className="flex flex-col min-h-0 overflow-hidden bg-background">
          {loadingDetail ? (
            <LoadingState label="Inspecting commit…" />
          ) : !detail ? (
            <EmptyState
              icon={<GitCommitHorizontal className="w-6 h-6" />}
              title="Select a commit"
              description="Tap any commit in the history to view metadata, changed files, and diffs."
            />
          ) : (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {/* Commit Header */}
              <div className="p-4 border-b border-border bg-card/60 space-y-2.5 shrink-0">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <h3 className="text-sm font-semibold text-foreground break-words">
                      {detail.subject}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground orca-tabular">
                      <span className="font-mono text-foreground">{detail.shortHash}</span>
                      <span>{detail.authorName}</span>
                      <span>{formatRelativeEpoch(detail.authorTime)}</span>
                      <span>{detail.files.length} changed files</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <Button
                      size="xs"
                      variant="secondary"
                      loading={busyAction === 'cherryPick'}
                      disabled={busyAction !== null}
                      icon={<GitPullRequestDraft className="w-3.5 h-3.5" />}
                      onClick={() => void handleAction('cherryPick', detail.hash)}
                    >
                      Cherry-pick
                    </Button>
                    <Button
                      size="xs"
                      variant="secondary"
                      loading={busyAction === 'revert'}
                      disabled={busyAction !== null}
                      icon={<RotateCcw className="w-3.5 h-3.5" />}
                      onClick={() => void handleAction('revert', detail.hash)}
                    >
                      Revert
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      loading={busyAction === 'checkout'}
                      disabled={busyAction !== null}
                      onClick={() => void handleAction('checkout', detail.hash)}
                    >
                      Checkout
                    </Button>
                  </div>
                </div>
                {detail.body && (
                  <pre className="text-xs font-sans whitespace-pre-wrap text-muted-foreground bg-surface/60 rounded-lg p-2.5 border border-border max-h-28 overflow-y-auto orca-scroll">
                    {detail.body}
                  </pre>
                )}

                {/* Changed Files Strip */}
                {detail.files.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto orca-scroll pt-1">
                    {detail.files.map((f) => {
                      const active = f.path === selectedFile;
                      return (
                        <button
                          key={f.path}
                          type="button"
                          onClick={() => {
                            setSelectedFile(f.path);
                            void loadFileDiff(detail.hash, f.path);
                          }}
                          className={cn(
                            'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11.5px] font-mono shrink-0 cursor-pointer transition-colors',
                            active
                              ? 'bg-primary text-primary-foreground border-transparent'
                              : 'bg-surface/70 text-foreground border-border hover-surface',
                          )}
                        >
                          <span className="font-semibold opacity-80">{f.status}</span>
                          <span className="max-w-[220px] truncate">{f.path}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* File Diff */}
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                {loadingDiff ? (
                  <LoadingState compact label="Loading commit diff…" />
                ) : selectedFile ? (
                  <DiffViewer diff={fileDiff} filePath={selectedFile} />
                ) : (
                  <EmptyState
                    compact
                    title="No file diff"
                    description="This commit has no file diffs to display."
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
