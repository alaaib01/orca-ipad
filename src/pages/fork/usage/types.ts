export type UsagePercentageDisplay = 'used' | 'remaining';

export type UsageScope = 'all' | 'orca';
export type UsageRange = '7d' | '30d' | '90d' | 'all';
export type AnalyticsProviderPrefix = 'claudeUsage' | 'codexUsage' | 'openCodeUsage' | 'museUsage';

export type ProviderId =
  | 'claude'
  | 'codex'
  | 'gemini'
  | 'opencode-go'
  | 'kimi'
  | 'minimax'
  | 'grok'
  | 'antigravity'
  | 'cursor'
  | 'copilot'
  | 'zcode'
  | 'muse'
  | 'deepseek'
  | string;

export interface RateLimitWindow {
  usedPercent: number;
  windowMinutes: number;
  resetsAt: number | null;
  resetDescription: string | null;
}

export interface RateLimitBucket extends RateLimitWindow {
  id?: string;
  name: string;
  group?: string;
  windowName?: string;
}

export type ExtraUsageBalance =
  | {
      unit: 'currency';
      enabled: boolean;
      disabledReason: string | null;
      resetsAt: number | null;
      balance: number | null;
      currencyCode: string;
      spent: number | null;
      spendLimit: number | null;
      spentPercent: number | null;
    }
  | {
      unit: 'credits';
      enabled: boolean;
      disabledReason: string | null;
      resetsAt: number | null;
      balance: number;
      unlimited: boolean;
    };

export interface PrepaidBalanceEntry {
  currencyCode: string;
  total: number;
  granted: number;
  toppedUp: number;
}

export interface PrepaidAccountBalance {
  available: boolean;
  entries: PrepaidBalanceEntry[];
}

export interface RateLimitResetCredits {
  availableCount: number;
  totalEarnedCount?: number;
  nextExpiresAt?: number | null;
}

export interface UsageRateLimitMetadata {
  source?: string;
  failureKind?: string;
  retryAtMs?: number;
  account?: { id: string | null; email: string | null };
}

export type ProviderRateLimitStatus = 'idle' | 'fetching' | 'ok' | 'error' | 'unavailable';

export interface ProviderRateLimits {
  provider: ProviderId;
  session: RateLimitWindow | null;
  weekly: RateLimitWindow | null;
  fableWeekly?: RateLimitWindow | null;
  monthly?: RateLimitWindow | null;
  extraUsage?: ExtraUsageBalance | null;
  prepaidBalance?: PrepaidAccountBalance | null;
  buckets?: RateLimitBucket[];
  rateLimitResetCredits?: RateLimitResetCredits | null;
  planType?: string | null;
  updatedAt: number;
  error: string | null;
  status: ProviderRateLimitStatus;
  usageMetadata?: UsageRateLimitMetadata;
}

export interface ManagedAccountEntry {
  id: string;
  email: string | null;
  displayName?: string | null;
  label?: string | null;
}

export interface ManagedAccountsState {
  accounts: ManagedAccountEntry[];
  activeAccountId: string | null;
}

export interface InactiveAccountUsage {
  accountId: string;
  rateLimits: ProviderRateLimits | null;
  updatedAt: number;
  isFetching: boolean;
}

export interface AntigravityAccountUsage {
  accountId: string;
  email: string | null;
  active: boolean;
  selected?: boolean;
  rateLimits: ProviderRateLimits | null;
}

export interface RateLimitState {
  claude: ProviderRateLimits | null;
  codex: ProviderRateLimits | null;
  gemini: ProviderRateLimits | null;
  opencodeGo: ProviderRateLimits | null;
  kimi: ProviderRateLimits | null;
  minimax: ProviderRateLimits | null;
  grok: ProviderRateLimits | null;
  antigravity: ProviderRateLimits | null;
  cursor: ProviderRateLimits | null;
  copilot: ProviderRateLimits | null;
  zcode: ProviderRateLimits | null;
  muse: ProviderRateLimits | null;
  deepseek: ProviderRateLimits | null;
  inactiveClaudeAccounts: InactiveAccountUsage[];
  inactiveCodexAccounts: InactiveAccountUsage[];
  antigravityAccounts: AntigravityAccountUsage[];
}

export interface AccountsSnapshot {
  claude: ManagedAccountsState;
  codex: ManagedAccountsState;
  rateLimits: RateLimitState | null;
  rosterRevision?: number;
}

export interface UsageAccountRow {
  key: string;
  provider: ProviderId;
  providerName: string;
  accountId: string | null;
  label: string | null;
  active: boolean;
  canSwitch: boolean;
  limits: ProviderRateLimits | null;
  isFetching: boolean;
}

export interface IdleProviderSummary {
  provider: ProviderId;
  providerName: string;
  status: ProviderRateLimitStatus;
}

export interface DisplayWindowSection {
  key: string;
  label: string;
  window: RateLimitWindow;
  isScoped?: boolean;
}

export interface AnalyticsScanState {
  enabled: boolean;
  isScanning: boolean;
  lastScanCompletedAt: number | null;
  lastScanError: string | null;
  hasAnyData: boolean;
}

export interface AnalyticsDailyPoint {
  day: string;
  inputTokens: number;
  outputTokens: number;
  cacheTokens: number;
  reasoningTokens: number;
  totalTokens: number;
}

export interface AnalyticsBreakdownRow {
  key: string;
  label: string;
  sessions: number;
  events: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
}

export interface ProviderAnalyticsSnapshot {
  prefix: AnalyticsProviderPrefix;
  label: string;
  scanState: AnalyticsScanState;
  sessions: number;
  events: number;
  inputTokens: number;
  outputTokens: number;
  cacheTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
  activeDays: number;
  topModel: string | null;
  topProject: string | null;
  daily: AnalyticsDailyPoint[];
  modelBreakdown: AnalyticsBreakdownRow[];
  projectBreakdown: AnalyticsBreakdownRow[];
}

export const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
  cursor: 'Cursor',
  copilot: 'GitHub Copilot',
  gemini: 'Gemini',
  'opencode-go': 'OpenCode Go',
  kimi: 'Kimi',
  minimax: 'MiniMax',
  grok: 'Grok',
  zcode: 'ZCode',
  muse: 'Muse',
  deepseek: 'DeepSeek',
};

const SINGLE_LOGIN_SPECS: Array<{ key: keyof RateLimitState; provider: ProviderId }> = [
  { key: 'antigravity', provider: 'antigravity' },
  { key: 'cursor', provider: 'cursor' },
  { key: 'copilot', provider: 'copilot' },
  { key: 'gemini', provider: 'gemini' },
  { key: 'opencodeGo', provider: 'opencode-go' },
  { key: 'kimi', provider: 'kimi' },
  { key: 'minimax', provider: 'minimax' },
  { key: 'grok', provider: 'grok' },
  { key: 'zcode', provider: 'zcode' },
  { key: 'muse', provider: 'muse' },
  { key: 'deepseek', provider: 'deepseek' },
];

const RENAMED_CLAUDE_PLANS: Record<string, string> = {
  max_5x: 'Max',
  max_20x: 'Ultra',
};

const WEEKLY_WINDOW_MINUTES = 10_080;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asStr(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
}

function asNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function getProviderDisplayName(provider: string): string {
  return PROVIDER_DISPLAY_NAMES[provider] ?? provider.replace(/^./, (c) => c.toUpperCase());
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function formatPlanLabel(
  planType: string | null | undefined,
  provider: ProviderId | undefined,
): string | null {
  const lower = planType?.trim().toLowerCase();
  if (!lower || lower === 'unknown') return null;
  if (provider === 'claude' && RENAMED_CLAUDE_PLANS[lower]) {
    return RENAMED_CLAUDE_PLANS[lower];
  }
  return lower
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => (word === 'chatgpt' ? 'ChatGPT' : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ');
}

export function formatDurationCompact(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return 'now';
  const totalMinutes = Math.max(1, Math.ceil(ms / 60_000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return `${mins}m`;
}

export function formatResetCountdown(
  resetsAt: number | null | undefined,
  now: number,
  fallbackDescription?: string | null,
): string | null {
  if (typeof resetsAt === 'number' && Number.isFinite(resetsAt)) {
    const diff = resetsAt - now;
    if (diff <= 0) return 'Resets soon';
    return `Resets in ${formatDurationCompact(diff)}`;
  }
  if (fallbackDescription && fallbackDescription.trim()) {
    return `Resets ${fallbackDescription.trim()}`;
  }
  return null;
}

export function formatTokensShort(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toLocaleString();
}

export function formatCostUsd(cost: number | null | undefined): string {
  if (typeof cost !== 'number' || !Number.isFinite(cost)) return '—';
  if (cost === 0) return '$0.00';
  if (cost < 0.01) return '<$0.01';
  if (cost >= 100) return `$${cost.toFixed(0)}`;
  return `$${cost.toFixed(2)}`;
}

export function formatCurrencyAmount(amount: number, currencyCode: string): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currencyCode || 'USD',
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currencyCode} ${amount.toFixed(2)}`;
  }
}

function normalizeWindow(raw: unknown): RateLimitWindow | null {
  if (!isRecord(raw)) return null;
  const usedPercent = asNum(raw.usedPercent);
  if (usedPercent === null) return null;
  const windowMinutes = asNum(raw.windowMinutes) ?? 0;
  const resetsAt = asNum(raw.resetsAt);
  const resetDescription = asStr(raw.resetDescription);
  return { usedPercent, windowMinutes, resetsAt, resetDescription };
}

function normalizeBucket(raw: unknown): RateLimitBucket | null {
  if (!isRecord(raw)) return null;
  const base = normalizeWindow(raw);
  if (!base) return null;
  const name = asStr(raw.name) ?? asStr(raw.windowName) ?? 'Quota';
  return {
    ...base,
    id: asStr(raw.id) ?? undefined,
    name,
    group: asStr(raw.group) ?? undefined,
    windowName: asStr(raw.windowName) ?? undefined,
  };
}

function normalizeExtraUsage(raw: unknown): ExtraUsageBalance | null {
  if (!isRecord(raw)) return null;
  const enabled = Boolean(raw.enabled);
  const disabledReason = asStr(raw.disabledReason);
  const resetsAt = asNum(raw.resetsAt);
  if (raw.unit === 'credits') {
    return {
      unit: 'credits',
      enabled,
      disabledReason,
      resetsAt,
      balance: asNum(raw.balance) ?? 0,
      unlimited: Boolean(raw.unlimited),
    };
  }
  if (raw.unit === 'currency') {
    return {
      unit: 'currency',
      enabled,
      disabledReason,
      resetsAt,
      balance: asNum(raw.balance),
      currencyCode: asStr(raw.currencyCode) ?? 'USD',
      spent: asNum(raw.spent),
      spendLimit: asNum(raw.spendLimit),
      spentPercent: asNum(raw.spentPercent),
    };
  }
  return null;
}

function normalizePrepaidBalance(raw: unknown): PrepaidAccountBalance | null {
  if (!isRecord(raw)) return null;
  const rawEntries = Array.isArray(raw.entries) ? raw.entries : [];
  const entries: PrepaidBalanceEntry[] = [];
  for (const item of rawEntries) {
    if (!isRecord(item)) continue;
    entries.push({
      currencyCode: asStr(item.currencyCode) ?? 'USD',
      total: asNum(item.total) ?? 0,
      granted: asNum(item.granted) ?? 0,
      toppedUp: asNum(item.toppedUp) ?? 0,
    });
  }
  return { available: Boolean(raw.available), entries };
}

export function normalizeProviderLimits(raw: unknown, fallbackProvider?: ProviderId): ProviderRateLimits | null {
  if (!isRecord(raw)) return null;
  const provider = asStr(raw.provider) ?? fallbackProvider;
  if (!provider) return null;

  const statusRaw = asStr(raw.status);
  const status: ProviderRateLimitStatus =
    statusRaw === 'idle' ||
    statusRaw === 'fetching' ||
    statusRaw === 'ok' ||
    statusRaw === 'error' ||
    statusRaw === 'unavailable'
      ? statusRaw
      : 'idle';

  const buckets = Array.isArray(raw.buckets)
    ? raw.buckets.map(normalizeBucket).filter((b): b is RateLimitBucket => b !== null)
    : undefined;

  const resetCreditsRaw = isRecord(raw.rateLimitResetCredits) ? raw.rateLimitResetCredits : null;
  const rateLimitResetCredits: RateLimitResetCredits | null = resetCreditsRaw
    ? {
        availableCount: asNum(resetCreditsRaw.availableCount) ?? 0,
        totalEarnedCount: asNum(resetCreditsRaw.totalEarnedCount) ?? undefined,
        nextExpiresAt: asNum(resetCreditsRaw.nextExpiresAt),
      }
    : null;

  const metaRaw = isRecord(raw.usageMetadata) ? raw.usageMetadata : null;
  const metaAccountRaw = metaRaw && isRecord(metaRaw.account) ? metaRaw.account : null;
  const usageMetadata: UsageRateLimitMetadata | undefined = metaRaw
    ? {
        source: asStr(metaRaw.source) ?? undefined,
        failureKind: asStr(metaRaw.failureKind) ?? undefined,
        retryAtMs: asNum(metaRaw.retryAtMs) ?? undefined,
        account: metaAccountRaw
          ? {
              id: asStr(metaAccountRaw.id),
              email: asStr(metaAccountRaw.email),
            }
          : undefined,
      }
    : undefined;

  return {
    provider,
    session: normalizeWindow(raw.session),
    weekly: normalizeWindow(raw.weekly),
    fableWeekly: normalizeWindow(raw.fableWeekly),
    monthly: normalizeWindow(raw.monthly),
    extraUsage: normalizeExtraUsage(raw.extraUsage),
    prepaidBalance: normalizePrepaidBalance(raw.prepaidBalance),
    buckets: buckets && buckets.length > 0 ? buckets : undefined,
    rateLimitResetCredits,
    planType: asStr(raw.planType),
    updatedAt: asNum(raw.updatedAt) ?? 0,
    error: asStr(raw.error),
    status,
    usageMetadata,
  };
}

function normalizeManagedAccounts(raw: unknown): ManagedAccountsState {
  if (!isRecord(raw)) return { accounts: [], activeAccountId: null };
  const list = Array.isArray(raw.accounts) ? raw.accounts : [];
  const accounts: ManagedAccountEntry[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const id = asStr(item.id);
    if (!id) continue;
    accounts.push({
      id,
      email: asStr(item.email),
      displayName: asStr(item.displayName) ?? asStr(item.name),
      label: asStr(item.label),
    });
  }
  return {
    accounts,
    activeAccountId: asStr(raw.activeAccountId),
  };
}

function normalizeInactiveList(raw: unknown, provider: 'claude' | 'codex'): InactiveAccountUsage[] {
  if (!Array.isArray(raw)) return [];
  const out: InactiveAccountUsage[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const accountId = asStr(item.accountId);
    if (!accountId) continue;
    out.push({
      accountId,
      rateLimits: normalizeProviderLimits(item.rateLimits, provider),
      updatedAt: asNum(item.updatedAt) ?? 0,
      isFetching: Boolean(item.isFetching),
    });
  }
  return out;
}

function normalizeAntigravityAccounts(raw: unknown): AntigravityAccountUsage[] {
  if (!Array.isArray(raw)) return [];
  const out: AntigravityAccountUsage[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const accountId = asStr(item.accountId) ?? asStr(item.email) ?? `agy-${out.length}`;
    out.push({
      accountId,
      email: asStr(item.email),
      active: Boolean(item.active),
      selected: typeof item.selected === 'boolean' ? item.selected : undefined,
      rateLimits: normalizeProviderLimits(item.rateLimits, 'antigravity'),
    });
  }
  return out;
}

export function normalizeAccountsSnapshot(raw: unknown): AccountsSnapshot | null {
  if (!isRecord(raw)) return null;
  // Some streams wrap snapshot inside `{ type: 'snapshot', snapshot: ... }`
  const source = isRecord(raw.snapshot) ? raw.snapshot : raw;
  const rl = isRecord(source.rateLimits) ? source.rateLimits : null;

  const rateLimits: RateLimitState | null = rl
    ? {
        claude: normalizeProviderLimits(rl.claude, 'claude'),
        codex: normalizeProviderLimits(rl.codex, 'codex'),
        gemini: normalizeProviderLimits(rl.gemini, 'gemini'),
        opencodeGo: normalizeProviderLimits(rl.opencodeGo, 'opencode-go'),
        kimi: normalizeProviderLimits(rl.kimi, 'kimi'),
        minimax: normalizeProviderLimits(rl.minimax, 'minimax'),
        grok: normalizeProviderLimits(rl.grok, 'grok'),
        antigravity: normalizeProviderLimits(rl.antigravity, 'antigravity'),
        cursor: normalizeProviderLimits(rl.cursor, 'cursor'),
        copilot: normalizeProviderLimits(rl.copilot, 'copilot'),
        zcode: normalizeProviderLimits(rl.zcode, 'zcode'),
        muse: normalizeProviderLimits(rl.muse, 'muse'),
        deepseek: normalizeProviderLimits(rl.deepseek, 'deepseek'),
        inactiveClaudeAccounts: normalizeInactiveList(rl.inactiveClaudeAccounts, 'claude'),
        inactiveCodexAccounts: normalizeInactiveList(rl.inactiveCodexAccounts, 'codex'),
        antigravityAccounts: normalizeAntigravityAccounts(rl.antigravityAccounts),
      }
    : null;

  return {
    claude: normalizeManagedAccounts(source.claude),
    codex: normalizeManagedAccounts(source.codex),
    rateLimits,
    rosterRevision: asNum(raw.rosterRevision) ?? asNum(source.rosterRevision) ?? undefined,
  };
}

export function applyAccountsStreamEvent(
  prev: AccountsSnapshot | null,
  event: unknown,
): AccountsSnapshot | null {
  if (!isRecord(event)) return prev;

  // Handle usageDelta updates
  if (event.type === 'usageDelta' && Array.isArray(event.updates)) {
    if (!prev || !prev.rateLimits) return prev;
    const nextRl: RateLimitState = {
      ...prev.rateLimits,
      inactiveClaudeAccounts: [...prev.rateLimits.inactiveClaudeAccounts],
      inactiveCodexAccounts: [...prev.rateLimits.inactiveCodexAccounts],
    };

    for (const rawUpdate of event.updates) {
      if (!isRecord(rawUpdate)) continue;
      const provider = rawUpdate.provider === 'claude' || rawUpdate.provider === 'codex' ? rawUpdate.provider : null;
      if (!provider) continue;
      const accountId = asStr(rawUpdate.accountId);
      const limits = normalizeProviderLimits(rawUpdate.rateLimits, provider);
      if (!limits) continue;
      const isFetching = Boolean(rawUpdate.isFetching);

      if (accountId === null) {
        nextRl[provider] = limits;
      } else {
        const listKey = provider === 'claude' ? 'inactiveClaudeAccounts' : 'inactiveCodexAccounts';
        const idx = nextRl[listKey].findIndex((r) => r.accountId === accountId);
        const updatedRow: InactiveAccountUsage = {
          accountId,
          rateLimits: limits,
          updatedAt: limits.updatedAt,
          isFetching,
        };
        if (idx >= 0) {
          nextRl[listKey][idx] = updatedRow;
        } else {
          nextRl[listKey].push(updatedRow);
        }
      }
    }

    return {
      ...prev,
      rateLimits: nextRl,
    };
  }

  // Otherwise treat as a full snapshot (or `{ type: 'snapshot', snapshot }`)
  const parsed = normalizeAccountsSnapshot(event);
  if (!parsed) return prev;
  return {
    claude: parsed.claude,
    codex: parsed.codex,
    rateLimits: parsed.rateLimits ?? prev?.rateLimits ?? null,
    rosterRevision: parsed.rosterRevision ?? prev?.rosterRevision,
  };
}

export function hasProviderContent(limits: ProviderRateLimits | null | undefined): boolean {
  if (!limits) return false;
  return Boolean(
    limits.session ||
      limits.weekly ||
      limits.fableWeekly ||
      limits.monthly ||
      (limits.buckets && limits.buckets.length > 0) ||
      limits.extraUsage ||
      (limits.prepaidBalance && limits.prepaidBalance.entries.length > 0) ||
      (limits.rateLimitResetCredits && limits.rateLimitResetCredits.availableCount > 0),
  );
}

function formatAccountLabel(account: ManagedAccountEntry | undefined): string | null {
  if (!account) return null;
  if (account.displayName && account.email && account.displayName !== account.email) {
    return `${account.displayName} (${account.email})`;
  }
  return account.displayName ?? account.email ?? account.label ?? account.id;
}

export function getProviderWindowSections(limits: ProviderRateLimits): DisplayWindowSection[] {
  const sections: DisplayWindowSection[] = [];

  if (limits.buckets && limits.buckets.length > 0) {
    for (let i = 0; i < limits.buckets.length; i++) {
      const bucket = limits.buckets[i]!;
      const label = bucket.windowName ? `${bucket.name} · ${bucket.windowName}` : bucket.name;
      sections.push({
        key: bucket.id ?? `bucket-${i}-${bucket.name}`,
        label,
        window: bucket,
      });
    }

    if (limits.monthly) {
      sections.push({
        key: 'monthly',
        label: limits.provider === 'cursor' ? 'Plan' : 'Monthly',
        window: limits.monthly,
      });
    }

    if (limits.weekly && limits.provider !== 'copilot') {
      const duplicatesBucket = limits.buckets.some(
        (b) =>
          b.windowMinutes === WEEKLY_WINDOW_MINUTES &&
          b.usedPercent === limits.weekly!.usedPercent &&
          b.resetsAt === limits.weekly!.resetsAt,
      );
      if (!duplicatesBucket) {
        sections.push({
          key: 'weekly',
          label: '7d Weekly',
          window: limits.weekly,
        });
      }
    }

    return sections;
  }

  if (limits.session) {
    const label =
      limits.session.windowMinutes > 0 && limits.session.windowMinutes !== 300
        ? `${Math.round(limits.session.windowMinutes / 60)}h Session`
        : '5h Session';
    sections.push({ key: 'session', label, window: limits.session });
  }
  if (limits.weekly) {
    sections.push({ key: 'weekly', label: '7d Weekly', window: limits.weekly });
  }
  if (limits.fableWeekly) {
    sections.push({
      key: 'fableWeekly',
      label: 'Fable Weekly',
      window: limits.fableWeekly,
      isScoped: true,
    });
  }
  if (limits.monthly) {
    sections.push({
      key: 'monthly',
      label: limits.provider === 'zcode' ? 'MCP' : 'Monthly',
      window: limits.monthly,
      isScoped: limits.provider === 'zcode',
    });
  }

  return sections;
}

export function buildUsageAccountRows(snapshot: AccountsSnapshot | null): {
  activeRows: UsageAccountRow[];
  idleProviders: IdleProviderSummary[];
} {
  if (!snapshot) return { activeRows: [], idleProviders: [] };

  const activeRows: UsageAccountRow[] = [];
  const idleProviders: IdleProviderSummary[] = [];
  const rl = snapshot.rateLimits;

  const pushManagedProvider = (
    provider: 'claude' | 'codex',
    roster: ManagedAccountsState,
    activeLimits: ProviderRateLimits | null,
    inactiveList: InactiveAccountUsage[],
  ) => {
    const providerName = getProviderDisplayName(provider);
    const byId = new Map(inactiveList.map((u) => [u.accountId, u]));
    const activeAccount = roster.accounts.find((a) => a.id === roster.activeAccountId);

    const activeRow: UsageAccountRow = {
      key: `${provider}:active:${activeAccount?.id ?? 'default'}`,
      provider,
      providerName,
      accountId: activeAccount?.id ?? null,
      label: formatAccountLabel(activeAccount),
      active: true,
      canSwitch: false,
      limits: activeLimits,
      isFetching: activeLimits?.status === 'fetching',
    };

    const hasActiveVisibility =
      activeRow.label !== null ||
      (activeLimits !== null &&
        (hasProviderContent(activeLimits) ||
          (activeLimits.status !== 'idle' && activeLimits.status !== 'unavailable')));

    if (hasActiveVisibility) {
      activeRows.push(activeRow);
    } else if (roster.accounts.length === 0) {
      idleProviders.push({
        provider,
        providerName,
        status: activeLimits?.status ?? 'idle',
      });
    }

    for (const acc of roster.accounts) {
      if (acc.id === roster.activeAccountId) continue;
      const usage = byId.get(acc.id);
      activeRows.push({
        key: `${provider}:inactive:${acc.id}`,
        provider,
        providerName,
        accountId: acc.id,
        label: formatAccountLabel(acc),
        active: false,
        canSwitch: true,
        limits: usage?.rateLimits ?? null,
        isFetching: usage?.isFetching ?? false,
      });
    }
  };

  pushManagedProvider(
    'claude',
    snapshot.claude,
    rl?.claude ?? null,
    rl?.inactiveClaudeAccounts ?? [],
  );
  pushManagedProvider(
    'codex',
    snapshot.codex,
    rl?.codex ?? null,
    rl?.inactiveCodexAccounts ?? [],
  );

  // Single-login providers (with special handling for multi-account Antigravity)
  for (const spec of SINGLE_LOGIN_SPECS) {
    if (spec.key === 'antigravity' && rl?.antigravityAccounts && rl.antigravityAccounts.length > 0) {
      for (const agy of rl.antigravityAccounts) {
        const limits = agy.active ? (rl.antigravity ?? agy.rateLimits) : agy.rateLimits;
        activeRows.push({
          key: `antigravity:${agy.accountId}`,
          provider: 'antigravity',
          providerName: getProviderDisplayName('antigravity'),
          accountId: agy.accountId,
          label: agy.email ?? agy.accountId,
          active: agy.active || Boolean(agy.selected),
          canSwitch: false,
          limits,
          isFetching: limits?.status === 'fetching',
        });
      }
      continue;
    }

    const limits = rl ? (rl[spec.key] as ProviderRateLimits | null) : null;
    const isActive =
      limits !== null &&
      ((limits.status !== 'idle' && limits.status !== 'unavailable') || hasProviderContent(limits));

    if (isActive && limits) {
      activeRows.push({
        key: `single:${spec.provider}`,
        provider: spec.provider,
        providerName: getProviderDisplayName(spec.provider),
        accountId: limits.usageMetadata?.account?.id ?? null,
        label: limits.usageMetadata?.account?.email ?? null,
        active: true,
        canSwitch: false,
        limits,
        isFetching: limits.status === 'fetching',
      });
    } else {
      idleProviders.push({
        provider: spec.provider,
        providerName: getProviderDisplayName(spec.provider),
        status: limits?.status ?? 'idle',
      });
    }
  }

  return { activeRows, idleProviders };
}

export function normalizeAnalyticsSnapshot(
  prefix: AnalyticsProviderPrefix,
  label: string,
  raw: unknown,
): ProviderAnalyticsSnapshot | null {
  if (!isRecord(raw)) return null;
  const scanRaw = isRecord(raw.scanState) ? raw.scanState : {};
  const sumRaw = isRecord(raw.summary) ? raw.summary : {};

  const inputTokens = asNum(sumRaw.inputTokens) ?? 0;
  const outputTokens = asNum(sumRaw.outputTokens) ?? 0;
  const cacheTokens =
    (asNum(sumRaw.cacheReadTokens) ?? 0) +
    (asNum(sumRaw.cacheWriteTokens) ?? 0) +
    (asNum(sumRaw.cachedInputTokens) ?? 0);
  const reasoningTokens = asNum(sumRaw.reasoningOutputTokens) ?? 0;
  const explicitTotal = asNum(sumRaw.totalTokens);
  const totalTokens =
    explicitTotal !== null ? explicitTotal : inputTokens + outputTokens + cacheTokens;

  const dailyRaw = Array.isArray(raw.daily) ? raw.daily : [];
  const daily: AnalyticsDailyPoint[] = [];
  for (const d of dailyRaw) {
    if (!isRecord(d)) continue;
    const day = asStr(d.day);
    if (!day) continue;
    const dIn = asNum(d.inputTokens) ?? 0;
    const dOut = asNum(d.outputTokens) ?? 0;
    const dCache =
      (asNum(d.cacheReadTokens) ?? 0) +
      (asNum(d.cacheWriteTokens) ?? 0) +
      (asNum(d.cachedInputTokens) ?? 0);
    const dReason = asNum(d.reasoningOutputTokens) ?? 0;
    const dTotal = asNum(d.totalTokens) ?? dIn + dOut + dCache;
    daily.push({
      day,
      inputTokens: dIn,
      outputTokens: dOut,
      cacheTokens: dCache,
      reasoningTokens: dReason,
      totalTokens: dTotal,
    });
  }

  const normalizeBreakdown = (arr: unknown): AnalyticsBreakdownRow[] => {
    if (!Array.isArray(arr)) return [];
    const rows: AnalyticsBreakdownRow[] = [];
    for (const item of arr) {
      if (!isRecord(item)) continue;
      const key = asStr(item.key) ?? asStr(item.label);
      if (!key) continue;
      const bIn = asNum(item.inputTokens) ?? 0;
      const bOut = asNum(item.outputTokens) ?? 0;
      const bCache =
        (asNum(item.cacheReadTokens) ?? 0) +
        (asNum(item.cacheWriteTokens) ?? 0) +
        (asNum(item.cachedInputTokens) ?? 0);
      const bTotal = asNum(item.totalTokens) ?? bIn + bOut + bCache;
      rows.push({
        key,
        label: asStr(item.label) ?? key,
        sessions: asNum(item.sessions) ?? 0,
        events: asNum(item.turns) ?? asNum(item.events) ?? 0,
        totalTokens: bTotal,
        estimatedCostUsd: asNum(item.estimatedCostUsd),
      });
    }
    return rows;
  };

  const hasAnyData = Boolean(
    scanRaw.hasAnyClaudeData ??
      scanRaw.hasAnyCodexData ??
      scanRaw.hasAnyOpenCodeData ??
      scanRaw.hasAnyMuseData ??
      sumRaw.hasAnyClaudeData ??
      sumRaw.hasAnyCodexData ??
      sumRaw.hasAnyOpenCodeData ??
      sumRaw.hasAnyMuseData ??
      totalTokens > 0,
  );

  const activeDays = daily.filter((d) => d.totalTokens > 0).length;

  return {
    prefix,
    label,
    scanState: {
      enabled: scanRaw.enabled !== false,
      isScanning: Boolean(scanRaw.isScanning),
      lastScanCompletedAt: asNum(scanRaw.lastScanCompletedAt),
      lastScanError: asStr(scanRaw.lastScanError),
      hasAnyData,
    },
    sessions: asNum(sumRaw.sessions) ?? 0,
    events: asNum(sumRaw.turns) ?? asNum(sumRaw.events) ?? 0,
    inputTokens,
    outputTokens,
    cacheTokens,
    reasoningTokens,
    totalTokens,
    estimatedCostUsd: asNum(sumRaw.estimatedCostUsd),
    activeDays,
    topModel: asStr(sumRaw.topModel),
    topProject: asStr(sumRaw.topProject),
    daily,
    modelBreakdown: normalizeBreakdown(raw.modelBreakdown),
    projectBreakdown: normalizeBreakdown(raw.projectBreakdown),
  };
}
