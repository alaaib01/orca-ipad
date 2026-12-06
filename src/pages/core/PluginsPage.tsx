import React, { useCallback, useEffect, useState } from 'react';
import { Puzzle, RotateCw } from 'lucide-react';
import { pluginsApi, type PluginSummary } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, EmptyState, LoadingState, cn } from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

function getPluginKey(p: PluginSummary): string {
  return p.pluginKey ?? p.id;
}

export function PluginsPage() {
  const [plugins, setPlugins] = useState<PluginSummary[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await pluginsApi.list();
      const list = extractList<PluginSummary>(res, ['plugins', 'items']);
      setPlugins(list);
      setSelectedKey((prev) => prev ?? (list[0] ? getPluginKey(list[0]) : null));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load plugins');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selected =
    plugins.find((p) => getPluginKey(p) === selectedKey) ?? plugins[0] ?? null;

  useEffect(() => {
    if (!selected) {
      setLogs([]);
      return;
    }
    const key = getPluginKey(selected);
    void pluginsApi
      .getLogs(key)
      .then((lines) => setLogs(Array.isArray(lines) ? lines : []))
      .catch(() => setLogs([]));
  }, [selected]);

  const togglePlugin = async (p: PluginSummary) => {
    const key = getPluginKey(p);
    setBusyKey(key);
    setError(null);
    try {
      await pluginsApi.setEnabled(key, !p.enabled);
      nativeBridge.haptic('light');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update plugin');
    } finally {
      setBusyKey(null);
    }
  };

  const restartPlugin = async (p: PluginSummary) => {
    const key = getPluginKey(p);
    setBusyKey(key);
    setError(null);
    try {
      await pluginsApi.restart(key);
      nativeBridge.haptic('medium');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restart plugin');
    } finally {
      setBusyKey(null);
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
        <div className="w-full md:w-[340px] border-b md:border-b-0 md:border-r border-border overflow-y-auto orca-scroll overscroll-contain p-2.5 space-y-1.5 shrink-0">
          {loading && plugins.length === 0 ? (
            <LoadingState compact label="Loading plugins…" />
          ) : plugins.length === 0 ? (
            <EmptyState
              compact
              icon={<Puzzle className="w-4 h-4" />}
              title="No plugins installed"
            />
          ) : (
            plugins.map((p) => {
              const key = getPluginKey(p);
              const active = selected && getPluginKey(selected) === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelectedKey(key)}
                  className={cn(
                    'relative w-full text-left p-3 rounded-[12px] border transition-all cursor-pointer space-y-1.5',
                    active
                      ? 'orca-card border-foreground/25'
                      : 'bg-card/45 border-transparent hover-surface'
                  )}
                >
                  {active && (
                    <span className="absolute left-1 top-3 bottom-3 w-[2.5px] rounded-full bg-foreground" />
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground truncate">
                      {p.name}
                    </span>
                    <Badge variant={p.enabled ? 'success' : 'neutral'}>
                      {p.enabled ? 'Enabled' : 'Disabled'}
                    </Badge>
                  </div>
                  {p.version && (
                    <div className="font-mono text-[10.5px] text-muted-foreground orca-tabular">
                      v{p.version}
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="flex-1 min-w-0 overflow-y-auto orca-scroll overscroll-contain p-5 sm:p-7">
          {selected ? (
            <div className="max-w-2xl space-y-5">
              <div className="orca-card rounded-2xl p-5 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-semibold tracking-tight text-foreground">
                      {selected.name}
                    </h2>
                    {selected.version && (
                      <Badge variant="outline" className="font-mono orca-tabular">
                        v{selected.version}
                      </Badge>
                    )}
                  </div>
                  {selected.description && (
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {selected.description}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    loading={busyKey === getPluginKey(selected)}
                    onClick={() => void togglePlugin(selected)}
                  >
                    {selected.enabled ? 'Disable' : 'Enable'}
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    icon={<RotateCw className="w-3.5 h-3.5" />}
                    loading={busyKey === getPluginKey(selected)}
                    onClick={() => void restartPlugin(selected)}
                  >
                    Restart
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Plugin Logs
                </div>
                <pre className="p-4 rounded-[14px] orca-card font-mono text-[11px] text-foreground/90 max-h-96 overflow-auto orca-scroll overscroll-contain whitespace-pre-wrap leading-relaxed">
                  {logs.length > 0 ? logs.join('\n') : 'No recent logs.'}
                </pre>
              </div>
            </div>
          ) : (
            <EmptyState
              icon={<Puzzle className="w-5 h-5" />}
              title="Select a plugin"
            />
          )}
        </div>
      </div>
    </PageFrame>
  );
}
