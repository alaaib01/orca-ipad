import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FileWarning,
  FolderGit2,
  GitCommitHorizontal,
  Globe,
  PackageCheck,
  Play,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { Badge, Button, EmptyState, ErrorBanner, LoadingState, cn } from '@/components/ui';
import type {
  SkillsContextTarget,
  SkillsProjectItem,
  SkillsResolve,
  SkillsSourceSkill,
  SkillsSources,
  SkillsStatus,
  SkillsStatusTarget,
} from './types';

/* -------------------------------------------------------------------------- */
/* Status Tab                                                                 */
/* -------------------------------------------------------------------------- */

export interface StatusTabProps {
  status: SkillsStatus | null;
  resolved: SkillsResolve | null;
  projects: SkillsProjectItem[];
  loading: boolean;
  onRecheck: () => void;
  onOpenPreview: (target: SkillsContextTarget, label: string, path?: string) => void;
}

function targetStatusMeta(target: SkillsStatusTarget): {
  label: string;
  variant: 'success' | 'warning' | 'danger';
} {
  if (target.error) return { label: 'Error', variant: 'danger' };
  if (target.conflicts.total > 0) {
    return {
      label: `${target.conflicts.total} Conflict${target.conflicts.total === 1 ? '' : 's'}`,
      variant: 'danger',
    };
  }
  if (target.pending > 0) {
    return { label: `${target.pending} Pending`, variant: 'warning' };
  }
  return { label: 'In Sync', variant: 'success' };
}

export function StatusTab({
  status,
  resolved,
  projects,
  loading,
  onRecheck,
  onOpenPreview,
}: StatusTabProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const projectByPath = useMemo(() => {
    const map = new Map<string, SkillsProjectItem>();
    for (const p of projects) {
      if (p.kind === 'project') map.set(p.path, p);
    }
    return map;
  }, [projects]);

  const desiredByPath = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of resolved?.projects ?? []) {
      if (r.skills) map.set(r.project, r.skills.total);
    }
    return map;
  }, [resolved]);

  const kpis = useMemo(() => {
    const targets = status?.targets ?? [];
    let inSync = 0;
    let pendingChanges = 0;
    let conflicts = 0;
    for (const t of targets) {
      if (!t.error && t.pending === 0 && t.conflicts.total === 0) inSync += 1;
      pendingChanges += t.pending;
      conflicts += t.conflicts.total;
    }
    return { total: targets.length, inSync, pendingChanges, conflicts };
  }, [status]);

  if (loading && !status) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-5">
        <LoadingState label="Checking sync status across targets…" />
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 sm:p-5 space-y-5">
      <div className="max-w-5xl space-y-5">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-semibold text-foreground">Host Sync Status</h3>
            {status?.legacyMode && <Badge variant="warning">Legacy Mode</Badge>}
          </div>
          <Button
            size="sm"
            variant="secondary"
            loading={loading}
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={onRecheck}
          >
            Re-check All
          </Button>
        </div>

        {status?.error && <ErrorBanner message={status.error} onRetry={onRecheck} />}

        {/* Summary KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="orca-card rounded-2xl p-4">
            <div className="text-[11px] font-medium text-muted-foreground">Total Targets</div>
            <div className="text-2xl font-semibold text-foreground orca-tabular mt-1">
              {kpis.total}
            </div>
          </div>
          <div className="orca-card rounded-2xl p-4">
            <div className="text-[11px] font-medium text-muted-foreground">In Sync</div>
            <div className="text-2xl font-semibold text-success orca-tabular mt-1">
              {kpis.inSync}
            </div>
          </div>
          <div className="orca-card rounded-2xl p-4">
            <div className="text-[11px] font-medium text-muted-foreground">Pending Changes</div>
            <div
              className={cn(
                'text-2xl font-semibold orca-tabular mt-1',
                kpis.pendingChanges > 0 ? 'text-warning' : 'text-foreground',
              )}
            >
              {kpis.pendingChanges}
            </div>
          </div>
          <div className="orca-card rounded-2xl p-4">
            <div className="text-[11px] font-medium text-muted-foreground">Conflicts</div>
            <div
              className={cn(
                'text-2xl font-semibold orca-tabular mt-1',
                kpis.conflicts > 0 ? 'text-destructive' : 'text-foreground',
              )}
            >
              {kpis.conflicts}
            </div>
          </div>
        </div>

        {/* Target Cards */}
        {!status || status.targets.length === 0 ? (
          <EmptyState
            icon={<PackageCheck className="w-6 h-6" />}
            title="No status targets reported"
            description="Tap Re-check All to inspect Global and project targets on the host."
            action={
              <Button size="sm" variant="primary" onClick={onRecheck}>
                Re-check All
              </Button>
            }
          />
        ) : (
          <div className="space-y-3">
            {status.targets.map((item) => {
              const isGlobal = item.target === 'global';
              const repoPath = item.target.startsWith('repo ')
                ? item.target.slice('repo '.length)
                : item.target;
              const matchedProject = isGlobal ? null : projectByPath.get(repoPath) ?? null;
              const label = isGlobal
                ? 'Global Agent Context'
                : matchedProject?.label || repoPath.split('/').filter(Boolean).pop() || repoPath;
              const desiredCount = isGlobal ? null : (desiredByPath.get(repoPath) ?? null);
              const meta = targetStatusMeta(item);
              const detailCount =
                item.changes.total +
                item.conflicts.total +
                item.unmanagedCopies.total +
                item.discoveredDuplicates.total;
              const isExpanded = Boolean(expanded[item.target]);
              const applyTarget: SkillsContextTarget | null = isGlobal
                ? { kind: 'global' }
                : matchedProject?.target ?? null;

              return (
                <div key={item.target} className="orca-card rounded-2xl overflow-hidden">
                  <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={cn(
                          'w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5',
                          isGlobal
                            ? 'bg-ai-action/14 text-ai-action'
                            : meta.variant === 'danger'
                              ? 'bg-destructive/12 text-destructive'
                              : meta.variant === 'warning'
                                ? 'bg-warning/12 text-warning'
                                : 'bg-success/12 text-success',
                        )}
                      >
                        {isGlobal ? (
                          <Globe className="w-4 h-4" />
                        ) : (
                          <FolderGit2 className="w-4 h-4" />
                        )}
                      </div>

                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-foreground truncate">
                            {label}
                          </span>
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                          {desiredCount !== null && (
                            <Badge variant="outline" className="orca-tabular">
                              {desiredCount} skills
                            </Badge>
                          )}
                          {item.unmanagedCopies.total > 0 && (
                            <Badge variant="warning" className="orca-tabular">
                              {item.unmanagedCopies.total} unmanaged
                            </Badge>
                          )}
                          {item.discoveredDuplicates.total > 0 && (
                            <Badge variant="warning" className="orca-tabular">
                              {item.discoveredDuplicates.total} duplicate
                            </Badge>
                          )}
                        </div>
                        {!isGlobal && (
                          <p className="text-[11px] font-mono text-muted-foreground break-all">
                            {repoPath}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {detailCount > 0 && (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() =>
                            setExpanded((prev) => ({
                              ...prev,
                              [item.target]: !prev[item.target],
                            }))
                          }
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                          Details ({detailCount})
                        </Button>
                      )}
                      {applyTarget && (
                        <Button
                          size="xs"
                          variant={item.pending > 0 ? 'primary' : 'outline'}
                          icon={<Play className="w-3 h-3" />}
                          onClick={() =>
                            onOpenPreview(applyTarget, label, isGlobal ? undefined : repoPath)
                          }
                        >
                          Preview & Apply
                        </Button>
                      )}
                    </div>
                  </div>

                  {item.error && (
                    <div className="px-4 pb-4">
                      <ErrorBanner message={item.error} />
                    </div>
                  )}

                  {isExpanded && detailCount > 0 && (
                    <div className="px-4 py-3.5 border-t border-border/80 bg-surface/40 space-y-3">
                      {item.conflicts.items.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold text-destructive flex items-center gap-1.5">
                            <ShieldAlert className="w-3.5 h-3.5" />
                            Conflicts ({item.conflicts.total})
                          </div>
                          {item.conflicts.items.map((c, idx) => (
                            <div
                              key={`${c.path}-${idx}`}
                              className="rounded-lg border border-destructive/25 bg-destructive/8 px-3 py-2 text-xs"
                            >
                              <div className="font-mono text-[11px] text-foreground break-all">
                                {c.path}
                              </div>
                              <div className="text-destructive mt-0.5">{c.reason}</div>
                            </div>
                          ))}
                        </div>
                      )}

                      {item.changes.items.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold text-foreground">
                            Pending Changes ({item.changes.total})
                          </div>
                          <div className="rounded-xl border border-border bg-card divide-y divide-border/70">
                            {item.changes.items.map((ch, idx) => (
                              <div key={`${ch.path}-${idx}`} className="px-3 py-2 text-xs">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge variant="warning">{ch.action}</Badge>
                                  <span className="font-mono text-[11px] text-foreground break-all">
                                    {ch.path}
                                  </span>
                                </div>
                                {ch.why && (
                                  <p className="text-[11px] text-muted-foreground mt-0.5">
                                    {ch.why}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {item.unmanagedCopies.items.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold text-warning flex items-center gap-1.5">
                            <FileWarning className="w-3.5 h-3.5" />
                            Unmanaged Copies ({item.unmanagedCopies.total})
                          </div>
                          <div className="space-y-1">
                            {item.unmanagedCopies.items.map((u, idx) => (
                              <div
                                key={`${u.path}-${idx}`}
                                className="flex items-center justify-between gap-2 rounded-lg bg-card border border-border px-3 py-1.5 text-xs"
                              >
                                <span className="font-medium text-foreground">{u.skill}</span>
                                <span className="font-mono text-[11px] text-muted-foreground truncate">
                                  {u.path}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {item.discoveredDuplicates.items.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold text-warning flex items-center gap-1.5">
                            <Copy className="w-3.5 h-3.5" />
                            Discovered Duplicates ({item.discoveredDuplicates.total})
                          </div>
                          <div className="space-y-1.5">
                            {item.discoveredDuplicates.items.map((d, idx) => (
                              <div
                                key={`${d.skill}-${idx}`}
                                className="rounded-lg bg-card border border-border px-3 py-2 text-xs space-y-0.5"
                              >
                                <div className="font-medium text-foreground">{d.skill}</div>
                                <div className="font-mono text-[11px] text-muted-foreground break-all">
                                  Repo: {d.repoRoot}
                                </div>
                                {d.homeRoots.length > 0 && (
                                  <div className="font-mono text-[11px] text-muted-foreground break-all">
                                    Home: {d.homeRoots.join(', ')}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Sources Tab                                                                */
/* -------------------------------------------------------------------------- */

export interface SourcesTabProps {
  sources: SkillsSources | null;
  loading: boolean;
  onReread: () => void;
}

function diffLineStyle(line: string): string {
  if (line.startsWith('+') && !line.startsWith('+++')) {
    return 'bg-success/12 text-success';
  }
  if (line.startsWith('-') && !line.startsWith('---')) {
    return 'bg-destructive/12 text-destructive';
  }
  if (line.startsWith('@@')) {
    return 'bg-ai-action/10 text-ai-action';
  }
  return 'text-foreground/85';
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function SourceSkillCard({ skill }: { skill: SkillsSourceSkill }) {
  const [diffOpen, setDiffOpen] = useState(false);
  const { staged, diff } = skill;
  const problems = [...(staged?.errors ?? []), ...(staged?.refused ?? [])];
  const shortCommit = skill.commit ? skill.commit.slice(0, 10) : null;
  const stagedCommit = staged?.commit ? staged.commit.slice(0, 10) : null;

  return (
    <div className="orca-card rounded-2xl p-4 space-y-3">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-semibold text-foreground">{skill.name}</span>
            {skill.status && (
              <Badge variant={skill.status === 'active' || skill.status === 'pinned' ? 'success' : 'neutral'}>
                {skill.status}
              </Badge>
            )}
            {skill.licence && (
              <Badge variant="outline">
                <Scale className="w-2.5 h-2.5" />
                {skill.licence}
              </Badge>
            )}
          </div>
          {skill.repo && (
            <div className="text-[11.5px] font-mono text-muted-foreground break-all">
              {skill.repo}
              {skill.path ? ` · ${skill.path}` : ''}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
          {shortCommit && (
            <Badge variant="neutral" className="font-mono">
              <GitCommitHorizontal className="w-3 h-3" />
              {shortCommit}
            </Badge>
          )}
          {staged ? (
            <Badge
              variant={
                staged.matchesLock === true
                  ? 'success'
                  : staged.matchesLock === false
                    ? 'warning'
                    : 'neutral'
              }
            >
              {staged.reviewStatus ? `Review: ${staged.reviewStatus}` : 'Staged'}
            </Badge>
          ) : (
            <Badge variant="outline">Not staged</Badge>
          )}
        </div>
      </div>

      {/* Catalog Groups & Staged Metadata */}
      <div className="flex flex-wrap items-center gap-1.5">
        {skill.catalogGroups.map((g) => (
          <Badge key={g} variant="ai">
            {g}
          </Badge>
        ))}
        {staged && (
          <span className="text-[11px] text-muted-foreground orca-tabular ml-auto">
            Staged {stagedCommit ? `@ ${stagedCommit}` : ''} · {staged.fileCount} files ·{' '}
            {formatBytes(staged.bytes)}
            {staged.executableLooking > 0 ? ` · ${staged.executableLooking} exec` : ''}
            {staged.matchesLock === true
              ? ' · matches lock'
              : staged.matchesLock === false
                ? ' · differs from lock'
                : ''}
          </span>
        )}
      </div>

      {/* Errors / Refusals */}
      {problems.length > 0 && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/8 p-3 space-y-1">
          <div className="text-[11px] font-semibold text-destructive flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" />
            Staging Issues ({problems.length})
          </div>
          <ul className="list-disc pl-4 space-y-0.5 text-xs text-destructive/90">
            {problems.map((p, i) => (
              <li key={i} className="break-words">
                {p}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Expandable Staged Diff Viewer */}
      {diff && (
        <div className="rounded-xl border border-border overflow-hidden bg-surface/35">
          <button
            type="button"
            onClick={() => setDiffOpen((v) => !v)}
            className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-medium text-foreground hover-surface cursor-pointer"
          >
            <span className="flex items-center gap-2 flex-wrap">
              {diffOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />
              )}
              <FileCode2 className="w-3.5 h-3.5 text-muted-foreground" />
              <span>Staged vs Catalog Diff</span>
              <span className="text-[11px] text-success orca-tabular">+{diff.added}</span>
              <span className="text-[11px] text-warning orca-tabular">~{diff.changed}</span>
              <span className="text-[11px] text-destructive orca-tabular">-{diff.removed}</span>
              <span className="text-[11px] text-muted-foreground orca-tabular">
                ({diff.unchanged} unchanged)
              </span>
            </span>
            <span className="text-[11px] text-muted-foreground orca-tabular shrink-0">
              {diff.files.total} file{diff.files.total === 1 ? '' : 's'}
            </span>
          </button>

          {diffOpen && (
            <div className="border-t border-border p-3.5 space-y-3">
              {diff.baseline === 'none' && (
                <p className="text-xs text-muted-foreground">
                  No catalog copy exists yet — every staged file counts as added.
                </p>
              )}
              {diff.localOnly.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Catalog-only files: <span className="font-mono">{diff.localOnly.join(', ')}</span>
                </p>
              )}
              {diff.treeCapped && (
                <div className="text-xs text-warning">
                  Tree exceeded 2,000 files; remaining files were not compared.
                </div>
              )}

              {/* File list */}
              {diff.files.items.length > 0 && (
                <div className="rounded-lg border border-border bg-card divide-y divide-border/60">
                  {diff.files.items.map((f, idx) => (
                    <div
                      key={`${f.status}-${f.path}-${idx}`}
                      className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11.5px] font-mono"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Badge
                          variant={
                            f.status.startsWith('A') || f.status === 'added'
                              ? 'success'
                              : f.status.startsWith('D') || f.status === 'removed'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {f.status}
                        </Badge>
                        <span className="text-foreground break-all">{f.path}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 orca-tabular">
                        {f.addedLines != null && (
                          <span className="text-success">+{f.addedLines}</span>
                        )}
                        {f.removedLines != null && (
                          <span className="text-destructive">-{f.removedLines}</span>
                        )}
                        {f.binary && <Badge variant="neutral">binary</Badge>}
                        {f.tooLarge && <Badge variant="warning">too large</Badge>}
                      </div>
                    </div>
                  ))}
                  {diff.files.total > diff.files.items.length && (
                    <div className="px-3 py-1.5 text-[11px] text-muted-foreground">
                      +{diff.files.total - diff.files.items.length} more files not listed
                    </div>
                  )}
                </div>
              )}

              {/* Unified Diff Lines */}
              {diff.diff.lines.length > 0 && (
                <div className="rounded-xl border border-border bg-background/85 overflow-x-auto orca-scroll max-h-72 overflow-y-auto font-mono text-[11px] leading-[18px] py-1.5">
                  {diff.diff.lines.map((line, i) => (
                    <div
                      key={i}
                      className={cn('px-3 whitespace-pre-wrap break-all', diffLineStyle(line))}
                    >
                      {line || ' '}
                    </div>
                  ))}
                </div>
              )}
              {diff.diff.truncated && (
                <p className="text-[11px] text-muted-foreground orca-tabular">
                  Showing {diff.diff.lines.length} of {diff.diff.total} diff lines.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function SourcesTab({ sources, loading, onReread }: SourcesTabProps) {
  const [search, setSearch] = useState('');

  const filteredItems = useMemo(() => {
    const items = sources?.skills.items ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.repo ?? '').toLowerCase().includes(q) ||
        (s.licence ?? '').toLowerCase().includes(q) ||
        s.catalogGroups.some((g) => g.toLowerCase().includes(q)),
    );
  }, [sources, search]);

  if (loading && !sources) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-5">
        <LoadingState label="Reading upstream lockfile and staging directory…" />
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 sm:p-5 space-y-5">
      <div className="max-w-5xl space-y-5">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Upstream Sources & Staging</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Read-only view of pinned upstream skill commits and locally staged diffs.
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            loading={loading}
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={onReread}
          >
            Re-read Sources
          </Button>
        </div>

        {/* Error Banners */}
        {sources?.error && <ErrorBanner message={sources.error} onRetry={onReread} />}
        {sources?.lockError && <ErrorBanner title="Lockfile Error" message={sources.lockError} />}
        {sources?.stageError && <ErrorBanner title="Staging Error" message={sources.stageError} />}

        {/* Lockfile & Staging Summary Header */}
        {sources && (
          <div className="orca-card rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <div className="text-[11px] text-muted-foreground">Lock Version</div>
              <div className="font-semibold text-foreground mt-0.5 orca-tabular">
                {sources.lockVersion !== null && sources.lockVersion !== undefined
                  ? `v${sources.lockVersion}`
                  : '—'}
              </div>
            </div>
            <div className="sm:col-span-2 lg:col-span-1">
              <div className="text-[11px] text-muted-foreground">Staging Status</div>
              <div className="mt-1">
                {sources.stagePresent ? (
                  <Badge variant="success">
                    <CheckCircle2 className="w-3 h-3" />
                    Stage Present
                  </Badge>
                ) : (
                  <Badge variant="neutral">No Stage Folder</Badge>
                )}
              </div>
            </div>
            <div className="sm:col-span-2">
              <div className="text-[11px] text-muted-foreground">Lockfile Path</div>
              <div className="font-mono text-[11px] text-foreground break-all mt-0.5">
                {sources.lockPath || '—'}
              </div>
              {sources.stageDir && (
                <div className="font-mono text-[10.5px] text-muted-foreground break-all mt-1">
                  Stage: {sources.stageDir}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Search Input */}
        {(sources?.skills.items.length ?? 0) > 0 && (
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter upstream skills by name, repo, licence, or group…"
              className="w-full h-9 pl-9 pr-3 rounded-xl bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            />
          </div>
        )}

        {/* Upstream Skills List */}
        {!sources || filteredItems.length === 0 ? (
          <EmptyState
            icon={<FileCode2 className="w-6 h-6" />}
            title={
              sources && sources.skills.items.length > 0
                ? 'No upstream skills match your filter'
                : 'No pinned upstream skills found'
            }
          />
        ) : (
          <div className="space-y-3">
            {filteredItems.map((skill) => (
              <SourceSkillCard key={skill.name} skill={skill} />
            ))}
            {sources.skills.truncated > 0 && (
              <p className="text-xs text-muted-foreground text-center py-2">
                +{sources.skills.truncated} more upstream skills omitted
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
