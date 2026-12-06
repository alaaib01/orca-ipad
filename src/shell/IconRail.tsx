import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { useConnectionStore, useUiStore } from '@/state';
import { nativeBridge } from '@/native/bridge';
import { StatusDot, cn } from '@/components/ui';
import type { StatusDotKind } from '@/components/ui';
import { CORE_NAV_ITEMS } from './navigation';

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

  const status = useConnectionStore((s) => s.status);
  const hostInfo = useConnectionStore((s) => s.hostInfo);
  const dot = connectionToDot(status);

  const primaryItems = CORE_NAV_ITEMS.filter((i) => i.id !== 'settings');
  const settingsItem = CORE_NAV_ITEMS.find((i) => i.id === 'settings')!;
  const SettingsIcon = settingsItem.icon;

  return (
    <aside
      aria-label="Primary Navigation"
      className="w-[52px] shrink-0 h-full bg-sidebar border-r border-border flex flex-col items-center py-2 pl-safe select-none"
    >
      {/* Orca logo mark */}
      <button
        type="button"
        title="Orca Workbench"
        onClick={() => {
          nativeBridge.haptic('light');
          setActiveView('workbench');
        }}
        className="w-9 h-9 mb-2 rounded-lg flex items-center justify-center bg-card border border-border hover-surface cursor-pointer shrink-0"
      >
        <img src="/logo.svg" alt="Orca" className="w-5 h-5 dark:invert" />
      </button>

      {/* Core view icons */}
      <nav className="flex-1 w-full flex flex-col items-center gap-1 overflow-y-auto orca-scroll px-1.5 py-0.5">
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
              }}
              className={cn(
                'relative w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer shrink-0',
                isActive
                  ? 'bg-muted text-foreground'
                  : 'text-muted-foreground hover-surface hover-text-fg'
              )}
            >
              {isActive && (
                <span className="absolute -left-1.5 top-2 bottom-2 w-[2.5px] rounded-r bg-foreground" />
              )}
              <Icon className="w-[18px] h-[18px]" strokeWidth={isActive ? 2.1 : 1.75} />
            </button>
          );
        })}
      </nav>

      {/* Bottom utilities */}
      <div className="flex flex-col items-center gap-1.5 pt-2 border-t border-border/70 w-full px-1.5 pb-safe">
        <button
          type="button"
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          aria-label="Toggle theme"
          onClick={() => {
            nativeBridge.haptic('light');
            setTheme(theme === 'dark' ? 'light' : 'dark');
          }}
          className="w-9 h-9 rounded-lg flex items-center justify-center text-muted-foreground hover-surface hover-text-fg cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-[17px] h-[17px]" /> : <Moon className="w-[17px] h-[17px]" />}
        </button>

        <button
          type="button"
          title="Settings"
          aria-label="Settings"
          aria-current={activeView === 'settings' ? 'page' : undefined}
          onClick={() => {
            nativeBridge.haptic('light');
            setActiveView('settings');
          }}
          className={cn(
            'relative w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer',
            activeView === 'settings'
              ? 'bg-muted text-foreground'
              : 'text-muted-foreground hover-surface hover-text-fg'
          )}
        >
          {activeView === 'settings' && (
            <span className="absolute -left-1.5 top-2 bottom-2 w-[2.5px] rounded-r bg-foreground" />
          )}
          <SettingsIcon className="w-[18px] h-[18px]" />
        </button>

        <div
          title={`Host: ${hostInfo?.hostname ?? 'Remote Orca'} (${status})`}
          className="w-9 h-7 flex items-center justify-center"
        >
          <StatusDot kind={dot.kind} pulse={dot.pulse} size="md" />
        </div>
      </div>
    </aside>
  );
}
