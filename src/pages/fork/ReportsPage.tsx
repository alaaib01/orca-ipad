import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, FileText, Share2 } from 'lucide-react';
import { nativeBridge } from '@/native/bridge';
import { forkApi } from '@/rpc';
import { useConnectionStore, useWorkspaceStore } from '@/state';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  SegmentedControl,
  cn,
} from '@/components/ui';
import { MarkdownView } from '@/components/MarkdownView';
import { PageFrame } from '../PageShell';

type RecordKindFilter = 'all' | 'report' | 'deviation' | 'decision' | 'bug';
type TextScale = 'sm' | 'md' | 'lg';

interface AgentRecordSummary {
  id: string;
  title: string;
  kind?: string;
  createdAt?: string;
  updatedAt?: string;
  summary?: string;
  body?: string;
}

export function ReportsPage() {
  const connStatus = useConnectionStore((s) => s.status);
  const cwd = useWorkspaceStore((s) => s.activeWorktreePath);

  const [kindFilter, setKindFilter] = useState<RecordKindFilter>('all');
  const [textScale, setTextScale] = useState<TextScale>('md');
  const [records, setRecords] = useState<AgentRecordSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedBody, setSelectedBody] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [loadingBody, setLoadingBody] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  const loadRecordBody = useCallback(
    async (recordId: string) => {
      if (!cwd) return;
      setLoadingBody(true);
      try {
        const res = (await forkApi.reports.recordsShow(cwd, recordId)) as
          | AgentRecordSummary
          | { record?: AgentRecordSummary };
        const rec = (res && 'record' in res && res.record ? res.record : res) as AgentRecordSummary;
        setSelectedBody(rec?.body ?? rec?.summary ?? '');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load record content');
      } finally {
        setLoadingBody(false);
      }
    },
    [cwd],
  );

  const load = useCallback(async () => {
    if (connStatus !== 'connected' || !cwd) return;
    setLoading(true);
    setError(null);
    try {
      const res = (await forkApi.reports.recordsList(
        cwd,
        kindFilter === 'all' ? undefined : kindFilter,
      )) as AgentRecordSummary[] | { records?: AgentRecordSummary[]; items?: AgentRecordSummary[] };
      const list = Array.isArray(res)
        ? res
        : Array.isArray(res?.records)
          ? res.records
          : Array.isArray(res?.items)
            ? res.items
            : [];
      setRecords(list);
      const current = selectedIdRef.current;
      const nextId =
        current && list.some((r) => r.id === current) ? current : (list[0]?.id ?? null);
      setSelectedId(nextId);
      if (nextId) {
        void loadRecordBody(nextId);
      } else {
        setSelectedBody('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load reports');
    } finally {
      setLoading(false);
    }
  }, [connStatus, cwd, kindFilter, loadRecordBody]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedRecord = records.find((r) => r.id === selectedId) ?? null;

  const handleCopy = async () => {
    if (!selectedBody) return;
    try {
      await navigator.clipboard.writeText(selectedBody);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleShare = () => {
    if (!selectedRecord) return;
    void nativeBridge.shareText(selectedBody || selectedRecord.title, selectedRecord.title);
  };

  return (
    <PageFrame
      title="Reports"
      subtitle={cwd || 'Agent store reports, decisions, deviations, and bug records'}
      icon={<FileText className="w-4 h-4" />}
      loading={loading || loadingBody}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      actions={
        selectedRecord ? (
          <div className="flex items-center gap-1.5">
            <SegmentedControl<TextScale>
              size="sm"
              value={textScale}
              onChange={setTextScale}
              options={[
                { value: 'sm', label: 'A-' },
                { value: 'md', label: 'A' },
                { value: 'lg', label: 'A+' },
              ]}
            />
            <Button size="xs" variant="outline" onClick={() => void handleCopy()}>
              <Copy className="w-3.5 h-3.5" />
              {copied ? 'Copied' : 'Copy'}
            </Button>
            <Button size="xs" variant="secondary" onClick={handleShare}>
              <Share2 className="w-3.5 h-3.5" />
              Share
            </Button>
          </div>
        ) : undefined
      }
      toolbar={
        <SegmentedControl<RecordKindFilter>
          size="sm"
          value={kindFilter}
          onChange={setKindFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'report', label: 'Reports' },
            { value: 'decision', label: 'Decisions' },
            { value: 'deviation', label: 'Deviations' },
            { value: 'bug', label: 'Bugs' },
          ]}
        />
      }
    >
      {!cwd ? (
        <EmptyState
          icon={<FileText className="w-7 h-7" />}
          title="No active worktree selected"
          description="Select a workspace from the sidebar to read agent reports and engineering records."
        />
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[320px_1fr] divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
          <div className="overflow-y-auto orca-scroll p-3 space-y-2 bg-sidebar/20">
            {loading && records.length === 0 ? (
              <LoadingState compact label="Loading records…" />
            ) : records.length === 0 ? (
              <EmptyState compact icon={<FileText className="w-5 h-5" />} title="No records found" />
            ) : (
              records.map((rec) => {
                const active = rec.id === selectedId;
                return (
                  <button
                    key={rec.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(rec.id);
                      void loadRecordBody(rec.id);
                    }}
                    className={cn(
                      'w-full text-left rounded-xl border p-3.5 transition-colors space-y-1.5',
                      active
                        ? 'bg-card border-ring/50 shadow-sm'
                        : 'bg-card/50 border-border hover:bg-card',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground line-clamp-2">
                        {rec.title}
                      </span>
                      {rec.kind && <Badge variant="neutral">{rec.kind}</Badge>}
                    </div>
                    {rec.createdAt && (
                      <div className="text-[10px] text-muted-foreground tabular-nums">
                        {new Date(rec.createdAt).toLocaleString()}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-6">
            {!selectedRecord ? (
              <EmptyState icon={<FileText className="w-6 h-6" />} title="Select a report" />
            ) : loadingBody ? (
              <LoadingState label="Loading document…" />
            ) : (
              <article
                className={cn(
                  'max-w-3xl mx-auto bg-card border border-border rounded-xl p-6 space-y-4',
                  textScale === 'sm' ? 'text-xs' : textScale === 'lg' ? 'text-base' : 'text-sm',
                )}
              >
                <div className="border-b border-border pb-3 flex items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold text-foreground">{selectedRecord.title}</h2>
                  {selectedRecord.kind && <Badge variant="outline">{selectedRecord.kind}</Badge>}
                </div>
                <MarkdownView content={selectedBody || '_Empty record body._'} />
              </article>
            )}
          </div>
        </div>
      )}
    </PageFrame>
  );
}
