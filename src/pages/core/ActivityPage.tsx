import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, CheckCheck, TerminalSquare } from 'lucide-react';
import { useUiStore, useWorkspaceStore } from '@/state';
import { activityApi, type ActivityNotification } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, EmptyState, LoadingState, SegmentedControl, StatusDot, cn } from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

export function ActivityPage() {
  const setActiveView = useUiStore((s) => s.setActiveView);
  const selectWorktree = useWorkspaceStore((s) => s.selectWorktree);

  const [items, setItems] = useState<ActivityNotification[]>([]);
  const [readIds, setReadIds] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await activityApi.getMissedSince();
      const list = extractList<ActivityNotification>(res);
      setItems(list);
      if (list.length > 0 && !selectedId) setSelectedId(list[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load activity');
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    void load();
    const sub = activityApi.subscribe({
      onData: (notif) => {
        if (notif && typeof notif === 'object' && 'id' in notif) {
          setItems((prev) => [notif, ...prev.filter((i) => i.id !== notif.id)]);
        }
      },
    });
    return () => sub.unsubscribe();
  }, [load]);

  const isRead = (item: ActivityNotification) => Boolean(item.read || readIds[item.id]);

  const filtered = useMemo(
    () => (filter === 'unread' ? items.filter((i) => !isRead(i)) : items),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, filter, readIds]
  );

  const selected = filtered.find((i) => i.id === selectedId) ?? filtered[0] ?? null;

  const markAllRead = () => {
    nativeBridge.haptic('light');
    const next: Record<string, boolean> = { ...readIds };
    for (const item of items) next[item.id] = true;
    setReadIds(next);
  };

  return (
    <PageFrame
      title="Activity Inbox"
      subtitle="Live agent completions, approvals & host notifications"
      icon={<Activity className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      actions={
        <Button size="xs" variant="secondary" icon={<CheckCheck className="w-3.5 h-3.5" />} onClick={markAllRead}>
          Mark all read
        </Button>
      }
      toolbar={
        <SegmentedControl
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All', badge: items.length },
            { value: 'unread', label: 'Unread', badge: items.filter((i) => !isRead(i)).length },
          ]}
        />
      }
    >
      <div className="h-full flex flex-col md:flex-row overflow-hidden">
        <div className="w-full md:w-[340px] border-b md:border-b-0 md:border-r border-border overflow-y-auto orca-scroll p-2 space-y-1 shrink-0">
          {loading && items.length === 0 ? (
            <LoadingState compact label="Loading inbox…" />
          ) : filtered.length === 0 ? (
            <EmptyState
              compact
              icon={<Activity className="w-4 h-4" />}
              title="All caught up"
              description="Agent updates and host notifications stream here in real time."
            />
          ) : (
            filtered.map((item) => {
              const unread = !isRead(item);
              const active = selected?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    nativeBridge.haptic('light');
                    setSelectedId(item.id);
                    setReadIds((prev) => ({ ...prev, [item.id]: true }));
                  }}
                  className={cn(
                    'w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer space-y-1',
                    active ? 'bg-muted border-border' : 'bg-card/50 border-transparent hover-surface'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {unread && <StatusDot kind="unread" size="xs" />}
                      <Badge variant="outline" className="text-[10px]">
                        {item.type || 'event'}
                      </Badge>
                    </div>
                    <span className="text-[10.5px] text-muted-foreground shrink-0">
                      {item.createdAt ? new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                    </span>
                  </div>
                  <div className={cn('text-xs truncate', unread ? 'font-semibold text-foreground' : 'text-foreground/85')}>
                    {item.title}
                  </div>
                  {item.body && (
                    <div className="text-[11px] text-muted-foreground line-clamp-2">{item.body}</div>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="flex-1 min-w-0 overflow-y-auto orca-scroll p-4 sm:p-6">
          {selected ? (
            <div className="max-w-2xl space-y-4">
              <div className="flex items-center gap-2">
                <Badge variant="unread">{selected.type || 'notification'}</Badge>
                {selected.createdAt && (
                  <span className="text-xs text-muted-foreground">
                    {new Date(selected.createdAt).toLocaleString()}
                  </span>
                )}
              </div>
              <h2 className="text-base font-semibold text-foreground">{selected.title}</h2>
              {selected.body && (
                <p className="text-[13px] text-foreground/90 whitespace-pre-wrap leading-relaxed">
                  {selected.body}
                </p>
              )}
              <div className="pt-2 border-t border-border">
                <Button
                  size="sm"
                  variant="primary"
                  icon={<TerminalSquare className="w-3.5 h-3.5" />}
                  onClick={() => {
                    if (selected.worktreeId) selectWorktree(selected.worktreeId);
                    setActiveView('workbench');
                  }}
                >
                  Jump to Workbench
                </Button>
              </div>
            </div>
          ) : (
            <EmptyState
              icon={<Activity className="w-5 h-5" />}
              title="No notification selected"
              description="Select an activity item to view details."
            />
          )}
        </div>
      </div>
    </PageFrame>
  );
}
