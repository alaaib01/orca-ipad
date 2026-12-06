import React, { useCallback, useEffect, useState } from 'react';
import { Check, Eye, Wrench } from 'lucide-react';
import { forkApi } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, EmptyState, LoadingState, SegmentedControl } from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

type ScTab = 'projects' | 'catalog' | 'status' | 'sources';

export function SkillsContextPage() {
  const [tab, setTab] = useState<ScTab>('projects');
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await forkApi.skillsContext.call({ op: tab });
      setRows(extractList<Record<string, unknown>>(res, [tab, 'items', 'groups', 'entries']));
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to load ${tab}`);
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePreview = async () => {
    try {
      const res = await forkApi.skillsContext.call({ op: 'preview' });
      setPreviewText(typeof res === 'string' ? res : JSON.stringify(res, null, 2));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed');
    }
  };

  const handleApply = async () => {
    setApplying(true);
    try {
      await forkApi.skillsContext.call({ op: 'apply' });
      nativeBridge.haptic('success');
      setPreviewText(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Apply failed');
    } finally {
      setApplying(false);
    }
  };

  return (
    <PageFrame
      title="Skills & Agent Context"
      subtitle="Manage project skill bindings, rule groups & context sync"
      icon={<Wrench className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      actions={
        <div className="flex items-center gap-1.5">
          <Button size="xs" variant="secondary" icon={<Eye className="w-3.5 h-3.5" />} onClick={() => void handlePreview()}>
            Preview
          </Button>
          <Button size="xs" variant="primary" loading={applying} icon={<Check className="w-3.5 h-3.5" />} onClick={() => void handleApply()}>
            Apply
          </Button>
        </div>
      }
      toolbar={
        <SegmentedControl
          value={tab}
          onChange={setTab}
          options={[
            { value: 'projects', label: 'Projects' },
            { value: 'catalog', label: 'Catalog & Groups' },
            { value: 'status', label: 'Status' },
            { value: 'sources', label: 'Sources' },
          ]}
        />
      }
    >
      <div className="h-full overflow-y-auto orca-scroll p-4 max-w-4xl space-y-3">
        {previewText && (
          <div className="rounded-xl border border-unread/30 bg-card p-3 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-foreground">
              <span>Pending Context Diff Preview</span>
              <Button size="xs" variant="ghost" onClick={() => setPreviewText(null)}>Dismiss</Button>
            </div>
            <pre className="font-mono text-[11px] text-muted-foreground whitespace-pre-wrap max-h-56 overflow-y-auto orca-scroll">
              {previewText}
            </pre>
          </div>
        )}

        {loading && rows.length === 0 ? (
          <LoadingState compact label={`Loading ${tab}…`} />
        ) : rows.length === 0 ? (
          <EmptyState compact icon={<Wrench className="w-4 h-4" />} title={`No ${tab} items`} />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {rows.map((row, idx) => (
              <div key={String(row.id ?? row.name ?? idx)} className="rounded-xl border border-border bg-card p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-foreground truncate">
                    {String(row.name ?? row.title ?? row.path ?? row.id ?? `Item ${idx + 1}`)}
                  </span>
                  {Boolean(row.status || row.state) && (
                    <Badge variant="outline">{String(row.status ?? row.state)}</Badge>
                  )}
                </div>
                {Boolean(row.description || row.path) && (
                  <p className="text-[11px] text-muted-foreground font-mono truncate">
                    {String(row.description ?? row.path)}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </PageFrame>
  );
}
