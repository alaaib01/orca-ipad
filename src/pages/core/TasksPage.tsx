import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  CheckSquare,
  ExternalLink,
  GitBranch,
  GitPullRequest,
  CircleDot,
  Search,
  Terminal,
  User,
} from 'lucide-react';
import { useUiStore, useWorkbenchStore, useWorkspaceStore } from '@/state';
import { tasksApi, type TaskItem } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  SegmentedControl,
  cn,
} from '@/components/ui';
import { MarkdownView } from '@/components/MarkdownView';
import { PageFrame } from '../PageShell';

type ProviderFilter = 'all' | 'github' | 'linear';

function safeDisplay(val: unknown): string {
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (typeof val === 'object' && val !== null) {
    const o = val as Record<string, unknown>;
    for (const k of ['name', 'displayName', 'login', 'title', 'label', 'key', 'identifier']) {
      if (typeof o[k] === 'string' && o[k]) return o[k] as string;
    }
  }
  return '';
}

function stateBadgeVariant(
  state: string
): 'neutral' | 'success' | 'warning' | 'danger' | 'ai' {
  const s = state.toLowerCase();
  if (s.includes('done') || s.includes('merged') || s.includes('complete')) return 'success';
  if (s.includes('progress') || s.includes('review') || s.includes('started')) return 'ai';
  if (s.includes('block') || s.includes('cancel') || s.includes('closed')) return 'danger';
  if (s.includes('draft') || s.includes('backlog') || s.includes('triage')) return 'warning';
  return 'neutral';
}

export function TasksPage() {
  const setActiveView = useUiStore((s) => s.setActiveView);
  const openTab = useWorkbenchStore((s) => s.openTab);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const repos = useWorkspaceStore((s) => s.repos);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);
  const storeRepoId = useWorkspaceStore((s) => s.activeRepoId);

  const activeWorktree = worktrees.find((w) => w.id === activeWorktreeId);
  const defaultRepoId = activeWorktree?.repoId ?? storeRepoId ?? repos[0]?.id ?? '';

  const [selectedRepoId, setSelectedRepoId] = useState<string>(defaultRepoId);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [provider, setProvider] = useState<ProviderFilter>('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const requestSeqRef = useRef(0);

  // Sync default repo when repos arrive for the first time
  useEffect(() => {
    if (!selectedRepoId && defaultRepoId) {
      setSelectedRepoId(defaultRepoId);
    }
  }, [defaultRepoId, selectedRepoId]);

  const effectiveRepoId = selectedRepoId || defaultRepoId || null;

  const loadTasks = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const requests: Array<{
        source: 'github' | 'linear';
        promise: Promise<TaskItem[]>;
      }> = [];

      if (effectiveRepoId) {
        requests.push({
          source: 'github',
          promise: tasksApi.listGitHub(effectiveRepoId),
        });
      }
      requests.push({ source: 'linear', promise: tasksApi.listLinear() });

      const settled = await Promise.allSettled(requests.map((r) => r.promise));
      if (seq !== requestSeqRef.current) return;

      const combined: TaskItem[] = [];
      const errors: string[] = [];

      settled.forEach((res, idx) => {
        const source = requests[idx]!.source;
        if (res.status === 'fulfilled' && Array.isArray(res.value)) {
          for (const item of res.value) {
            if (!item || typeof item !== 'object') continue;
            combined.push({
              ...item,
              id: safeDisplay(item.id) || `${source}-${combined.length}`,
              key: safeDisplay(item.key) || safeDisplay(item.id),
              title: safeDisplay(item.title) || 'Untitled',
              state: safeDisplay(item.state) || 'open',
              assignee: item.assignee ? safeDisplay(item.assignee) : undefined,
              author: item.author ? safeDisplay(item.author) : undefined,
              teamName: item.teamName ? safeDisplay(item.teamName) : undefined,
              labels: Array.isArray(item.labels)
                ? item.labels.map((l) => safeDisplay(l)).filter(Boolean)
                : [],
              provider: item.provider ?? source,
            });
          }
        } else if (res.status === 'rejected') {
          const msg =
            res.reason instanceof Error
              ? res.reason.message
              : `${source} fetch failed`;
          errors.push(`${source}: ${msg}`);
        }
      });

      setTasks(combined);
      setSelectedId((prev) =>
        prev && combined.some((t) => t.id === prev)
          ? prev
          : combined[0]?.id ?? null
      );

      if (combined.length === 0 && errors.length === requests.length) {
        setError(errors.join(' · '));
      }
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load tasks');
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [effectiveRepoId]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const counts = useMemo(() => {
    let github = 0;
    let linear = 0;
    for (const t of tasks) {
      if (t.provider === 'github') github++;
      else if (t.provider === 'linear') linear++;
    }
    return { all: tasks.length, github, linear };
  }, [tasks]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((t) => {
      if (provider !== 'all' && t.provider !== provider) return false;
      if (!q) return true;
      return `${t.key} ${t.title} ${t.state} ${t.assignee ?? ''} ${t.teamName ?? ''} ${(t.labels ?? []).join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [tasks, provider, query]);

  const selected =
    filtered.find((t) => t.id === selectedId) ?? filtered[0] ?? null;

  const startAgentForTask = (task: TaskItem) => {
    nativeBridge.haptic('medium');
    setActiveView('workbench');
    const promptLines = [
      `Work on ${task.provider.toUpperCase()} ${task.type === 'pr' ? 'PR' : 'issue'} ${task.key || task.id}: ${task.title}`,
      task.state ? `Status: ${task.state}` : null,
      task.branchName ? `Branch: ${task.branchName}` : null,
      task.url ? `Reference: ${task.url}` : null,
      task.description ? `\nDescription:\n${task.description.slice(0, 2000)}` : null,
      '\nPlease inspect the codebase and propose an implementation plan.',
    ].filter(Boolean);

    const defaultAgent = useUiStore.getState().defaultAgent || 'claude';
    openTab({
      kind: 'agent-session',
      title: `${task.key || 'Task'} · ${defaultAgent}`,
      agentId: defaultAgent,
      worktreeId: activeWorktreeId ?? undefined,
      cwd: activeWorktreePath ?? undefined,
      metadata: {
        initialPrompt: promptLines.join('\n'),
        taskId: task.id,
      },
    });
  };

  return (
    <PageFrame
      title="Tasks"
      subtitle="Unified GitHub & Linear issues and pull requests"
      icon={<CheckSquare className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void loadTasks()}
      onClearError={() => setError(null)}
      toolbar={
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            value={provider}
            onChange={setProvider}
            options={[
              { value: 'all', label: 'All', badge: counts.all },
              { value: 'github', label: 'GitHub', badge: counts.github || undefined },
              { value: 'linear', label: 'Linear', badge: counts.linear || undefined },
            ]}
          />
          {repos.length > 0 && (
            <select
              aria-label="Project repository"
              value={effectiveRepoId ?? ''}
              onChange={(e) => setSelectedRepoId(e.target.value)}
              className="h-8 px-2.5 rounded-[9px] bg-card border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 max-w-[180px] truncate"
            >
              {repos.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.displayName || r.name || r.id}
                </option>
              ))}
            </select>
          )}
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter issues or PRs…"
              className="w-full h-8 pl-8 pr-3 rounded-[9px] bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            />
          </div>
        </div>
      }
    >
      <div className="h-full flex flex-col md:flex-row overflow-hidden">
        {/* Master List */}
        <div className="w-full md:w-[356px] lg:w-[388px] border-b md:border-b-0 md:border-r border-border overflow-y-auto orca-scroll overscroll-contain p-2.5 space-y-1.5 shrink-0">
          {loading && tasks.length === 0 ? (
            <LoadingState compact label="Fetching issues…" />
          ) : filtered.length === 0 ? (
            <EmptyState
              compact
              icon={<CheckSquare className="w-4 h-4" />}
              title="No matching tasks"
              description={
                !effectiveRepoId && provider === 'github'
                  ? 'Select a project in the sidebar to sync GitHub issues & PRs.'
                  : 'Connect GitHub or Linear on your remote Nexora host to sync issues.'
              }
            />
          ) : (
            filtered.map((task) => {
              const active = selected?.id === task.id;
              return (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => {
                    nativeBridge.haptic('light');
                    setSelectedId(task.id);
                  }}
                  className={cn(
                    'relative w-full text-left p-3 rounded-[12px] border transition-all cursor-pointer space-y-1.5',
                    active
                      ? 'orca-card border-foreground/25 text-foreground'
                      : 'bg-card/45 border-transparent hover-surface'
                  )}
                >
                  {active && (
                    <span className="absolute left-1 top-3 bottom-3 w-[2.5px] rounded-full bg-foreground" />
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground orca-tabular min-w-0 truncate">
                      {task.type === 'pr' ? (
                        <GitPullRequest className="w-3 h-3 text-ai-action shrink-0" />
                      ) : (
                        <CircleDot
                          className="w-3 h-3 shrink-0"
                          style={task.stateColor ? { color: task.stateColor } : undefined}
                        />
                      )}
                      <span className="truncate">{task.key}</span>
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <Badge
                        variant="outline"
                        className="uppercase text-[9.5px]"
                      >
                        {task.provider}
                      </Badge>
                      <Badge variant={stateBadgeVariant(task.state)}>
                        {task.state}
                      </Badge>
                    </div>
                  </div>
                  <div className="text-xs font-medium text-foreground line-clamp-2 leading-snug">
                    {task.title}
                  </div>
                  {(task.assignee || task.teamName) && (
                    <div className="flex items-center gap-2 text-[10.5px] text-muted-foreground truncate">
                      {task.teamName && (
                        <span className="truncate">{task.teamName}</span>
                      )}
                      {task.assignee && (
                        <span className="inline-flex items-center gap-1 truncate">
                          <User className="w-2.5 h-2.5 shrink-0" />
                          {task.assignee}
                        </span>
                      )}
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Detail Panel */}
        <div className="flex-1 min-w-0 overflow-y-auto orca-scroll overscroll-contain p-5 sm:p-7">
          {selected ? (
            <div className="max-w-2xl orca-card rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="font-mono">
                  {selected.key}
                </Badge>
                <Badge variant={stateBadgeVariant(selected.state)}>
                  {selected.stateColor && (
                    <span
                      className="w-1.5 h-1.5 rounded-full inline-block mr-1"
                      style={{ backgroundColor: selected.stateColor }}
                    />
                  )}
                  {selected.state}
                </Badge>
                <Badge variant="outline" className="uppercase">
                  {selected.provider}
                  {selected.type === 'pr' ? ' · PR' : ''}
                </Badge>
                {selected.teamName && (
                  <Badge variant="outline">{selected.teamName}</Badge>
                )}
              </div>

              <h2 className="text-base font-semibold tracking-tight text-foreground leading-snug">
                {selected.title}
              </h2>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                {selected.assignee && (
                  <span>
                    Assignee:{' '}
                    <span className="text-foreground font-medium">
                      {selected.assignee}
                    </span>
                  </span>
                )}
                {selected.author && selected.author !== selected.assignee && (
                  <span>
                    Author:{' '}
                    <span className="text-foreground font-medium">
                      {selected.author}
                    </span>
                  </span>
                )}
                {selected.branchName && (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] px-1.5 py-0.5 rounded-md bg-surface border border-border text-foreground/85">
                    <GitBranch className="w-3 h-3 text-muted-foreground" />
                    {selected.branchName}
                  </span>
                )}
              </div>

              {selected.labels && selected.labels.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {selected.labels.map((label, i) => (
                    <Badge key={`${label}-${i}`} variant="outline">
                      {label}
                    </Badge>
                  ))}
                </div>
              )}

              {selected.description && (
                <div className="pt-3 border-t border-border/70 text-xs">
                  <MarkdownView content={selected.description} />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-border">
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Bot className="w-3.5 h-3.5" />}
                  onClick={() => startAgentForTask(selected)}
                >
                  Start AI Agent
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Terminal className="w-3.5 h-3.5" />}
                  onClick={() => {
                    setActiveView('workbench');
                    openTab({
                      kind: 'terminal',
                      title: selected.key || 'Task Terminal',
                      worktreeId: activeWorktreeId ?? undefined,
                      cwd: activeWorktreePath ?? undefined,
                    });
                  }}
                >
                  Open in Workbench
                </Button>
                {selected.url && (
                  <a
                    href={selected.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[8px] border border-border text-xs font-medium text-muted-foreground hover-surface hover-text-fg transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Link</span>
                  </a>
                )}
              </div>
            </div>
          ) : (
            <EmptyState
              icon={<CheckSquare className="w-5 h-5" />}
              title="Select a task"
              description="Choose an issue or pull request to inspect details or launch an AI agent."
            />
          )}
        </div>
      </div>
    </PageFrame>
  );
}
