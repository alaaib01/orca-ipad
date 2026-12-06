import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  ListTodo,
  OctagonAlert,
  Play,
  Plus,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { useConnectionStore, useUiStore, useWorkbenchStore, useWorkspaceStore } from '@/state';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  SegmentedControl,
  cn,
} from '@/components/ui';
import { PageFrame } from '../PageShell';

type PlanViewMode = 'list' | 'board' | 'focus';
type TaskStatus = 'open' | 'in-progress' | 'blocked' | 'done';

interface ForkPlanTask {
  id: string;
  title: string;
  status: TaskStatus;
  version: number;
  phase?: string;
  description?: string;
  priority?: number;
}

interface ForkPlanSummary {
  id: string;
  title: string;
  summary?: string;
  status?: string;
  version?: number;
  taskCount?: number;
  doneCount?: number;
  workItems?: ForkPlanTask[];
}

const NEXT_STATUS: Record<TaskStatus, TaskStatus> = {
  open: 'in-progress',
  'in-progress': 'done',
  done: 'blocked',
  blocked: 'open',
};

const COLUMNS: Array<{ key: TaskStatus; label: string; badge: 'neutral' | 'warning' | 'danger' | 'success' }> = [
  { key: 'open', label: 'Open', badge: 'neutral' },
  { key: 'in-progress', label: 'In Progress', badge: 'warning' },
  { key: 'blocked', label: 'Blocked', badge: 'danger' },
  { key: 'done', label: 'Done', badge: 'success' },
];

export function PlansPage() {
  const connStatus = useConnectionStore((s) => s.status);
  const cwd = useWorkspaceStore((s) => s.activeWorktreePath);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const openTab = useWorkbenchStore((s) => s.openTab);
  const setActiveView = useUiStore((s) => s.setActiveView);

  const [viewMode, setViewMode] = useState<PlanViewMode>('list');
  const [plans, setPlans] = useState<ForkPlanSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ForkPlanSummary | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  const loadDetail = useCallback(
    async (planId: string) => {
      if (!cwd) return;
      setLoadingDetail(true);
      try {
        const res = (await forkApi.plans.show(cwd, planId)) as
          | ForkPlanSummary
          | { plan?: ForkPlanSummary; workItems?: ForkPlanTask[] };
        const planObj = (res && 'plan' in res && res.plan ? res.plan : res) as ForkPlanSummary;
        const items = Array.isArray(planObj?.workItems)
          ? planObj.workItems
          : Array.isArray((res as { workItems?: ForkPlanTask[] })?.workItems)
            ? (res as { workItems: ForkPlanTask[] }).workItems
            : [];
        setDetail({ ...planObj, workItems: items });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load plan details');
      } finally {
        setLoadingDetail(false);
      }
    },
    [cwd],
  );

  const load = useCallback(async () => {
    if (connStatus !== 'connected' || !cwd) return;
    setLoading(true);
    setError(null);
    try {
      const res = (await forkApi.plans.list(cwd)) as
        | ForkPlanSummary[]
        | { plans?: ForkPlanSummary[]; items?: ForkPlanSummary[] };
      const list = Array.isArray(res)
        ? res
        : Array.isArray(res?.plans)
          ? res.plans
          : Array.isArray(res?.items)
            ? res.items
            : [];
      setPlans(list);
      const current = selectedIdRef.current;
      const nextId =
        current && list.some((p) => p.id === current) ? current : (list[0]?.id ?? null);
      setSelectedId(nextId);
      if (nextId) {
        void loadDetail(nextId);
      } else {
        setDetail(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load plans');
    } finally {
      setLoading(false);
    }
  }, [connStatus, cwd, loadDetail]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSelectPlan = (id: string) => {
    setSelectedId(id);
    void loadDetail(id);
  };

  const handleAddTask = async () => {
    if (!cwd || !selectedId || !newTaskTitle.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await forkApi.plans.addTask(cwd, selectedId, newTaskTitle.trim());
      setNewTaskTitle('');
      await loadDetail(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add task');
    } finally {
      setBusy(false);
    }
  };

  const handleCycleTask = async (task: ForkPlanTask) => {
    if (!cwd || !selectedId) return;
    setBusy(true);
    setError(null);
    try {
      await forkApi.plans.updateTask({
        cwd,
        planId: selectedId,
        taskId: task.id,
        expectVersion: task.version ?? 1,
        status: NEXT_STATUS[task.status] ?? 'in-progress',
      });
      await loadDetail(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update task');
    } finally {
      setBusy(false);
    }
  };

  const tasks = detail?.workItems ?? [];
  const doneCount = useMemo(() => tasks.filter((t) => t.status === 'done').length, [tasks]);
  const pct = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;

  const buildPlanMarkdown = () => {
    if (!detail) return '';
    const lines = [
      `# ${detail.title}`,
      detail.summary ? `\n${detail.summary}\n` : '',
      '## Work Items',
      ...tasks.map((t) => `- [${t.status === 'done' ? 'x' : ' '}] (${t.status}) ${t.title}`),
    ];
    return lines.join('\n').trim();
  };

  const handleCopyMarkdown = async () => {
    const md = buildPlanMarkdown();
    if (!md) return;
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleRunInAgent = () => {
    if (!detail) return;
    const prompt = `Execute the following Orca plan and update work-item statuses as you complete each step:\n\n${buildPlanMarkdown()}`;
    openTab({
      kind: 'agent-session',
      title: `Plan: ${detail.title}`,
      worktreeId: activeWorktreeId ?? undefined,
      cwd: cwd ?? undefined,
      agentId: 'claude',
      metadata: { initialPrompt: prompt },
    });
    setActiveView('workbench');
  };

  const statusIcon = (s: TaskStatus) => {
    if (s === 'done') return <CheckCircle2 className="w-4 h-4 text-success shrink-0" />;
    if (s === 'in-progress') return <Clock className="w-4 h-4 text-warning shrink-0" />;
    if (s === 'blocked') return <OctagonAlert className="w-4 h-4 text-danger shrink-0" />;
    return <Circle className="w-4 h-4 text-muted-foreground shrink-0" />;
  };

  return (
    <PageFrame
      title="Plans"
      subtitle={cwd || 'Select a workspace to browse plans'}
      icon={<ListTodo className="w-4 h-4" />}
      loading={loading || loadingDetail}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      actions={
        detail ? (
          <div className="flex items-center gap-1.5">
            <Button size="xs" variant="outline" onClick={() => void handleCopyMarkdown()}>
              <Copy className="w-3.5 h-3.5" />
              {copied ? 'Copied' : 'Copy Markdown'}
            </Button>
            <Button size="xs" variant="primary" onClick={handleRunInAgent}>
              <Play className="w-3.5 h-3.5" />
              Run in AI Agent
            </Button>
          </div>
        ) : undefined
      }
      toolbar={
        <SegmentedControl<PlanViewMode>
          size="sm"
          value={viewMode}
          onChange={setViewMode}
          options={[
            { value: 'list', label: 'List' },
            { value: 'board', label: 'Board' },
            { value: 'focus', label: 'Focus' },
          ]}
        />
      }
    >
      {!cwd ? (
        <EmptyState
          icon={<ListTodo className="w-7 h-7" />}
          title="No active worktree selected"
          description="Select a workspace from the sidebar to view and execute project plans."
        />
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[300px_1fr] divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
          {/* Left: Plan List */}
          <div className="overflow-y-auto orca-scroll p-3 space-y-2 bg-sidebar/20">
            {loading && plans.length === 0 ? (
              <LoadingState compact label="Loading plans…" />
            ) : plans.length === 0 ? (
              <EmptyState
                compact
                icon={<ListTodo className="w-5 h-5" />}
                title="No plans yet"
                description="Create plans via orca-util or your AI agent to track work items here."
              />
            ) : (
              plans.map((p) => {
                const active = p.id === selectedId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleSelectPlan(p.id)}
                    className={cn(
                      'w-full text-left rounded-xl border p-3.5 transition-colors space-y-1.5',
                      active
                        ? 'bg-card border-ring/50 shadow-sm'
                        : 'bg-card/50 border-border hover:bg-card',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground line-clamp-2">
                        {p.title}
                      </span>
                      {p.status && <Badge variant="neutral">{p.status}</Badge>}
                    </div>
                    {p.summary && (
                      <p className="text-[11px] text-muted-foreground line-clamp-2">{p.summary}</p>
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* Right: Plan Detail & Work Items */}
          <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-5 space-y-5">
            {!detail ? (
              <EmptyState
                icon={<ListTodo className="w-6 h-6" />}
                title="Select a plan"
                description="Choose a plan on the left to inspect its tasks and progress."
              />
            ) : (
              <>
                <div className="bg-card border border-border rounded-xl p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-foreground">{detail.title}</h2>
                      {detail.summary && (
                        <p className="text-xs text-muted-foreground mt-1">{detail.summary}</p>
                      )}
                    </div>
                    <Badge variant={pct === 100 ? 'success' : 'neutral'} className="tabular-nums">
                      {doneCount}/{tasks.length} · {pct}%
                    </Badge>
                  </div>
                  <div className="h-2 rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full bg-success transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                {/* Add work item */}
                <div className="flex items-center gap-2 bg-card border border-border rounded-xl p-2.5">
                  <input
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void handleAddTask()}
                    placeholder="Add a work item…"
                    className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground px-2 focus:outline-none"
                  />
                  <Button size="sm" variant="primary" disabled={busy || !newTaskTitle.trim()} onClick={() => void handleAddTask()}>
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </Button>
                </div>

                {viewMode === 'board' ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                    {COLUMNS.map((col) => {
                      const colTasks = tasks.filter((t) => t.status === col.key);
                      return (
                        <div key={col.key} className="bg-card/60 border border-border rounded-xl p-3 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-foreground">{col.label}</span>
                            <Badge variant={col.badge} className="tabular-nums">{colTasks.length}</Badge>
                          </div>
                          <div className="space-y-2">
                            {colTasks.map((t) => (
                              <button
                                key={t.id}
                                type="button"
                                disabled={busy}
                                onClick={() => void handleCycleTask(t)}
                                className="w-full text-left bg-card border border-border rounded-lg p-3 hover:border-ring/50 transition-colors space-y-1"
                              >
                                <div className="text-xs font-medium text-foreground">{t.title}</div>
                                {t.phase && (
                                  <div className="text-[10px] text-muted-foreground">{t.phase}</div>
                                )}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {(viewMode === 'focus'
                      ? tasks.filter((t) => t.status !== 'done')
                      : tasks
                    ).map((task) => (
                      <div
                        key={task.id}
                        className="bg-card border border-border rounded-xl px-4 py-3 flex items-center justify-between gap-3"
                      >
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleCycleTask(task)}
                          className="flex items-center gap-3 min-w-0 text-left flex-1"
                        >
                          {statusIcon(task.status)}
                          <div className="min-w-0">
                            <div
                              className={cn(
                                'text-xs font-medium',
                                task.status === 'done'
                                  ? 'line-through text-muted-foreground'
                                  : 'text-foreground',
                              )}
                            >
                              {task.title}
                            </div>
                            {task.description && (
                              <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                                {task.description}
                              </div>
                            )}
                          </div>
                        </button>
                        <Badge
                          variant={
                            task.status === 'done'
                              ? 'success'
                              : task.status === 'in-progress'
                                ? 'warning'
                                : task.status === 'blocked'
                                  ? 'danger'
                                  : 'neutral'
                          }
                        >
                          {task.status}
                        </Badge>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </PageFrame>
  );
}
