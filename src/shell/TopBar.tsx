import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  ChevronDown,
  ChevronRight,
  GitBranch,
  Lock,
  MessageSquare,
  PanelLeft,
  PanelRight,
  PlugZap,
  PowerOff,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Terminal,
  Unlink,
} from 'lucide-react';
import {
  getProviderMeta,
  useAiCatalog,
  useConnectionStore,
  useUiStore,
  useWorkbenchStore,
  useWorkspaceStore,
} from '@/state';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, IconButton, StatusDot, cn } from '@/components/ui';
import type { StatusDotKind } from '@/components/ui';
import { FORK_NAV_GROUPS, getNavItem } from './navigation';
import type { ViewportTier } from './useViewportTier';

export interface TopBarProps {
  tier: ViewportTier;
}

function getConnectionDisplay(status: string): {
  label: string;
  dot: StatusDotKind;
  pulse: boolean;
} {
  switch (status) {
    case 'connected':
      return { label: 'Connected', dot: 'connected', pulse: true };
    case 'connecting':
      return { label: 'Connecting…', dot: 'working', pulse: true };
    case 'authenticating':
      return { label: 'Authenticating…', dot: 'working', pulse: true };
    case 'reconnecting':
      return { label: 'Reconnecting…', dot: 'working', pulse: true };
    case 'error':
      return { label: 'Error', dot: 'error', pulse: false };
    case 'disconnected':
      return { label: 'Disconnected', dot: 'idle', pulse: false };
    default:
      return { label: 'Unpaired', dot: 'idle', pulse: false };
  }
}

export function TopBar({ tier }: TopBarProps) {
  const activeView = useUiStore((s) => s.activeView);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const toggleInspector = useUiStore((s) => s.toggleInspector);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);

  const repos = useWorkspaceStore((s) => s.repos);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);
  const activeWorktree = worktrees.find((w) => w.id === activeWorktreeId);
  const activeRepo = activeWorktree?.repoId
    ? repos.find((r) => r.id === activeWorktree.repoId)
    : undefined;

  const openTab = useWorkbenchStore((s) => s.openTab);

  const status = useConnectionStore((s) => s.status);
  const hostInfo = useConnectionStore((s) => s.hostInfo);
  const pairing = useConnectionStore((s) => s.pairing);
  const latencyMs = useConnectionStore((s) => s.latencyMs);
  const lastError = useConnectionStore((s) => s.lastError);
  const connect = useConnectionStore((s) => s.connect);
  const disconnect = useConnectionStore((s) => s.disconnect);
  const unpair = useConnectionStore((s) => s.unpair);

  const [hostMenuOpen, setHostMenuOpen] = useState(false);
  const [scopeInfoOpen, setScopeInfoOpen] = useState(false);
  const [launchMenu, setLaunchMenu] = useState<'tui' | 'chat' | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const scopeRef = useRef<HTMLDivElement>(null);
  const launchMenuRef = useRef<HTMLDivElement>(null);

  const aiCatalog = useAiCatalog({
    worktreeId: activeWorktreeId ?? undefined,
    enabled: status === 'connected',
  });

  useEffect(() => {
    if (!hostMenuOpen && !scopeInfoOpen && !launchMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (hostMenuOpen && !popoverRef.current?.contains(target)) {
        setHostMenuOpen(false);
      }
      if (scopeInfoOpen && !scopeRef.current?.contains(target)) {
        setScopeInfoOpen(false);
      }
      if (launchMenu && !launchMenuRef.current?.contains(target)) {
        setLaunchMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHostMenuOpen(false);
        setScopeInfoOpen(false);
        setLaunchMenu(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [hostMenuOpen, scopeInfoOpen, launchMenu]);

  const navItem = getNavItem(activeView);
  const forkGroup = activeView.startsWith('fork:')
    ? FORK_NAV_GROUPS.find((g) => g.items.some((i) => i.id === activeView))
    : undefined;

  const conn = getConnectionDisplay(status);
  const hostLabel =
    hostInfo?.hostname ||
    pairing?.hostDescriptor?.hostname ||
    pairing?.hostLabel ||
    pairing?.endpoint?.replace(/^wss?:\/\//, '').split('/')[0] ||
    'Remote Orca';

  const isE2ee = Boolean(pairing?.publicKeyB64);
  const isMobileScope = pairing?.scope === 'mobile';

  const handleNewTerminal = () => {
    nativeBridge.haptic('light');
    setActiveView('workbench');
    openTab({
      kind: 'terminal',
      title: activeWorktree?.branch ? `term · ${activeWorktree.branch}` : 'Terminal',
      worktreeId: activeWorktreeId ?? undefined,
      cwd: activeWorktreePath ?? undefined,
    });
  };

  const handleNewAgentTerminal = (overrideAgent?: string) => {
    nativeBridge.haptic('light');
    setLaunchMenu(null);
    setActiveView('workbench');
    const agent = overrideAgent || useUiStore.getState().defaultAgent || 'claude';
    const meta = getProviderMeta(agent);
    openTab({
      kind: 'terminal',
      title: activeWorktree?.branch ? `${meta.shortLabel} · ${activeWorktree.branch}` : `${meta.label} TUI`,
      agentId: agent,
      worktreeId: activeWorktreeId ?? undefined,
      cwd: activeWorktreePath ?? undefined,
    });
  };

  const handleNewAgent = (overrideAgent?: string) => {
    nativeBridge.haptic('light');
    setLaunchMenu(null);
    setActiveView('workbench');
    const agent = overrideAgent || useUiStore.getState().defaultAgent || 'claude';
    const meta = getProviderMeta(agent);
    openTab({
      kind: 'agent-session',
      title: activeWorktree?.branch ? `${meta.shortLabel} chat · ${activeWorktree.branch}` : `${meta.label} Chat`,
      agentId: agent,
      worktreeId: activeWorktreeId ?? undefined,
      cwd: activeWorktreePath ?? undefined,
    });
  };

  return (
    <header className="h-12 min-h-[48px] orca-glass border-b border-border px-3 flex items-center justify-between gap-2 shrink-0 select-none z-20">
      {/* Left: Sidebar toggle + Breadcrumb Hierarchy */}
      <div className="flex items-center gap-2 min-w-0">
        <IconButton
          label={sidebarOpen ? 'Hide sidebar (⌘B)' : 'Show sidebar (⌘B)'}
          size="sm"
          active={sidebarOpen && tier === 'compact'}
          onClick={() => {
            nativeBridge.haptic('light');
            toggleSidebar();
          }}
        >
          <PanelLeft className="w-4 h-4" />
        </IconButton>

        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-1.5 min-w-0 text-[13px]"
        >
          {tier !== 'compact' && (
            <>
              <button
                type="button"
                onClick={() => {
                  nativeBridge.haptic('light');
                  setActiveView('workbench');
                }}
                className="text-muted-foreground hover-text-fg font-medium cursor-pointer transition-colors shrink-0"
              >
                Nexora
              </button>
              <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/55 shrink-0" />
            </>
          )}

          {activeView === 'workbench' ? (
            <div className="flex items-center gap-1.5 min-w-0">
              {activeRepo?.badgeColor && (
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: activeRepo.badgeColor }}
                />
              )}
              <span className="font-semibold tracking-tight text-foreground truncate">
                {activeRepo?.displayName ||
                  activeRepo?.name ||
                  activeWorktree?.displayName ||
                  activeWorktree?.name ||
                  'Workbench'}
              </span>
              {activeWorktree?.branch && (
                <>
                  {tier !== 'compact' && (
                    <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/55 shrink-0" />
                  )}
                  <Badge
                    variant="neutral"
                    className="font-mono text-[11px] max-w-[190px] truncate py-0.5"
                  >
                    <GitBranch className="w-3 h-3 shrink-0 opacity-75" />
                    <span className="truncate">{activeWorktree.branch}</span>
                  </Badge>
                </>
              )}
            </div>
          ) : forkGroup ? (
            <div className="flex items-center gap-1.5 min-w-0">
              {tier !== 'compact' && (
                <>
                  <span className="text-muted-foreground font-medium truncate">
                    {forkGroup.label}
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/55 shrink-0" />
                </>
              )}
              <span className="font-semibold tracking-tight text-foreground truncate">
                {navItem?.label ?? 'Fork Studio'}
              </span>
              {tier === 'large' && (
                <Badge variant="ai" className="text-[10px] py-0 px-1.5">
                  Fork
                </Badge>
              )}
            </div>
          ) : (
            <span className="font-semibold tracking-tight text-foreground truncate">
              {navItem?.label ?? 'Nexora'}
            </span>
          )}
        </nav>
      </div>

      {/* Right: Scope warning + Live Host Pill + Grouped Action Pill + ⌘K + Inspector */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Scope Warning Badge when paired with read-limited mobile scope */}
        {isMobileScope && (
          <div className="relative" ref={scopeRef}>
            <button
              type="button"
              onClick={() => {
                nativeBridge.haptic('light');
                setScopeInfoOpen((o) => !o);
                setHostMenuOpen(false);
              }}
              className="h-8 px-2.5 rounded-[9px] bg-warning/12 border border-warning/30 text-warning flex items-center gap-1.5 text-[11.5px] font-medium cursor-pointer hover:bg-warning/20 transition-colors"
              title="Limited mobile scope — runtime pairing unlocks all Fork Studio pages & write actions"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              {tier !== 'compact' && <span>Mobile Scope</span>}
            </button>

            {scopeInfoOpen && (
              <div className="absolute right-0 mt-2 w-80 rounded-2xl orca-popover p-3.5 space-y-2.5 z-50 animate-orca-in">
                <div className="flex items-start gap-2.5">
                  <div className="w-8 h-8 rounded-[9px] bg-warning/15 border border-warning/30 flex items-center justify-center text-warning shrink-0">
                    <AlertTriangle className="w-4 h-4" />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <div className="text-xs font-semibold text-foreground">
                      Mobile-Scoped Pairing Active
                    </div>
                    <p className="text-[11.5px] text-muted-foreground leading-relaxed">
                      Pair with a <code className="font-mono text-foreground">runtime</code> offer
                      to unlock all 9 Private Fork Studio pages and write operations on your host.
                    </p>
                  </div>
                </div>
                <div className="rounded-[9px] bg-surface border border-border px-2.5 py-2 text-[11px] font-mono text-muted-foreground">
                  orca serve --pairing-address &lt;ip&gt;
                </div>
              </div>
            )}
          </div>
        )}

        {/* Single-Host Live Pill + Glass Popover */}
        <div className="relative" ref={popoverRef}>
          <button
            type="button"
            onClick={() => {
              nativeBridge.haptic('light');
              setHostMenuOpen((o) => !o);
              setScopeInfoOpen(false);
            }}
            className={cn(
              'h-8 px-2.5 rounded-[9px] border bg-card/90 [box-shadow:var(--shadow-button),var(--highlight-rim)] flex items-center gap-2 text-xs cursor-pointer hover:bg-surface active:scale-[0.985] transition-all',
              status === 'error'
                ? 'border-destructive/40 bg-destructive/10'
                : 'border-border'
            )}
          >
            <StatusDot kind={conn.dot} pulse={conn.pulse} size="xs" />
            <span className="font-medium text-foreground max-w-[110px] sm:max-w-[150px] truncate">
              {hostLabel}
            </span>
            {status === 'connected' && latencyMs !== null && tier !== 'compact' && (
              <span className="font-mono text-[10.5px] text-muted-foreground orca-tabular">
                {latencyMs}ms
              </span>
            )}
            {isE2ee && tier !== 'compact' && (
              <Lock
                className="w-3 h-3 text-success shrink-0"
                aria-label="End-to-end encrypted"
              />
            )}
            <ChevronDown className="w-3 h-3 text-muted-foreground shrink-0" />
          </button>

          {hostMenuOpen && (
            <div className="absolute right-0 mt-2 w-80 rounded-2xl orca-popover p-3.5 space-y-3 z-50 animate-orca-in">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-[10px] bg-surface border border-border flex items-center justify-center shrink-0">
                  <Server className="w-4 h-4 text-foreground/80" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[13px] font-semibold text-foreground truncate">
                      {hostLabel}
                    </span>
                    <StatusDot kind={conn.dot} pulse={conn.pulse} size="xs" />
                  </div>
                  <div className="text-[11px] text-muted-foreground truncate font-mono mt-0.5">
                    {pairing?.endpoint ?? 'No endpoint'}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-2">
                    <Badge variant={status === 'connected' ? 'success' : 'neutral'}>
                      {conn.label}
                    </Badge>
                    {latencyMs !== null && (
                      <Badge variant="outline" className="font-mono orca-tabular">
                        {latencyMs}ms
                      </Badge>
                    )}
                    {isE2ee && (
                      <Badge variant="success">
                        <ShieldCheck className="w-3 h-3" />
                        E2EE v2
                      </Badge>
                    )}
                    {pairing?.scope && (
                      <Badge variant={isMobileScope ? 'warning' : 'ai'}>
                        {pairing.scope}
                      </Badge>
                    )}
                  </div>
                </div>
              </div>

              {lastError && (
                <div className="text-[11px] text-destructive bg-destructive/10 border border-destructive/25 rounded-[9px] px-2.5 py-2 break-words">
                  {lastError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-border">
                <Button
                  size="xs"
                  variant="secondary"
                  icon={<RefreshCw className="w-3.5 h-3.5" />}
                  onClick={() => {
                    setHostMenuOpen(false);
                    void connect();
                  }}
                >
                  Reconnect
                </Button>
                {status === 'connected' ||
                status === 'connecting' ||
                status === 'reconnecting' ? (
                  <Button
                    size="xs"
                    variant="outline"
                    icon={<PowerOff className="w-3.5 h-3.5" />}
                    onClick={() => {
                      setHostMenuOpen(false);
                      disconnect();
                    }}
                  >
                    Disconnect
                  </Button>
                ) : (
                  <Button
                    size="xs"
                    variant="primary"
                    icon={<PlugZap className="w-3.5 h-3.5" />}
                    onClick={() => {
                      setHostMenuOpen(false);
                      void connect();
                    }}
                  >
                    Connect
                  </Button>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setHostMenuOpen(false);
                  void unpair();
                }}
                className="w-full flex items-center justify-center gap-1.5 h-8 rounded-[8px] text-[11.5px] font-medium text-destructive hover:bg-destructive/12 cursor-pointer transition-colors"
              >
                <Unlink className="w-3.5 h-3.5" />
                <span>Unpair Remote Host</span>
              </button>
            </div>
          )}
        </div>

        {/* Upgraded Workbench Launch Pill (Shell | Agent TUI ▾ | Agent Chat ▾) */}
        <div className="relative" ref={launchMenuRef}>
          <div className="inline-flex items-center h-8 rounded-[10px] bg-card border border-border [box-shadow:var(--shadow-button),var(--highlight-rim)] overflow-hidden divide-x divide-border/80">
            {/* Shell */}
            <button
              type="button"
              onClick={handleNewTerminal}
              title="New Shell Terminal (⌘T)"
              className="h-full px-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-foreground hover-surface active:scale-[0.98] transition-colors cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5 text-muted-foreground" />
              {tier !== 'compact' && <span>Shell</span>}
            </button>

            {/* Agent TUI + provider picker chevron */}
            <div className="inline-flex items-center h-full">
              <button
                type="button"
                onClick={() => handleNewAgentTerminal()}
                title="Launch default Agent TUI in terminal"
                className="h-full pl-2.5 pr-1.5 inline-flex items-center gap-1.5 text-xs font-medium text-foreground hover-surface active:scale-[0.98] transition-colors cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-ai-action" />
                {tier !== 'compact' && <span>Agent TUI</span>}
              </button>
              <button
                type="button"
                aria-label="Pick provider for Agent TUI"
                onClick={() => {
                  nativeBridge.haptic('light');
                  setHostMenuOpen(false);
                  setScopeInfoOpen(false);
                  setLaunchMenu((m) => (m === 'tui' ? null : 'tui'));
                }}
                className={cn(
                  'h-full px-1 inline-flex items-center text-muted-foreground hover:text-foreground hover-surface cursor-pointer transition-colors',
                  launchMenu === 'tui' && 'bg-surface text-foreground'
                )}
              >
                <ChevronDown className="w-3 h-3" />
              </button>
            </div>

            {/* Agent Chat + provider picker chevron */}
            <div className="inline-flex items-center h-full">
              <button
                type="button"
                onClick={() => handleNewAgent()}
                title="New Structured AI Agent Chat"
                className="h-full pl-2.5 pr-1.5 inline-flex items-center gap-1.5 text-xs font-medium text-foreground bg-ai-action/10 hover:bg-ai-action/18 active:scale-[0.98] transition-colors cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5 text-ai-action" />
                {tier !== 'compact' && <span>Agent Chat</span>}
              </button>
              <button
                type="button"
                aria-label="Pick provider for Agent Chat"
                onClick={() => {
                  nativeBridge.haptic('light');
                  setHostMenuOpen(false);
                  setScopeInfoOpen(false);
                  setLaunchMenu((m) => (m === 'chat' ? null : 'chat'));
                }}
                className={cn(
                  'h-full px-1 inline-flex items-center bg-ai-action/10 text-ai-action/80 hover:text-ai-action hover:bg-ai-action/20 cursor-pointer transition-colors',
                  launchMenu === 'chat' && 'bg-ai-action/20 text-ai-action'
                )}
              >
                <ChevronDown className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Connected Provider Quick-Launch Popover */}
          {launchMenu && (
            <div className="absolute right-0 mt-2 w-64 rounded-[13px] orca-popover p-1.5 z-50 animate-orca-in space-y-0.5">
              <div className="flex items-center justify-between px-2.5 py-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {launchMenu === 'tui' ? 'Launch Agent TUI' : 'New Agent Chat'}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void aiCatalog.refreshProviders({
                      forceRefresh: true,
                      worktreeId: activeWorktreeId ?? undefined,
                    })
                  }
                  className="text-muted-foreground hover:text-foreground cursor-pointer p-0.5"
                  title="Refresh connected providers"
                >
                  <RefreshCw
                    className={cn('w-3 h-3', aiCatalog.loadingProviders && 'animate-spin')}
                  />
                </button>
              </div>
              {aiCatalog.providers
                .filter((p) => !p.disabled)
                .map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      launchMenu === 'tui'
                        ? handleNewAgentTerminal(p.id)
                        : handleNewAgent(p.id)
                    }
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-[9px] text-left hover-surface cursor-pointer transition-colors"
                  >
                    <span
                      className="w-6 h-6 rounded-[7px] border border-border/70 bg-card flex items-center justify-center shrink-0 relative"
                      style={{ color: p.color }}
                    >
                      <Bot className="w-3.5 h-3.5" />
                      {(p.connected || p.installed) && (
                        <span
                          className={cn(
                            'absolute -right-0.5 -bottom-0.5 w-2 h-2 rounded-full border border-card',
                            p.connected ? 'bg-success' : 'bg-sky-500'
                          )}
                        />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <span className="text-xs font-medium text-foreground truncate">
                          {p.label}
                        </span>
                        {p.plan && (
                          <span className="text-[9px] font-semibold uppercase px-1 rounded bg-surface border border-border text-muted-foreground shrink-0">
                            {p.plan}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-muted-foreground truncate">
                        {p.accountLabel ||
                          (p.connected ? 'Connected' : p.installed ? 'CLI Ready' : 'Available')}
                      </div>
                    </div>
                  </button>
                ))}
            </div>
          )}
        </div>

        {/* Command Palette Trigger */}
        {tier === 'large' ? (
          <button
            type="button"
            onClick={() => {
              nativeBridge.haptic('light');
              setCommandPaletteOpen(true);
            }}
            className="h-8 px-2.5 rounded-[9px] bg-surface/80 border border-border text-xs text-muted-foreground hover-surface hover-text-fg inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            title="Command Palette (⌘K)"
          >
            <Search className="w-3.5 h-3.5" />
            <kbd className="font-mono text-[10px]">⌘K</kbd>
          </button>
        ) : (
          <IconButton
            label="Command Palette (⌘K)"
            size="sm"
            onClick={() => {
              nativeBridge.haptic('light');
              setCommandPaletteOpen(true);
            }}
          >
            <Search className="w-4 h-4" />
          </IconButton>
        )}

        {/* Right Inspector Toggle */}
        <IconButton
          label={inspectorOpen ? 'Hide Inspector (⌘I)' : 'Show Inspector (⌘I)'}
          size="sm"
          active={inspectorOpen}
          onClick={() => {
            nativeBridge.haptic('light');
            toggleInspector();
          }}
        >
          <PanelRight className="w-4 h-4" />
        </IconButton>
      </div>
    </header>
  );
}
