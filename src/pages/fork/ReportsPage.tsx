import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, FileText, Minus, Plus, Search, Share } from 'lucide-react';
import { forkApi } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { MarkdownView } from '@/components/MarkdownView';
import { Badge, Button, EmptyState, IconButton, LoadingState, cn } from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

interface ReportRecord {
  id: string;
  title?: string;
  kind?: string;
  content?: string;
  body?: string;
  createdAt?: string;
  [key: string]: unknown;
}

export function ReportsPage() {
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [textScale, setTextScale] = useState<'sm' | 'md' | 'lg'>('md');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await forkApi.reports.call({ op: 'records.list', kind: 'report' });
      const list = extractList<ReportRecord>(res, ['records', 'reports', 'items']);
      setReports(list);
      if (list.length > 0 && !selectedId) setSelectedId(list[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load reports');
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return reports;
    return reports.filter((r) => `${r.title ?? ''} ${r.kind ?? ''} ${r.id}`.toLowerCase().includes(q));
  }, [reports, query]);

  const selected = filtered.find((r) => r.id === selectedId) ?? filtered[0] ?? null;
  const body = selected?.content ?? selected?.body ?? '';

  return (
    <PageFrame
      title="Reports"
      subtitle="Engineering reports, reviews & audit records"
      icon={<FileText className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      toolbar={
        <div className="relative max-w-sm">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter reports…"
            className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-card border border-border text-xs text-foreground"
          />
        </div>
      }
    >
      <div className="h-full flex flex-col md:flex-row overflow-hidden">
        <div className="w-full md:w-[320px] border-b md:border-b-0 md:border-r border-border overflow-y-auto orca-scroll p-2 space-y-1 shrink-0">
          {loading && reports.length === 0 ? (
            <LoadingState compact label="Loading reports…" />
          ) : filtered.length === 0 ? (
            <EmptyState compact icon={<FileText className="w-4 h-4" />} title="No reports found" />
          ) : (
            filtered.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelectedId(r.id)}
                className={cn(
                  'w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer space-y-1',
                  selected?.id === r.id ? 'bg-muted border-border' : 'bg-card/50 border-transparent hover-surface'
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground truncate">{r.title || r.id}</span>
                  {r.kind && <Badge variant="outline">{r.kind}</Badge>}
                </div>
                {r.createdAt && (
                  <div className="text-[10.5px] text-muted-foreground">
                    {new Date(r.createdAt).toLocaleString()}
                  </div>
                )}
              </button>
            ))
          )}
        </div>

        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {selected ? (
            <>
              <div className="flex items-center justify-between gap-2 px-4 h-10 border-b border-border bg-sidebar/50 shrink-0">
                <span className="text-xs font-semibold text-foreground truncate">
                  {selected.title || selected.id}
                </span>
                <div className="flex items-center gap-1">
                  <IconButton
                    label="Smaller text"
                    size="xs"
                    onClick={() => setTextScale((s) => (s === 'lg' ? 'md' : 'sm'))}
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </IconButton>
                  <IconButton
                    label="Larger text"
                    size="xs"
                    onClick={() => setTextScale((s) => (s === 'sm' ? 'md' : 'lg'))}
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </IconButton>
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={<Copy className="w-3.5 h-3.5" />}
                    onClick={() => void navigator.clipboard?.writeText(body)}
                  >
                    Copy
                  </Button>
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={<Share className="w-3.5 h-3.5" />}
                    onClick={() => void nativeBridge.shareText(body, selected.title)}
                  >
                    Share
                  </Button>
                </div>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-5 sm:p-8 max-w-4xl">
                <MarkdownView
                  content={body || 'Empty report.'}
                  className={textScale === 'sm' ? 'text-xs' : textScale === 'lg' ? 'text-[15px]' : ''}
                />
              </div>
            </>
          ) : (
            <EmptyState icon={<FileText className="w-5 h-5" />} title="Select a report" />
          )}
        </div>
      </div>
    </PageFrame>
  );
}
