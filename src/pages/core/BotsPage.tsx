import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Bot, MessageSquare, Radio } from 'lucide-react';
import { botsApi } from '@/rpc';
import {
  Badge,
  EmptyState,
  LoadingState,
  StatusDot,
  cn,
} from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

const NO_BOT_CONTEXT = /--bot|bot's chat|no bot|bot (is )?required|missing bot/i;
const FRIENDLY_ERROR =
  "Couldn't load bots from the host. Check the connection and try again.";

export function BotsPage() {
  const [chats, setChats] = useState<Array<Record<string, unknown>>>([]);
  const [connectors, setConnectors] = useState<Array<Record<string, unknown>>>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [activityLog, setActivityLog] = useState<Array<Record<string, unknown>>>([]);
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
      const errors: string[] = [];

      if (cRes.status === 'fulfilled') {
        const list = extractList<Record<string, unknown>>(cRes.value, [
          'chats',
          'items',
        ]);
        setChats(list);
        setSelectedId((prev) =>
          prev ?? (list[0]?.id !== undefined ? String(list[0].id) : null)
        );
      } else {
        errors.push(
          cRes.reason instanceof Error
            ? cRes.reason.message
            : 'Failed to load bot rooms'
        );
      }

      if (connRes.status === 'fulfilled') {
        setConnectors(
          extractList<Record<string, unknown>>(connRes.value, [
            'connectors',
            'items',
          ])
        );
      } else {
        errors.push(
          connRes.reason instanceof Error
            ? connRes.reason.message
            : 'Failed to load connectors'
        );
      }

      // "No bot context" responses mean there is simply nothing to list.
      const real = errors.filter((m) => !NO_BOT_CONTEXT.test(m));
      if (errors.length === 2 && real.length > 0) {
        console.debug('[bots] load failed:', real.join(' · '));
        setError(FRIENDLY_ERROR);
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : '';
      if (!NO_BOT_CONTEXT.test(raw)) {
        console.debug('[bots] load failed:', raw);
        setError(FRIENDLY_ERROR);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selected =
    chats.find((c) => String(c.id ?? '') === selectedId) ?? chats[0] ?? null;

  useEffect(() => {
    if (!selected || selected.id === undefined) {
      setItems([]);
      setActivityLog([]);
      return;
    }
    const chatKey = String(selected.id);
    const botKey = String(selected.botId ?? selected.id);
    void Promise.allSettled([
      botsApi.items(chatKey),
      botsApi.activity(botKey),
    ]).then(([itemsRes, actRes]) => {
      setItems(
        itemsRes.status === 'fulfilled'
          ? extractList<Record<string, unknown>>(itemsRes.value, [
              'items',
              'messages',
            ])
          : []
      );
      setActivityLog(
        actRes.status === 'fulfilled'
          ? extractList<Record<string, unknown>>(actRes.value, [
              'activity',
              'events',
              'items',
            ])
          : []
      );
    });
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
              <Badge
                key={String(c.id ?? idx)}
                variant={c.connected ? 'success' : 'neutral'}
              >
                <Radio className="w-3 h-3" />
                <span>{String(c.name ?? c.type ?? 'Connector')}</span>
              </Badge>
            ))}
          </div>
        ) : undefined
      }
    >
      <div className="h-full flex flex-col md:flex-row overflow-hidden">
        <div className="w-full md:w-[340px] border-b md:border-b-0 md:border-r border-border overflow-y-auto orca-scroll overscroll-contain p-2.5 space-y-1.5 shrink-0">
          {loading && chats.length === 0 ? (
            <LoadingState compact label="Loading bots…" />
          ) : chats.length === 0 ? (
            <EmptyState
              compact
              icon={<Bot className="w-4 h-4" />}
              title="No bot rooms yet"
              description="No bots are configured on this host yet. Set up a Telegram, Slack, or Discord bot on the host and its rooms will appear here."
            />
          ) : (
            chats.map((c, idx) => {
              const id = String(c.id ?? idx);
              const active = selected && String(selected.id ?? '') === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSelectedId(id)}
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
                      {String(c.title ?? c.name ?? id)}
                    </span>
                    <StatusDot
                      kind={c.active ? 'connected' : 'idle'}
                      size="xs"
                    />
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

        <div className="flex-1 min-w-0 overflow-y-auto orca-scroll overscroll-contain p-5 sm:p-7">
          {selected ? (
            <div className="max-w-2xl space-y-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold tracking-tight text-foreground">
                  {String(selected.title ?? selected.name ?? selected.id)}
                </h2>
                {Boolean(selected.channel || selected.connector) && (
                  <Badge variant="outline">
                    {String(selected.channel ?? selected.connector)}
                  </Badge>
                )}
              </div>

              {items.length === 0 ? (
                <EmptyState
                  compact
                  icon={<MessageSquare className="w-4 h-4" />}
                  title="No messages in this room"
                />
              ) : (
                <div className="space-y-2">
                  {items.map((m, idx) => (
                    <div
                      key={String(m.id ?? idx)}
                      className="orca-card rounded-[13px] p-3.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                        <span className="font-semibold text-foreground">
                          {String(m.sender ?? m.role ?? 'bot')}
                        </span>
                        {Boolean(m.createdAt) && (
                          <span className="orca-tabular">
                            {new Date(String(m.createdAt)).toLocaleTimeString()}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-foreground/90 whitespace-pre-wrap leading-relaxed">
                        {String(m.text ?? m.body ?? m.content ?? '')}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {activityLog.length > 0 && (
                <div className="space-y-2 pt-3 border-t border-border">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <Activity className="w-3.5 h-3.5" />
                    <span>Bot Activity ({activityLog.length})</span>
                  </div>
                  <div className="space-y-1.5">
                    {activityLog.slice(0, 10).map((ev, idx) => (
                      <div
                        key={String(ev.id ?? idx)}
                        className="orca-card rounded-[10px] px-3 py-2 text-xs flex items-center justify-between gap-2"
                      >
                        <span className="text-foreground/90 truncate">
                          {String(ev.summary ?? ev.message ?? ev.type ?? 'Event')}
                        </span>
                        {Boolean(ev.timestamp ?? ev.createdAt) && (
                          <span className="text-[10.5px] text-muted-foreground shrink-0 orca-tabular">
                            {new Date(
                              String(ev.timestamp ?? ev.createdAt)
                            ).toLocaleTimeString()}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <EmptyState
              icon={<Bot className="w-5 h-5" />}
              title="Select a bot room"
            />
          )}
        </div>
      </div>
    </PageFrame>
  );
}
