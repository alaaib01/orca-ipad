import React, { useCallback, useEffect, useState } from 'react';
import { FolderArchive, Share, Trash2 } from 'lucide-react';
import { artifactsApi, type ArtifactSummary } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { CodeViewer } from '@/components/CodeViewer';
import { MarkdownView } from '@/components/MarkdownView';
import { Badge, Button, EmptyState, LoadingState, cn } from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

export function ArtifactsPage() {
  const [items, setItems] = useState<ArtifactSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await artifactsApi.list();
      const list = extractList<ArtifactSummary>(res, ['artifacts', 'items']);
      setItems(list);
      setSelectedId((prev) => prev ?? list[0]?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load artifacts');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = items.find((i) => i.id === selectedId) ?? items[0] ?? null;
  const contentText =
    selected && typeof selected.content === 'string'
      ? selected.content
      : selected
        ? JSON.stringify(selected, null, 2)
        : '';

  return (
    <PageFrame
      title="Artifacts"
      subtitle="Build outputs, reports, logs & shared snapshots"
      icon={<FolderArchive className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
    >
      <div className="h-full flex flex-col md:flex-row overflow-hidden">
        <div className="w-full md:w-[340px] border-b md:border-b-0 md:border-r border-border overflow-y-auto orca-scroll overscroll-contain p-2.5 space-y-1.5 shrink-0">
          {loading && items.length === 0 ? (
            <LoadingState compact label="Loading artifacts…" />
          ) : items.length === 0 ? (
            <EmptyState
              compact
              icon={<FolderArchive className="w-4 h-4" />}
              title="No artifacts yet"
              description="Artifacts published by agents and workflows appear here."
            />
          ) : (
            items.map((item) => {
              const active = selected?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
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
                      {item.title || item.id}
                    </span>
                    {item.kind && <Badge variant="outline">{item.kind}</Badge>}
                  </div>
                  {item.createdAt && (
                    <div className="text-[10.5px] text-muted-foreground orca-tabular">
                      {new Date(item.createdAt).toLocaleString()}
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {selected ? (
            <>
              <div className="flex items-center justify-between gap-2 px-4 h-10 border-b border-border bg-sidebar/70 shrink-0">
                <span className="text-xs font-semibold text-foreground truncate">
                  {selected.title}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={<Share className="w-3.5 h-3.5" />}
                    onClick={() =>
                      void nativeBridge.shareText(
                        selected.url || contentText,
                        selected.title
                      )
                    }
                  >
                    Share
                  </Button>
                  <Button
                    size="xs"
                    variant="danger"
                    icon={<Trash2 className="w-3.5 h-3.5" />}
                    onClick={() =>
                      void artifactsApi.delete(selected.id).then(() => load())
                    }
                  >
                    Delete
                  </Button>
                </div>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto orca-scroll overscroll-contain p-5">
                {selected.kind === 'markdown' ? (
                  <MarkdownView content={contentText} />
                ) : (
                  <CodeViewer content={contentText} filePath={selected.title} />
                )}
              </div>
            </>
          ) : (
            <EmptyState
              icon={<FolderArchive className="w-5 h-5" />}
              title="Select an artifact"
            />
          )}
        </div>
      </div>
    </PageFrame>
  );
}
