import React, { useEffect, useRef, useState } from 'react';
import { useHandsFreeStore } from '@/components/handsfree/HandsFreeSupervisor';
import {
  AlertTriangle,
  ArrowLeft,
  Headphones,
  Bot,
  ChevronDown,
  ChevronRight,
  GitBranch,
  Lock,
  MessageSquare,
  PanelLeft,
  PanelRight,
  PlugZap,
  Plus,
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
import { RAIL_NAV_GROUPS, getNavItem } from './navigation';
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
      return { label: 'Connected', dot: 'connected', pulse: false };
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
  const handsFree = useHandsFreeStore((s) => s.enabled);
  const setHandsFree = useHandsFreeStore((s) => s.setEnabled);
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
  const [launchMenu, setLaunchMenu] = useState<'root' | 'tui' | 'chat' | null>(null);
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
  // Crumb group mirrors the rail group the page actually lives in.
  const forkGroup = RAIL_NAV_GROUPS.find((g) => g.itemIds.includes(activeView));

  const conn = getConnectionDisplay(status);
  const hostLabel =
    hostInfo?.hostname ||
    pairing?.hostDescriptor?.hostname ||
    pairing?.hostLabel ||
    pairing?.endpoint?.replace(/^wss?:\/\//, '').split('/')[0] ||
    'Remote Nexora';

  const isE2ee = Boolean(pairing?.publicKeyB64);
  const isMobileScope = pairing?.scope === 'mobile';

  const handleNewTerminal = () => {
    nativeBridge.haptic('light');
    setLaunchMenu(null);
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
    <header className="relative z-[35] h-12 min-h-12 bg-sidebar border-b border-border/70 px-2.5 flex items-center justify-between gap-2 shrink-0 select-none">
      {/* Left: Sidebar toggle + Breadcrumb Hierarchy */}
      <div className="flex flex-1 items-center gap-2 min-w-0">
        <IconButton
          label={sidebarOpen ? 'Hide sidebar (⌘B)' : 'Show sidebar (⌘B)'}
          size="sm"
          active={sidebarOpen && tier === 'compact'}
          aria-expanded={sidebarOpen}
          className="pointer-coarse:h-11 pointer-coarse:w-11"
          onClick={() => {
            nativeBridge.haptic('light');
            toggleSidebar();
          }}
        >
          <PanelLeft className="w-4 h-4" />
        </IconButton>

        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-1.5 min-w-0 flex-1 text-[13px]"
        >
          {activeView !== 'workbench' && tier === 'large' && <>
            <button type="button" onClick={() => { nativeBridge.haptic('light'); setActiveView('workbench'); }} className="text-muted-foreground hover-text-fg font-medium cursor-pointer shrink-0">Workbench</button>
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/55 shrink-0" />
          </>}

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
                  <span title={activeWorktree.branch} className="inline-flex items-center gap-1 min-w-0 max-w-[12rem] text-[11px] text-muted-foreground">
                    <GitBranch className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{activeWorktree.branch}</span>
                  </span>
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
                {navItem?.label ?? 'Workspace'}
              </span>
            </div>
          ) : (
            <span className="font-semibold tracking-tight text-foreground truncate">
              {navItem?.label ?? 'Nexora'}
            </span>
          )}
        </nav>
      </div>

      {/* Right: Scope warning + Live Host Pill + Grouped Action Pill + ⌘K + Inspector */}
      <div className="flex items-center gap-1 shrink-0">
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
              className="h-8 pointer-coarse:h-11 pointer-coarse:min-w-11 px-1.5 rounded-md text-warning-text flex items-center justify-center gap-1.5 text-[11.5px] font-medium cursor-pointer hover-surface"
              title="Limited mobile scope — runtime pairing unlocks all Fork Studio pages & write actions"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              {tier === 'large' && <span>Limited access</span>}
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
              setLaunchMenu(null);
            }}
            aria-label={`Remote host · ${conn.label}`}
            aria-expanded={hostMenuOpen}
            aria-haspopup="dialog"
            title={`${hostLabel} · ${conn.label}${latencyMs !== null && status === 'connected' ? ` · ${latencyMs} ms` : ''}`}
            className={cn(
              'h-8 pointer-coarse:h-11 pointer-coarse:min-w-11 px-1.5 rounded-md flex items-center justify-center gap-1.5 text-xs cursor-pointer hover-surface transition-colors whitespace-nowrap',
              hostMenuOpen && 'bg-surface',
              status === 'error' ? 'text-destructive' : 'text-muted-foreground'
            )}
          >
            <StatusDot kind={conn.dot} pulse={conn.pulse} size="xs" />
            {tier !== 'compact' && <span>{status === 'connected' ? 'Remote' : conn.label}</span>}
            {tier === 'large' && isE2ee && <Lock className="w-3 h-3 text-muted-foreground shrink-0" aria-label="End-to-end encrypted" />}
            <ChevronDown className="w-3 h-3 text-muted-foreground shrink-0" />
          </button>

          {hostMenuOpen && (
            <div role="dialog" aria-label="Remote host details" className="absolute right-0 mt-2 w-[min(20rem,calc(100vw-1rem))] max-h-[70vh] overflow-y-auto rounded-xl bg-card border border-border shadow-lg p-3.5 space-y-3 z-50">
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

        <span className="h-5 w-px bg-border/80 mx-1 shrink-0" aria-hidden />

        {/* New chat is an action, not a selected navigation tab. All launch variants remain available. */}
        <div className="relative" ref={launchMenuRef}>
          <div className="inline-flex items-center rounded-lg border border-border bg-card overflow-hidden">
            <button type="button" onClick={() => handleNewAgent()} aria-label="New agent chat" title="New chat with the default provider"
              className="h-8 pointer-coarse:h-11 pointer-coarse:min-w-11 px-2 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-foreground hover-surface cursor-pointer whitespace-nowrap">
              <Plus className="w-4 h-4 text-ai-action" />
              {tier !== 'compact' && <span>New chat</span>}
            </button>
            <button type="button" aria-label="Choose what to launch" aria-expanded={launchMenu !== null} aria-haspopup="dialog" title="New shell, agent terminal or chat"
              onClick={() => { nativeBridge.haptic('light'); setHostMenuOpen(false); setScopeInfoOpen(false); setLaunchMenu((menu) => menu ? null : 'root'); }}
              className={cn('h-8 pointer-coarse:h-11 w-7 pointer-coarse:w-11 border-l border-border/70 inline-flex items-center justify-center text-muted-foreground hover-surface cursor-pointer', launchMenu && 'bg-surface text-foreground')}>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </div>
          {launchMenu && <div role="dialog" aria-label="Launch workspace item" className="absolute right-0 mt-2 w-[min(17rem,calc(100vw-1rem))] max-h-[70vh] overflow-y-auto bg-card border border-border shadow-lg rounded-xl p-1.5 z-50">
            {launchMenu === 'root' ? <>
              <p className="px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">New workspace item</p>
              <button type="button" onClick={handleNewTerminal} className="w-full flex items-center gap-2 rounded-md text-xs px-2.5 py-2 pointer-coarse:min-h-11 hover-surface cursor-pointer text-left">
                <Terminal className="w-4 h-4 text-muted-foreground shrink-0" />
                <span className="flex-1">Shell terminal</span><kbd className="text-[10px] text-muted-foreground">⌘T</kbd>
              </button>
              {(['tui', 'chat'] as const).map((kind) => <div key={kind} className="flex items-center">
                <button type="button" onClick={() => kind === 'tui' ? handleNewAgentTerminal() : handleNewAgent()} className="min-w-0 flex-1 flex items-center gap-2 rounded-md text-xs px-2.5 py-2 pointer-coarse:min-h-11 hover-surface cursor-pointer text-left">
                  {kind === 'tui' ? <Sparkles className="w-4 h-4 text-ai-action shrink-0" /> : <MessageSquare className="w-4 h-4 text-ai-action shrink-0" />}
                  <span>{kind === 'tui' ? 'Agent terminal' : 'Agent chat'}</span>
                </button>
                <button type="button" aria-label={`Choose provider for agent ${kind === 'tui' ? 'terminal' : 'chat'}`} title="Choose provider" onClick={() => setLaunchMenu(kind)} className="w-8 h-8 pointer-coarse:h-11 pointer-coarse:w-11 flex items-center justify-center text-muted-foreground hover-surface rounded-md cursor-pointer"><ChevronRight className="w-4 h-4" /></button>
              </div>)}
            </> : <>
              <div className="flex items-center gap-1 px-1 py-1 border-b border-border/70 mb-1">
                <IconButton label="Back to launch options" size="xs" className="pointer-coarse:h-11 pointer-coarse:w-11" onClick={() => setLaunchMenu('root')}><ArrowLeft className="w-3.5 h-3.5" /></IconButton>
                <span className="flex-1 text-xs font-medium">{launchMenu === 'tui' ? 'Agent terminal' : 'Agent chat'}</span>
                <IconButton label="Refresh connected providers" size="xs" className="pointer-coarse:h-11 pointer-coarse:w-11" onClick={() => void aiCatalog.refreshProviders({ forceRefresh: true, worktreeId: activeWorktreeId ?? undefined })}><RefreshCw className={cn('w-3.5 h-3.5', aiCatalog.loadingProviders && 'animate-spin')} /></IconButton>
              </div>
              <button type="button" onClick={() => launchMenu === 'tui' ? handleNewAgentTerminal() : handleNewAgent()} className="w-full flex items-center gap-2 px-2.5 py-2 pointer-coarse:min-h-11 rounded-md hover-surface cursor-pointer text-xs text-left">
                <Sparkles className="w-4 h-4 text-ai-action shrink-0" />Use default provider
              </button>
              {aiCatalog.providers.filter((provider) => !provider.disabled).map((provider) => (
                <button key={provider.id} type="button" onClick={() => launchMenu === 'tui' ? handleNewAgentTerminal(provider.id) : handleNewAgent(provider.id)}
                  className="w-full flex items-center gap-2 px-2.5 py-2 pointer-coarse:min-h-11 rounded-md text-left hover-surface cursor-pointer">
                  <Bot className="w-4 h-4 shrink-0" style={{color: provider.color}} />
                  <span className="min-w-0 flex-1"><span className="block text-xs font-medium truncate">{provider.label}</span><span className="block text-[10px] text-muted-foreground truncate">{provider.accountLabel || (provider.connected ? 'Connected' : provider.installed ? 'CLI ready' : 'Available')}</span></span>
                  {provider.plan && <span className="text-[10px] text-muted-foreground shrink-0">{provider.plan}</span>}
                </button>
              ))}
              {aiCatalog.providers.length === 0 && <p className="px-2.5 py-2 text-xs text-muted-foreground">{aiCatalog.loadingProviders ? 'Loading providers…' : 'No connected providers reported.'}</p>}
            </>}
          </div>}
        </div>

        {/* Command Palette Trigger */}
        {tier === 'large' ? (
          <button
            type="button"
            onClick={() => {
              nativeBridge.haptic('light');
              setCommandPaletteOpen(true);
            }}
            className="h-8 pointer-coarse:h-11 pointer-coarse:min-w-11 px-1.5 rounded-md text-xs text-muted-foreground hover-surface hover-text-fg inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            title="Command Palette (⌘K)"
          >
            <Search className="w-3.5 h-3.5" />
            <kbd className="font-mono text-[10px]">⌘K</kbd>
          </button>
        ) : (
          <IconButton
            label="Command Palette (⌘K)"
            size="sm"
            className="pointer-coarse:h-11 pointer-coarse:w-11"
            onClick={() => {
              nativeBridge.haptic('light');
              setCommandPaletteOpen(true);
            }}
          >
            <Search className="w-4 h-4" />
          </IconButton>
        )}

        {/* Hands-free supervisor: reads waiting agents aloud and takes spoken answers */}
        <IconButton
          label={handsFree ? 'Turn hands-free off' : 'Hands-free: hear and answer waiting agents'}
          size="sm"
          active={handsFree}
          aria-pressed={handsFree}
          className="pointer-coarse:h-11 pointer-coarse:w-11"
          onClick={() => {
            nativeBridge.haptic('light');
            setHandsFree(!handsFree);
          }}
        >
          <Headphones className="w-4 h-4" />
        </IconButton>

        {/* Right Inspector Toggle */}
        <IconButton
          label={inspectorOpen ? 'Hide Inspector (⌘I)' : 'Show Inspector (⌘I)'}
          size="sm"
          active={inspectorOpen}
          aria-expanded={inspectorOpen}
          className="pointer-coarse:h-11 pointer-coarse:w-11"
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
