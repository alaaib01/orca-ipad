import React, { Suspense, lazy, useEffect } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import {
  useConnectionStore,
  useHostSessionSync,
  useUiStore,
  useWorkbenchStore,
  useWorkspaceLiveRefresh,
  useWorkspaceStore,
} from '@/state';
import type { TopLevelViewId } from '@/state';
import { ensureClaudeChromeDefault } from '@/state/claudeChromeDefault';
import { nativeBridge } from '@/native/bridge';
import type { HardwareShortcutEvent } from '@/native/bridge';
import { loadPushPrefs, syncPushRegistrationWithHost } from '@/native/push';
import { CommandPalette } from '@/components/CommandPalette';
import { DesktopPetOverlay } from '@/components/pet/DesktopPetOverlay';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { usePlanRunWatcher } from '@/pages/fork/plans/usePlanRunWatcher';
import { HandsFreeSupervisor } from '@/components/handsfree/HandsFreeSupervisor';
import { AwayDigestSheet } from '@/components/away/AwayDigestSheet';
import { Button, LoadingState, StatusDot } from '@/components/ui';
import { BottomStatusBar } from './BottomStatusBar';
import { ContextSidebar } from './ContextSidebar';
import { IconRail } from './IconRail';
import { RightInspector } from './RightInspector';
import { TopBar } from './TopBar';
import { WorkbenchLayout } from './WorkbenchLayout';
import { useViewportTier } from './useViewportTier';

// Lazy-loaded Core Pages
const WorktreeManagerPage = lazy(() => import('@/pages/core/WorktreeManagerPage').then((m) => ({ default: m.WorktreeManagerPage })));
const SessionsPage = lazy(() => import('@/pages/core/SessionsPage').then((m) => ({ default: m.SessionsPage })));
const TasksPage = lazy(() => import('@/pages/core/TasksPage').then((m) => ({ default: m.TasksPage })));
const ActivityPage = lazy(() => import('@/pages/core/ActivityPage').then((m) => ({ default: m.ActivityPage })));
const AutomationsPage = lazy(() => import('@/pages/core/AutomationsPage').then((m) => ({ default: m.AutomationsPage })));
const ArtifactsPage = lazy(() => import('@/pages/core/ArtifactsPage').then((m) => ({ default: m.ArtifactsPage })));
const SkillsPage = lazy(() => import('@/pages/core/SkillsPage').then((m) => ({ default: m.SkillsPage })));
const PluginsPage = lazy(() => import('@/pages/core/PluginsPage').then((m) => ({ default: m.PluginsPage })));
const SpacePage = lazy(() => import('@/pages/core/SpacePage').then((m) => ({ default: m.SpacePage })));
const MonitorPage = lazy(() => import('@/pages/core/MonitorPage').then((m) => ({ default: m.MonitorPage })));
const AgentSetupPage = lazy(() => import('@/pages/core/AgentSetupPage').then((m) => ({ default: m.AgentSetupPage })));
const ReviewDeckPage = lazy(() =>
  import('@/pages/core/review/ReviewDeckPage').then((m) => ({ default: m.ReviewDeckPage })),
);
const BotsPage = lazy(() => import('@/pages/core/BotsPage').then((m) => ({ default: m.BotsPage })));
const SettingsPage = lazy(() => import('@/pages/core/SettingsPage').then((m) => ({ default: m.SettingsPage })));

// Lazy-loaded Private Fork Pages (all 10 pages across 3 collapsible groups)
const GitControlPage = lazy(() => import('@/pages/fork/GitControlPage').then((m) => ({ default: m.GitControlPage })));
const PlansPage = lazy(() => import('@/pages/fork/PlansPage').then((m) => ({ default: m.PlansPage })));
const ReportsPage = lazy(() => import('@/pages/fork/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const OrchestraPage = lazy(() => import('@/pages/fork/OrchestraPage').then((m) => ({ default: m.OrchestraPage })));
const SkillsContextPage = lazy(() => import('@/pages/fork/SkillsContextPage').then((m) => ({ default: m.SkillsContextPage })));
const MemoryMaintenancePage = lazy(() => import('@/pages/fork/MemoryMaintenancePage').then((m) => ({ default: m.MemoryMaintenancePage })));
const PromptRefinerPage = lazy(() => import('@/pages/fork/PromptRefinerPage').then((m) => ({ default: m.PromptRefinerPage })));
const UsagePage = lazy(() => import('@/pages/fork/UsagePage').then((m) => ({ default: m.UsagePage })));
const MasteryPage = lazy(() => import('@/pages/fork/MasteryPage').then((m) => ({ default: m.MasteryPage })));

const SHORTCUT_VIEW_MAP: Record<string, TopLevelViewId> = {
  '1': 'workbench',
  '2': 'activity',
  '3': 'tasks',
  '4': 'automations',
  '5': 'artifacts',
};

function ActivePageRouter({ viewId }: { viewId: Exclude<TopLevelViewId, 'workbench'> }) {
  switch (viewId) {
    case 'sessions':
      return <SessionsPage />;
    case 'tasks':
      return <TasksPage />;
    case 'activity':
      return <ActivityPage />;
    case 'automations':
      return <AutomationsPage />;
    case 'artifacts':
      return <ArtifactsPage />;
    case 'skills':
      return <SkillsPage />;
    case 'plugins':
      return <PluginsPage />;
    case 'space':
      return <SpacePage />;
    case 'monitor':
      return <MonitorPage />;
    case 'agent-setup':
      return <AgentSetupPage />;
    case 'worktrees':
      return <WorktreeManagerPage />;
    case 'review':
      return <ReviewDeckPage />;
    case 'bots':
      return <BotsPage />;
    case 'settings':
      return <SettingsPage />;
    case 'fork:git-control':
      return <GitControlPage />;
    case 'fork:plans':
      return <PlansPage />;
    case 'fork:reports':
      return <ReportsPage />;
    case 'fork:orchestra':
      return <OrchestraPage />;
    case 'fork:skills-context':
      return <SkillsContextPage />;
    case 'fork:memory-maintenance':
      return <MemoryMaintenancePage />;
    case 'fork:prompt-refiner':
      return <PromptRefinerPage />;
    case 'fork:usage':
      return <UsagePage />;
    case 'fork:mastery':
      return <MasteryPage />;
  }
}

export function AppShell() {
  const { tier, orientation, width } = useViewportTier();
  // Compact phones and narrow iPad portrait (< 1024px) get the slide-over drawer so the
  // workbench keeps its full width; the icon rail stays visible outside compact.
  const overlaySidebar = tier === 'compact' || (orientation === 'portrait' && width < 1024);

  const activeView = useUiStore((s) => s.activeView);
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen);

  const status = useConnectionStore((s) => s.status);
  const lastError = useConnectionStore((s) => s.lastError);
  const reconnectAttempt = useConnectionStore((s) => s.reconnectAttempt);
  const connect = useConnectionStore((s) => s.connect);

  // Sync per-worktree open host terminals, agent sessions, and files live in real time
  useHostSessionSync();

  // Keep the projects sidebar current as worktrees, repos and their rows change on the host
  useWorkspaceLiveRefresh();

  // Record how plan runs launched here end, even while the Plans page is closed
  usePlanRunWatcher();

  // Auto-collapse sidebar when switching to drawer mode so the workbench gets full width
  useEffect(() => {
    if (overlaySidebar) {
      setSidebarOpen(false);
    }
  }, [overlaySidebar, setSidebarOpen]);

  // Refresh remote workspaces and sync APNs push registration whenever the connection becomes active
  useEffect(() => {
    if (status === 'connected') {
      void useWorkspaceStore.getState().refresh();
      void ensureClaudeChromeDefault();
      const prefs = loadPushPrefs();
      if (prefs.enabled && nativeBridge.isNativeIPad) {
        void syncPushRegistrationWithHost(prefs).catch(() => {});
      }
    }
  }, [status]);

  // Route tapped iPadOS push notifications directly to the relevant worktree or Activity inbox
  useEffect(() => {
    const unsubTap = nativeBridge.onPushTapped((payload) => {
      const ui = useUiStore.getState();
      const ws = useWorkspaceStore.getState();
      if (typeof payload.worktreeId === 'string' && payload.worktreeId) {
        const match = ws.worktrees.find(
          (w) => w.id === payload.worktreeId || w.path === payload.worktreeId
        );
        if (match) {
          ws.selectWorktree(match.id);
          ui.setActiveView('workbench');
          return;
        }
      }
      ui.setActiveView('activity');
    });

    const unsubLifecycle = nativeBridge.onLifecycle((ev) => {
      if (ev === 'foreground' && useConnectionStore.getState().status === 'connected') {
        nativeBridge.clearPushBadge();
        const prefs = loadPushPrefs();
        if (prefs.enabled && nativeBridge.isNativeIPad) {
          void syncPushRegistrationWithHost(prefs).catch(() => {});
        }
      }
    });

    return () => {
      unsubTap();
      unsubLifecycle();
    };
  }, []);

  // Shared shortcut handler for Command (⌘) shortcuts — never hijacks Ctrl keys used in terminals
  useEffect(() => {
    const dispatchShortcut = (ev: {
      key: string;
      meta?: boolean;
      ctrl?: boolean;
      alt?: boolean;
      shift?: boolean;
    }): boolean => {
      if (!ev.meta || ev.ctrl || ev.alt) return false;
      const lower = ev.key.toLowerCase();
      const ui = useUiStore.getState();
      const wb = useWorkbenchStore.getState();
      const ws = useWorkspaceStore.getState();

      if (lower === 'k') {
        ui.toggleCommandPalette();
        return true;
      }
      if (lower === 'b') {
        ui.toggleSidebar();
        return true;
      }
      if (lower === 'i') {
        ui.toggleInspector();
        return true;
      }
      if (lower === 'f' && ev.shift) {
        ui.setInspectorTab('search');
        return true;
      }
      if (lower === 't') {
        ui.setActiveView('workbench');
        wb.openTab({
          kind: 'terminal',
          title: 'Terminal',
          worktreeId: ws.activeWorktreeId ?? undefined,
          cwd: ws.activeWorktreePath ?? undefined,
        });
        return true;
      }
      if (ev.key === '\\') {
        ui.setActiveView('workbench');
        wb.splitPane(wb.activePaneId, 'horizontal', {
          kind: 'terminal',
          title: 'Terminal',
          worktreeId: ws.activeWorktreeId ?? undefined,
          cwd: ws.activeWorktreePath ?? undefined,
        });
        return true;
      }
      if (SHORTCUT_VIEW_MAP[ev.key]) {
        ui.setActiveView(SHORTCUT_VIEW_MAP[ev.key]);
        return true;
      }
      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.metaKey || e.ctrlKey || e.altKey) return;
      const handled = dispatchShortcut({
        key: e.key,
        meta: e.metaKey,
        ctrl: e.ctrlKey,
        alt: e.altKey,
        shift: e.shiftKey,
      });
      if (handled) {
        e.preventDefault();
        nativeBridge.haptic('light');
      }
    };

    const unsubNative = nativeBridge.onHardwareShortcut((ev: HardwareShortcutEvent) => {
      if (dispatchShortcut({ ...ev, meta: ev.meta ?? true })) {
        nativeBridge.haptic('light');
      }
    });

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unsubNative();
    };
  }, []);

  const showReconnectBanner =
    status === 'reconnecting' || status === 'disconnected' || status === 'error';

  return (
    <div className="h-full w-full flex overflow-hidden bg-background text-foreground pt-safe">
      {/* Frosted 56px Icon Rail with First-Class Fork Navigation (Standard & Large iPad) */}
      {tier !== 'compact' && <IconRail />}

      {/* Context Sidebar: Docked on Standard/Large, Slide-over Drawer on Compact */}
      {!overlaySidebar && sidebarOpen && <ContextSidebar tier={tier} />}

      {overlaySidebar && sidebarOpen && (
        <div
          className="fixed inset-0 z-40 flex bg-black/50 backdrop-blur-[4px] animate-orca-fade"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) setSidebarOpen(false);
          }}
        >
          <ContextSidebar tier={tier} onNavigate={() => setSidebarOpen(false)} />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        <TopBar tier={tier} />

        {/* Single Unified Glass Reconnect Banner */}
        {showReconnectBanner && (
          <div className="px-3 py-1.5 bg-warning/10 border-b border-warning/25 backdrop-blur-md flex items-center justify-between gap-2 text-xs shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              {status === 'reconnecting' ? (
                <StatusDot kind="working" pulse size="xs" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-warning shrink-0" />
              )}
              <span className="text-foreground truncate">
                {status === 'reconnecting'
                  ? `Reconnecting to remote Nexora host${reconnectAttempt > 0 ? ` (attempt ${reconnectAttempt})` : ''}…`
                  : lastError || 'Disconnected from remote Nexora host. Remote terminals & agents remain active.'}
              </span>
            </div>
            <Button
              size="xs"
              variant="secondary"
              icon={<RefreshCw className="w-3 h-3" />}
              onClick={() => void connect()}
            >
              Reconnect
            </Button>
          </div>
        )}

        {/* Active View + Right Inspector */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <main className="relative flex-1 min-w-0 min-h-0 overflow-hidden">
            {/* Keep WorkbenchLayout mounted across view switches so live PTYs & drafts are never lost */}
            <div className={activeView === 'workbench' ? 'h-full w-full' : 'hidden'}>
              <WorkbenchLayout tier={tier} />
            </div>

            {activeView !== 'workbench' && (
              <div className="h-full w-full overflow-hidden">
                <ErrorBoundary
                  resetKey={activeView}
                  title="This page encountered an unexpected error"
                  onResetToHome={() => useUiStore.getState().setActiveView('workbench')}
                >
                  <Suspense fallback={<LoadingState label="Loading view…" />}>
                    <ActivePageRouter viewId={activeView} />
                  </Suspense>
                </ErrorBoundary>
              </div>
            )}
          </main>

          <RightInspector tier={tier} />
        </div>

        {/* Bottom App Status Bar with Quick Popovers */}
        <BottomStatusBar />
      </div>

      {/* Floating Spotlight Command Palette (⌘K) */}
      <CommandPalette />
      <HandsFreeSupervisor />
      <AwayDigestSheet />

      {/* Interactive Desktop Pet Companion (enabled by default on macOS / desktop) */}
      <DesktopPetOverlay />
    </div>
  );
}
