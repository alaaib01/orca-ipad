import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  FileCode2,
  FlaskConical,
  FolderSearch,
  GitBranch,
  Lock,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { MarkdownView } from '@/components/MarkdownView';
import { Badge, Button, EmptyState, ErrorBanner, LoadingState, SegmentedControl, cn } from '@/components/ui';
import {
  formatRefusalReason,
  formatTimestamp,
  formatTokens,
  parseBrowseResult,
  type BrowseMemoryResult,
  type MaintenanceAgent,
  type MemorySubTab,
  type TryTaskPart,
  type TryTaskResult,
} from './types';

export interface MemorySectionProps {
  subTab: MemorySubTab;
  onSubTabChange: (tab: MemorySubTab) => void;
  agent: MaintenanceAgent;
  scopePaths: string[];
  browseData: BrowseMemoryResult | null;
  loadingBrowse: boolean;
  onSearchBrowse: (query?: string) => Promise<void>;
}

function TryTaskPartCard({ label, part }: { label: string; part: TryTaskPart }) {
  const [showContext, setShowContext] = useState(true);
  const delivered = part.items.filter((i) => i.delivered);
  const omittedItems = part.items.filter((i) => !i.delivered);
  const omittedCounts = Object.entries(part.omitted);

  return (
    <div className="orca-card rounded-2xl p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <h4 className="text-sm font-semibold text-foreground">{label}</h4>
          <Badge
            variant={
              part.outcome === 'delivered' || delivered.length > 0
                ? 'success'
                : part.outcome === 'empty'
                  ? 'neutral'
                  : 'warning'
            }
          >
            {part.outcome}
          </Badge>
          <Badge variant="ai" className="orca-tabular">
            {formatTokens(part.tokens)} tokens
          </Badge>
          <Badge variant="neutral" className="orca-tabular">
            {delivered.length} delivered / {omittedItems.length} omitted
          </Badge>
        </div>
      </div>

      {omittedCounts.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-muted-foreground font-medium">Omitted breakdown:</span>
          {omittedCounts.map(([reason, count]) => (
            <Badge key={reason} variant="outline" className="orca-tabular">
              {reason}: {count}
            </Badge>
          ))}
        </div>
      )}

      {/* Delivered Items */}
      <div className="space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-success">
          Delivered ({delivered.length})
        </div>
        {delivered.length === 0 ? (
          <p className="text-xs text-muted-foreground">No memory records would be injected.</p>
        ) : (
          <div className="space-y-2">
            {delivered.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-success/25 bg-success/6 p-3 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground flex items-center gap-1.5 min-w-0">
                    <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" />
                    <span className="truncate">{item.title}</span>
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.authority?.readOnly && (
                      <Badge variant="neutral">
                        <Lock className="w-2.5 h-2.5" />
                        {item.authority.owner || item.authority.ownership}
                      </Badge>
                    )}
                    {item.score !== null && (
                      <Badge variant="success" className="orca-tabular">
                        score {item.score.toFixed(2)}
                      </Badge>
                    )}
                  </div>
                </div>
                {item.reasons.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {item.reasons.map((r, i) => (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded-full bg-card border border-border text-[10.5px] text-muted-foreground"
                      >
                        {r}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Omitted Items */}
      {omittedItems.length > 0 && (
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Omitted Candidates ({omittedItems.length})
          </div>
          <div className="space-y-1.5">
            {omittedItems.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-border bg-surface/50 px-3 py-2.5 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground/85 truncate">
                    {item.title}
                  </span>
                  {item.score !== null && (
                    <Badge variant="neutral" className="orca-tabular shrink-0">
                      score {item.score.toFixed(2)}
                    </Badge>
                  )}
                </div>
                {item.reasons.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {item.reasons.map((r, i) => (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded-full bg-card border border-border text-[10.5px] text-muted-foreground"
                      >
                        {r}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Rendered Context Preview */}
      {part.context.trim().length > 0 && (
        <div className="rounded-xl border border-border overflow-hidden">
          <button
            type="button"
            onClick={() => setShowContext((v) => !v)}
            className="w-full px-3.5 py-2 bg-surface/65 border-b border-border flex items-center justify-between text-xs font-semibold text-foreground cursor-pointer"
          >
            <span>Injected Context Preview</span>
            {showContext ? (
              <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />
            )}
          </button>
          {showContext && (
            <div className="p-3.5 bg-background/70 max-h-72 overflow-y-auto orca-scroll text-xs">
              <MarkdownView content={part.context} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function MemorySection({
  subTab,
  onSubTabChange,
  agent,
  scopePaths,
  browseData,
  loadingBrowse,
  onSearchBrowse,
}: MemorySectionProps) {
  const [kindFilter, setKindFilter] = useState<'all' | 'records' | 'files'>('all');
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [expandedRecords, setExpandedRecords] = useState<Record<string, boolean>>({});
  const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>({});
  const [showCoverage, setShowCoverage] = useState(false);

  // Try Task simulator state
  const [promptInput, setPromptInput] = useState('');
  const [fileInput, setFileInput] = useState('');
  const [simulating, setSimulating] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [simResult, setSimResult] = useState<TryTaskResult | null>(null);

  const records = browseData?.records ?? [];
  const files = browseData?.files ?? [];

  const filteredRecords = useMemo(() => {
    if (kindFilter === 'files') return [];
    const q = activeQuery.trim().toLowerCase();
    if (!q || browseData?.searchApplied) return records;
    return records.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.summary.toLowerCase().includes(q) ||
        r.body.toLowerCase().includes(q) ||
        r.keywords.some((k) => k.toLowerCase().includes(q)),
    );
  }, [records, kindFilter, activeQuery, browseData?.searchApplied]);

  const filteredFiles = useMemo(() => {
    if (kindFilter === 'records') return [];
    const q = activeQuery.trim().toLowerCase();
    if (!q) return files;
    return files.filter(
      (f) => f.path.toLowerCase().includes(q) || f.text.toLowerCase().includes(q),
    );
  }, [files, kindFilter, activeQuery]);

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = searchInput.trim();
    setActiveQuery(trimmed);
    await onSearchBrowse(trimmed || undefined);
  };

  const handleClearSearch = async () => {
    setSearchInput('');
    setActiveQuery('');
    await onSearchBrowse(undefined);
  };

  const handleSimulate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const prompt = promptInput.trim();
    if (!prompt || scopePaths.length === 0) return;
    setSimulating(true);
    setSimError(null);
    try {
      const file = fileInput.trim() || undefined;
      const raw = await forkApi.memoryMaintenance.browse(agent, scopePaths, {
        tryTask: { prompt, ...(file ? { file } : {}) },
      });
      const parsed = parseBrowseResult(raw);
      if (parsed.status === 'refused') {
        setSimError(formatRefusalReason(parsed.refusalReason ?? 'refused'));
        return;
      }
      setSimResult(parsed.tryTask ?? { status: 'unsupported' });
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Context delivery simulation failed');
    } finally {
      setSimulating(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Sub-tab Strip */}
      <div className="px-4 sm:px-5 py-2.5 border-b border-border bg-sidebar/30 shrink-0">
        <SegmentedControl<MemorySubTab>
          size="sm"
          value={subTab}
          onChange={onSubTabChange}
          options={[
            {
              value: 'browser',
              label: 'Browser',
              icon: <BookOpen className="w-3.5 h-3.5" />,
              badge: records.length + files.length || undefined,
            },
            {
              value: 'tryTask',
              label: 'Try Task',
              icon: <FlaskConical className="w-3.5 h-3.5" />,
            },
          ]}
        />
      </div>

      {/* Sub-tab Content */}
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 sm:p-5">
        <div className="max-w-5xl space-y-5">
          {subTab === 'browser' ? (
            <>
              {/* Filter + Search Bar */}
              <div className="orca-card rounded-2xl p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <SegmentedControl<'all' | 'records' | 'files'>
                    size="sm"
                    value={kindFilter}
                    onChange={setKindFilter}
                    options={[
                      { value: 'all', label: 'All', badge: records.length + files.length },
                      { value: 'records', label: 'Records', badge: records.length },
                      { value: 'files', label: 'Provider Files', badge: files.length },
                    ]}
                  />

                  <form
                    onSubmit={(e) => void handleSearch(e)}
                    className="flex items-center gap-1.5 flex-1 min-w-[220px] max-w-md"
                  >
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={searchInput}
                        onChange={(e) => setSearchInput(e.target.value)}
                        placeholder="Search stored memories & files…"
                        className="w-full h-8 pl-8 pr-7 rounded-lg bg-surface border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                      />
                      {searchInput && (
                        <button
                          type="button"
                          onClick={() => void handleClearSearch()}
                          aria-label="Clear search"
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover-text-fg cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <Button size="sm" variant="secondary" type="submit" loading={loadingBrowse}>
                      Search
                    </Button>
                  </form>
                </div>

                {browseData?.recordsError && (
                  <ErrorBanner title="Agent Store Error" message={browseData.recordsError} />
                )}
                {browseData?.status === 'refused' && (
                  <ErrorBanner message={formatRefusalReason(browseData.refusalReason ?? 'refused')} />
                )}
              </div>

              {loadingBrowse && !browseData ? (
                <LoadingState label="Reading agent memory store and provider files…" />
              ) : filteredRecords.length === 0 && filteredFiles.length === 0 ? (
                <EmptyState
                  icon={<Database className="w-6 h-6" />}
                  title={activeQuery ? 'No memories match your search' : 'No memories in this scope'}
                  description={
                    activeQuery
                      ? 'Try broader keywords or clear the search query.'
                      : 'Run Memory Consolidation on recent sessions to build project memory.'
                  }
                />
              ) : (
                <div className="space-y-5">
                  {/* Agent Store Records */}
                  {filteredRecords.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Memory Records ({filteredRecords.length}
                          {browseData?.recordsTruncated ? '+' : ''})
                        </h3>
                      </div>

                      {filteredRecords.map((rec) => {
                        const expanded = Boolean(expandedRecords[rec.id]);
                        return (
                          <div key={rec.id} className="orca-card rounded-2xl overflow-hidden">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedRecords((prev) => ({
                                  ...prev,
                                  [rec.id]: !prev[rec.id],
                                }))
                              }
                              className="w-full p-4 text-left hover-surface transition-colors cursor-pointer space-y-2"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-start gap-2 min-w-0">
                                  {expanded ? (
                                    <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                                  ) : (
                                    <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                                  )}
                                  <div className="min-w-0 space-y-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <Badge variant={rec.kind === 'decision' ? 'ai' : 'success'}>
                                        {rec.kind ?? 'memory'}
                                      </Badge>
                                      {rec.type && <Badge variant="outline">{rec.type}</Badge>}
                                      {rec.appliesTo && (
                                        <Badge variant="neutral">
                                          {rec.appliesTo}
                                          {rec.branch ? ` · ${rec.branch}` : ''}
                                        </Badge>
                                      )}
                                      {rec.appliesHere === false && (
                                        <Badge variant="warning">Other scope</Badge>
                                      )}
                                      {rec.owner && (
                                        <Badge variant="neutral">
                                          <Lock className="w-2.5 h-2.5" />
                                          {rec.owner}
                                        </Badge>
                                      )}
                                      {rec.evidenceCount !== undefined && rec.evidenceCount > 0 && (
                                        <Badge variant="outline" className="orca-tabular">
                                          {rec.evidenceCount} refs
                                        </Badge>
                                      )}
                                    </div>
                                    <div className="text-sm font-semibold text-foreground leading-snug">
                                      {rec.title}
                                    </div>
                                    {rec.summary && (
                                      <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                                        {rec.summary}
                                      </p>
                                    )}
                                  </div>
                                </div>
                                <span className="text-[11px] text-muted-foreground shrink-0 orca-tabular">
                                  {formatTimestamp(rec.updatedAt ?? rec.createdAt)}
                                </span>
                              </div>

                              {rec.keywords.length > 0 && (
                                <div className="flex flex-wrap gap-1 pl-6">
                                  {rec.keywords.map((kw) => (
                                    <span
                                      key={kw}
                                      className="px-2 py-0.5 rounded-full bg-surface border border-border text-[10.5px] text-muted-foreground"
                                    >
                                      #{kw}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </button>

                            {expanded && (
                              <div className="px-4 py-3.5 border-t border-border/80 bg-surface/35 text-xs space-y-2">
                                {rec.body ? (
                                  <MarkdownView content={rec.body} />
                                ) : (
                                  <p className="text-muted-foreground italic">No body content.</p>
                                )}
                                <div className="pt-2 border-t border-border/60 flex flex-wrap items-center gap-3 text-[10.5px] font-mono text-muted-foreground">
                                  <span>id: {rec.id}</span>
                                  {rec.expiresAt && <span>expires: {rec.expiresAt}</span>}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Provider Files */}
                  {filteredFiles.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Provider Memory Files ({filteredFiles.length})
                        </h3>
                        {browseData && browseData.filesSkipped > 0 && (
                          <Badge variant="warning" className="orca-tabular">
                            {browseData.filesSkipped} skipped
                          </Badge>
                        )}
                      </div>

                      {filteredFiles.map((file) => {
                        const expanded = Boolean(expandedFiles[file.path]);
                        return (
                          <div key={file.path} className="orca-card rounded-2xl overflow-hidden">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedFiles((prev) => ({
                                  ...prev,
                                  [file.path]: !prev[file.path],
                                }))
                              }
                              className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover-surface transition-colors cursor-pointer"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                {expanded ? (
                                  <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                                ) : (
                                  <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
                                )}
                                <FileCode2 className="w-4 h-4 text-ai-action shrink-0" />
                                <span className="font-mono text-xs text-foreground truncate">
                                  {file.path}
                                </span>
                                {file.type && <Badge variant="outline">{file.type}</Badge>}
                              </div>
                              <span className="text-[11px] text-muted-foreground shrink-0 orca-tabular">
                                {formatTimestamp(file.updatedAt)}
                              </span>
                            </button>

                            {expanded && (
                              <div className="border-t border-border/80 bg-background/80 p-3.5 overflow-x-auto orca-scroll max-h-80 overflow-y-auto">
                                <pre className="font-mono text-[11.5px] leading-relaxed text-foreground/90 whitespace-pre-wrap break-words">
                                  {file.text}
                                </pre>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Collapsible Folder Coverage Diagnostics */}
              {browseData && browseData.coverage.length > 0 && (
                <div className="orca-card rounded-2xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowCoverage((v) => !v)}
                    className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-medium text-muted-foreground hover-surface cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <FolderSearch className="w-3.5 h-3.5" />
                      Folder Coverage Diagnostics ({browseData.coverage.length})
                    </span>
                    {showCoverage ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </button>
                  {showCoverage && (
                    <div className="border-t border-border divide-y divide-border/70">
                      {browseData.coverage.map((c, idx) => (
                        <div
                          key={`${c.folder}-${c.kind}-${idx}`}
                          className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Badge variant={c.kind === 'decision' ? 'ai' : 'neutral'}>
                              {c.kind}
                            </Badge>
                            <span className="font-mono text-[11px] text-foreground break-all">
                              {c.folder}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {c.truncated && <Badge variant="warning">Truncated</Badge>}
                            {c.error ? (
                              <Badge variant="danger">{c.error}</Badge>
                            ) : (
                              <Badge variant="success">OK</Badge>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            /* Try Task Simulator */
            <div className="space-y-5">
              <form
                onSubmit={(e) => void handleSimulate(e)}
                className="orca-card rounded-2xl p-4 sm:p-5 space-y-3.5"
              >
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    Try Task — Context Delivery Simulator
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                    Preview exactly which memory records recall hooks would inject for a task
                    prompt and optional file path (read-only, no delivery log written).
                  </p>
                </div>

                <label className="space-y-1 block">
                  <span className="text-xs font-medium text-foreground">Task Prompt</span>
                  <textarea
                    rows={3}
                    value={promptInput}
                    onChange={(e) => setPromptInput(e.target.value)}
                    placeholder="e.g. Refactor RPC retry backoff and handle reconnect tokens safely…"
                    className="w-full p-3 rounded-xl bg-surface border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 resize-y"
                  />
                </label>

                <label className="space-y-1 block">
                  <span className="text-xs font-medium text-foreground">
                    Optional File Path
                  </span>
                  <div className="relative">
                    <GitBranch className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={fileInput}
                      onChange={(e) => setFileInput(e.target.value)}
                      placeholder="e.g. src/protocol/rpc-client.ts"
                      className="w-full h-9 pl-8 pr-3 rounded-xl bg-surface border border-border font-mono text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                    />
                  </div>
                </label>

                <div className="flex justify-end pt-1">
                  <Button
                    type="submit"
                    size="md"
                    variant="primary"
                    loading={simulating}
                    disabled={!promptInput.trim() || scopePaths.length === 0}
                    icon={<Sparkles className="w-4 h-4" />}
                  >
                    Simulate Context Delivery
                  </Button>
                </div>
              </form>

              {simError && <ErrorBanner message={simError} onDismiss={() => setSimError(null)} />}

              {simResult && (
                <>
                  {simResult.status === 'unsupported' ? (
                    <div className="orca-card rounded-2xl p-5 text-xs text-muted-foreground">
                      This host&apos;s `orca-util` build does not support recall simulation yet.
                    </div>
                  ) : simResult.status === 'failed' ? (
                    <ErrorBanner title="Simulation failed" message={simResult.message} />
                  ) : (
                    <div className="space-y-4">
                      <TryTaskPartCard label="Prompt Recall Result" part={simResult.prompt} />
                      {simResult.file && (
                        <TryTaskPartCard label="File-Scoped Recall Result" part={simResult.file} />
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
