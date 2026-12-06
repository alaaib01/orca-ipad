import React, { useCallback, useEffect, useState } from 'react';
import { Download, ListChecks, Play, Plus, Share } from 'lucide-react';
import { useUiStore, useWorkbenchStore, useWorkspaceStore } from '@/state';
import { forkApi } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  Modal,
  SegmentedControl,
  cn,
} from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

interface PlanSummary {
  id: string;
  title?: string;
  name?: string;
  status?: string;
  items?: PlanItem[];
  [key: string]: unknown;
}

interface PlanItem {
  id: string;
  title: string;
  status: string;
  notes?: string;
}

export function PlansPage() {
  const setActiveView = useUiStore((s) => s.setActiveView);
  const openTab = useWorkbenchStore((s) => s.openTab);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);

  const [plans, setPlans] = useState<PlanSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'list' | 'board' | 'focus'>('list');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await forkApi.plans.call({ op: 'list' });
      const list = extractList<PlanSummary>(res, ['plans', 'items']);
      setPlans(list);
      if (list.length > 0 && !selectedId) setSelectedId(list[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load plans');
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = plans.find((p) => p.id === selectedId) ?? plans[0] ?? null;
  const items: PlanItem[] = Array.isArray(selected?.items) ? selected.items : [];

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !newTaskTitle.trim()) return;
    try {
      await forkApi.plans.call({
        op: 'item.add',
        planId: selected.id,
        title: newTaskTitle.trim(),
      });
      setNewTaskTitle('');
      setAddOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add task');
    }
  };

  const handleCycleStatus = async (item: PlanItem) => {
    if (!selected) return;
    const nextStatus =
      item.status === 'todo' || item.status === 'pending'
        ? 'in_progress'
        : item.status === 'in_progress'
        ? 'done'
        : 'todo';
    nativeBridge.haptic('light');
    try {
      await forkApi.plans.call({
        op: 'item.update',
        planId: selected.id,
        itemId: item.id,
        status: nextStatus,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update task');
    }
  };

  const exportMarkdown = () => {
    if (!selected) return;
    const md = [
      `# ${selected.title || selected.name || selected.id}`,
      '',
      ...items.map((i) => `- [${i.status === 'done' ? 'x' : ' '}] ${i.title} (${i.status})`),
    ].join('\n');
    void nativeBridge.shareText(md, `${selected.title || 'plan'}.md`);
  };

  const statuses = ['todo', 'in_progress', 'done'];

  return (
    <PageFrame
      title="Plans"
      subtitle="Implementation plans, work items & agent execution"
      icon={<ListChecks className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      actions={
        selected && (
          <div className="flex items-center gap-1.5">
            <Button size="xs" variant="secondary" icon={<Download className="w-3.5 h-3.5" />} onClick={exportMarkdown}>
              Export MD
            </Button>
            <Button size="xs" variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setAddOpen(true)}>
              Add Task
            </Button>
          </div>
        )
      }
      toolbar={
        <SegmentedControl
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
      <div className="h-full flex flex-col md:flex-row overflow-hidden">
        <div className="w-full md:w-[300px] border-b md:border-b-0 md:border-r border-border overflow-y-auto orca-scroll p-2 space-y-1 shrink-0">
          {loading && plans.length === 0 ? (
            <LoadingState compact label="Loading plans…" />
          ) : plans.length === 0 ? (
            <EmptyState compact icon={<ListChecks className="w-4 h-4" />} title="No plans found" />
          ) : (
            plans.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedId(p.id)}
                className={cn(
                  'w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer space-y-1',
                  selected?.id === p.id ? 'bg-muted border-border' : 'bg-card/50 border-transparent hover-surface'
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground truncate">
                    {p.title || p.name || p.id}
                  </span>
                  {p.status && <Badge variant="outline">{p.status}</Badge>}
                </div>
                <div className="text-[10.5px] text-muted-foreground">
                  {Array.isArray(p.items) ? `${p.items.length} tasks` : p.id}
                </div>
              </button>
            ))
          )}
        </div>

        <div className="flex-1 min-w-0 overflow-y-auto orca-scroll p-4">
          {!selected ? (
            <EmptyState icon={<ListChecks className="w-5 h-5" />} title="Select a plan" />
          ) : viewMode === 'board' ? (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              {statuses.map((st) => {
                const col = items.filter((i) => (st === 'todo' ? i.status !== 'in_progress' && i.status !== 'done' : i.status === st));
                return (
                  <div key={st} className="rounded-xl border border-border bg-surface/50 p-2.5 space-y-2">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        {st.replace('_', ' ')}
                      </span>
                      <Badge variant="outline">{col.length}</Badge>
                    </div>
                    <div className="space-y-1.5">
                      {col.map((item) => (
                        <div key={item.id} className="rounded-lg border border-border bg-card p-2.5 space-y-2 text-xs">
                          <div className="font-medium text-foreground">{item.title}</div>
                          <div className="flex items-center justify-between gap-1">
                            <Button size="xs" variant="ghost" onClick={() => void handleCycleStatus(item)}>
                              Advance
                            </Button>
                            <Button
                              size="xs"
                              variant="secondary"
                              icon={<Play className="w-3 h-3" />}
                              onClick={() => {
                                setActiveView('workbench');
                                openTab({
                                  kind: 'agent-session',
                                  title: item.title.slice(0, 20),
                                  worktreeId: activeWorktreeId ?? undefined,
                                  cwd: activeWorktreePath ?? undefined,
                                });
                              }}
                            >
                              Run
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="max-w-3xl space-y-2">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
                <h2 className="text-sm font-semibold text-foreground">
                  {selected.title || selected.name || selected.id}
                </h2>
                <Button
                  size="xs"
                  variant="ghost"
                  icon={<Share className="w-3.5 h-3.5" />}
                  onClick={() => void forkApi.plans.call({ op: 'export.linear', planId: selected.id }).catch(() => {})}
                >
                  Linear Export
                </Button>
              </div>
              {items.length === 0 ? (
                <EmptyState compact title="No tasks in this plan" />
              ) : (
                (viewMode === 'focus' ? items.filter((i) => i.status !== 'done').slice(0, 5) : items).map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border border-border bg-card text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => void handleCycleStatus(item)}
                      className="flex items-center gap-2.5 text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <Badge
                        variant={
                          item.status === 'done'
                            ? 'success'
                            : item.status === 'in_progress'
                            ? 'warning'
                            : 'neutral'
                        }
                      >
                        {item.status}
                      </Badge>
                      <span className={cn('truncate', item.status === 'done' && 'line-through text-muted-foreground')}>
                        {item.title}
                      </span>
                    </button>
                    <Button
                      size="xs"
                      variant="secondary"
                      icon={<Play className="w-3 h-3" />}
                      onClick={() => {
                        setActiveView('workbench');
                        openTab({
                          kind: 'agent-session',
                          title: item.title.slice(0, 20),
                          worktreeId: activeWorktreeId ?? undefined,
                          cwd: activeWorktreePath ?? undefined,
                        });
                      }}
                    >
                      Run
                    </Button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Plan Task"
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={(e) => void handleAddItem(e)}>Add</Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleAddItem(e)}>
          <input
            value={newTaskTitle}
            onChange={(e) => setNewTaskTitle(e.target.value)}
            placeholder="Describe the work item…"
            className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs text-foreground"
          />
        </form>
      </Modal>
    </PageFrame>
  );
}
