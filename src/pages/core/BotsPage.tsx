import React, { useCallback, useEffect, useState } from 'react';
import { Bot, MessageSquare, Radio } from 'lucide-react';
import { botsApi } from '@/rpc';
import { Badge, EmptyState, LoadingState, StatusDot, cn } from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

export function BotsPage() {
  const [chats, setChats] = useState<Array<Record<string, unknown>>>([]);
  const [connectors, setConnectors] = useState<Array<Record<string, unknown>>>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cRes, connRes] = await Promise.allSettled([
        botsApi.listChats(),
        botsApi.connectors(),
      ]);
      if (cRes.status === 'fulfilled') {
        const list = extractList<Record<string, unknown>>(cRes.value, ['chats', 'items']);
        setChats(list);
        if (list.length > 0 && !selectedId) setSelectedId(String(list[0].id ?? ''));
      }
      if (connRes.status === 'fulfilled') {
        setConnectors(extractList<Record<string, unknown>>(connRes.value, ['connectors', 'items']));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load bots');
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = chats.find((c) => String(c.id ?? '') === selectedId) ?? chats[0] ?? null;

  useEffect(() => {
    if (!selected) {
      setItems([]);
      return;
    }
    void botsApi
      .listItems({ chatId: selected.id })
      .then((res) => setItems(extractList<Record<string, unknown>>(res, ['items', 'messages'])))
      .catch(() => setItems([]));
  }, [selected]);

  return (
    <PageFrame
      title="Bots"
      subtitle="Autonomous messaging bots & remote connectors"
      icon={<Bot className="w-4 h-4 text-ai-action" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      toolbar={
        connectors.length > 0 ? (
          <div className="flex items-center gap-2">
            {connectors.map((c, idx) => (
              <Badge key={String(c.id ?? idx)} variant={c.connected ? 'success' : 'neutral'}>
                <Radio className="w-3 h-3" />
                <span>{String(c.name ?? c.type ?? 'Connector')}</span>
              </Badge>
            ))}
          </div>
        ) : undefined
      }
    >
      <div className="h-full flex flex-col md:flex-row overflow-hidden">
        <div className="w-full md:w-[320px] border-b md:border-b-0 md:border-r border-border overflow-y-auto orca-scroll p-2 space-y-1 shrink-0">
          {loading && chats.length === 0 ? (
            <LoadingState compact label="Loading bots…" />
          ) : chats.length === 0 ? (
            <EmptyState
              compact
              icon={<Bot className="w-4 h-4" />}
              title="No bot rooms yet"
              description="Configured Telegram, Slack, or Discord bots on your host appear here."
            />
          ) : (
            chats.map((c, idx) => {
              const id = String(c.id ?? idx);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSelectedId(id)}
                  className={cn(
                    'w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer space-y-1',
                    selected && String(selected.id ?? '') === id
                      ? 'bg-muted border-border'
                      : 'bg-card/50 border-transparent hover-surface'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground truncate">
                      {String(c.title ?? c.name ?? id)}
                    </span>
                    <StatusDot kind={c.active ? 'connected' : 'idle'} size="xs" />
                  </div>
                  {Boolean(c.channel || c.connector) && (
                    <div className="text-[10.5px] text-muted-foreground">
                      {String(c.channel ?? c.connector)}
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="flex-1 min-w-0 overflow-y-auto orca-scroll p-4 sm:p-6">
          {selected ? (
            <div className="max-w-2xl space-y-3">
              <h2 className="text-sm font-semibold text-foreground">
                {String(selected.title ?? selected.name ?? selected.id)}
              </h2>
              {items.length === 0 ? (
                <EmptyState compact icon={<MessageSquare className="w-4 h-4" />} title="No messages in this room" />
              ) : (
                <div className="space-y-2">
                  {items.map((m, idx) => (
                    <div key={String(m.id ?? idx)} className="rounded-xl border border-border bg-card p-3 space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                        <span className="font-medium text-foreground">{String(m.sender ?? m.role ?? 'bot')}</span>
                        {Boolean(m.createdAt) && <span>{new Date(String(m.createdAt)).toLocaleTimeString()}</span>}
                      </div>
                      <p className="text-xs text-foreground/90 whitespace-pre-wrap">
                        {String(m.text ?? m.body ?? m.content ?? '')}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <EmptyState icon={<Bot className="w-5 h-5" />} title="Select a bot room" />
          )}
        </div>
      </div>
    </PageFrame>
  );
}
