import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  ChevronDown,
  GitBranch,
  PanelLeft,
  PanelRight,
  PlugZap,
  PowerOff,
  RefreshCw,
  Search,
  Server,
  Terminal,
  Unlink,
} from 'lucide-react';
import {
  useConnectionStore,
  useUiStore,
  useWorkbenchStore,
  useWorkspaceStore,
} from '@/state';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, IconButton, StatusDot, cn } from '@/components/ui';
import type { StatusDotKind } from '@/components/ui';
import { getNavItem } from './navigation';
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
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);

  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);
  const activeWorktree = worktrees.find((w) => w.id === activeWorktreeId);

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
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!hostMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!popoverRef.current?.contains(e.target as Node)) {
        setHostMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [hostMenuOpen]);

  const navItem = getNavItem(activeView);
  const conn = getConnectionDisplay(status);
  const hostLabel =
    hostInfo?.hostname ||
    pairing?.hostDescriptor?.hostname ||
    pairing?.endpoint?.replace(/^wss?:\/\//, '').split('/')[0] ||
    'Remote Orca';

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

  const handleNewAgent = () => {
    nativeBridge.haptic('light');
    setActiveView('workbench');
    openTab({
      kind: 'agent-session',
      title: activeWorktree?.branch ? `agent · ${activeWorktree.branch}` : 'AI Agent',
      worktreeId: activeWorktreeId ?? undefined,
      cwd: activeWorktreePath ?? undefined,
    });
  };

  return (
    <header className="h-11 min-h-[44px] bg-sidebar border-b border-border px-2.5 flex items-center justify-between gap-2 shrink-0 select-none z-20">
      {/* Left: Sidebar toggle + Active title / worktree */}
      <div className="flex items-center gap-1.5 min-w-0">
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

        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[13px] font-semibold tracking-tight text-foreground truncate">
            {activeView === 'workbench'
              ? activeWorktree?.name || activeWorktree?.branch || 'Workbench'
              : navItem?.label ?? 'Orca'}
          </span>
          {activeView === 'workbench' && activeWorktree?.branch && tier !== 'compact' && (
            <Badge variant="outline" className="font-mono text-[10.5px] max-w-[180px] truncate">
              <GitBranch className="w-3 h-3 shrink-0" />
              <span className="truncate">{activeWorktree.branch}</span>
            </Badge>
          )}
        </div>
      </div>

      {/* Right: Connection pill + Quick actions + Inspector toggle */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Single-host Connection Pill + Popover */}
        <div className="relative" ref={popoverRef}>
          <button
            type="button"
            onClick={() => {
              nativeBridge.haptic('light');
              setHostMenuOpen((o) => !o);
            }}
            className={cn(
              'h-8 px-2.5 rounded-lg border border-border bg-card flex items-center gap-2 text-xs cursor-pointer hover-surface transition-colors',
              status === 'error' && 'border-destructive/40 bg-destructive/10'
            )}
          >
            <StatusDot kind={conn.dot} pulse={conn.pulse} size="xs" />
            <span className="font-medium text-foreground max-w-[120px] sm:max-w-[160px] truncate">
              {hostLabel}
            </span>
            {status === 'connected' && latencyMs !== null && tier !== 'compact' && (
              <span className="font-mono text-[10.5px] text-muted-foreground">{latencyMs}ms</span>
            )}
            <ChevronDown className="w-3 h-3 text-muted-foreground shrink-0" />
          </button>

          {hostMenuOpen && (
            <div className="absolute right-0 mt-1.5 w-72 rounded-xl border border-border bg-floating-surface backdrop-blur-xl shadow-2xl p-3 space-y-3 z-50">
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-surface border border-border flex items-center justify-center shrink-0">
                  <Server className="w-4 h-4 text-muted-foreground" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold text-foreground truncate">{hostLabel}</span>
                    <StatusDot kind={conn.dot} pulse={conn.pulse} size="xs" />
                  </div>
                  <div className="text-[11px] text-muted-foreground truncate font-mono mt-0.5">
                    {pairing?.endpoint ?? 'No endpoint'}
                  </div>
                  <div className="flex items-center gap-2 mt-1 text-[10.5px] text-muted-foreground">
                    <span>{conn.label}</span>
                    {latencyMs !== null && <span>· {latencyMs}ms</span>}
                    {hostInfo?.platform && <span>· {hostInfo.platform}</span>}
                  </div>
                </div>
              </div>

              {lastError && (
                <div className="text-[11px] text-destructive bg-destructive/10 border border-destructive/25 rounded-md px-2.5 py-1.5 break-words">
                  {lastError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-border">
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
                {status === 'connected' || status === 'connecting' || status === 'reconnecting' ? (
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
                className="w-full flex items-center justify-center gap-1.5 h-7 rounded-md text-[11.5px] font-medium text-destructive hover:bg-destructive/10 cursor-pointer transition-colors"
              >
                <Unlink className="w-3.5 h-3.5" />
                <span>Unpair Remote Host</span>
              </button>
            </div>
          )}
        </div>

        {/* + Terminal & + Agent */}
        {tier !== 'compact' ? (
          <>
            <Button
              size="sm"
              variant="secondary"
              icon={<Terminal className="w-3.5 h-3.5" />}
              onClick={handleNewTerminal}
            >
              Terminal
            </Button>
            <Button
              size="sm"
              variant="secondary"
              icon={<Bot className="w-3.5 h-3.5 text-ai-action" />}
              onClick={handleNewAgent}
            >
              Agent
            </Button>
          </>
        ) : (
          <>
            <IconButton label="New Terminal" size="sm" onClick={handleNewTerminal}>
              <Terminal className="w-4 h-4" />
            </IconButton>
            <IconButton label="New AI Agent" size="sm" onClick={handleNewAgent}>
              <Bot className="w-4 h-4 text-ai-action" />
            </IconButton>
          </>
        )}

        {/* Command Palette */}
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
