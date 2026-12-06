import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Layers, Moon, Sparkles, Sun, X } from 'lucide-react';
import { useConnectionStore, useUiStore } from '@/state';
import type { TopLevelViewId } from '@/state';
import { nativeBridge } from '@/native/bridge';
import { Badge, StatusDot, cn } from '@/components/ui';
import { OrcaLogo } from '@/components/OrcaLogo';
import type { StatusDotKind } from '@/components/ui';
import {
  CORE_NAV_ITEMS,
  FORK_NAV_GROUPS,
  isForkFeatureEnabled,
} from './navigation';
import type { NavItemDef } from './navigation';

const FLAGSHIP_FORK_IDS: TopLevelViewId[] = [
  'fork:git-control',
  'fork:plans',
  'fork:orchestra',
  'fork:usage',
];

function connectionToDot(status: string): { kind: StatusDotKind; pulse: boolean } {
  switch (status) {
    case 'connected':
      return { kind: 'connected', pulse: false };
    case 'connecting':
    case 'authenticating':
    case 'reconnecting':
      return { kind: 'working', pulse: true };
    case 'error':
      return { kind: 'error', pulse: false };
    default:
      return { kind: 'idle', pulse: false };
  }
}

export function IconRail() {
  const activeView = useUiStore((s) => s.activeView);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const featureFlags = useUiStore((s) => s.featureFlags);

  const status = useConnectionStore((s) => s.status);
  const hostInfo = useConnectionStore((s) => s.hostInfo);
  const dot = connectionToDot(status);

  const [forkMenuOpen, setForkMenuOpen] = useState(false);
  const forkMenuRef = useRef<HTMLDivElement>(null);
  const forkTriggerRef = useRef<HTMLButtonElement>(null);

  const primaryItems = useMemo(
    () => CORE_NAV_ITEMS.filter((i) => i.id !== 'settings'),
    []
  );
  const settingsItem = CORE_NAV_ITEMS.find((i) => i.id === 'settings')!;
  const SettingsIcon = settingsItem.icon;

  const enabledForkGroups = useMemo(
    () =>
      FORK_NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter((item) =>
          isForkFeatureEnabled(
            featureFlags as unknown as Record<string, boolean>,
            item.flagKey
          )
        ),
      })).filter((g) => g.items.length > 0),
    [featureFlags]
  );

  const flagshipForkItems = useMemo(() => {
    const allFork = enabledForkGroups.flatMap((g) => g.items);
    const byId = new Map<TopLevelViewId, NavItemDef>(allFork.map((i) => [i.id, i]));
    return FLAGSHIP_FORK_IDS.map((id) => byId.get(id)).filter(
      (item): item is NavItemDef => Boolean(item)
    );
  }, [enabledForkGroups]);

  const totalForkCount = useMemo(
    () => enabledForkGroups.reduce((acc, g) => acc + g.items.length, 0),
    [enabledForkGroups]
  );

  const isAnyNonFlagshipForkActive =
    activeView.startsWith('fork:') && !FLAGSHIP_FORK_IDS.includes(activeView);

  useEffect(() => {
    if (!forkMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        !forkMenuRef.current?.contains(target) &&
        !forkTriggerRef.current?.contains(target)
      ) {
        setForkMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setForkMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [forkMenuOpen]);

  return (
    <aside
      aria-label="Primary Navigation"
      className="relative w-[56px] shrink-0 h-full orca-glass border-r border-border flex flex-col items-center py-2.5 pl-safe select-none z-30"
    >
      {/* Orca Brand Mark with Subtle Sheen */}
      <button
        type="button"
        title="Orca Workbench (⌘1)"
        onClick={() => {
          nativeBridge.haptic('light');
          setActiveView('workbench');
          setForkMenuOpen(false);
        }}
        className="w-10 h-10 mb-2.5 rounded-[11px] flex items-center justify-center bg-card border border-border [box-shadow:var(--shadow-card),var(--highlight-rim)] hover:bg-surface active:scale-[0.96] transition-all cursor-pointer shrink-0 text-foreground"
      >
        <OrcaLogo className="w-[22px] h-[22px]" />
      </button>

      {/* Scrollable Core + Flagship Fork Rail */}
      <nav className="flex-1 w-full flex flex-col items-center gap-0.5 overflow-y-auto orca-scroll px-1.5 py-0.5">
        {primaryItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              title={item.shortcut ? `${item.label} (${item.shortcut})` : item.label}
              aria-label={item.label}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => {
                nativeBridge.haptic('light');
                setActiveView(item.id);
                setForkMenuOpen(false);
              }}
              className={cn(
                'relative w-10 h-8 rounded-[9px] flex items-center justify-center transition-all duration-150 cursor-pointer shrink-0 active:scale-[0.95]',
                isActive
                  ? 'bg-surface text-foreground border border-border [box-shadow:var(--shadow-card),var(--highlight-rim)]'
                  : 'text-muted-foreground border border-transparent hover-surface hover-text-fg'
              )}
            >
              {isActive && (
                <span className="absolute -left-[7px] top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-foreground shadow-[0_0_8px_rgba(255,255,255,0.45)]" />
              )}
              <Icon className="w-[17px] h-[17px]" strokeWidth={isActive ? 2.1 : 1.75} />
            </button>
          );
        })}

        {/* First-Class Private Fork Section Divider */}
        {totalForkCount > 0 && (
          <>
            <div className="w-full flex flex-col items-center gap-1 pt-1.5 pb-0.5">
              <div className="w-7 h-px bg-border" />
              <span className="text-[8.5px] font-semibold uppercase tracking-[0.12em] text-ai-action/90">
                FORK
              </span>
            </div>

            {/* Fork Studio All-10 Popover Trigger (pinned prominently above shortcuts) */}
            <button
              ref={forkTriggerRef}
              type="button"
              title={`All ${totalForkCount} Fork Studio Pages`}
              aria-label="Open Fork Studio Menu"
              aria-expanded={forkMenuOpen}
              onClick={() => {
                nativeBridge.haptic('light');
                setForkMenuOpen((o) => !o);
              }}
              className={cn(
                'relative w-10 h-8 rounded-[9px] flex items-center justify-center transition-all duration-150 cursor-pointer shrink-0 active:scale-[0.95]',
                forkMenuOpen || isAnyNonFlagshipForkActive
                  ? 'bg-ai-action/16 text-ai-action border border-ai-action/35 [box-shadow:var(--highlight-rim)]'
                  : 'text-ai-action/85 border border-transparent hover-surface hover:text-ai-action'
              )}
            >
              {isAnyNonFlagshipForkActive && (
                <span className="absolute -left-[7px] top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-ai-action shadow-[0_0_8px_rgba(167,139,250,0.65)]" />
              )}
              <Layers className="w-[16px] h-[16px]" strokeWidth={2} />
              <span className="absolute top-1 right-1.5 w-1.5 h-1.5 rounded-full bg-ai-action" />
            </button>

            {/* 4 Flagship 1-Tap Fork Hubs */}
            {flagshipForkItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={`${item.label} — ${item.description ?? 'Private Fork Studio'}`}
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => {
                    nativeBridge.haptic('light');
                    setActiveView(item.id);
                    setForkMenuOpen(false);
                  }}
                  className={cn(
                    'relative w-10 h-8 rounded-[9px] flex items-center justify-center transition-all duration-150 cursor-pointer shrink-0 active:scale-[0.95]',
                    isActive
                      ? 'bg-ai-action/14 text-ai-action border border-ai-action/30 [box-shadow:var(--highlight-rim)]'
                      : 'text-muted-foreground border border-transparent hover-surface hover-text-fg'
                  )}
                >
                  {isActive && (
                    <span className="absolute -left-[7px] top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-ai-action shadow-[0_0_8px_rgba(167,139,250,0.65)]" />
                  )}
                  <Icon className="w-[16px] h-[16px]" strokeWidth={isActive ? 2.1 : 1.75} />
                </button>
              );
            })}
          </>
        )}
      </nav>

      {/* Bottom Utilities */}
      <div className="flex flex-col items-center gap-1.5 pt-2 border-t border-border/80 w-full px-1.5 pb-safe">
        <button
          type="button"
          title={theme === 'dark' ? 'Switch to Paper Light theme' : 'Switch to Obsidian Dark theme'}
          aria-label="Toggle theme"
          onClick={() => {
            nativeBridge.haptic('light');
            setTheme(theme === 'dark' ? 'light' : 'dark');
          }}
          className="w-10 h-9 rounded-[10px] flex items-center justify-center text-muted-foreground hover-surface hover-text-fg active:scale-[0.95] transition-all cursor-pointer"
        >
          {theme === 'dark' ? (
            <Sun className="w-[17px] h-[17px]" />
          ) : (
            <Moon className="w-[17px] h-[17px]" />
          )}
        </button>

        <button
          type="button"
          title="Settings"
          aria-label="Settings"
          aria-current={activeView === 'settings' ? 'page' : undefined}
          onClick={() => {
            nativeBridge.haptic('light');
            setActiveView('settings');
            setForkMenuOpen(false);
          }}
          className={cn(
            'relative w-10 h-9 rounded-[10px] flex items-center justify-center transition-all duration-150 cursor-pointer active:scale-[0.95]',
            activeView === 'settings'
              ? 'bg-surface text-foreground border border-border [box-shadow:var(--shadow-card),var(--highlight-rim)]'
              : 'text-muted-foreground border border-transparent hover-surface hover-text-fg'
          )}
        >
          {activeView === 'settings' && (
            <span className="absolute -left-[7px] top-2 bottom-2 w-[3px] rounded-r-full bg-foreground" />
          )}
          <SettingsIcon className="w-[17px] h-[17px]" strokeWidth={activeView === 'settings' ? 2.1 : 1.75} />
        </button>

        <div
          title={`Host: ${hostInfo?.hostname ?? 'Remote Orca'} (${status})`}
          className="w-10 h-6 flex items-center justify-center"
        >
          <StatusDot kind={dot.kind} pulse={dot.pulse} size="sm" />
        </div>
      </div>

      {/* Floating Glass Fork Studio Popover (All 10 Private Fork Pages) */}
      {forkMenuOpen && (
        <div
          ref={forkMenuRef}
          role="dialog"
          aria-label="Private Fork Studio"
          className="fixed left-[64px] top-12 bottom-4 w-[316px] max-h-[calc(100vh-64px)] rounded-2xl orca-popover z-50 flex flex-col overflow-hidden animate-orca-in"
        >
          <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border bg-sidebar/50 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-6 h-6 rounded-[7px] bg-ai-action/15 border border-ai-action/30 flex items-center justify-center text-ai-action shrink-0">
                <Sparkles className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold tracking-tight text-foreground">
                    Fork Studio
                  </span>
                  <Badge variant="ai" className="text-[9.5px] px-1.5 py-0 orca-tabular">
                    {totalForkCount}
                  </Badge>
                </div>
                <p className="text-[10.5px] text-muted-foreground truncate">
                  Workflows, Agent Tools &amp; Engineering
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close Fork Studio menu"
              onClick={() => setForkMenuOpen(false)}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover-surface hover-text-fg cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto orca-scroll overscroll-contain p-2.5 space-y-3">
            {enabledForkGroups.map((group) => (
              <div key={group.key} className="space-y-1">
                <div className="flex items-center justify-between px-2 pb-0.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {group.label}
                  </span>
                  <span className="text-[10px] text-muted-foreground/70 orca-tabular">
                    {group.items.length}
                  </span>
                </div>
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeView === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          nativeBridge.haptic('light');
                          setActiveView(item.id);
                          setForkMenuOpen(false);
                        }}
                        className={cn(
                          'w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] text-left transition-colors cursor-pointer',
                          isActive
                            ? 'bg-ai-action/14 text-foreground border border-ai-action/25'
                            : 'text-foreground/90 border border-transparent hover-surface'
                        )}
                      >
                        <span
                          className={cn(
                            'w-7 h-7 rounded-[7px] flex items-center justify-center shrink-0 border',
                            isActive
                              ? 'bg-ai-action/20 border-ai-action/30 text-ai-action'
                              : 'bg-surface border-border text-muted-foreground'
                          )}
                        >
                          <Icon className="w-3.5 h-3.5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium truncate">{item.label}</div>
                          {item.description && (
                            <div className="text-[10.5px] text-muted-foreground truncate">
                              {item.description}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
