import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, BarChart3, Clock } from 'lucide-react';
import { forkApi } from '@/rpc';
import { Badge, EmptyState, LoadingState, cn } from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

interface ProviderQuota {
  id: string;
  provider: string;
  account?: string;
  utilizationPct?: number;
  resetAt?: string;
  status?: string;
  [key: string]: unknown;
}

export function UsagePage() {
  const [quotas, setQuotas] = useState<ProviderQuota[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [usageRes, accRes] = await Promise.allSettled([
        forkApi.usage.call({ op: 'summary' }),
        forkApi.usage.accounts(),
      ]);
      const items: ProviderQuota[] = [];
      if (usageRes.status === 'fulfilled') {
        for (const q of extractList<ProviderQuota>(usageRes.value, ['providers', 'quotas', 'accounts', 'items'])) {
          items.push(q);
        }
      }
      if (items.length === 0 && accRes.status === 'fulfilled') {
        for (const a of extractList<Record<string, unknown>>(accRes.value, ['accounts', 'providers', 'items'])) {
          items.push({
            id: String(a.id ?? a.provider ?? Math.random()),
            provider: String(a.provider ?? a.name ?? 'Provider'),
            account: typeof a.email === 'string' ? a.email : undefined,
            utilizationPct: typeof a.utilizationPct === 'number' ? a.utilizationPct : undefined,
            resetAt: typeof a.resetAt === 'string' ? a.resetAt : undefined,
            status: typeof a.status === 'string' ? a.status : 'active',
          });
        }
      }
      setQuotas(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load AI usage');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <PageFrame
      title="AI Usage"
      subtitle="Multi-provider quotas, utilization meters & rate-limit windows"
      icon={<BarChart3 className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
    >
      <div className="h-full overflow-y-auto orca-scroll p-4 sm:p-6">
        {loading && quotas.length === 0 ? (
          <LoadingState compact label="Fetching provider quotas…" />
        ) : quotas.length === 0 ? (
          <EmptyState
            icon={<BarChart3 className="w-5 h-5" />}
            title="No provider usage metrics yet"
            description="Connected AI subscriptions on your remote Orca host will report rate-limit windows here."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 max-w-6xl">
            {quotas.map((q, idx) => {
              const pct = Math.min(100, Math.max(0, Math.round(Number(q.utilizationPct ?? 0))));
              const nearLimit = pct >= 85;
              return (
                <div
                  key={q.id || idx}
                  className={cn(
                    'rounded-xl border bg-card p-4 space-y-3',
                    nearLimit ? 'border-warning/50' : 'border-border'
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-foreground truncate">{q.provider}</div>
                      {q.account && (
                        <div className="text-[11px] text-muted-foreground truncate">{q.account}</div>
                      )}
                    </div>
                    {nearLimit ? (
                      <Badge variant="warning">
                        <AlertTriangle className="w-3 h-3" />
                        <span>Near limit</span>
                      </Badge>
                    ) : (
                      <Badge variant="outline">{q.status || 'Active'}</Badge>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-muted-foreground">Utilization</span>
                      <span className={cn('font-semibold', nearLimit ? 'text-warning' : 'text-foreground')}>
                        {pct}%
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-surface overflow-hidden">
                      <div
                        className={cn(
                          'h-full rounded-full transition-all',
                          pct >= 95 ? 'bg-destructive' : nearLimit ? 'bg-warning' : 'bg-foreground/80'
                        )}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {q.resetAt && (
                    <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <Clock className="w-3 h-3 shrink-0" />
                      <span>Resets {new Date(q.resetAt).toLocaleString()}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </PageFrame>
  );
}
