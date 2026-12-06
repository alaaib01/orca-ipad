import React, { useEffect, useState } from 'react';
import {
  Cpu,
  Flag,
  Keyboard,
  Monitor,
  Palette,
  PowerOff,
  RefreshCw,
  Server,
  Settings,
  Terminal,
  Unlink,
} from 'lucide-react';
import {
  useConnectionStore,
  useUiStore,
  type ThemePreference,
} from '@/state';
import { settingsApi, type ForkFeatureFlags } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  SegmentedControl,
  StatusDot,
  cn,
} from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

type SettingsSection =
  | 'host'
  | 'appearance'
  | 'providers'
  | 'terminal'
  | 'flags'
  | 'shortcuts';

const SECTIONS: Array<{ id: SettingsSection; label: string; icon: React.ReactNode }> = [
  { id: 'host', label: 'Host & Connection', icon: <Server className="w-4 h-4" /> },
  { id: 'appearance', label: 'Appearance & Layout', icon: <Palette className="w-4 h-4" /> },
  { id: 'providers', label: 'AI Providers & Accounts', icon: <Cpu className="w-4 h-4" /> },
  { id: 'terminal', label: 'Agents & Terminal', icon: <Terminal className="w-4 h-4" /> },
  { id: 'flags', label: 'Private Fork Flags', icon: <Flag className="w-4 h-4" /> },
  { id: 'shortcuts', label: 'Keyboard Shortcuts', icon: <Keyboard className="w-4 h-4" /> },
];

const SHORTCUTS = [
  { keys: '⌘ K', desc: 'Open Spotlight Command Palette' },
  { keys: '⌘ B', desc: 'Toggle Projects & Context Sidebar' },
  { keys: '⌘ I', desc: 'Toggle Right Inspector (Files / Git / Vault / Ports)' },
  { keys: '⌘ ⇧ F', desc: 'Remote Ripgrep Search in Inspector' },
  { keys: '⌘ T', desc: 'New Remote Terminal Tab' },
  { keys: '⌘ \\', desc: 'Split Active Workbench Pane Side-by-Side' },
  { keys: '⌘ 1 – 5', desc: 'Jump to Workbench, Activity, Tasks, Automations, Artifacts' },
  { keys: '⌘ S', desc: 'Save Active Remote File in Editor' },
];

const FLAG_LABELS: Array<{ key: keyof ForkFeatureFlags; label: string; group: string }> = [
  { key: 'gitControl', label: 'Git Control', group: 'Workflows' },
  { key: 'plans', label: 'Plans', group: 'Workflows' },
  { key: 'reports', label: 'Reports', group: 'Workflows' },
  { key: 'orchestra', label: 'Orchestra', group: 'Workflows' },
  { key: 'skillsContext', label: 'Skills & Context', group: 'Agent tools' },
  { key: 'memoryMaintenance', label: 'Memory Maintenance', group: 'Agent tools' },
  { key: 'promptRefiner', label: 'Prompt Refiner', group: 'Agent tools' },
  { key: 'usage', label: 'AI Usage', group: 'Agent tools' },
  { key: 'graphify', label: 'Graphify', group: 'Engineering' },
  { key: 'mastery', label: 'Engineering Mastery', group: 'Engineering' },
];

export function SettingsPage() {
  const [section, setSection] = useState<SettingsSection>('host');
  const [accounts, setAccounts] = useState<Array<Record<string, unknown>>>([]);
  const [accountsLoading, setAccountsLoading] = useState(false);

  const status = useConnectionStore((s) => s.status);
  const pairing = useConnectionStore((s) => s.pairing);
  const hostInfo = useConnectionStore((s) => s.hostInfo);
  const latencyMs = useConnectionStore((s) => s.latencyMs);
  const connect = useConnectionStore((s) => s.connect);
  const disconnect = useConnectionStore((s) => s.disconnect);
  const unpair = useConnectionStore((s) => s.unpair);

  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen);
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const setInspectorOpen = useUiStore((s) => s.setInspectorOpen);
  const featureFlags = useUiStore((s) => s.featureFlags);
  const setFeatureFlag = useUiStore((s) => s.setFeatureFlag);

  useEffect(() => {
    if (section !== 'providers') return;
    setAccountsLoading(true);
    void settingsApi
      .listAccounts()
      .then((res) => setAccounts(extractList<Record<string, unknown>>(res, ['accounts', 'providers', 'items'])))
      .catch(() => setAccounts([]))
      .finally(() => setAccountsLoading(false));
  }, [section]);

  return (
    <PageFrame
      title="Settings"
      subtitle="Single-host connection, iPad appearance, AI providers & feature flags"
      icon={<Settings className="w-4 h-4" />}
    >
      <div className="h-full flex flex-col md:flex-row overflow-hidden">
        {/* Left Navigation List */}
        <div className="w-full md:w-[250px] border-b md:border-b-0 md:border-r border-border overflow-x-auto md:overflow-y-auto orca-scroll p-2 flex md:flex-col gap-1 shrink-0">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                nativeBridge.haptic('light');
                setSection(s.id);
              }}
              className={cn(
                'flex items-center gap-2.5 px-3 h-9 rounded-lg text-xs font-medium cursor-pointer transition-colors shrink-0',
                section === s.id
                  ? 'bg-muted text-foreground'
                  : 'text-muted-foreground hover-surface hover-text-fg'
              )}
            >
              {s.icon}
              <span>{s.label}</span>
            </button>
          ))}
        </div>

        {/* Right Detail Panel */}
        <div className="flex-1 min-w-0 overflow-y-auto orca-scroll p-4 sm:p-6">
          <div className="max-w-2xl space-y-5">
            {section === 'host' && (
              <>
                <h2 className="text-sm font-semibold text-foreground">Remote Orca Host</h2>
                <div className="rounded-xl border border-border bg-card p-4 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Status</span>
                    <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                      <StatusDot kind={status === 'connected' ? 'connected' : 'working'} size="xs" />
                      {status}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-muted-foreground">Endpoint</span>
                    <span className="font-mono text-foreground truncate">{pairing?.endpoint ?? '—'}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Hostname</span>
                    <span className="font-mono text-foreground">
                      {hostInfo?.hostname ?? pairing?.hostDescriptor?.hostname ?? '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Latency</span>
                    <span className="font-mono text-foreground">{latencyMs !== null ? `${latencyMs} ms` : '—'}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Encryption</span>
                    <Badge variant="success">
                      {pairing?.publicKeyB64 ? 'E2EE v2 Active' : 'Direct WebSocket'}
                    </Badge>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="primary" icon={<RefreshCw className="w-3.5 h-3.5" />} onClick={() => void connect()}>
                    Reconnect
                  </Button>
                  <Button size="sm" variant="secondary" icon={<PowerOff className="w-3.5 h-3.5" />} onClick={disconnect}>
                    Disconnect
                  </Button>
                  <Button size="sm" variant="danger" icon={<Unlink className="w-3.5 h-3.5" />} onClick={() => void unpair()}>
                    Unpair Host
                  </Button>
                </div>
              </>
            )}

            {section === 'appearance' && (
              <>
                <h2 className="text-sm font-semibold text-foreground">Appearance &amp; iPad Layout</h2>
                <div className="rounded-xl border border-border bg-card p-4 space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-medium text-foreground">Theme</div>
                      <div className="text-[11px] text-muted-foreground">Neutral monochrome light or dark palette</div>
                    </div>
                    <SegmentedControl
                      value={theme}
                      onChange={(t: ThemePreference) => setTheme(t)}
                      options={[
                        { value: 'dark', label: 'Dark' },
                        { value: 'light', label: 'Light' },
                        { value: 'system', label: 'System' },
                      ]}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-4 pt-3 border-t border-border">
                    <div>
                      <div className="text-xs font-medium text-foreground">Context Sidebar</div>
                      <div className="text-[11px] text-muted-foreground">Show worktrees &amp; fork navigation</div>
                    </div>
                    <Button size="xs" variant="secondary" onClick={() => setSidebarOpen(!sidebarOpen)}>
                      {sidebarOpen ? 'Visible' : 'Hidden'}
                    </Button>
                  </div>
                  <div className="flex items-center justify-between gap-4 pt-3 border-t border-border">
                    <div>
                      <div className="text-xs font-medium text-foreground">Right Inspector</div>
                      <div className="text-[11px] text-muted-foreground">Files, Ripgrep Search, Git, Vault, Ports, Checks</div>
                    </div>
                    <Button size="xs" variant="secondary" onClick={() => setInspectorOpen(!inspectorOpen)}>
                      {inspectorOpen ? 'Visible' : 'Hidden'}
                    </Button>
                  </div>
                </div>
              </>
            )}

            {section === 'providers' && (
              <>
                <h2 className="text-sm font-semibold text-foreground">AI Providers &amp; Accounts</h2>
                {accountsLoading ? (
                  <LoadingState compact label="Loading connected accounts…" />
                ) : accounts.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<Cpu className="w-4 h-4" />}
                    title="No provider accounts returned"
                    description="Provider subscriptions (Claude, Codex, Gemini, Copilot, etc.) are managed on your remote Orca host."
                  />
                ) : (
                  <div className="space-y-2">
                    {accounts.map((acc, idx) => (
                      <div
                        key={String(acc.id ?? idx)}
                        className="rounded-xl border border-border bg-card p-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-foreground truncate">
                            {String(acc.name ?? acc.provider ?? acc.email ?? `Account ${idx + 1}`)}
                          </div>
                          {Boolean(acc.email || acc.profile) && (
                            <div className="text-[11px] text-muted-foreground truncate">
                              {String(acc.email ?? acc.profile)}
                            </div>
                          )}
                        </div>
                        <Badge variant={acc.active ? 'success' : 'neutral'}>
                          {acc.active ? 'Active' : String(acc.status ?? 'Connected')}
                        </Badge>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {section === 'terminal' && (
              <>
                <h2 className="text-sm font-semibold text-foreground">Agents &amp; Terminal</h2>
                <div className="rounded-xl border border-border bg-card p-4 space-y-2.5 text-xs text-muted-foreground">
                  <div className="flex items-center gap-2 text-foreground font-medium">
                    <Monitor className="w-4 h-4" />
                    <span>Persistent Remote Execution</span>
                  </div>
                  <p className="leading-relaxed">
                    All terminals run inside the remote host PTY daemon and stream over Binary TerminalStreamFrame v1. Use the terminal accessory bar to adjust font size, trigger one-shot Ctrl/Alt chords, or launch TUI AI agents.
                  </p>
                </div>
              </>
            )}

            {section === 'flags' && (
              <>
                <h2 className="text-sm font-semibold text-foreground">Private Fork Feature Flags</h2>
                <div className="rounded-xl border border-border bg-card divide-y divide-border">
                  {FLAG_LABELS.map((f) => {
                    const enabled = featureFlags[f.key];
                    return (
                      <div key={f.key} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                        <div>
                          <div className="font-medium text-foreground">{f.label}</div>
                          <div className="text-[10.5px] text-muted-foreground">{f.group}</div>
                        </div>
                        <Button
                          size="xs"
                          variant={enabled ? 'primary' : 'outline'}
                          onClick={() => {
                            nativeBridge.haptic('light');
                            setFeatureFlag(f.key, !enabled);
                          }}
                        >
                          {enabled ? 'Enabled' : 'Disabled'}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {section === 'shortcuts' && (
              <>
                <h2 className="text-sm font-semibold text-foreground">iPadOS Hardware Keyboard Shortcuts</h2>
                <div className="rounded-xl border border-border bg-card divide-y divide-border">
                  {SHORTCUTS.map((s) => (
                    <div key={s.keys} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                      <span className="text-foreground">{s.desc}</span>
                      <kbd className="font-mono text-[11px] px-2 py-0.5 rounded bg-surface border border-border text-muted-foreground shrink-0">
                        {s.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </PageFrame>
  );
}
