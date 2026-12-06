import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bot, CheckSquare, ExternalLink, Search, Terminal } from 'lucide-react';
import { useUiStore, useWorkbenchStore, useWorkspaceStore } from '@/state';
import { tasksApi, type TaskItem } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, EmptyState, LoadingState, SegmentedControl, cn } from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

type ProviderFilter = 'all' | 'github' | 'linear';

export function TasksPage() {
  const setActiveView = useUiStore((s) => s.setActiveView);
  const openTab = useWorkbenchStore((s) => s.openTab);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);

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
      const [ghRes, linRes] = await Promise.allSettled([
        tasksApi.listGithub(),
        tasksApi.listLinear(),
      ]);
      const combined: TaskItem[] = [];
      if (ghRes.status === 'fulfilled') {
        for (const item of extractList<TaskItem>(ghRes.value)) {
          combined.push({ ...item, provider: item.provider ?? 'github' });
        }
      }
      if (linRes.status === 'fulfilled') {
        for (const item of extractList<TaskItem>(linRes.value)) {
          combined.push({ ...item, provider: item.provider ?? 'linear' });
        }
      }
      setTasks(combined);
      if (combined.length > 0 && !selectedId) {
        setSelectedId(combined[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tasks');
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((t) => {
      if (provider !== 'all' && t.provider !== provider) return false;
      if (!q) return true;
      return `${t.key} ${t.title} ${t.state} ${t.assignee ?? ''}`.toLowerCase().includes(q);
    });
  }, [tasks, provider, query]);

  const selected = filtered.find((t) => t.id === selectedId) ?? filtered[0] ?? null;

  const startAgentForTask = (task: TaskItem) => {
    nativeBridge.haptic('medium');
    setActiveView('workbench');
    openTab({
      kind: 'agent-session',
      title: `${task.key || 'Task'} · Agent`,
      worktreeId: activeWorktreeId ?? undefined,
      cwd: activeWorktreePath ?? undefined,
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
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter issues or PRs…"
              className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>
        </div>
      }
    >
      <div className="h-full flex flex-col md:flex-row overflow-hidden">
        {/* Master List */}
        <div className="w-full md:w-[340px] lg:w-[380px] border-b md:border-b-0 md:border-r border-border overflow-y-auto orca-scroll p-2 space-y-1 shrink-0">
          {loading && tasks.length === 0 ? (
            <LoadingState compact label="Fetching issues…" />
          ) : filtered.length === 0 ? (
            <EmptyState
              compact
              icon={<CheckSquare className="w-4 h-4" />}
              title="No matching tasks"
              description="Connect GitHub or Linear on your remote Orca host to sync issues."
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
                    'w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer space-y-1',
                    active
                      ? 'bg-muted border-border text-foreground'
                      : 'bg-card/50 border-transparent hover-surface'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-muted-foreground">{task.key}</span>
                    <div className="flex items-center gap-1">
                      <Badge variant="outline" className="uppercase text-[9.5px]">
                        {task.provider}
                      </Badge>
                      <Badge variant="neutral">{task.state}</Badge>
                    </div>
                  </div>
                  <div className="text-xs font-medium text-foreground line-clamp-2">{task.title}</div>
                </button>
              );
            })
          )}
        </div>

        {/* Detail Panel */}
        <div className="flex-1 min-w-0 overflow-y-auto orca-scroll p-4 sm:p-6">
          {selected ? (
            <div className="max-w-2xl space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="font-mono">
                  {selected.key}
                </Badge>
                <Badge variant="neutral">{selected.state}</Badge>
                <Badge variant="outline" className="uppercase">
                  {selected.provider}
                </Badge>
              </div>
              <h2 className="text-base font-semibold text-foreground leading-snug">
                {selected.title}
              </h2>
              {selected.assignee && (
                <p className="text-xs text-muted-foreground">Assignee: {selected.assignee}</p>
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
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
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
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-border text-xs text-muted-foreground hover-surface hover-text-fg"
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
