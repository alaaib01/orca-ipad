import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, BarChart3, ChevronDown, ChevronRight, Clock, Cpu, Gauge, UserCheck } from 'lucide-react';
import { forkApi } from '@/rpc';
import { useConnectionStore } from '@/state';
import { Badge, EmptyState, LoadingState, cn } from '@/components/ui';
import { PageFrame } from '../PageShell';

interface ProviderCardData {
  id: string;
  label: string;
  utilizationPct: number | null;
  tokensUsed?: number;
  costUsd?: number;
  resetAt?: string;
  accountCount?: number;
  raw?: unknown;
}

function parseUtilization(data: unknown): {
  utilizationPct: number | null;
  tokensUsed?: number;
  costUsd?: number;
  resetAt?: string;
} {
  if (!data || typeof data !== 'object') return { utilizationPct: null };
  const obj = data as Record<string, unknown>;
  const pct =
    typeof obj.utilizationPct === 'number'
      ? obj.utilizationPct
      : typeof obj.percentUsed === 'number'
        ? obj.percentUsed
        : typeof obj.utilization === 'number'
          ? obj.utilization <= 1
            ? Math.round(obj.utilization * 100)
            : Math.round(obj.utilization)
          : null;
  const tokensUsed =
    typeof obj.totalTokens === 'number'
      ? obj.totalTokens
      : typeof obj.tokens === 'number'
        ? obj.tokens
        : undefined;
  const costUsd =
    typeof obj.totalCostUsd === 'number'
      ? obj.totalCostUsd
      : typeof obj.costUsd === 'number'
        ? obj.costUsd
        : undefined;
  const resetAt =
    typeof obj.resetsAt === 'string'
      ? obj.resetsAt
      : typeof obj.resetAt === 'string'
        ? obj.resetAt
        : undefined;
  return { utilizationPct: pct, tokensUsed, costUsd, resetAt };
}

export function UsagePage() {
  const connStatus = useConnectionStore((s) => s.status);

  const [providers, setProviders] = useState<ProviderCardData[]>([]);
  const [accountsSnapshot, setAccountsSnapshot] = useState<Record<string, unknown> | null>(null);
  const [showRawAccounts, setShowRawAccounts] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (connStatus !== 'connected') return;
    setLoading(true);
    setError(null);

    const methods: Array<{ id: string; label: string; method: string }> = [
      { id: 'claude', label: 'Claude', method: 'claudeUsage:getSummary' },
      { id: 'codex', label: 'Codex', method: 'codexUsage:getSummary' },
      { id: 'opencode', label: 'OpenCode', method: 'openCodeUsage:getSummary' },
      { id: 'muse', label: 'Muse / Antigravity', method: 'museUsage:getSummary' },
    ];

    const settled = await Promise.allSettled([
      ...methods.map((m) => forkApi.usage.call(m.method)),
      forkApi.usage.accounts(),
    ]);

    const allFailed = settled.every((r) => r.status === 'rejected');
    if (allFailed) {
      const firstErr = (settled[0] as PromiseRejectedResult).reason;
      setError(firstErr instanceof Error ? firstErr.message : 'Failed to fetch AI usage metrics');
      setLoading(false);
      return;
    }

    const cards: ProviderCardData[] = methods.map((m, idx) => {
      const res = settled[idx]!;
      const value = res.status === 'fulfilled' ? res.value : null;
      const parsed = parseUtilization(value);
      return {
        id: m.id,
        label: m.label,
        ...parsed,
        raw: value,
      };
    });

    const accountsRes = settled[methods.length]!;
    if (accountsRes.status === 'fulfilled' && accountsRes.value && typeof accountsRes.value === 'object') {
      setAccountsSnapshot(accountsRes.value as Record<string, unknown>);
    } else {
      setAccountsSnapshot(null);
    }

    setProviders(cards);
    setLoading(false);
  }, [connStatus]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalCost = providers.reduce((acc, p) => acc + (p.costUsd ?? 0), 0);
  const totalTokens = providers.reduce((acc, p) => acc + (p.tokensUsed ?? 0), 0);
  const nearLimitCount = providers.filter((p) => (p.utilizationPct ?? 0) >= 80).length;

  return (
    <PageFrame
      title="AI Usage"
      subtitle="Multi-provider token usage, rate-limit meters, and account quotas"
      icon={<BarChart3 className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
    >
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-5 space-y-5">
        {loading && providers.length === 0 ? (
          <LoadingState label="Loading provider usage…" />
        ) : providers.length === 0 ? (
          <EmptyState icon={<Gauge className="w-6 h-6" />} title="No usage data available" />
        ) : (
          <>
            {/* KPI Summary Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-card border border-border rounded-xl p-4">
                <div className="text-[11px] text-muted-foreground">Tracked Spend</div>
                <div className="text-2xl font-semibold text-foreground tabular-nums mt-1">
                  ${totalCost.toFixed(2)}
                </div>
              </div>
              <div className="bg-card border border-border rounded-xl p-4">
                <div className="text-[11px] text-muted-foreground">Total Tokens</div>
                <div className="text-2xl font-semibold text-foreground tabular-nums mt-1">
                  {totalTokens.toLocaleString()}
                </div>
              </div>
              <div className="bg-card border border-border rounded-xl p-4">
                <div className="text-[11px] text-muted-foreground">Near-Limit Providers</div>
                <div className="text-2xl font-semibold text-foreground tabular-nums mt-1 flex items-center gap-2">
                  <span>{nearLimitCount}</span>
                  {nearLimitCount > 0 && <Badge variant="warning">Watch</Badge>}
                </div>
              </div>
            </div>

            {/* Provider Utilization Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {providers.map((p) => {
                const pct = p.utilizationPct ?? 0;
                const nearLimit = pct >= 80;
                return (
                  <div key={p.id} className="bg-card border border-border rounded-xl p-5 space-y-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Cpu className="w-4 h-4 text-muted-foreground" />
                        <h3 className="text-sm font-semibold text-foreground">{p.label}</h3>
                      </div>
                      {nearLimit ? (
                        <Badge variant="danger" className="tabular-nums">
                          <AlertTriangle className="w-3 h-3 mr-1" />
                          {pct}%
                        </Badge>
                      ) : (
                        <Badge variant="neutral" className="tabular-nums">
                          {p.utilizationPct !== null ? `${pct}%` : 'Active'}
                        </Badge>
                      )}
                    </div>

                    <div className="h-2.5 rounded-full bg-muted overflow-hidden">
                      <div
                        className={cn(
                          'h-full rounded-full transition-all duration-500',
                            pct >= 85
                              ? 'bg-destructive'
                              : pct >= 65
                                ? 'bg-warning'
                                : 'bg-gradient-to-r from-ai-action to-unread',
                        )}
                        style={{ width: `${Math.min(100, Math.max(pct, p.raw ? 6 : 0))}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
                      <span>
                        {p.tokensUsed !== undefined
                          ? `${p.tokensUsed.toLocaleString()} tokens`
                          : p.raw
                            ? 'Connected'
                            : 'No local usage summary'}
                      </span>
                      {p.resetAt && (
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          Resets {new Date(p.resetAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {accountsSnapshot && (
              <div className="orca-card rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-muted-foreground" />
                    <span className="text-xs font-semibold text-foreground">
                      Configured Provider Accounts
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowRawAccounts((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover-text-fg cursor-pointer"
                  >
                    {showRawAccounts ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                    <span>{showRawAccounts ? 'Hide raw JSON' : 'Raw JSON'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {Object.entries(accountsSnapshot).map(([providerKey, val]) => {
                    const rec = val && typeof val === 'object' ? (val as Record<string, unknown>) : null;
                    const list = Array.isArray(rec?.accounts) ? rec.accounts : [];
                    const activeId = typeof rec?.activeAccountId === 'string' ? rec.activeAccountId : null;
                    const label = providerKey
                      .replace(/Accounts$/i, '')
                      .replace(/^./, (c) => c.toUpperCase());
                    return (
                      <div
                        key={providerKey}
                        className="rounded-[10px] bg-surface/65 border border-border px-3 py-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-foreground truncate">{label}</div>
                          <div className="text-[11px] text-muted-foreground truncate orca-tabular">
                            {activeId ? `Active: ${activeId}` : list.length > 0 ? `${list.length} configured` : 'Not signed in'}
                          </div>
                        </div>
                        <Badge variant={list.length > 0 || activeId ? 'success' : 'neutral'} className="orca-tabular shrink-0">
                          {list.length}
                        </Badge>
                      </div>
                    );
                  })}
                </div>

                {showRawAccounts && (
                  <pre className="text-[11px] font-mono text-muted-foreground bg-editor-surface rounded-lg p-3 border border-border overflow-x-auto max-h-64 orca-scroll">
                    {JSON.stringify(accountsSnapshot, null, 2)}
                  </pre>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </PageFrame>
  );
}
