import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Cpu,
  Download,
  Gauge,
  GitBranch,
  RefreshCw,
  Terminal,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  useAiCatalog,
  useConnectionStore,
  useUiStore,
  useWorkspaceStore,
} from '@/state';
import {
  agentLaunchApi,
  workspacesApi,
  type HostInfo,
  type ListeningPortInfo,
} from '@/rpc';
import { cn } from '@/components/ui';

type PopoverId = 'monitor' | 'usage' | 'cli' | null;

export function BottomStatusBar() {
  const status = useConnectionStore((s) => s.status);
  const hostInfo = useConnectionStore((s) => s.hostInfo);
  const connect = useConnectionStore((s) => s.connect);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktree = worktrees.find((w) => w.id === activeWorktreeId);
  const aiCatalog = useAiCatalog();

  const [openPopover, setOpenPopover] = useState<PopoverId>(null);
  const [liveHost, setLiveHost] = useState<HostInfo | null>(null);
  const [ports, setPorts] = useState<ListeningPortInfo[]>([]);
  const [installedClis, setInstalledClis] = useState<
    Array<{ id: string; label?: string; installed?: boolean; version?: string; available?: boolean }>
  >([]);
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

  const loadPopoverData = useCallback(async (kind: Exclude<PopoverId, null>) => {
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
        const res = await agentLaunchApi.installedAgents().catch(() => null);
        if (res && Array.isArray(res.agents)) {
          setInstalledClis(
            res.agents.map((item) =>
              typeof item === 'string'
                ? { id: item, label: item, installed: true }
                : (item as { id: string; label?: string; installed?: boolean; version?: string; available?: boolean })
            )
          );
        }
      } else if (kind === 'usage') {
        void aiCatalog.refreshProviders({ forceRefresh: false });
      }
    } finally {
      setLoading(false);
    }
  }, [status, aiCatalog]);

  const togglePopover = (kind: Exclude<PopoverId, null>) => {
    setOpenPopover((prev) => {
      const next = prev === kind ? null : kind;
      if (next) void loadPopoverData(next);
      return next;
    });
  };

  const connectedProviders = aiCatalog.providers.filter((p) => p.connected || p.installed);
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
        </button>
      </div>

      {/* Quick Popover Panel */}
      {openPopover && (
        <div className="absolute right-2.5 bottom-8 w-80 max-w-[calc(100vw-20px)] rounded-[14px] border border-border bg-card/98 backdrop-blur-xl shadow-[0_12px_36px_rgba(0,0,0,0.4)] p-3 space-y-2.5 z-50">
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
                    onClick={() => void loadPopoverData('monitor')}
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
                  <span>AI Providers &amp; Usage</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setOpenPopover(null);
                    setActiveView('fork:usage');
                  }}
                  className="inline-flex items-center gap-0.5 text-[11px] text-ai-action hover:underline cursor-pointer"
                >
                  <span>Full Usage</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              </div>
              <div className="space-y-1.5 max-h-48 overflow-y-auto orca-scroll">
                {connectedProviders.length === 0 ? (
                  <div className="text-[11.5px] text-muted-foreground py-1">
                    No connected AI providers reported yet.
                  </div>
                ) : (
                  connectedProviders.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[9px] bg-surface/60 border border-border/60"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={cn(
                            'w-2 h-2 rounded-full shrink-0',
                            p.connected ? 'bg-success' : 'bg-sky-500'
                          )}
                        />
                        <span className="text-xs font-medium text-foreground truncate">{p.label}</span>
                      </div>
                      <span className="text-[10.5px] text-muted-foreground truncate">
                        {p.plan || p.accountLabel || (p.connected ? 'Connected' : 'CLI Ready')}
                      </span>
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
                  <span>Agent CLIs &amp; Updates</span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void loadPopoverData('cli')}
                    className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
                    title="Check installed CLIs"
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
              <div className="space-y-1.5 max-h-48 overflow-y-auto orca-scroll">
                {loading && installedClis.length === 0 ? (
                  <div className="text-[11.5px] text-muted-foreground py-1">
                    Checking installed agent CLIs…
                  </div>
                ) : installedClis.length === 0 ? (
                  <div className="text-[11.5px] text-muted-foreground py-1">
                    No CLI status reported by host.
                  </div>
                ) : (
                  installedClis.map((cli) => {
                    const ready = Boolean(cli.installed || cli.available);
                    return (
                      <div
                        key={cli.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[9px] bg-surface/60 border border-border/60"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={cn(
                              'w-2 h-2 rounded-full shrink-0',
                              ready ? 'bg-success' : 'bg-muted-foreground/40'
                            )}
                          />
                          <span className="text-xs font-medium text-foreground truncate">
                            {cli.label || cli.id}
                          </span>
                        </div>
                        <span className="font-mono text-[10.5px] text-muted-foreground shrink-0">
                          {cli.version || (ready ? 'Installed' : 'Not installed')}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
