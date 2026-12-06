import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bot, CheckSquare, ExternalLink, Search, Terminal } from 'lucide-react';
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
import { PageFrame, extractList } from '../PageShell';

type ProviderFilter = 'all' | 'github' | 'linear';

export function TasksPage() {
  const setActiveView = useUiStore((s) => s.setActiveView);
  const openTab = useWorkbenchStore((s) => s.openTab);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const repos = useWorkspaceStore((s) => s.repos);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);

  const activeWorktree = worktrees.find((w) => w.id === activeWorktreeId);
  const activeRepoId = activeWorktree?.repoId ?? repos[0]?.id ?? null;

  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [provider, setProvider] = useState<ProviderFilter>('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const requests: Array<{
        source: 'github' | 'linear';
        promise: Promise<TaskItem[]>;
      }> = [];
      if (activeRepoId) {
        requests.push({
          source: 'github',
          promise: tasksApi.listGitHub(activeRepoId),
        });
      }
      requests.push({ source: 'linear', promise: tasksApi.listLinear() });

      const settled = await Promise.allSettled(requests.map((r) => r.promise));
      const combined: TaskItem[] = [];
      const errors: string[] = [];

      settled.forEach((res, idx) => {
        const source = requests[idx]!.source;
        if (res.status === 'fulfilled') {
          for (const item of extractList<TaskItem>(res.value, [
            'items',
            'issues',
            'workItems',
          ])) {
            combined.push({ ...item, provider: item.provider ?? source });
          }
        } else {
          const msg =
            res.reason instanceof Error
              ? res.reason.message
              : `${source} fetch failed`;
          errors.push(`${source}: ${msg}`);
        }
      });

      setTasks(combined);
      setSelectedId((prev) => prev ?? combined[0]?.id ?? null);

      if (combined.length === 0 && errors.length === requests.length) {
        setError(errors.join(' · '));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tasks');
    } finally {
      setLoading(false);
    }
  }, [activeRepoId]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((t) => {
      if (provider !== 'all' && t.provider !== provider) return false;
      if (!q) return true;
      return `${t.key} ${t.title} ${t.state} ${t.assignee ?? ''}`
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
      `Work on ${task.provider.toUpperCase()} issue ${task.key || task.id}: ${task.title}`,
      task.state ? `Status: ${task.state}` : null,
      task.url ? `Reference: ${task.url}` : null,
      'Please inspect the codebase and propose an implementation plan.',
    ].filter(Boolean);

    openTab({
      kind: 'agent-session',
      title: `${task.key || 'Task'} · Agent`,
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
      subtitle="Unified GitHub, GitLab, Linear & Jira issues"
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
              { value: 'all', label: 'All', badge: tasks.length },
              { value: 'github', label: 'GitHub' },
              { value: 'linear', label: 'Linear' },
            ]}
          />
          <div className="relative flex-1 min-w-[190px] max-w-xs">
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
                !activeRepoId && provider === 'github'
                  ? 'Select a repository worktree in the sidebar to sync GitHub issues & PRs.'
                  : 'Connect GitHub or Linear on your remote Orca host to sync issues.'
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
                    <span className="font-mono text-[11px] text-muted-foreground orca-tabular">
                      {task.key}
                    </span>
                    <div className="flex items-center gap-1">
                      <Badge
                        variant="outline"
                        className="uppercase text-[9.5px]"
                      >
                        {task.provider}
                      </Badge>
                      <Badge variant="neutral">{task.state}</Badge>
                    </div>
                  </div>
                  <div className="text-xs font-medium text-foreground line-clamp-2 leading-snug">
                    {task.title}
                  </div>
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
                <Badge variant="neutral">{selected.state}</Badge>
                <Badge variant="outline" className="uppercase">
                  {selected.provider}
                </Badge>
              </div>
              <h2 className="text-base font-semibold tracking-tight text-foreground leading-snug">
                {selected.title}
              </h2>
              {selected.assignee && (
                <p className="text-xs text-muted-foreground">
                  Assignee:{' '}
                  <span className="text-foreground font-medium">
                    {selected.assignee}
                  </span>
                </p>
              )}
              {selected.labels && selected.labels.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {selected.labels.map((l) => (
                    <Badge key={l} variant="outline">
                      {l}
                    </Badge>
                  ))}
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
