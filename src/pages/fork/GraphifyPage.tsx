import React, { useCallback, useEffect, useState } from 'react';
import { Network, Play, RefreshCw, Sparkles } from 'lucide-react';
import { forkApi } from '@/rpc';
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

interface GraphProject {
  id: string;
  name?: string;
  path?: string;
  freshness?: string;
  nodes?: number;
  edges?: number;
  communities?: number;
  files?: number;
  logs?: string[];
  semanticStatus?: string;
  [key: string]: unknown;
}

export function GraphifyPage() {
  const [projects, setProjects] = useState<GraphProject[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<'graph' | 'semantic'>('graph');
  const [loading, setLoading] = useState(false);
  const [busyOp, setBusyOp] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await forkApi.graphify.call({ op: 'list' });
      const list = extractList<GraphProject>(res, ['projects', 'items']);
      setProjects(list);
      if (list.length > 0 && !selectedId) setSelectedId(list[0].id || list[0].path || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Graphify projects');
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = projects.find((p) => (p.id || p.path) === selectedId) ?? projects[0] ?? null;

  const runOp = async (op: 'init' | 'update' | 'rebuild') => {
    if (!selected) return;
    setBusyOp(op);
    setError(null);
    nativeBridge.haptic('medium');
    try {
      await forkApi.graphify.call({ op, projectId: selected.id, path: selected.path });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Graphify ${op} failed`);
    } finally {
      setBusyOp(null);
    }
  };

  return (
    <PageFrame
      title="Graphify"
      subtitle="Codebase architecture, call graphs & semantic enrichment"
      icon={<Network className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
    >
      <div className="h-full flex flex-col md:flex-row overflow-hidden">
        <div className="w-full md:w-[300px] border-b md:border-b-0 md:border-r border-border overflow-y-auto orca-scroll p-2 space-y-1 shrink-0">
          {loading && projects.length === 0 ? (
            <LoadingState compact label="Loading projects…" />
          ) : projects.length === 0 ? (
            <EmptyState compact icon={<Network className="w-4 h-4" />} title="No Graphify indexes" />
          ) : (
            projects.map((p, idx) => {
              const key = p.id || p.path || String(idx);
              const fresh = p.freshness === 'fresh' || p.freshness === 'up-to-date';
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelectedId(key)}
                  className={cn(
                    'w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer space-y-1',
                    selected && (selected.id || selected.path) === key
                      ? 'bg-muted border-border'
                      : 'bg-card/50 border-transparent hover-surface'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground truncate">{p.name || p.path || key}</span>
                    {p.freshness && (
                      <Badge variant={fresh ? 'success' : 'warning'}>{p.freshness}</Badge>
                    )}
                  </div>
                  {p.path && <div className="font-mono text-[10.5px] text-muted-foreground truncate">{p.path}</div>}
                </button>
              );
            })
          )}
        </div>

        <div className="flex-1 min-w-0 overflow-y-auto orca-scroll p-4 sm:p-6 space-y-4">
          {selected ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">{selected.name || selected.path}</h2>
                  {selected.path && <p className="font-mono text-[11px] text-muted-foreground">{selected.path}</p>}
                </div>
                <SegmentedControl
                  value={subTab}
                  onChange={setSubTab}
                  options={[
                    { value: 'graph', label: 'Graph' },
                    { value: 'semantic', label: 'Semantic enrichment' },
                  ]}
                />
              </div>

              {subTab === 'graph' ? (
                <div className="space-y-4 max-w-3xl">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {[
                      { label: 'Nodes', val: selected.nodes ?? 0 },
                      { label: 'Edges', val: selected.edges ?? 0 },
                      { label: 'Communities', val: selected.communities ?? 0 },
                      { label: 'Files', val: selected.files ?? 0 },
                    ].map((stat) => (
                      <div key={stat.label} className="rounded-xl border border-border bg-card p-3">
                        <div className="text-[11px] text-muted-foreground">{stat.label}</div>
                        <div className="text-lg font-semibold font-mono text-foreground mt-0.5">
                          {stat.val}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="xs"
                      variant="primary"
                      loading={busyOp === 'update'}
                      icon={<RefreshCw className="w-3.5 h-3.5" />}
                      onClick={() => void runOp('update')}
                    >
                      Update Graph
                    </Button>
                    <Button
                      size="xs"
                      variant="secondary"
                      loading={busyOp === 'init'}
                      icon={<Play className="w-3.5 h-3.5" />}
                      onClick={() => void runOp('init')}
                    >
                      Init
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      loading={busyOp === 'rebuild'}
                      onClick={() => void runOp('rebuild')}
                    >
                      Full Rebuild
                    </Button>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Build Log
                    </div>
                    <pre className="p-3 rounded-xl border border-border bg-card font-mono text-[11px] text-muted-foreground max-h-64 overflow-auto orca-scroll whitespace-pre-wrap">
                      {Array.isArray(selected.logs) && selected.logs.length > 0
                        ? selected.logs.join('\n')
                        : 'No build logs recorded yet.'}
                    </pre>
                  </div>
                </div>
              ) : (
                <div className="max-w-2xl rounded-xl border border-border bg-card p-4 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 font-semibold text-foreground">
                      <Sparkles className="w-4 h-4 text-ai-action" />
                      <span>Semantic Enrichment Backend</span>
                    </span>
                    <Badge variant="outline">{selected.semanticStatus || 'Structural Only'}</Badge>
                  </div>
                  <p className="text-muted-foreground leading-relaxed">
                    Connects to optional Colab Qwen or agy enrichment workers configured on your remote Orca host. Structural call graphs remain fast and local by default.
                  </p>
                </div>
              )}
            </>
          ) : (
            <EmptyState icon={<Network className="w-5 h-5" />} title="Select a project" />
          )}
        </div>
      </div>
    </PageFrame>
  );
}
