import React, { useCallback, useEffect, useState } from 'react';
import { Puzzle, RotateCw } from 'lucide-react';
import { pluginsApi, type PluginSummary } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, EmptyState, LoadingState, cn } from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

export function PluginsPage() {
  const [plugins, setPlugins] = useState<PluginSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await pluginsApi.list();
      const list = extractList<PluginSummary>(res, ['plugins', 'items']);
      setPlugins(list);
      if (list.length > 0 && !selectedId) setSelectedId(list[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load plugins');
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = plugins.find((p) => p.id === selectedId) ?? plugins[0] ?? null;

  useEffect(() => {
    if (!selected) {
      setLogs([]);
      return;
    }
    void pluginsApi
      .getLogs(selected.id)
      .then((res) => setLogs(Array.isArray(res) ? res : []))
      .catch(() => setLogs([]));
  }, [selected]);

  const togglePlugin = async (p: PluginSummary) => {
    setBusyId(p.id);
    try {
      await pluginsApi.setEnabled(p.id, !p.enabled);
      nativeBridge.haptic('light');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update plugin');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <PageFrame
      title="Plugins"
      subtitle="Host runtime extensions & integrations"
      icon={<Puzzle className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
    >
      <div className="h-full flex flex-col md:flex-row overflow-hidden">
        <div className="w-full md:w-[320px] border-b md:border-b-0 md:border-r border-border overflow-y-auto orca-scroll p-2 space-y-1 shrink-0">
          {loading && plugins.length === 0 ? (
            <LoadingState compact label="Loading plugins…" />
          ) : plugins.length === 0 ? (
            <EmptyState compact icon={<Puzzle className="w-4 h-4" />} title="No plugins installed" />
          ) : (
            plugins.map((p) => (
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
                  <span className="text-xs font-medium text-foreground truncate">{p.name}</span>
                  <Badge variant={p.enabled ? 'success' : 'neutral'}>
                    {p.enabled ? 'Enabled' : 'Disabled'}
                  </Badge>
                </div>
                {p.version && <div className="font-mono text-[10.5px] text-muted-foreground">v{p.version}</div>}
              </button>
            ))
          )}
        </div>

        <div className="flex-1 min-w-0 overflow-y-auto orca-scroll p-4 sm:p-6">
          {selected ? (
            <div className="max-w-2xl space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-foreground">{selected.name}</h2>
                  {selected.description && (
                    <p className="text-xs text-muted-foreground mt-1">{selected.description}</p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    loading={busyId === selected.id}
                    onClick={() => void togglePlugin(selected)}
                  >
                    {selected.enabled ? 'Disable' : 'Enable'}
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    icon={<RotateCw className="w-3.5 h-3.5" />}
                    onClick={() => void pluginsApi.restart(selected.id).then(() => load())}
                  >
                    Restart
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Plugin Logs
                </div>
                <pre className="p-3 rounded-xl border border-border bg-card font-mono text-[11px] text-foreground/90 max-h-80 overflow-auto orca-scroll whitespace-pre-wrap">
                  {logs.length > 0 ? logs.join('\n') : 'No recent logs.'}
                </pre>
              </div>
            </div>
          ) : (
            <EmptyState icon={<Puzzle className="w-5 h-5" />} title="Select a plugin" />
          )}
        </div>
      </div>
    </PageFrame>
  );
}
