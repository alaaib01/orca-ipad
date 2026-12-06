import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Brain, Search, Sparkles, Trash2 } from 'lucide-react';
import { forkApi } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, EmptyState, LoadingState, SegmentedControl } from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

type MemTab = 'review' | 'memory' | 'sessions' | 'activity';

export function MemoryMaintenancePage() {
  const [tab, setTab] = useState<MemTab>('review');
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let res: unknown;
      if (tab === 'review') {
        res = await forkApi.memoryMaintenance.call({ op: 'review' });
      } else if (tab === 'memory') {
        res = await forkApi.memoryMaintenance.memory({ op: 'list' });
      } else if (tab === 'sessions') {
        res = await forkApi.memoryMaintenance.browse({ kind: 'sessions' });
      } else {
        res = await forkApi.memoryMaintenance.history();
      }
      setItems(extractList<Record<string, unknown>>(res, ['items', 'records', 'sessions', 'runs', 'proposals']));
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to load ${tab}`);
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((i) => JSON.stringify(i).toLowerCase().includes(q));
  }, [items, query]);

  const runCleanup = async () => {
    setBusy(true);
    try {
      await forkApi.memoryMaintenance.cleanup({ dryRun: false });
      nativeBridge.haptic('success');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cleanup failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageFrame
      title="AI Memory Maintenance"
      subtitle="Audit, consolidate & prune persistent agent memory and sessions"
      icon={<Brain className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      actions={
        <Button size="xs" variant="secondary" loading={busy} icon={<Trash2 className="w-3.5 h-3.5" />} onClick={() => void runCleanup()}>
          Run Cleanup
        </Button>
      }
      toolbar={
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            value={tab}
            onChange={setTab}
            options={[
              { value: 'review', label: 'Review' },
              { value: 'memory', label: 'Memory' },
              { value: 'sessions', label: 'Sessions' },
              { value: 'activity', label: 'Activity' },
            ]}
          />
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search memory records…"
              className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-card border border-border text-xs text-foreground"
            />
          </div>
        </div>
      }
    >
      <div className="h-full overflow-y-auto orca-scroll p-4 max-w-4xl space-y-2">
        {loading && filtered.length === 0 ? (
          <LoadingState compact label={`Loading ${tab}…`} />
        ) : filtered.length === 0 ? (
          <EmptyState
            compact
            icon={<Sparkles className="w-4 h-4" />}
            title={tab === 'review' ? 'Memory looks healthy' : `No ${tab} records`}
            description="Everything is consolidated and up to date."
          />
        ) : (
          filtered.map((item, idx) => (
            <div key={String(item.id ?? idx)} className="rounded-xl border border-border bg-card p-3.5 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground truncate">
                  {String(item.title ?? item.key ?? item.summary ?? item.id ?? `Record ${idx + 1}`)}
                </span>
                {Boolean(item.kind || item.status) && (
                  <Badge variant="outline">{String(item.kind ?? item.status)}</Badge>
                )}
              </div>
              {Boolean(item.body || item.content || item.reason) && (
                <p className="text-[11.5px] text-muted-foreground line-clamp-3 whitespace-pre-wrap">
                  {String(item.body ?? item.content ?? item.reason)}
                </p>
              )}
            </div>
          ))
        )}
      </div>
    </PageFrame>
  );
}
