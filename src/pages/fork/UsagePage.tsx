import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  ChevronDown,
  ChevronRight,
  Coins,
  Gauge,
  RefreshCw,
  TimerReset,
  Users,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { useConnectionStore } from '@/state';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  LoadingState,
  SegmentedControl,
  cn,
} from '@/components/ui';
import { AccountSwitchNoticeBanner, useAccountSwitch } from '@/components/AccountSwitch';
import { PageFrame } from '../PageShell';
import { AccountQuotaCard } from './usage/AccountQuotaCard';
import { AnalyticsSection } from './usage/AnalyticsSection';
import {
  applyAccountsStreamEvent,
  buildUsageAccountRows,
  clampPercent,
  formatCostUsd,
  formatDurationCompact,
  formatTokensShort,
  getProviderWindowSections,
  normalizeAccountsSnapshot,
  normalizeAnalyticsSnapshot,
  type AccountsSnapshot,
  type AnalyticsProviderPrefix,
  type ProviderAnalyticsSnapshot,
  type UsagePercentageDisplay,
  type UsageRange,
  type UsageScope,
} from './usage/types';

const ANALYTICS_PROVIDERS: Array<{ prefix: AnalyticsProviderPrefix; label: string }> = [
  { prefix: 'claudeUsage', label: 'Claude' },
  { prefix: 'codexUsage', label: 'Codex' },
  { prefix: 'openCodeUsage', label: 'OpenCode' },
  { prefix: 'museUsage', label: 'Muse' },
];

export function UsagePage() {
  const connStatus = useConnectionStore((s) => s.status);

  const [displayMode, setDisplayMode] = useState<UsagePercentageDisplay>('used');
  const [scope, setScope] = useState<UsageScope>('all');
  const [range, setRange] = useState<UsageRange>('30d');

  const [accountsSnapshot, setAccountsSnapshot] = useState<AccountsSnapshot | null>(null);
  const [analytics, setAnalytics] = useState<ProviderAnalyticsSnapshot[]>([]);

  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  const [enablingPrefix, setEnablingPrefix] = useState<AnalyticsProviderPrefix | null>(null);
  const [showIdleProviders, setShowIdleProviders] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Tick every 30s so countdowns ("Resets in 2h 18m") stay accurate
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const loadAccounts = useCallback(
    async (refreshUsage = true) => {
      if (connStatus !== 'connected') return;
      setLoadingAccounts(true);
      try {
        const res = await forkApi.usage.accounts({ refreshUsage });
        const normalized = normalizeAccountsSnapshot(res);
        if (normalized) {
          setAccountsSnapshot(normalized);
        }
        setNow(Date.now());
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load AI provider accounts');
      } finally {
        setLoadingAccounts(false);
      }
    },
    [connStatus],
  );

  const loadAnalytics = useCallback(
    async (forceRefresh = false) => {
      if (connStatus !== 'connected') return;
      setLoadingAnalytics(true);
      try {
        if (forceRefresh) {
          await Promise.allSettled(
            ANALYTICS_PROVIDERS.map((p) => forkApi.usage.refreshAnalytics(p.prefix, true)),
          );
        }
        const settled = await Promise.allSettled(
          ANALYTICS_PROVIDERS.map((p) => forkApi.usage.getSnapshot(p.prefix, scope, range, 20)),
        );
        const next: ProviderAnalyticsSnapshot[] = [];
        settled.forEach((result, idx) => {
          const spec = ANALYTICS_PROVIDERS[idx]!;
          if (result.status === 'fulfilled') {
            const parsed = normalizeAnalyticsSnapshot(spec.prefix, spec.label, result.value);
            if (parsed) next.push(parsed);
          }
        });
        setAnalytics(next);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load token & cost analytics');
      } finally {
        setLoadingAnalytics(false);
      }
    },
    [connStatus, scope, range],
  );

  // Initial load & live accounts subscription
  useEffect(() => {
    if (connStatus !== 'connected') return;
    void loadAccounts(true);

    const handle = forkApi.usage.subscribeAccounts({
      onData: (event) => {
        setAccountsSnapshot((prev) => applyAccountsStreamEvent(prev, event));
        setNow(Date.now());
      },
      onError: () => {
        // Subscription failures fall back to explicit polling/refresh cleanly
      },
    });
    return () => {
      handle.unsubscribe();
    };
  }, [connStatus, loadAccounts]);

  // Reload analytics whenever scope, range, or connection changes
  useEffect(() => {
    void loadAnalytics(false);
  }, [loadAnalytics]);

  const handleRefreshAll = useCallback(() => {
    setError(null);
    void Promise.allSettled([loadAccounts(true), loadAnalytics(true)]);
  }, [loadAccounts, loadAnalytics]);

  const reloadAfterSwitch = useCallback(() => loadAccounts(true), [loadAccounts]);
  const sw = useAccountSwitch(reloadAfterSwitch);
  const switchingKey = sw.switchingKey;
  const handleSwitchAccount = useCallback(
    async (provider: 'claude' | 'codex', accountId: string) => {
      const roster = accountsSnapshot?.[provider];
      await sw.switchAccount(provider, accountId, {
        accounts: (roster?.accounts ?? []).map((a) => ({
          id: a.id,
          label: a.displayName || a.label || a.email || a.id,
        })),
        activeAccountId: roster?.activeAccountId ?? null,
      });
    },
    [accountsSnapshot, sw],
  );

  const handleEnableScanning = useCallback(
    async (prefix: AnalyticsProviderPrefix) => {
      setEnablingPrefix(prefix);
      setError(null);
      try {
        await forkApi.usage.setAnalyticsEnabled(prefix, true);
        await loadAnalytics(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to enable usage scanning');
      } finally {
        setEnablingPrefix(null);
      }
    },
    [loadAnalytics],
  );

  const { activeRows, idleProviders } = useMemo(
    () => buildUsageAccountRows(accountsSnapshot),
    [accountsSnapshot],
  );

  // KPI calculations
  const activeProviderCount = useMemo(
    () => new Set(activeRows.map((r) => r.provider)).size,
    [activeRows],
  );

  const highestQuota = useMemo(() => {
    let maxPct = -1;
    let sourceLabel = '';
    for (const row of activeRows) {
      if (!row.limits) continue;
      for (const sec of getProviderWindowSections(row.limits)) {
        const pct = clampPercent(sec.window.usedPercent);
        if (pct > maxPct) {
          maxPct = pct;
          sourceLabel = `${row.providerName} · ${sec.label}`;
        }
      }
    }
    return maxPct >= 0 ? { pct: maxPct, sourceLabel } : null;
  }, [activeRows]);

  const earliestResetMs = useMemo(() => {
    let earliest: number | null = null;
    for (const row of activeRows) {
      if (!row.limits) continue;
      for (const sec of getProviderWindowSections(row.limits)) {
        const at = sec.window.resetsAt;
        if (typeof at === 'number' && at > now) {
          if (earliest === null || at < earliest) earliest = at;
        }
      }
    }
    return earliest;
  }, [activeRows, now]);

  const analyticsTotals = useMemo(() => {
    let totalTokens = 0;
    let totalCost = 0;
    let hasCost = false;
    for (const snap of analytics) {
      totalTokens += snap.totalTokens;
      if (snap.estimatedCostUsd !== null) {
        totalCost += snap.estimatedCostUsd;
        hasCost = true;
      }
    }
    return { totalTokens, totalCost: hasCost ? totalCost : null };
  }, [analytics]);

  const isLoading = loadingAccounts || loadingAnalytics;
  const highestToneClass =
    (highestQuota?.pct ?? 0) >= 90
      ? 'bg-destructive'
      : (highestQuota?.pct ?? 0) >= 70
        ? 'bg-warning'
        : 'bg-success';

  return (
    <PageFrame
      title="AI Usage"
      subtitle="Live provider rate limits, multi-account quotas, credits, and token/cost analytics"
      icon={<BarChart3 className="w-4 h-4" />}
      loading={isLoading}
      error={error}
      onRefresh={handleRefreshAll}
      onClearError={() => setError(null)}
      actions={
        <div className="flex items-center gap-2">
          <SegmentedControl<UsagePercentageDisplay>
            size="sm"
            value={displayMode}
            onChange={setDisplayMode}
            options={[
              { value: 'used', label: 'Used %' },
              { value: 'remaining', label: 'Remaining %' },
            ]}
          />
          <Button
            size="xs"
            variant="secondary"
            loading={isLoading}
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={handleRefreshAll}
          >
            Refresh
          </Button>
        </div>
      }
    >
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 md:p-5 space-y-6">
        {loadingAccounts && !accountsSnapshot && analytics.length === 0 ? (
          <LoadingState label="Reading live provider accounts & rate limits…" />
        ) : (
          <>
            {/* 4 Summary KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              {/* KPI 1: Active Providers & Accounts */}
              <div className="orca-card rounded-xl p-4 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                  <span>Active Providers &amp; Accounts</span>
                  <Users className="w-3.5 h-3.5 text-ai-action" />
                </div>
                <div className="text-2xl font-semibold tracking-tight text-foreground orca-tabular">
                  {activeRows.length}
                </div>
                <div className="text-[11px] text-muted-foreground orca-tabular">
                  Across {activeProviderCount} active{' '}
                  {activeProviderCount === 1 ? 'provider' : 'providers'}
                </div>
              </div>

              {/* KPI 2: Highest Quota Used */}
              <div className="orca-card rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                  <span>Highest Quota Used</span>
                  <Gauge className="w-3.5 h-3.5 text-warning" />
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-2xl font-semibold tracking-tight text-foreground orca-tabular">
                    {highestQuota ? `${highestQuota.pct}%` : '—'}
                  </span>
                  {highestQuota && highestQuota.pct >= 90 && (
                    <Badge variant="danger">Critical</Badge>
                  )}
                  {highestQuota && highestQuota.pct >= 70 && highestQuota.pct < 90 && (
                    <Badge variant="warning">Watch</Badge>
                  )}
                </div>
                <div className="space-y-1">
                  <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                    <div
                      className={cn('h-full rounded-full transition-all', highestToneClass)}
                      style={{ width: `${highestQuota ? Math.max(highestQuota.pct, 2) : 0}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground truncate">
                    {highestQuota ? highestQuota.sourceLabel : 'No quota windows reported'}
                  </p>
                </div>
              </div>

              {/* KPI 3: Next Limit Reset */}
              <div className="orca-card rounded-xl p-4 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                  <span>Next Limit Reset</span>
                  <TimerReset className="w-3.5 h-3.5 text-unread" />
                </div>
                <div className="text-2xl font-semibold tracking-tight text-foreground orca-tabular">
                  {earliestResetMs ? formatDurationCompact(earliestResetMs - now) : 'None'}
                </div>
                <div className="text-[11px] text-muted-foreground orca-tabular">
                  {earliestResetMs
                    ? `At ${new Date(earliestResetMs).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}`
                    : 'No active reset window'}
                </div>
              </div>

              {/* KPI 4: Tokens & Est. Cost */}
              <div className="orca-card rounded-xl p-4 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                  <span>Tokens &amp; Est. Cost ({range})</span>
                  <Coins className="w-3.5 h-3.5 text-success" />
                </div>
                <div className="text-2xl font-semibold tracking-tight text-foreground orca-tabular">
                  {formatTokensShort(analyticsTotals.totalTokens)}
                </div>
                <div className="text-[11px] text-muted-foreground orca-tabular">
                  Est. spend: <strong className="text-foreground font-medium">{formatCostUsd(analyticsTotals.totalCost)}</strong> · Scope:{' '}
                  {scope === 'all' ? 'All' : 'Nexora'}
                </div>
              </div>
            </div>

            {/* Rate Limits & Provider Accounts Grid */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold tracking-tight text-foreground">
                    Rate Limits &amp; Provider Accounts
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Real-time quota windows, reset timers, overage balances, and 1-tap account switching
                  </p>
                </div>
                {accountsSnapshot && (
                  <Badge variant="neutral" className="orca-tabular">
                    {activeRows.length} active
                  </Badge>
                )}
              </div>

              {sw.error && (
                <ErrorBanner message={sw.error} onDismiss={sw.dismissError} className="mb-3" />
              )}
              {sw.notice && (
                <div className="mb-3">
                  <AccountSwitchNoticeBanner
                    notice={sw.notice}
                    restarting={sw.restarting}
                    onRestart={() => void sw.restartAsked()}
                    onDismiss={sw.dismissNotice}
                  />
                </div>
              )}

              {activeRows.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Gauge className="w-5 h-5" />}
                  title="No active AI accounts or rate limits"
                  description="Sign in to Claude, Codex, Antigravity, Cursor, Copilot, or other providers on your paired Nexora host to track live quotas here."
                  action={
                    <Button size="sm" variant="secondary" onClick={handleRefreshAll}>
                      Check Again
                    </Button>
                  }
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">
                  {activeRows.map((row) => (
                    <AccountQuotaCard
                      key={row.key}
                      row={row}
                      displayMode={displayMode}
                      now={now}
                      switching={
                        row.accountId !== null &&
                        switchingKey === `${row.provider}:${row.accountId}`
                      }
                      onSwitchAccount={handleSwitchAccount}
                    />
                  ))}
                </div>
              )}

              {/* Compact Collapsible Unconfigured / Idle Providers Strip */}
              {idleProviders.length > 0 && (
                <div className="rounded-xl border border-border bg-surface/45 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowIdleProviders((v) => !v)}
                    className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs text-muted-foreground hover-surface hover-text-fg transition-colors cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2 font-medium">
                      {showIdleProviders ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      <span>Unconfigured / Idle providers ({idleProviders.length})</span>
                    </span>
                    <span className="text-[11px] text-muted-foreground/80 truncate max-w-[55%]">
                      {idleProviders
                        .slice(0, 5)
                        .map((p) => p.providerName)
                        .join(', ')}
                      {idleProviders.length > 5 ? ` +${idleProviders.length - 5}` : ''}
                    </span>
                  </button>
                  {showIdleProviders && (
                    <div className="px-3.5 pb-3 pt-1 flex flex-wrap gap-1.5 border-t border-border/60">
                      {idleProviders.map((p) => (
                        <Badge key={p.provider} variant="neutral">
                          {p.providerName} · {p.status}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Tokens & Cost Analytics Section */}
            <AnalyticsSection
              snapshots={analytics}
              scope={scope}
              range={range}
              loading={loadingAnalytics}
              enablingPrefix={enablingPrefix}
              onScopeChange={setScope}
              onRangeChange={setRange}
              onRefreshAnalytics={() => void loadAnalytics(true)}
              onEnableScanning={(prefix) => void handleEnableScanning(prefix)}
            />
          </>
        )}
      </div>
    </PageFrame>
  );
}
