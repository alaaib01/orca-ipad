import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Cpu,
  RefreshCw,
} from 'lucide-react';
import { useUiStore } from '@/state';
import { settingsApi } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, EmptyState, ErrorBanner, LoadingState, cn } from '@/components/ui';
import {
  SectionHeader,
  SettingCard,
  SettingRow,
  ToggleSwitch,
  type HostSettingsController,
} from './types';

interface AccountEntry {
  id: string;
  label: string;
  subtitle?: string;
  active: boolean;
  plan?: string;
}

interface ParsedAccounts {
  claude: AccountEntry[];
  codex: AccountEntry[];
  antigravity: AccountEntry[];
  otherProviders: Array<{ name: string; status: string }>;
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function parseAccountsSnapshot(raw: unknown): ParsedAccounts {
  const root = asObj(raw) ?? {};
  const activeClaudeId =
    typeof root.activeClaudeId === 'string'
      ? root.activeClaudeId
      : typeof root.activeClaudeAccountId === 'string'
        ? root.activeClaudeAccountId
        : null;
  const activeCodexId =
    typeof root.activeCodexId === 'string'
      ? root.activeCodexId
      : typeof root.activeCodexAccountId === 'string'
        ? root.activeCodexAccountId
        : null;

  const parseMulti = (arr: unknown, activeId: string | null): AccountEntry[] => {
    if (!Array.isArray(arr)) return [];
    return arr
      .map((item, idx) => {
        const o = asObj(item);
        if (!o) return null;
        const id = String(o.id ?? o.accountId ?? idx);
        const label = String(
          o.displayName || o.label || o.name || o.email || o.accountName || `Account ${idx + 1}`
        );
        const email = typeof o.email === 'string' && o.email !== label ? o.email : undefined;
        const plan =
          typeof o.plan === 'string'
            ? o.plan
            : typeof o.subscriptionType === 'string'
              ? o.subscriptionType
              : undefined;
        const active =
          o.active === true ||
          o.isActive === true ||
          (activeId !== null && id === activeId);
        return { id, label, subtitle: email, active, plan } as AccountEntry;
      })
      .filter((x): x is AccountEntry => x !== null);
  };

  const claude = parseMulti(root.claude ?? root.claudeAccounts, activeClaudeId);
  const codex = parseMulti(root.codex ?? root.codexAccounts, activeCodexId);

  const rl = asObj(root.rateLimits) ?? {};
  const agyRaw = Array.isArray(rl.antigravityAccounts)
    ? rl.antigravityAccounts
    : Array.isArray(root.antigravityAccounts)
      ? root.antigravityAccounts
      : [];
  const antigravity = parseMulti(agyRaw, null);

  const otherProviders: Array<{ name: string; status: string }> = [];
  const SINGLE_PROVIDERS: Array<[string, string]> = [
    ['copilot', 'GitHub Copilot'],
    ['gemini', 'Gemini'],
    ['cursor', 'Cursor'],
    ['deepseek', 'DeepSeek'],
    ['kimi', 'Kimi'],
    ['minimax', 'MiniMax'],
    ['grok', 'Grok'],
    ['opencodeGo', 'OpenCode Go'],
    ['zcodePlan', 'Z.AI / ZCode'],
  ];
  const INACTIVE_RE =
    /^(unavailable|unconfigured|not[_ -]?configured|not[_ -]?signed[_ -]?in|not[_ -]?installed|disconnected|inactive|disabled|none|idle|error|failed|missing)$/i;
  for (const [key, name] of SINGLE_PROVIDERS) {
    const val = asObj(rl[key]);
    if (!val) continue;
    if (
      val.available === false ||
      val.connected === false ||
      val.signedIn === false ||
      val.authenticated === false ||
      val.configured === false
    ) {
      continue;
    }
    const rawStatus = typeof val.status === 'string' ? val.status.trim() : '';
    const rawPlan = typeof val.plan === 'string' ? val.plan.trim() : '';
    if (rawStatus && INACTIVE_RE.test(rawStatus)) continue;
    if (typeof val.error === 'string' && val.error.trim()) continue;
    const isActive =
      val.available === true ||
      val.connected === true ||
      val.signedIn === true ||
      val.authenticated === true ||
      Boolean(val.fiveHour) ||
      Boolean(val.sevenDay) ||
      Boolean(val.email) ||
      (Boolean(rawPlan) && !INACTIVE_RE.test(rawPlan)) ||
      (Boolean(rawStatus) && !INACTIVE_RE.test(rawStatus));
    if (!isActive) continue;
    const status = rawPlan || rawStatus || 'Connected';
    otherProviders.push({ name, status });
  }

  return { claude, codex, antigravity, otherProviders };
}

export function ProvidersSection({ ctrl }: { ctrl: HostSettingsController }) {
  const { hostSettings, saving, hostLabel, updateHostSettings } = ctrl;
  const minimaxEndpoint =
    hostSettings.minimaxEndpoint === 'cn' || hostSettings.minimaxEndpoint === 'overseas'
      ? hostSettings.minimaxEndpoint
      : '';
  const zcodePlanSite =
    hostSettings.zcodePlanSite === 'zai' || hostSettings.zcodePlanSite === 'bigmodel'
      ? hostSettings.zcodePlanSite
      : '';
  const setActiveView = useUiStore((s) => s.setActiveView);

  const [loading, setLoading] = useState(true);
  const [switchingKey, setSwitchingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedAccounts>({
    claude: [],
    codex: [],
    antigravity: [],
    otherProviders: [],
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [snapshot, agyList] = await Promise.all([
        settingsApi.listAccounts(true),
        settingsApi.listAntigravityAccounts().catch(() => null),
      ]);
      const next = parseAccountsSnapshot(snapshot);
      if (next.antigravity.length === 0 && agyList && typeof agyList === 'object') {
        const agyObj = asObj(agyList);
        const list = Array.isArray(agyList)
          ? agyList
          : Array.isArray(agyObj?.accounts)
            ? agyObj.accounts
            : [];
        if (list.length > 0) {
          next.antigravity = list
            .map((item, idx) => {
              const o = asObj(item);
              if (!o) return null;
              return {
                id: String(o.id ?? o.accountId ?? idx),
                label: String(o.displayName || o.email || o.name || `Antigravity ${idx + 1}`),
                subtitle: typeof o.email === 'string' ? o.email : undefined,
                active: Boolean(o.active || o.isActive || o.selected),
              } as AccountEntry;
            })
            .filter((x): x is AccountEntry => x !== null);
        }
      }
      setParsed(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load host accounts');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSelect = async (provider: 'claude' | 'codex' | 'antigravity', accountId: string) => {
    const key = `${provider}:${accountId}`;
    setSwitchingKey(key);
    setError(null);
    try {
      if (provider === 'claude') {
        await settingsApi.selectClaude(accountId);
      } else if (provider === 'codex') {
        await settingsApi.selectCodex(accountId);
      } else {
        await settingsApi.selectAntigravityAccount(accountId);
      }
      nativeBridge.haptic('success');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to switch ${provider} account`);
    } finally {
      setSwitchingKey(null);
    }
  };

  const totalAccounts =
    parsed.claude.length +
    parsed.codex.length +
    parsed.antigravity.length +
    parsed.otherProviders.length;

  return (
    <div className="space-y-5">
      <SectionHeader
        title="AI Providers & Accounts"
        description="Switch active Claude, Codex, and Antigravity accounts on your remote host and review connected provider subscriptions."
        scope="host"
        hostLabel={hostLabel}
        actions={
          <>
            <Button
              size="xs"
              variant="secondary"
              icon={<ArrowUpRight className="w-3.5 h-3.5" />}
              onClick={() => setActiveView('fork:usage')}
            >
              Open AI Usage
            </Button>
            <Button
              size="xs"
              variant="secondary"
              loading={loading}
              icon={<RefreshCw className="w-3 h-3" />}
              onClick={() => void load()}
            >
              Refresh
            </Button>
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {loading && totalAccounts === 0 ? (
        <LoadingState compact label="Loading remote provider accounts…" />
      ) : totalAccounts === 0 ? (
        <EmptyState
          compact
          icon={<Cpu className="w-4 h-4" />}
          title="No provider accounts detected"
          description="Sign in to Claude, Codex, Gemini, or other AI CLIs on your remote Nexora host and tap Refresh."
        />
      ) : (
        <>
          {parsed.claude.length > 0 && (
            <SettingCard
              title={`Claude Accounts (${parsed.claude.length})`}
              description="Tap any account to make it active for new Claude sessions on the remote host."
            >
              {parsed.claude.map((acc) => (
                <div
                  key={acc.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-foreground truncate">{acc.label}</span>
                      {acc.plan && <Badge variant="outline">{acc.plan}</Badge>}
                    </div>
                    {acc.subtitle && (
                      <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                        {acc.subtitle}
                      </div>
                    )}
                  </div>
                  {acc.active ? (
                    <Badge variant="success">
                      <Check className="w-3 h-3" />
                      Active
                    </Badge>
                  ) : (
                    <Button
                      size="xs"
                      variant="secondary"
                      loading={switchingKey === `claude:${acc.id}`}
                      onClick={() => void handleSelect('claude', acc.id)}
                    >
                      Use Account
                    </Button>
                  )}
                </div>
              ))}
            </SettingCard>
          )}

          {parsed.codex.length > 0 && (
            <SettingCard
              title={`Codex Accounts (${parsed.codex.length})`}
              description="Tap any account to switch the active Codex profile on the remote host."
            >
              {parsed.codex.map((acc) => (
                <div
                  key={acc.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-foreground truncate">{acc.label}</span>
                      {acc.plan && <Badge variant="outline">{acc.plan}</Badge>}
                    </div>
                    {acc.subtitle && (
                      <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                        {acc.subtitle}
                      </div>
                    )}
                  </div>
                  {acc.active ? (
                    <Badge variant="success">
                      <Check className="w-3 h-3" />
                      Active
                    </Badge>
                  ) : (
                    <Button
                      size="xs"
                      variant="secondary"
                      loading={switchingKey === `codex:${acc.id}`}
                      onClick={() => void handleSelect('codex', acc.id)}
                    >
                      Use Account
                    </Button>
                  )}
                </div>
              ))}
            </SettingCard>
          )}

          {parsed.antigravity.length > 0 && (
            <SettingCard
              title={`Antigravity Accounts (${parsed.antigravity.length})`}
              description="Switch the active Antigravity login on your remote host."
            >
              {parsed.antigravity.map((acc) => (
                <div
                  key={acc.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-foreground truncate">{acc.label}</div>
                    {acc.subtitle && acc.subtitle !== acc.label && (
                      <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                        {acc.subtitle}
                      </div>
                    )}
                  </div>
                  {acc.active ? (
                    <Badge variant="success">
                      <Check className="w-3 h-3" />
                      Active
                    </Badge>
                  ) : (
                    <Button
                      size="xs"
                      variant="secondary"
                      loading={switchingKey === `antigravity:${acc.id}`}
                      onClick={() => void handleSelect('antigravity', acc.id)}
                    >
                      Use Account
                    </Button>
                  )}
                </div>
              ))}
            </SettingCard>
          )}

          {parsed.otherProviders.length > 0 && (
            <SettingCard title="Other Connected Providers">
              <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                {parsed.otherProviders.map((p) => (
                  <div
                    key={p.name}
                    className={cn(
                      'flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] bg-surface border border-border text-xs'
                    )}
                  >
                    <span className="font-medium text-foreground">{p.name}</span>
                    <Badge variant="neutral">{p.status}</Badge>
                  </div>
                ))}
              </div>
            </SettingCard>
          )}
        </>
      )}

      {/* Host Provider Options */}
      <SettingCard title="Host Account Preferences">
        <SettingRow
          title="Share Codex History Across Accounts"
          description="Keep Codex session transcripts accessible when switching between Codex accounts."
          control={
            <ToggleSwitch
              checked={hostSettings.codexShareHistoryAcrossAccounts !== false}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings(
                  { codexShareHistoryAcrossAccounts: next },
                  'Codex history sharing'
                )
              }
              label="Share Codex history across accounts"
            />
          }
        />
      </SettingCard>

      <SettingCard
        title="Usage Tracking Regions"
        description="Which provider site the host queries for quota and plan usage."
      >
        <SettingRow
          title="MiniMax endpoint"
          description="Pick the host that matches your account. Both overseas (platform.minimax.io) and China (platform.minimaxi.com) accept either a session cookie or an API key."
          control={
            <select
              aria-label="MiniMax endpoint"
              value={minimaxEndpoint}
              disabled={saving}
              onChange={(e) =>
                void updateHostSettings({ minimaxEndpoint: e.target.value }, 'MiniMax endpoint')
              }
              className="h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            >
              {minimaxEndpoint === '' && <option value="">Not set</option>}
              <option value="overseas">Overseas (platform.minimax.io)</option>
              <option value="cn">China (platform.minimaxi.com)</option>
            </select>
          }
        />
        <SettingRow
          title="Plan site"
          description="Pick the console your Coding Plan belongs to: Z.AI for the international site, Zhipu BigModel for the mainland site."
          control={
            <select
              aria-label="GLM Coding Plan site"
              value={zcodePlanSite}
              disabled={saving}
              onChange={(e) =>
                void updateHostSettings({ zcodePlanSite: e.target.value }, 'GLM plan site')
              }
              className="h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            >
              {zcodePlanSite === '' && <option value="">Not set</option>}
              <option value="zai">Z.AI (z.ai)</option>
              <option value="bigmodel">Zhipu · BigModel (open.bigmodel.cn)</option>
            </select>
          }
        />
      </SettingCard>
    </div>
  );
}
