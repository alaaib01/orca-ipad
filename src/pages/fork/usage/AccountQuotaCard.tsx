import React from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Clock,
  Coins,
  CreditCard,
  Loader2,
  RotateCcw,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { Badge, Button, StatusDot, type StatusDotKind, cn } from '@/components/ui';
import {
  clampPercent,
  formatCurrencyAmount,
  formatDurationCompact,
  formatPlanLabel,
  formatResetCountdown,
  getProviderWindowSections,
  type ExtraUsageBalance,
  type PrepaidAccountBalance,
  type UsageAccountRow,
  type UsagePercentageDisplay,
} from './types';

function meterTone(usedPercent: number): {
  barClass: string;
  textClass: string;
} {
  if (usedPercent >= 90) {
    return {
      barClass: 'bg-destructive',
      textClass: 'text-destructive',
    };
  }
  if (usedPercent >= 70) {
    return {
      barClass: 'bg-warning',
      textClass: 'text-warning',
    };
  }
  return {
    barClass: 'bg-success',
    textClass: 'text-foreground',
  };
}

function statusDotKind(row: UsageAccountRow): StatusDotKind {
  if (row.isFetching || row.limits?.status === 'fetching') return 'working';
  if (row.limits?.status === 'error' || row.limits?.error) return 'error';
  if (row.limits?.status === 'ok') return 'connected';
  return 'idle';
}

function ExtraUsageBlock({
  extra,
  now,
}: {
  extra: ExtraUsageBalance;
  now: number;
}) {
  const resetCaption = formatResetCountdown(extra.resetsAt, now);

  if (extra.unit === 'credits') {
    return (
      <div className="rounded-lg bg-surface/70 border border-border px-3 py-2 space-y-1">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <Coins className="w-3.5 h-3.5 text-ai-action shrink-0" />
            Extra Credits
          </span>
          <span className="font-mono text-[11.5px] font-semibold text-foreground orca-tabular">
            {extra.unlimited
              ? 'Unlimited'
              : `${extra.balance.toLocaleString()} credits available`}
          </span>
        </div>
        {!extra.enabled && extra.disabledReason && (
          <p className="text-[11px] text-muted-foreground">{extra.disabledReason}</p>
        )}
        {resetCaption && (
          <p className="text-[10.5px] text-muted-foreground">{resetCaption}</p>
        )}
      </div>
    );
  }

  const pct =
    extra.spentPercent !== null
      ? clampPercent(extra.spentPercent)
      : extra.spent !== null && extra.spendLimit && extra.spendLimit > 0
        ? clampPercent((extra.spent / extra.spendLimit) * 100)
        : null;
  const tone = meterTone(pct ?? 0);

  return (
    <div className="rounded-lg bg-surface/70 border border-border px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <CreditCard className="w-3.5 h-3.5 text-ai-action shrink-0" />
          Extra Usage
        </span>
        <span className="font-mono text-[11.5px] font-semibold text-foreground orca-tabular">
          {extra.spent !== null && extra.spendLimit !== null
            ? `${formatCurrencyAmount(extra.spent, extra.currencyCode)} / ${formatCurrencyAmount(extra.spendLimit, extra.currencyCode)}`
            : extra.balance !== null
              ? `${formatCurrencyAmount(extra.balance, extra.currencyCode)} bal.`
              : extra.enabled
                ? 'Enabled'
                : 'Disabled'}
        </span>
      </div>

      {pct !== null && (
        <div className="h-1.5 rounded-full bg-muted overflow-hidden">
          <div
            className={cn('h-full rounded-full transition-all duration-300', tone.barClass)}
            style={{ width: `${Math.max(pct, pct > 0 ? 3 : 0)}%` }}
          />
        </div>
      )}

      <div className="flex items-center justify-between gap-2 text-[10.5px] text-muted-foreground orca-tabular">
        <span>
          {extra.balance !== null
            ? `Balance: ${formatCurrencyAmount(extra.balance, extra.currencyCode)}`
            : !extra.enabled && extra.disabledReason
              ? extra.disabledReason
              : extra.enabled
                ? 'Pay-as-you-go active'
                : 'Overage disabled'}
        </span>
        {resetCaption && <span>{resetCaption}</span>}
      </div>
    </div>
  );
}

function PrepaidBalanceBlock({ prepaid }: { prepaid: PrepaidAccountBalance }) {
  if (!prepaid.entries.length) return null;
  return (
    <div className="rounded-lg bg-surface/70 border border-border px-3 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <Wallet className="w-3.5 h-3.5 text-success shrink-0" />
          Prepaid Balance
        </span>
        <Badge variant={prepaid.available ? 'success' : 'warning'}>
          {prepaid.available ? 'Available' : 'Empty'}
        </Badge>
      </div>
      <div className="space-y-1.5">
        {prepaid.entries.map((entry, idx) => (
          <div
            key={`${entry.currencyCode}-${idx}`}
            className="flex flex-wrap items-baseline justify-between gap-2 text-xs"
          >
            <span className="text-sm font-semibold text-foreground orca-tabular">
              {formatCurrencyAmount(entry.total, entry.currencyCode)}
            </span>
            <span className="text-[11px] text-muted-foreground orca-tabular">
              Topped-up {formatCurrencyAmount(entry.toppedUp, entry.currencyCode)} · Granted{' '}
              {formatCurrencyAmount(entry.granted, entry.currencyCode)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export interface AccountQuotaCardProps {
  row: UsageAccountRow;
  displayMode: UsagePercentageDisplay;
  now: number;
  switching?: boolean;
  onSwitchAccount?: (provider: 'claude' | 'codex', accountId: string) => void;
}

export function AccountQuotaCard({
  row,
  displayMode,
  now,
  switching,
  onSwitchAccount,
}: AccountQuotaCardProps) {
  const limits = row.limits;
  const sections = limits ? getProviderWindowSections(limits) : [];
  const planLabel = formatPlanLabel(limits?.planType, row.provider);
  const dot = statusDotKind(row);

  const resetCredits = limits?.rateLimitResetCredits;
  const hasResetCredits = Boolean(resetCredits && resetCredits.availableCount > 0);
  const hasExtra = Boolean(limits?.extraUsage);
  const hasPrepaid = Boolean(limits?.prepaidBalance && limits.prepaidBalance.entries.length > 0);

  const isRateLimited = limits?.usageMetadata?.failureKind === 'rate-limited';
  const retryInMs =
    limits?.usageMetadata?.retryAtMs && limits.usageMetadata.retryAtMs > now
      ? limits.usageMetadata.retryAtMs - now
      : null;

  return (
    <div className="orca-card rounded-xl p-4 flex flex-col gap-3.5 transition-colors">
      {/* Header */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-2 min-w-0">
            <StatusDot kind={dot} pulse={row.isFetching} size="sm" />
            <h3 className="text-[13.5px] font-semibold tracking-tight text-foreground truncate">
              {row.providerName}
            </h3>
            {planLabel && (
              <Badge variant="ai" className="shrink-0">
                {planLabel}
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground truncate pl-4">
            {row.label ?? 'System default'}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {row.active ? (
            <Badge variant="success">Active</Badge>
          ) : row.canSwitch &&
            row.accountId &&
            (row.provider === 'claude' || row.provider === 'codex') &&
            onSwitchAccount ? (
            <Button
              size="xs"
              variant="secondary"
              loading={switching}
              icon={<ArrowRightLeft className="w-3 h-3" />}
              onClick={() => onSwitchAccount(row.provider as 'claude' | 'codex', row.accountId!)}
            >
              Switch
            </Button>
          ) : (
            <Badge variant="neutral">Saved</Badge>
          )}
        </div>
      </div>

      {/* Quota Windows */}
      {sections.length > 0 ? (
        <div className="space-y-3">
          {sections.map((section) => {
            const usedPct = clampPercent(section.window.usedPercent);
            const shownPct = displayMode === 'used' ? usedPct : Math.max(0, 100 - usedPct);
            const barWidth = displayMode === 'used' ? usedPct : shownPct;
            const tone = meterTone(usedPct);
            const resetText = formatResetCountdown(
              section.window.resetsAt,
              now,
              section.window.resetDescription,
            );

            return (
              <div key={section.key} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground font-medium truncate">
                    {section.label}
                  </span>
                  <span className={cn('font-mono text-xs font-semibold orca-tabular shrink-0', tone.textClass)}>
                    {shownPct}%{' '}
                    <span className="font-sans font-normal text-[10.5px] text-muted-foreground">
                      {displayMode === 'used' ? 'used' : 'left'}
                    </span>
                  </span>
                </div>

                <div className="h-2 rounded-full bg-muted overflow-hidden">
                  <div
                    className={cn(
                      'h-full rounded-full transition-[width] duration-300',
                      tone.barClass,
                    )}
                    style={{ width: `${Math.min(100, Math.max(barWidth, barWidth > 0 ? 2 : 0))}%` }}
                  />
                </div>

                {resetText && (
                  <div className="flex items-center gap-1 text-[11px] text-muted-foreground orca-tabular">
                    <Clock className="w-3 h-3 shrink-0 opacity-75" />
                    <span>{resetText}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : !hasPrepaid && !hasExtra ? (
        row.isFetching ? (
          <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span>Reading live quota…</span>
          </div>
        ) : !limits?.error ? (
          <p className="text-xs text-muted-foreground py-1 leading-relaxed">
            No quota snapshot yet. Updates automatically on refresh or when this account runs.
          </p>
        ) : null
      ) : null}

      {/* Rate-Limit Reset Credits (Codex) */}
      {hasResetCredits && resetCredits && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-ai-action/10 border border-ai-action/25 px-3 py-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-ai-action">
            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
            {resetCredits.availableCount} rate-limit{' '}
            {resetCredits.availableCount === 1 ? 'reset' : 'resets'} available
          </span>
          {resetCredits.nextExpiresAt && resetCredits.nextExpiresAt > now && (
            <span className="text-[10.5px] text-muted-foreground orca-tabular">
              Exp. in {formatDurationCompact(resetCredits.nextExpiresAt - now)}
            </span>
          )}
        </div>
      )}

      {/* Extra Usage (Credits or Currency) */}
      {hasExtra && limits?.extraUsage && (
        <ExtraUsageBlock extra={limits.extraUsage} now={now} />
      )}

      {/* Prepaid Balance (DeepSeek, etc.) */}
      {hasPrepaid && limits?.prepaidBalance && (
        <PrepaidBalanceBlock prepaid={limits.prepaidBalance} />
      )}

      {/* Error / Rate-limited Banner */}
      {limits?.error && (
        <div
          className={cn(
            'rounded-lg border px-3 py-2 text-xs space-y-1',
            isRateLimited
              ? 'bg-warning/10 border-warning/25 text-warning'
              : 'bg-destructive/10 border-destructive/25 text-destructive',
          )}
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <p className="leading-snug break-words flex-1">{limits.error}</p>
          </div>
          {isRateLimited && (
            <p className="text-[11px] text-muted-foreground pl-5">
              Provider is throttling quota checks — this is not your usage limit.
              {retryInMs ? ` Retrying in ${formatDurationCompact(retryInMs)}.` : ''}
            </p>
          )}
        </div>
      )}

      {/* Footer Metadata */}
      {limits && limits.updatedAt > 0 && (
        <div className="mt-auto pt-1 flex items-center justify-between text-[10.5px] text-muted-foreground/80 border-t border-border/60 orca-tabular">
          <span className="inline-flex items-center gap-1">
            <Sparkles className="w-2.5 h-2.5 opacity-70" />
            {limits.usageMetadata?.source ? `via ${limits.usageMetadata.source}` : 'Live reading'}
          </span>
          <span>
            Updated{' '}
            {new Date(limits.updatedAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>
        </div>
      )}
    </div>
  );
}
