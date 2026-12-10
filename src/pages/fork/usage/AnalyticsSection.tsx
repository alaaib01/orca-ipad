import React from 'react';
import {
  Activity,
  Calendar,
  Coins,
  Cpu,
  FolderGit2,
  Loader2,
  Power,
  RefreshCw,
} from 'lucide-react';
import { Badge, Button, SegmentedControl, cn } from '@/components/ui';
import {
  formatCostUsd,
  formatTokensShort,
  type AnalyticsProviderPrefix,
  type ProviderAnalyticsSnapshot,
  type UsageRange,
  type UsageScope,
} from './types';

function DailySparkline({
  daily,
}: {
  daily: ProviderAnalyticsSnapshot['daily'];
}) {
  const recent = daily.slice(-28);
  if (recent.length === 0) {
    return (
      <div className="h-12 flex items-center justify-center rounded-lg bg-surface/50 border border-border/60 text-[11px] text-muted-foreground">
        No daily activity in selected range
      </div>
    );
  }
  const maxVal = Math.max(1, ...recent.map((d) => d.totalTokens));
  const peakDay = recent.reduce((a, b) => (b.totalTokens > a.totalTokens ? b : a), recent[0]!);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] text-muted-foreground orca-tabular">
        <span>Daily activity ({recent.length}d)</span>
        <span>
          Peak: <strong className="text-foreground font-medium">{formatTokensShort(peakDay.totalTokens)}</strong>{' '}
          ({peakDay.day.slice(5)})
        </span>
      </div>
      <div className="h-12 flex items-end gap-[3px] px-1.5 py-1.5 rounded-lg bg-surface/60 border border-border/60">
        {recent.map((pt) => {
          const pct = Math.max(pt.totalTokens > 0 ? 10 : 3, Math.round((pt.totalTokens / maxVal) * 100));
          return (
            <div
              key={pt.day}
              title={`${pt.day}: ${formatTokensShort(pt.totalTokens)} tokens`}
              className="flex-1 h-full flex items-end"
            >
              <div
                className={cn(
                  'w-full rounded-t-[2px] transition-all',
                  pt.totalTokens > 0 ? 'bg-ai-action/80' : 'bg-muted-foreground/20',
                )}
                style={{ height: `${pct}%` }}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TokenMixBar({ snap }: { snap: ProviderAnalyticsSnapshot }) {
  const total = Math.max(1, snap.inputTokens + snap.outputTokens + snap.cacheTokens);
  const inPct = Math.round((snap.inputTokens / total) * 100);
  const outPct = Math.round((snap.outputTokens / total) * 100);
  const cachePct = Math.max(0, 100 - inPct - outPct);

  return (
    <div className="space-y-1.5">
      <div className="h-2 rounded-full bg-muted overflow-hidden flex">
        {inPct > 0 && (
          <div className="h-full bg-unread" style={{ width: `${inPct}%` }} title={`Input: ${inPct}%`} />
        )}
        {outPct > 0 && (
          <div className="h-full bg-ai-action" style={{ width: `${outPct}%` }} title={`Output: ${outPct}%`} />
        )}
        {cachePct > 0 && (
          <div className="h-full bg-success/80" style={{ width: `${cachePct}%` }} title={`Cache: ${cachePct}%`} />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground orca-tabular">
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-unread" />
          In {formatTokensShort(snap.inputTokens)}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-ai-action" />
          Out {formatTokensShort(snap.outputTokens)}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-success/80" />
          Cache {formatTokensShort(snap.cacheTokens)}
        </span>
        {snap.reasoningTokens > 0 && (
          <span>Reasoning {formatTokensShort(snap.reasoningTokens)}</span>
        )}
      </div>
    </div>
  );
}

export interface AnalyticsSectionProps {
  snapshots: ProviderAnalyticsSnapshot[];
  scope: UsageScope;
  range: UsageRange;
  loading: boolean;
  enablingPrefix: AnalyticsProviderPrefix | null;
  onScopeChange: (scope: UsageScope) => void;
  onRangeChange: (range: UsageRange) => void;
  onRefreshAnalytics: () => void;
  onEnableScanning: (prefix: AnalyticsProviderPrefix) => void;
}

export function AnalyticsSection({
  snapshots,
  scope,
  range,
  loading,
  enablingPrefix,
  onScopeChange,
  onRangeChange,
  onRefreshAnalytics,
  onEnableScanning,
}: AnalyticsSectionProps) {
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-foreground flex items-center gap-2">
            <Activity className="w-4 h-4 text-ai-action" />
            Tokens &amp; Cost Analytics
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Local session history across Claude, Codex, OpenCode, and Muse
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl<UsageScope>
            size="sm"
            value={scope}
            onChange={onScopeChange}
            options={[
              { value: 'all', label: 'All' },
              { value: 'orca', label: 'Nexora' },
            ]}
          />
          <SegmentedControl<UsageRange>
            size="sm"
            value={range}
            onChange={onRangeChange}
            options={[
              { value: '7d', label: '7d' },
              { value: '30d', label: '30d' },
              { value: '90d', label: '90d' },
              { value: 'all', label: 'All' },
            ]}
          />
          <Button
            size="sm"
            variant="secondary"
            loading={loading}
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={onRefreshAnalytics}
          >
            Refresh Analytics
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {snapshots.map((snap) => {
          const disabled = !snap.scanState.enabled;
          return (
            <div key={snap.prefix} className="orca-card rounded-xl p-4 flex flex-col gap-3.5">
              {/* Card Header */}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-[13.5px] font-semibold text-foreground">{snap.label}</h3>
                    {snap.scanState.isScanning && (
                      <Badge variant="ai">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Scanning
                      </Badge>
                    )}
                    {disabled && <Badge variant="neutral">Scanning Off</Badge>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground mt-0.5 orca-tabular">
                    <span>{snap.sessions.toLocaleString()} sessions</span>
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      {snap.activeDays} active {snap.activeDays === 1 ? 'day' : 'days'}
                    </span>
                  </div>
                </div>

                <div className="text-right shrink-0 orca-tabular">
                  <div className="text-base font-semibold text-foreground">
                    {formatTokensShort(snap.totalTokens)}
                  </div>
                  <div className="text-[11px] text-muted-foreground inline-flex items-center gap-1 justify-end">
                    <Coins className="w-3 h-3 text-warning" />
                    <span>Est. {formatCostUsd(snap.estimatedCostUsd)}</span>
                  </div>
                </div>
              </div>

              {disabled ? (
                <div className="rounded-lg bg-surface/70 border border-border p-3.5 flex items-center justify-between gap-3">
                  <p className="text-xs text-muted-foreground">
                    Local session scanning is disabled for {snap.label}.
                  </p>
                  <Button
                    size="xs"
                    variant="primary"
                    loading={enablingPrefix === snap.prefix}
                    icon={<Power className="w-3 h-3" />}
                    onClick={() => onEnableScanning(snap.prefix)}
                  >
                    Enable Scanning
                  </Button>
                </div>
              ) : (
                <>
                  {/* Input / Output / Cache Breakdown */}
                  <TokenMixBar snap={snap} />

                  {/* Daily Activity Sparkline */}
                  <DailySparkline daily={snap.daily} />

                  {/* Top Models & Top Projects */}
                  {(snap.modelBreakdown.length > 0 || snap.projectBreakdown.length > 0) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          <Cpu className="w-3 h-3" />
                          Top Models
                        </div>
                        {snap.modelBreakdown.length === 0 ? (
                          <p className="text-[11px] text-muted-foreground/75">No model breakdown</p>
                        ) : (
                          <div className="space-y-1">
                            {snap.modelBreakdown.slice(0, 4).map((m) => (
                              <div
                                key={m.key}
                                className="flex items-center justify-between gap-2 text-xs rounded-md bg-surface/55 px-2 py-1"
                              >
                                <span className="truncate font-mono text-[11px] text-foreground" title={m.label}>
                                  {m.label}
                                </span>
                                <span className="text-[11px] text-muted-foreground orca-tabular shrink-0">
                                  {formatTokensShort(m.totalTokens)}
                                  {m.estimatedCostUsd !== null ? ` · ${formatCostUsd(m.estimatedCostUsd)}` : ''}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          <FolderGit2 className="w-3 h-3" />
                          Top Projects
                        </div>
                        {snap.projectBreakdown.length === 0 ? (
                          <p className="text-[11px] text-muted-foreground/75">No project breakdown</p>
                        ) : (
                          <div className="space-y-1">
                            {snap.projectBreakdown.slice(0, 4).map((p) => (
                              <div
                                key={p.key}
                                className="flex items-center justify-between gap-2 text-xs rounded-md bg-surface/55 px-2 py-1"
                              >
                                <span className="truncate text-[11.5px] text-foreground" title={p.label}>
                                  {p.label}
                                </span>
                                <span className="text-[11px] text-muted-foreground orca-tabular shrink-0">
                                  {formatTokensShort(p.totalTokens)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {snap.scanState.lastScanError && (
                    <p className="text-[11px] text-destructive">{snap.scanState.lastScanError}</p>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
