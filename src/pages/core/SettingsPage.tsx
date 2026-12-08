import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Loader2, Search, Settings, X } from 'lucide-react';
import { useConnectionStore } from '@/state';
import { settingsApi, type AgentLaunchSettingsMutationPayload } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { Badge, ErrorBanner, cn } from '@/components/ui';
import { PageFrame } from '../PageShell';
import {
  SETTINGS_SECTIONS,
  type HostSettingsController,
  type SettingsSectionId,
} from './settings/types';
import { HostGeneralSection } from './settings/HostGeneralSection';
import { ProjectsSection } from './settings/ProjectsSection';
import { AgentsSection } from './settings/AgentsSection';
import { ProvidersSection } from './settings/ProvidersSection';
import { TerminalSection } from './settings/TerminalSection';
import {
  AppearanceSection,
  ForkFlagsSection,
  NotificationsSection,
  ShortcutsSection,
} from './settings/DeviceSections';

export function SettingsPage() {
  const [section, setSection] = useState<SettingsSectionId>('host');
  const [searchQuery, setSearchQuery] = useState('');

  const [hostSettings, setHostSettings] = useState<Record<string, unknown>>({});
  const [agentLaunch, setAgentLaunch] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hostInfo = useConnectionStore((s) => s.hostInfo);
  const pairing = useConnectionStore((s) => s.pairing);
  const connStatus = useConnectionStore((s) => s.status);

  const hostLabel =
    (typeof hostSettings.machineName === 'string' && hostSettings.machineName.trim()) ||
    hostInfo?.hostname ||
    pairing?.hostDescriptor?.hostname ||
    pairing?.hostLabel ||
    'Remote Host';

  const flashSaved = useCallback((label?: string) => {
    setSaveFeedback(label ? `Saved ${label} to host` : 'Saved to host');
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setSaveFeedback(null), 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  const refreshAll = useCallback(async () => {
    if (connStatus !== 'connected') {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [settingsRes, launchRes] = await Promise.all([
        settingsApi.get(),
        settingsApi.getAgentLaunch().catch(() => ({})),
      ]);
      setHostSettings(settingsRes);
      setAgentLaunch(launchRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load remote host settings');
    } finally {
      setLoading(false);
    }
  }, [connStatus]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const updateHostSettings = useCallback(
    async (patch: Record<string, unknown>, label?: string): Promise<boolean> => {
      setSaving(true);
      setError(null);
      try {
        const next = await settingsApi.update(patch);
        setHostSettings((prev) => ({ ...prev, ...patch, ...next }));
        nativeBridge.haptic('success');
        flashSaved(label);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to save host setting');
        nativeBridge.haptic('warning');
        return false;
      } finally {
        setSaving(false);
      }
    },
    [flashSaved]
  );

  const mutateAgentLaunch = useCallback(
    async (mutation: AgentLaunchSettingsMutationPayload, label?: string): Promise<boolean> => {
      setSaving(true);
      setError(null);
      try {
        const next = await settingsApi.mutateAgentLaunch(mutation);
        setAgentLaunch((prev) => ({ ...prev, ...next }));
        nativeBridge.haptic('success');
        flashSaved(label);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to update agent launch setting');
        nativeBridge.haptic('warning');
        return false;
      } finally {
        setSaving(false);
      }
    },
    [flashSaved]
  );

  const ctrl = useMemo<HostSettingsController>(
    () => ({
      hostSettings,
      agentLaunch,
      loading,
      // Host controls are read-only while the host is unreachable (an edit would only fail).
      saving: saving || connStatus !== 'connected',
      hostLabel,
      updateHostSettings,
      mutateAgentLaunch,
      refreshAll,
    }),
    [hostSettings, agentLaunch, loading, saving, connStatus, hostLabel, updateHostSettings, mutateAgentLaunch, refreshAll]
  );

  const filteredSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return SETTINGS_SECTIONS;
    return SETTINGS_SECTIONS.filter((s) =>
      `${s.label} ${s.shortDesc} ${s.keywords}`.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  // If current section is filtered out by search, auto-focus first matching section
  useEffect(() => {
    if (filteredSections.length > 0 && !filteredSections.some((s) => s.id === section)) {
      setSection(filteredSections[0].id);
    }
  }, [filteredSections, section]);

  const hostSections = filteredSections.filter((s) => s.group === 'host');
  const deviceSections = filteredSections.filter((s) => s.group === 'device');

  const renderSectionNav = (items: typeof SETTINGS_SECTIONS) =>
    items.map((s) => {
      const active = section === s.id;
      return (
        <button
          key={s.id}
          type="button"
          role="tab"
          aria-selected={active}
          onClick={() => {
            nativeBridge.haptic('light');
            setSection(s.id);
          }}
          className={cn(
            'relative flex items-center gap-2.5 px-3 py-2 rounded-[10px] text-left cursor-pointer transition-all shrink-0',
            active
              ? 'bg-card text-foreground border border-transparent [box-shadow:var(--shadow-card),var(--highlight-rim)]'
              : 'text-muted-foreground border border-transparent hover-surface hover-text-fg'
          )}
        >
          {active && (
            <span className="hidden md:block absolute left-1 top-2 bottom-2 w-[2.5px] rounded-full bg-foreground" />
          )}
          <span className={cn('shrink-0', active ? 'text-foreground' : 'text-muted-foreground')}>
            {s.icon}
          </span>
          <div className="min-w-0">
            <div className="text-xs font-medium truncate">{s.label}</div>
            <div
              className="hidden md:block text-[10.5px] text-muted-foreground line-clamp-2"
              title={s.shortDesc}
            >
              {s.shortDesc}
            </div>
          </div>
        </button>
      );
    });

  return (
    <PageFrame
      title="Settings"
      subtitle={`Control remote host (${hostLabel}) & ${nativeBridge.isNativeMac ? 'Mac' : 'iPad'} preferences`}
      icon={<Settings className="w-4 h-4" />}
      loading={loading}
      onRefresh={() => void refreshAll()}
      actions={
        saving ? (
          <Badge variant="neutral" className="gap-1">
            <Loader2 className="w-3 h-3 animate-spin" />
            <span>Saving…</span>
          </Badge>
        ) : saveFeedback ? (
          <Badge variant="success" className="gap-1 animate-orca-fade">
            <CheckCircle2 className="w-3 h-3" />
            <span>{saveFeedback}</span>
          </Badge>
        ) : null
      }
    >
      <div className="h-full flex flex-col md:flex-row overflow-hidden">
        {/* Left Navigation Sidebar with Instant Settings Search */}
        <aside className="w-full md:w-[272px] border-b md:border-b-0 md:border-r border-border bg-sidebar/35 flex flex-col shrink-0 overflow-hidden">
          <div className="p-2.5 border-b border-border/70 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                aria-label="Search settings"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search settings (projects, claude, theme…)"
                className="w-full h-8 pl-8 pr-7 rounded-[8px] bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear settings search"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Settings sections"
            className="flex-1 overflow-x-auto md:overflow-y-auto orca-scroll overscroll-contain p-2 flex md:flex-col gap-1 md:gap-3"
          >
            {hostSections.length > 0 && (
              <div className="flex md:flex-col gap-1 shrink-0">
                <div className="hidden md:flex items-center justify-between px-2 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  <span>Remote Host</span>
                  <span className="font-mono text-[9.5px] truncate max-w-[110px] normal-case tracking-normal opacity-80">
                    {hostLabel}
                  </span>
                </div>
                {renderSectionNav(hostSections)}
              </div>
            )}

            {deviceSections.length > 0 && (
              <div className="flex md:flex-col gap-1 shrink-0">
                <div className="hidden md:block px-2 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  {nativeBridge.isNativeMac ? 'This Mac' : 'This Device'}
                </div>
                {renderSectionNav(deviceSections)}
              </div>
            )}

            {filteredSections.length === 0 && (
              <div className="p-4 text-center text-xs text-muted-foreground">
                No settings matched “{searchQuery}”.
              </div>
            )}
          </div>
        </aside>

        {/* Right Detail Panel */}
        <div className="flex-1 min-w-0 overflow-y-auto orca-scroll overscroll-contain p-5 sm:p-7">
          <div className="max-w-3xl space-y-5">
            {error && (
              <ErrorBanner
                message={error}
                onRetry={() => void refreshAll()}
                onDismiss={() => setError(null)}
              />
            )}

            {section === 'host' && <HostGeneralSection ctrl={ctrl} />}
            {section === 'projects' && <ProjectsSection ctrl={ctrl} />}
            {section === 'agents' && <AgentsSection ctrl={ctrl} />}
            {section === 'providers' && <ProvidersSection ctrl={ctrl} />}
            {section === 'terminal' && <TerminalSection ctrl={ctrl} />}
            {section === 'appearance' && <AppearanceSection ctrl={ctrl} />}
            {section === 'notifications' && <NotificationsSection ctrl={ctrl} />}
            {section === 'flags' && <ForkFlagsSection />}
            {section === 'shortcuts' && <ShortcutsSection />}
          </div>
        </div>
      </div>
    </PageFrame>
  );
}
