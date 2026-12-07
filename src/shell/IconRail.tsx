import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Moon, Settings, Sun, X } from 'lucide-react';
import { useConnectionStore, useUiStore } from '@/state';
import type { TopLevelViewId } from '@/state';
import { nativeBridge } from '@/native/bridge';
import { Badge, StatusDot, cn } from '@/components/ui';
import { OrcaLogo } from '@/components/OrcaLogo';
import type { StatusDotKind } from '@/components/ui';
import {
  ALL_NAV_ITEMS,
  RAIL_NAV_GROUPS,
  isForkFeatureEnabled,
  type NavItemDef,
  type RailNavGroupDef,
} from './navigation';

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

  const [openGroupKey, setOpenGroupKey] = useState<RailNavGroupDef['key'] | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);

  const itemById = useMemo(() => {
    const map = new Map<TopLevelViewId, NavItemDef>();
    for (const item of ALL_NAV_ITEMS) {
      map.set(item.id, item);
    }
    return map;
  }, []);

  const groups = useMemo(() => {
    const flags = featureFlags as unknown as Record<string, boolean>;
    return RAIL_NAV_GROUPS.map((group) => ({
      ...group,
      items: group.itemIds
        .map((id) => itemById.get(id))
        .filter(
          (item): item is NavItemDef =>
            Boolean(item) && isForkFeatureEnabled(flags, item!.flagKey)
        ),
    })).filter((g) => g.items.length > 0);
  }, [featureFlags, itemById]);

  const activeGroup = useMemo(
    () => groups.find((g) => g.key === openGroupKey) ?? null,
    [groups, openGroupKey]
  );

  useEffect(() => {
    if (!openGroupKey) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menuRef.current?.contains(target) && !navRef.current?.contains(target)) {
        setOpenGroupKey(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenGroupKey(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openGroupKey]);

  const isWorkbenchActive = activeView === 'workbench';
  const isSettingsActive = activeView === 'settings';

  return (
    <aside
      aria-label="Primary Navigation"
      className="relative w-[56px] shrink-0 h-full orca-glass border-r border-border flex flex-col items-center py-2.5 pl-safe select-none z-30"
    >
      {/* Workbench Home / Brand Mark */}
      <button
        type="button"
        title="Nexora Workbench (⌘1)"
        aria-label="Workbench"
        aria-current={isWorkbenchActive ? 'page' : undefined}
        onClick={() => {
          nativeBridge.haptic('light');
          setActiveView('workbench');
          setOpenGroupKey(null);
        }}
        className={cn(
          'relative w-10 h-10 mb-3 rounded-[11px] flex items-center justify-center orca-card hover:bg-surface active:scale-[0.96] transition-all cursor-pointer shrink-0 text-foreground',
          isWorkbenchActive && 'ring-1 ring-border-strong'
        )}
      >
        {isWorkbenchActive && (
          <span className="absolute -left-[8px] top-2 bottom-2 w-[3px] rounded-r-full bg-foreground dark:shadow-[0_0_8px_rgba(255,255,255,0.35)]" />
        )}
        <OrcaLogo className="w-[22px] h-[22px]" />
      </button>

      {/* Functional Groups Rail */}
      <nav
        ref={navRef}
        className="flex-1 w-full flex flex-col items-center gap-1.5 overflow-y-auto orca-scroll px-1.5 py-0.5"
      >
        {groups.map((group) => {
          const GroupIcon = group.icon;
          const isOpen = openGroupKey === group.key;
          const containsActive = group.items.some((i) => i.id === activeView);
          return (
            <button
              key={group.key}
              type="button"
              title={`${group.label} — ${group.description}`}
              aria-label={group.label}
              aria-expanded={isOpen}
              aria-haspopup="menu"
              onClick={() => {
                nativeBridge.haptic('light');
                setOpenGroupKey((prev) => (prev === group.key ? null : group.key));
              }}
              className={cn(
                'relative w-10 h-9 rounded-[10px] flex items-center justify-center transition-all duration-150 cursor-pointer shrink-0 active:scale-[0.95]',
                isOpen || containsActive
                  ? 'bg-surface text-foreground border border-transparent [box-shadow:var(--shadow-card),var(--highlight-rim)]'
                  : 'text-muted-foreground border border-transparent hover-surface hover-text-fg'
              )}
            >
              {containsActive && (
                <span className="absolute -left-[7px] top-2 bottom-2 w-[3px] rounded-r-full bg-foreground dark:shadow-[0_0_8px_rgba(255,255,255,0.35)]" />
              )}
              <GroupIcon
                className="w-[18px] h-[18px]"
                strokeWidth={isOpen || containsActive ? 2 : 1.65}
              />
            </button>
          );
        })}
      </nav>

      {/* Bottom Controls: Theme, Connection Status, Settings */}
      <div className="mt-2 pt-2 border-t border-border/70 w-full flex flex-col items-center gap-1 px-1.5 shrink-0">
        <button
          type="button"
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          aria-label="Toggle theme"
          onClick={() => {
            nativeBridge.haptic('light');
            setTheme(theme === 'dark' ? 'light' : 'dark');
          }}
          className="w-10 h-8 rounded-[9px] flex items-center justify-center text-muted-foreground hover-surface hover-text-fg cursor-pointer transition-colors"
        >
          {theme === 'dark' ? (
            <Sun className="w-[16px] h-[16px]" />
          ) : (
            <Moon className="w-[16px] h-[16px]" />
          )}
        </button>

        <div
          title={
            hostInfo?.hostname
              ? `${hostInfo.hostname} (${status})`
              : `Connection: ${status}`
          }
          className="w-10 h-6 flex items-center justify-center"
        >
          <StatusDot kind={dot.kind} pulse={dot.pulse} size="sm" />
        </div>

        <button
          type="button"
          title="Settings"
          aria-label="Settings"
          aria-current={isSettingsActive ? 'page' : undefined}
          onClick={() => {
            nativeBridge.haptic('light');
            setActiveView('settings');
            setOpenGroupKey(null);
          }}
          className={cn(
            'relative w-10 h-9 rounded-[9px] flex items-center justify-center transition-all cursor-pointer active:scale-[0.95]',
            isSettingsActive
              ? 'bg-surface text-foreground border border-transparent [box-shadow:var(--shadow-card),var(--highlight-rim)]'
              : 'text-muted-foreground border border-transparent hover-surface hover-text-fg'
          )}
        >
          {isSettingsActive && (
            <span className="absolute -left-[7px] top-2 bottom-2 w-[3px] rounded-r-full bg-foreground" />
          )}
          <Settings className="w-[17px] h-[17px]" strokeWidth={isSettingsActive ? 2 : 1.65} />
        </button>
      </div>

      {/* Floating Glass Group Popover Menu */}
      {activeGroup && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={activeGroup.label}
          className="fixed left-[62px] top-14 w-[280px] max-w-[calc(100vw-76px)] max-h-[calc(100vh-80px)] overflow-y-auto orca-scroll orca-glass rounded-[16px] border border-border-strong p-3 shadow-[0_18px_48px_rgba(0,0,0,0.42)] z-50 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2 px-1 pb-2 border-b border-border/70">
            <div className="flex items-center gap-2 min-w-0">
              <activeGroup.icon className="w-4 h-4 text-ai-action shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground truncate">
                  {activeGroup.label}
                </div>
                <div className="text-[10.5px] text-muted-foreground truncate">
                  {activeGroup.description}
                </div>
              </div>
            </div>
            <button
              type="button"
              aria-label={`Close ${activeGroup.label} menu`}
              onClick={() => setOpenGroupKey(null)}
              className="p-1 rounded-md text-muted-foreground hover:text-foreground hover-surface cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-1">
            {activeGroup.items.map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.id;
              const isCustom = item.id.startsWith('fork:') || item.isCustom;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    nativeBridge.haptic('light');
                    setActiveView(item.id);
                    setOpenGroupKey(null);
                  }}
                  className={cn(
                    'w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] text-left transition-all cursor-pointer',
                    isActive
                      ? 'bg-card text-foreground border border-ai-action/35 [box-shadow:var(--highlight-rim)]'
                      : 'text-foreground/90 border border-transparent hover-surface'
                  )}
                >
                  <span
                    className={cn(
                      'w-7 h-7 rounded-[8px] flex items-center justify-center shrink-0 border',
                      isActive
                        ? 'bg-ai-action/15 text-ai-action border-ai-action/30'
                        : 'bg-surface/80 text-muted-foreground border-border/60'
                    )}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-medium truncate">{item.label}</span>
                      {isCustom && (
                        <Badge variant="ai" className="text-[9.5px] py-0 px-1.5 shrink-0">
                          Custom
                        </Badge>
                      )}
                      {item.shortcut && (
                        <span className="ml-auto text-[10px] font-mono text-muted-foreground shrink-0">
                          {item.shortcut}
                        </span>
                      )}
                    </div>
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
      )}
    </aside>
  );
}
