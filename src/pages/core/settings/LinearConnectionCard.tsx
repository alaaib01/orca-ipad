import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { tasksApi } from '@/rpc';
import { Badge, Button, ErrorBanner } from '@/components/ui';
import { SettingCard, SettingRow } from './types';

interface LinearAccount {
  id: string | null;
  label: string;
}

export interface LinearStatusView {
  connected: boolean;
  accounts: LinearAccount[];
  credentialError: string | null;
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function accountLabel(o: Record<string, unknown>): string {
  const org = typeof o.organizationName === 'string' ? o.organizationName : '';
  const who = typeof o.displayName === 'string' ? o.displayName : '';
  return [org, who].filter(Boolean).join(' · ') || 'Linear account';
}

/** Host `linear.status` (LinearConnectionStatus); older hosts send only `viewer`. */
export function parseLinearStatus(raw: unknown): LinearStatusView {
  const root = asObj(raw) ?? {};
  const workspaces = Array.isArray(root.workspaces)
    ? root.workspaces.map(asObj).filter((w): w is Record<string, unknown> => w !== null)
    : [];
  const accounts: LinearAccount[] = workspaces.map((w) => ({
    id: typeof w.id === 'string' ? w.id : null,
    label: accountLabel(w),
  }));
  const viewer = asObj(root.viewer);
  if (accounts.length === 0 && viewer) accounts.push({ id: null, label: accountLabel(viewer) });
  return {
    connected: root.connected === true,
    accounts,
    credentialError: typeof root.credentialError === 'string' ? root.credentialError : null,
  };
}

/**
 * The host keeps its own Linear connection: agents running there use it for `orca linear`, and without it
 * they report Linear as unreachable. This card adds or removes that host's key from the iPad.
 */
export function LinearConnectionCard({ hostLabel }: { hostLabel?: string }) {
  const [status, setStatus] = useState<LinearStatusView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setStatus(parseLinearStatus(await tasksApi.linearStatus()));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to read the Linear connection');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const connect = async () => {
    const key = apiKey.trim();
    if (!key) return;
    setBusy(true);
    setError(null);
    try {
      const res = await tasksApi.linearConnect(key);
      if (!res?.ok) throw new Error(res?.error || 'Linear refused the API key');
      setApiKey('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect Linear');
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async (id: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await tasksApi.linearDisconnect(id ?? undefined);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to disconnect Linear');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingCard
      title="Linear"
      description={`Agents on ${hostLabel || 'the host'} reach Linear through this host's own connection, not your desktop's.`}
      actions={
        <Button
          size="xs"
          variant="ghost"
          loading={loading}
          icon={<RefreshCw className="w-3 h-3" />}
          onClick={() => void load()}
        >
          Refresh
        </Button>
      }
    >
      {error && (
        <div className="px-4 pt-3">
          <ErrorBanner message={error} />
        </div>
      )}
      {status?.credentialError && (
        <div className="px-4 pt-3">
          <ErrorBanner message={`Saved key cannot be read on the host: ${status.credentialError}. Connect it again.`} />
        </div>
      )}
      {status?.accounts.map((a) => (
        <SettingRow
          key={a.id ?? a.label}
          title={a.label}
          badge={<Badge variant={status.connected ? 'success' : 'outline'}>{status.connected ? 'connected' : 'saved'}</Badge>}
          control={
            <Button size="xs" variant="secondary" disabled={busy} onClick={() => void disconnect(a.id)}>
              Disconnect
            </Button>
          }
        />
      ))}
      <SettingRow
        title={status?.connected ? 'Add another workspace' : 'Connect Linear on this host'}
        description="Paste a personal API key from Linear → Settings → Security & access. It is stored on the host, encrypted when the host supports it."
      >
        <div className="flex gap-2">
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="lin_api_…"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="flex-1 min-w-0 h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
          />
          <Button size="xs" variant="primary" loading={busy} disabled={!apiKey.trim()} onClick={() => void connect()}>
            Connect
          </Button>
        </div>
      </SettingRow>
    </SettingCard>
  );
}
