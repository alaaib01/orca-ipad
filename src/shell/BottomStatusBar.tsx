import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Check,
  Cpu,
  Download,
  Gauge,
  GitBranch,
  Loader2,
  PawPrint,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  useConnectionStore,
  useUiStore,
  useWorkspaceStore,
} from '@/state';
import {
  agentLaunchApi,
  forkApi,
  workspacesApi,
  type HostInfo,
  type ListeningPortInfo,
} from '@/rpc';
import {
  normalizeAccountsSnapshot,
  type AccountsSnapshot,
  type ProviderRateLimits,
  type RateLimitWindow,
} from '@/pages/fork/usage/types';
import { cn } from '@/components/ui';
import { nativeBridge } from '@/native/bridge';
import { ApprovalComposer } from './ApprovalComposer';

type PopoverId = 'monitor' | 'usage' | 'cli' | 'approval' | null;
type UsageDisplayMode = 'remaining' | 'used';

interface CliUpdateEntry {
  agent: string;
  installedVersion: string;
  latestVersion: string;
  command: string;
  runnable: boolean;
}

const PROVIDER_LABELS: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
  gemini: 'Gemini',
  copilot: 'Copilot',
  cursor: 'Cursor',
};

function formatResetShort(resetsAt: number | null | undefined): string {
  if (!resetsAt || !Number.isFinite(resetsAt)) return '';
  const ms = resetsAt > 1e12 ? resetsAt - Date.now() : resetsAt * 1000 - Date.now();
  if (ms <= 0) return 'now';
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs < 24) return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d ${hrs % 24}h`;
}

function windowPercent(win: RateLimitWindow, mode: UsageDisplayMode): number {
  const used = Math.max(0, Math.min(100, Math.round(win.usedPercent)));
  return mode === 'remaining' ? Math.max(0, 100 - used) : used;
}

function barColorClass(win: RateLimitWindow): string {
  const used = win.usedPercent;
  if (used >= 90) return 'bg-destructive';
  if (used >= 70) return 'bg-warning';
  return 'bg-ai-action';
}

export function BottomStatusBar() {
  const status = useConnectionStore((s) => s.status);
  const hostInfo = useConnectionStore((s) => s.hostInfo);
  const connect = useConnectionStore((s) => s.connect);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const petEnabled = useUiStore((s) => s.petSettings.enabled);
  const updatePetSettings = useUiStore((s) => s.updatePetSettings);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktree = worktrees.find((w) => w.id === activeWorktreeId);

  const [openPopover, setOpenPopover] = useState<PopoverId>(null);
  const [liveHost, setLiveHost] = useState<HostInfo | null>(null);
  const [ports, setPorts] = useState<ListeningPortInfo[]>([]);
  const [usageSnap, setUsageSnap] = useState<AccountsSnapshot | null>(null);
  const [usageMode, setUsageMode] = useState<UsageDisplayMode>('remaining');
  const [cliUpdates, setCliUpdates] = useState<CliUpdateEntry[]>([]);
  const [cliCurrent, setCliCurrent] = useState<string[]>([]);
  const [updatingAgent, setUpdatingAgent] = useState<string | null>(null);
  const [updateErrors, setUpdateErrors] = useState<Record<string, string>>({});
  const [updatedAgents, setUpdatedAgents] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);

  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openPopover) return;
    const onPointerDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenPopover(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenPopover(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openPopover]);

  const checkCliUpdates = useCallback(async () => {
    if (status !== 'connected') return;
    const res = await agentLaunchApi.checkCliUpdates().catch(() => null);
    if (res) {
      setCliUpdates(Array.isArray(res.updates) ? res.updates : []);
      setCliCurrent(Array.isArray(res.current) ? res.current : []);
    }
  }, [status]);

  const loadUsage = useCallback(
    async (refreshUsage = false) => {
      if (status !== 'connected') return;
      const raw = await forkApi.usage.accounts({ refreshUsage }).catch(() => null);
      if (raw) {
        const parsed = normalizeAccountsSnapshot(raw);
        if (parsed) setUsageSnap(parsed);
      }
    },
    [status]
  );

  // Background check on connect so the status bar shows live update count & usage
  useEffect(() => {
    if (status !== 'connected') return;
    void checkCliUpdates();
    void loadUsage(false);
  }, [status, checkCliUpdates, loadUsage]);

  const loadPopoverData = useCallback(
    async (kind: Exclude<PopoverId, null>, forceRefresh = false) => {
      if (status !== 'connected') return;
      setLoading(true);
      try {
        if (kind === 'monitor') {
          const [host, scannedPorts] = await Promise.all([
            workspacesApi.getStatus().catch(() => null),
            workspacesApi.ports({}).catch(() => [] as ListeningPortInfo[]),
          ]);
          if (host) setLiveHost(host);
          if (Array.isArray(scannedPorts)) setPorts(scannedPorts);
        } else if (kind === 'cli') {
          await checkCliUpdates();
        } else if (kind === 'usage') {
          await loadUsage(forceRefresh);
        }
      } finally {
        setLoading(false);
      }
    },
    [status, checkCliUpdates, loadUsage]
  );

  const togglePopover = (kind: Exclude<PopoverId, null>) => {
    setOpenPopover((prev) => {
      const next = prev === kind ? null : kind;
      if (next) void loadPopoverData(next, false);
      return next;
    });
  };

  const handleRunCliUpdate = async (agent: string) => {
    setUpdatingAgent(agent);
    setUpdateErrors((prev) => {
      const next = { ...prev };
      delete next[agent];
      return next;
    });
    try {
      const res = await agentLaunchApi.runCliUpdate(agent);
      if (res && 'ok' in res && res.ok) {
        setUpdatedAgents((prev) => ({ ...prev, [agent]: true }));
        await checkCliUpdates();
      } else {
        const errMsg =
          res && 'output' in res && res.output ? res.output : 'Update failed on remote host';
        setUpdateErrors((prev) => ({ ...prev, [agent]: errMsg }));
      }
    } catch (err) {
      setUpdateErrors((prev) => ({
        ...prev,
        [agent]: err instanceof Error ? err.message : 'Update failed',
      }));
    } finally {
      setUpdatingAgent(null);
    }
  };

  // Extract providers with real 5h / weekly rate-limit windows
  const providerLimitsList: ProviderRateLimits[] = (() => {
    const rl = usageSnap?.rateLimits;
    if (!rl) return [];
    const candidates: Array<ProviderRateLimits | null | undefined> = [
      rl.claude,
      rl.codex,
      rl.antigravity,
      rl.gemini,
      rl.copilot,
      rl.cursor,
    ];
    return candidates.filter(
      (p): p is ProviderRateLimits => Boolean(p && (p.session || p.weekly))
    );
  })();

  const hostLabel =
    liveHost?.hostname || hostInfo?.hostname || (status === 'connected' ? 'Remote Host' : 'Offline');

  return (
    <div
      ref={barRef}
      className="relative h-7 px-2.5 border-t border-border/80 bg-sidebar/95 backdrop-blur-md flex items-center justify-between gap-2 text-[11px] text-muted-foreground select-none shrink-0 z-30"
    >
      {/* Left: Connection + Active Branch */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={() => {
            if (status !== 'connected') void connect();
            else togglePopover('monitor');
          }}
          className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded hover:bg-muted/70 hover:text-foreground transition-colors cursor-pointer truncate"
          title="Host connection status"
        >
          {status === 'connected' ? (
            <Wifi className="w-3 h-3 text-success shrink-0" />
          ) : (
            <WifiOff className="w-3 h-3 text-warning shrink-0" />
          )}
          <span className="truncate font-medium text-foreground/85">{hostLabel}</span>
        </button>

        {activeWorktree && (
          <button
            type="button"
            onClick={() => setActiveView('fork:git-control')}
            className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-muted/70 hover:text-foreground transition-colors cursor-pointer truncate max-w-[180px]"
            title="Open Git Control"
          >
            <GitBranch className="w-3 h-3 text-muted-foreground shrink-0" />
            <span className="truncate font-mono text-[10.5px]">
              {activeWorktree.branch || activeWorktree.displayName || activeWorktree.name}
            </span>
          </button>
        )}
      </div>

      {/* Right: Quick Popover Triggers */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => togglePopover('approval')}
          aria-expanded={openPopover === 'approval'}
          aria-label="Write an approval line"
          title="Write an approval line (USER-OVERRIDE, USER-APPROVE-BASE…)"
          className={cn(
            'inline-flex items-center px-1.5 py-0.5 rounded transition-colors cursor-pointer',
            openPopover === 'approval'
              ? 'bg-muted text-foreground'
              : 'hover:bg-muted/70 hover:text-foreground'
          )}
        >
          <ShieldCheck className="w-3.5 h-3.5 text-ai-action" />
        </button>

        <button
          type="button"
          onClick={() => {
            nativeBridge.haptic('light');
            updatePetSettings({ enabled: !petEnabled, peekMinimized: false });
          }}
          aria-pressed={petEnabled}
          aria-label={petEnabled ? 'Hide desktop pet' : 'Show desktop pet'}
          title={petEnabled ? 'Hide desktop pet' : 'Show desktop pet'}
          className={cn(
            'inline-flex items-center px-1.5 py-0.5 rounded transition-colors cursor-pointer hover:bg-muted/70',
            petEnabled ? 'text-ai-action' : 'text-muted-foreground/60 hover:text-foreground'
          )}
        >
          <PawPrint className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => togglePopover('monitor')}
          aria-expanded={openPopover === 'monitor'}
          className={cn(
            'inline-flex items-center gap-1 px-2 py-0.5 rounded transition-colors cursor-pointer',
            openPopover === 'monitor'
              ? 'bg-muted text-foreground'
              : 'hover:bg-muted/70 hover:text-foreground'
          )}
        >
          <Activity className="w-3 h-3 text-success" />
          <span>Monitor</span>
          {ports.length > 0 && (
            <span className="text-[10px] font-mono text-muted-foreground">({ports.length})</span>
          )}
        </button>

        <button
          type="button"
          onClick={() => togglePopover('usage')}
          aria-expanded={openPopover === 'usage'}
          className={cn(
            'inline-flex items-center gap-1 px-2 py-0.5 rounded transition-colors cursor-pointer',
            openPopover === 'usage'
              ? 'bg-muted text-foreground'
              : 'hover:bg-muted/70 hover:text-foreground'
          )}
        >
          <Gauge className="w-3 h-3 text-ai-action" />
          <span>Usage</span>
        </button>

        <button
          type="button"
          onClick={() => togglePopover('cli')}
          aria-expanded={openPopover === 'cli'}
          className={cn(
            'inline-flex items-center gap-1 px-2 py-0.5 rounded transition-colors cursor-pointer',
            openPopover === 'cli'
              ? 'bg-muted text-foreground'
              : 'hover:bg-muted/70 hover:text-foreground'
          )}
        >
          <Download className="w-3 h-3 text-sky-400" />
          <span>CLI Updates</span>
          {cliUpdates.length > 0 && (
            <span className="px-1 py-0 rounded-full bg-ai-action/20 text-ai-action font-mono text-[10px] font-semibold">
              {cliUpdates.length}
            </span>
          )}
        </button>
      </div>

      {/* Quick Popover Panel */}
      {openPopover && (
        <div className="absolute right-2.5 bottom-8 w-[340px] max-w-[calc(100vw-20px)] max-h-[calc(100dvh-80px)] overflow-y-auto orca-scroll rounded-[14px] border border-border bg-card/98 backdrop-blur-xl shadow-[0_12px_36px_rgba(0,0,0,0.45)] p-3 space-y-2.5 z-50">
          {openPopover === 'approval' && <ApprovalComposer />}

          {openPopover === 'monitor' && (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Cpu className="w-3.5 h-3.5 text-success" />
                  <span>Host Monitor</span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void loadPopoverData('monitor', true)}
                    className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
                    title="Refresh"
                  >
                    <RefreshCw className={cn('w-3 h-3', loading && 'animate-spin')} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenPopover(null);
                      setActiveView('monitor');
                    }}
                    className="inline-flex items-center gap-0.5 text-[11px] text-ai-action hover:underline cursor-pointer"
                  >
                    <span>Open</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <div className="rounded-[10px] border border-border/70 bg-surface/60 px-2.5 py-2 space-y-1 text-[11.5px]">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Host</span>
                  <span className="font-mono text-foreground">{hostLabel}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Status</span>
                  <span className="inline-flex items-center gap-1.5 text-foreground">
                    <span
                      className={cn(
                        'w-2 h-2 rounded-full shrink-0',
                        status === 'connected' ? 'bg-success' : 'bg-warning'
                      )}
                    />
                    {status}
                  </span>
                </div>
                {(liveHost?.platform || hostInfo?.platform) && (
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Platform</span>
                    <span className="font-mono text-foreground/85">
                      {liveHost?.platform || hostInfo?.platform}
                    </span>
                  </div>
                )}
              </div>
              <div className="space-y-1">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Listening Ports ({ports.length})
                </div>
                {ports.length === 0 ? (
                  <div className="text-[11.5px] text-muted-foreground py-1">
                    No active dev ports detected.
                  </div>
                ) : (
                  <div className="max-h-32 overflow-y-auto orca-scroll space-y-1">
                    {ports.slice(0, 6).map((p) => (
                      <div
                        key={`${p.port}-${p.pid ?? ''}`}
                        className="flex items-center justify-between text-[11px] px-2 py-1 rounded bg-surface/50 border border-border/50"
                      >
                        <span className="font-mono text-foreground">:{p.port}</span>
                        <span className="text-muted-foreground truncate max-w-[160px]">
                          {String(p.process || p.command || `PID ${p.pid ?? '?'}`)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {openPopover === 'usage' && (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Gauge className="w-3.5 h-3.5 text-ai-action" />
                  <span>Quota &amp; Limits</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="inline-flex rounded-[7px] border border-border bg-surface/80 p-0.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setUsageMode('remaining')}
                      className={cn(
                        'px-1.5 py-0.5 rounded-[5px] cursor-pointer transition-colors',
                        usageMode === 'remaining'
                          ? 'bg-card text-foreground font-medium shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      Remaining
                    </button>
                    <button
                      type="button"
                      onClick={() => setUsageMode('used')}
                      className={cn(
                        'px-1.5 py-0.5 rounded-[5px] cursor-pointer transition-colors',
                        usageMode === 'used'
                          ? 'bg-card text-foreground font-medium shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      Used
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadPopoverData('usage', true)}
                    className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
                    title="Refresh usage"
                  >
                    <RefreshCw className={cn('w-3 h-3', loading && 'animate-spin')} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenPopover(null);
                      setActiveView('fork:usage');
                    }}
                    className="inline-flex items-center gap-0.5 text-[11px] text-ai-action hover:underline cursor-pointer"
                  >
                    <span>Full</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="space-y-2 max-h-64 overflow-y-auto orca-scroll">
                {loading && providerLimitsList.length === 0 ? (
                  <div className="text-[11.5px] text-muted-foreground py-2">
                    Loading rate limits…
                  </div>
                ) : providerLimitsList.length === 0 ? (
                  <div className="text-[11.5px] text-muted-foreground py-2">
                    No 5h or weekly quota data available yet. Click refresh or open Full Usage.
                  </div>
                ) : (
                  providerLimitsList.map((pl) => (
                    <div
                      key={pl.provider}
                      className="rounded-[10px] border border-border/70 bg-surface/60 px-2.5 py-2 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-foreground">
                          {PROVIDER_LABELS[pl.provider] || pl.provider}
                        </span>
                        {pl.planType && (
                          <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-card border border-border/70 text-muted-foreground">
                            {pl.planType}
                          </span>
                        )}
                      </div>

                      {pl.session && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-muted-foreground">
                              5h limit
                              {pl.session.resetsAt
                                ? ` · resets ${formatResetShort(pl.session.resetsAt)}`
                                : ''}
                            </span>
                            <span className="font-mono font-semibold text-foreground tabular-nums">
                              {windowPercent(pl.session, usageMode)}% {usageMode}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                            <div
                              className={cn('h-full rounded-full transition-all', barColorClass(pl.session))}
                              style={{ width: `${windowPercent(pl.session, usageMode)}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {pl.weekly && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-muted-foreground">
                              Weekly limit
                              {pl.weekly.resetsAt
                                ? ` · resets ${formatResetShort(pl.weekly.resetsAt)}`
                                : ''}
                            </span>
                            <span className="font-mono font-semibold text-foreground tabular-nums">
                              {windowPercent(pl.weekly, usageMode)}% {usageMode}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                            <div
                              className={cn('h-full rounded-full transition-all', barColorClass(pl.weekly))}
                              style={{ width: `${windowPercent(pl.weekly, usageMode)}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {openPopover === 'cli' && (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Terminal className="w-3.5 h-3.5 text-sky-400" />
                  <span>Agent CLI Updates</span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void loadPopoverData('cli', true)}
                    className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
                    title="Check for CLI updates"
                  >
                    <RefreshCw className={cn('w-3 h-3', loading && 'animate-spin')} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenPopover(null);
                      setActiveView('settings');
                    }}
                    className="inline-flex items-center gap-0.5 text-[11px] text-ai-action hover:underline cursor-pointer"
                  >
                    <span>Settings</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="space-y-2 max-h-64 overflow-y-auto orca-scroll">
                {loading && cliUpdates.length === 0 && cliCurrent.length === 0 ? (
                  <div className="text-[11.5px] text-muted-foreground py-2">
                    Checking agent CLI versions…
                  </div>
                ) : cliUpdates.length === 0 ? (
                  <div className="text-[11.5px] text-muted-foreground py-1">
                    All installed agent CLIs are up to date.
                  </div>
                ) : (
                  cliUpdates.map((u) => {
                    const isUpdating = updatingAgent === u.agent;
                    const errMsg = updateErrors[u.agent];
                    return (
                      <div
                        key={u.agent}
                        className="rounded-[10px] border border-border/75 bg-surface/70 px-2.5 py-2 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-foreground truncate">
                              {PROVIDER_LABELS[u.agent] || u.agent}
                            </div>
                            <div className="flex items-center gap-1 font-mono text-[10.5px] text-muted-foreground">
                              <span>{u.installedVersion}</span>
                              <ArrowRight className="w-2.5 h-2.5 shrink-0" />
                              <span className="text-ai-action font-semibold">{u.latestVersion}</span>
                            </div>
                          </div>
                          {u.runnable ? (
                            <button
                              type="button"
                              disabled={Boolean(updatingAgent)}
                              onClick={() => void handleRunCliUpdate(u.agent)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[7px] bg-ai-action text-white text-[11px] font-medium hover:opacity-90 disabled:opacity-50 cursor-pointer shrink-0"
                            >
                              {isUpdating ? (
                                <>
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                  <span>Updating…</span>
                                </>
                              ) : (
                                <span>Update</span>
                              )}
                            </button>
                          ) : (
                            <span className="text-[10px] font-mono text-muted-foreground">
                              Manual
                            </span>
                          )}
                        </div>
                        {!u.runnable && u.command && (
                          <div className="font-mono text-[10px] text-muted-foreground bg-card/80 border border-border/60 rounded px-1.5 py-1 truncate">
                            {u.command}
                          </div>
                        )}
                        {errMsg && (
                          <div className="text-[10.5px] text-destructive break-words">
                            {errMsg}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}

                {cliCurrent.length > 0 && (
                  <div className="pt-1 border-t border-border/50 space-y-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Up to date
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {cliCurrent.map((name) => (
                        <span
                          key={name}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface/60 border border-border/60 text-[10.5px] text-foreground/80"
                        >
                          <Check className="w-2.5 h-2.5 text-success" />
                          {PROVIDER_LABELS[name] || name}
                          {updatedAgents[name] && ' (updated)'}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
