import React, { useCallback, useEffect, useState } from 'react';
import { HardDrive, Trash2 } from 'lucide-react';
import { spaceApi } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, EmptyState, LoadingState } from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(val >= 10 ? 1 : 2)} ${units[idx]}`;
}

export function SpacePage() {
  const [scanData, setScanData] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (forceScan = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = forceScan
        ? await spaceApi.scan()
        : await spaceApi.getCachedScan();
      setScanData(
        (res && typeof res === 'object' ? res : null) as Record<
          string,
          unknown
        > | null
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to inspect disk space'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const entries = extractList<Record<string, unknown>>(scanData, [
    'worktrees',
    'entries',
    'items',
    'repos',
  ]);
  const scanned = entries.length > 0 || typeof scanData?.totalBytes === 'number';
  const totalBytes =
    typeof scanData?.totalBytes === 'number'
      ? scanData.totalBytes
      : entries.reduce(
          (acc, e) =>
            acc +
            (typeof e.bytes === 'number'
              ? e.bytes
              : typeof e.sizeBytes === 'number'
                ? e.sizeBytes
                : 0),
          0
        );

  const handleCleanup = async () => {
    setCleaning(true);
    setError(null);
    try {
      await spaceApi.runNow({});
      nativeBridge.haptic('success');
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cleanup failed');
    } finally {
      setCleaning(false);
    }
  };

  return (
    <PageFrame
      title="Workspace Space"
      subtitle="Remote host worktree, repo & cache disk usage"
      icon={<HardDrive className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load(true)}
      onClearError={() => setError(null)}
      actions={
        <Button
          size="xs"
          variant="danger"
          icon={<Trash2 className="w-3.5 h-3.5" />}
          loading={cleaning}
          disabled={!scanned}
          title={scanned ? undefined : 'Run a scan first'}
          onClick={() => void handleCleanup()}
        >
          Run Cleanup
        </Button>
      }
    >
      <div className="h-full overflow-y-auto orca-scroll overscroll-contain p-5 sm:p-7">
        <div className="max-w-3xl space-y-5">
          {/* Summary Card */}
          <div className="orca-card rounded-2xl p-5 flex items-center justify-between gap-4">
            <div>
              <div className="text-xs text-muted-foreground">
                Total Tracked Workspace Footprint
              </div>
              <div className="text-2xl sm:text-3xl font-semibold font-mono tracking-tight text-foreground mt-1 orca-tabular">
                {scanned ? formatBytes(totalBytes) : '—'}
              </div>
            </div>
            <Badge variant="outline" className="orca-tabular">
              {scanned ? `${entries.length} items` : 'Not scanned yet'}
            </Badge>
          </div>

          {loading && entries.length === 0 ? (
            <LoadingState compact label="Scanning remote workspaces…" />
          ) : entries.length === 0 ? (
            <EmptyState
              compact
              icon={<HardDrive className="w-4 h-4" />}
              title={scanned ? 'Nothing to clean up' : 'Not scanned yet'}
              description={
                scanned
                  ? 'The last scan found no tracked workspaces.'
                  : 'Run a workspace disk scan on your remote host to see usage and enable cleanup.'
              }
              action={
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => void load(true)}
                >
                  Scan Now
                </Button>
              }
            />
          ) : (
            <div className="space-y-2.5">
              {entries.map((entry, idx) => {
                const name = String(
                  entry.name ?? entry.path ?? `Workspace ${idx + 1}`
                );
                const bytes = Number(
                  entry.bytes ?? entry.sizeBytes ?? entry.size ?? 0
                );
                const pct =
                  totalBytes > 0
                    ? Math.min(100, Math.round((bytes / totalBytes) * 100))
                    : 0;
                return (
                  <div
                    key={`${name}-${idx}`}
                    className="orca-card rounded-[13px] p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono text-foreground truncate">
                        {name}
                      </span>
                      <span className="font-mono text-muted-foreground shrink-0 orca-tabular">
                        {formatBytes(bytes)} ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-surface overflow-hidden">
                      <div
                        className="h-full rounded-full bg-foreground/75 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </PageFrame>
  );
}
