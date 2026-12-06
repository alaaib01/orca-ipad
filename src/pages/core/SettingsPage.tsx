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
  ShieldCheck,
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

const SECTIONS: Array<{
  id: SettingsSection;
  label: string;
  icon: React.ReactNode;
}> = [
  { id: 'host', label: 'Host & Connection', icon: <Server className="w-4 h-4" /> },
  { id: 'appearance', label: 'Appearance & Layout', icon: <Palette className="w-4 h-4" /> },
  { id: 'providers', label: 'AI Providers & Accounts', icon: <Cpu className="w-4 h-4" /> },
  { id: 'terminal', label: 'Agents & Terminal', icon: <Terminal className="w-4 h-4" /> },
  { id: 'flags', label: 'Private Fork Studio', icon: <Flag className="w-4 h-4" /> },
  { id: 'shortcuts', label: 'Keyboard Shortcuts', icon: <Keyboard className="w-4 h-4" /> },
];

const SHORTCUTS = [
  { keys: '⌘ K', desc: 'Open Spotlight Command Palette' },
  { keys: '⌘ B', desc: 'Toggle Workspace & Fork Studio Sidebar' },
  { keys: '⌘ I', desc: 'Toggle Right Inspector (Files / Search / Git / Vault / Ports / Checks)' },
  { keys: '⌘ ⇧ F', desc: 'Remote Ripgrep Search in Inspector' },
  { keys: '⌘ T', desc: 'New Remote Terminal Tab' },
  { keys: '⌘ \\', desc: 'Split Active Workbench Pane Side-by-Side' },
  { keys: '⌘ 1', desc: 'Jump to Workbench' },
  { keys: '⌘ 2', desc: 'Jump to Activity Inbox' },
  { keys: '⌘ 3', desc: 'Jump to Tasks' },
  { keys: '⌘ 4', desc: 'Jump to Automations' },
  { keys: '⌘ 5', desc: 'Jump to Artifacts' },
  { keys: '⌘ S', desc: 'Save Active Remote File in Editor' },
];

const FLAG_LABELS: Array<{
  key: keyof ForkFeatureFlags;
  label: string;
  group: string;
}> = [
  { key: 'gitControl', label: 'Git Control', group: 'Workflows' },
  { key: 'plans', label: 'Plans', group: 'Workflows' },
  { key: 'reports', label: 'Reports', group: 'Workflows' },
  { key: 'orchestra', label: 'Orchestra', group: 'Workflows' },
  { key: 'skillsContext', label: 'Skills & Context', group: 'Agent Tools' },
  { key: 'memoryMaintenance', label: 'Memory Maintenance', group: 'Agent Tools' },
  { key: 'promptRefiner', label: 'Prompt Refiner', group: 'Agent Tools' },
  { key: 'usage', label: 'AI Usage', group: 'Agent Tools' },
  { key: 'graphify', label: 'Graphify', group: 'Engineering' },
  { key: 'mastery', label: 'Engineering Mastery', group: 'Engineering' },
];

function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => {
        nativeBridge.haptic('light');
        onChange(!checked);
      }}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        checked
          ? 'bg-success border-success/60'
          : 'bg-surface border-border'
      )}
    >
      <span
        className={cn(
          'pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-sm transform transition-transform duration-150 mt-[1px]',
          checked ? 'translate-x-[21px]' : 'translate-x-[1px]'
        )}
      />
    </button>
  );
}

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

  const allForkEnabled = FLAG_LABELS.every((f) => featureFlags[f.key]);
  const enabledForkCount = FLAG_LABELS.filter((f) => featureFlags[f.key]).length;

  useEffect(() => {
    if (section !== 'providers') return;
    setAccountsLoading(true);
    void settingsApi
      .listAccounts()
      .then((res) =>
        setAccounts(
          extractList<Record<string, unknown>>(res, [
            'accounts',
            'providers',
            'items',
          ])
        )
      )
      .catch(() => setAccounts([]))
      .finally(() => setAccountsLoading(false));
  }, [section]);

  const setAllForkFlags = (enabled: boolean) => {
    for (const f of FLAG_LABELS) {
      setFeatureFlag(f.key, enabled);
    }
  };

  return (
    <PageFrame
      title="Settings"
      subtitle="Single-host connection, iPad appearance, AI providers & Fork Studio flags"
      icon={<Settings className="w-4 h-4" />}
    >
      <div className="h-full flex flex-col md:flex-row overflow-hidden">
        {/* Left Navigation List */}
        <div className="w-full md:w-[264px] border-b md:border-b-0 md:border-r border-border overflow-x-auto md:overflow-y-auto orca-scroll overscroll-contain p-2.5 flex md:flex-col gap-1 shrink-0">
          {SECTIONS.map((s) => {
            const active = section === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  nativeBridge.haptic('light');
                  setSection(s.id);
                }}
                className={cn(
                  'relative flex items-center gap-2.5 px-3 h-10 rounded-[10px] text-xs font-medium cursor-pointer transition-all shrink-0',
                  active
                    ? 'orca-card text-foreground border-foreground/20'
                    : 'text-muted-foreground border border-transparent hover-surface hover-text-fg'
                )}
              >
                {active && (
                  <span className="hidden md:block absolute left-1 top-2.5 bottom-2.5 w-[2.5px] rounded-full bg-foreground" />
                )}
                {s.icon}
                <span>{s.label}</span>
              </button>
            );
          })}
        </div>

        {/* Right Detail Panel */}
        <div className="flex-1 min-w-0 overflow-y-auto orca-scroll overscroll-contain p-5 sm:p-7">
          <div className="max-w-2xl space-y-5">
            {section === 'host' && (
              <>
                <h2 className="text-sm font-semibold tracking-tight text-foreground">
                  Remote Orca Host
                </h2>
                <div className="orca-card rounded-2xl p-5 space-y-3.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Status</span>
                    <span className="inline-flex items-center gap-1.5 font-medium text-foreground capitalize">
                      <StatusDot
                        kind={status === 'connected' ? 'connected' : 'working'}
                        pulse={status !== 'connected'}
                        size="xs"
                      />
                      {status}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-muted-foreground">Endpoint</span>
                    <span className="font-mono text-foreground truncate">
                      {pairing?.endpoint ?? '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Hostname</span>
                    <span className="font-mono text-foreground">
                      {hostInfo?.hostname ??
                        pairing?.hostDescriptor?.hostname ??
                        pairing?.hostLabel ??
                        '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Latency</span>
                    <span className="font-mono text-foreground orca-tabular">
                      {latencyMs !== null ? `${latencyMs} ms` : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Pairing Scope</span>
                    <Badge
                      variant={
                        pairing?.scope === 'mobile' ? 'warning' : 'ai'
                      }
                    >
                      {pairing?.scope ?? 'runtime'}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Encryption</span>
                    <Badge variant="success">
                      <ShieldCheck className="w-3 h-3" />
                      {pairing?.publicKeyB64
                        ? 'E2EE v2 Active'
                        : 'Direct WebSocket'}
                    </Badge>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<RefreshCw className="w-3.5 h-3.5" />}
                    onClick={() => void connect()}
                  >
                    Reconnect
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<PowerOff className="w-3.5 h-3.5" />}
                    onClick={disconnect}
                  >
                    Disconnect
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    icon={<Unlink className="w-3.5 h-3.5" />}
                    onClick={() => void unpair()}
                  >
                    Unpair Host
                  </Button>
                </div>
              </>
            )}

            {section === 'appearance' && (
              <>
                <h2 className="text-sm font-semibold tracking-tight text-foreground">
                  Appearance &amp; iPad Layout
                </h2>
                <div className="orca-card rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-medium text-foreground">
                        Theme
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Obsidian Studio (Dark) or Paper Precision (Light)
                      </div>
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
                  <div className="flex items-center justify-between gap-4 pt-3.5 border-t border-border">
                    <div>
                      <div className="text-xs font-medium text-foreground">
                        Context Sidebar
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Show Projects, Worktrees &amp; Fork Studio navigation
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={sidebarOpen}
                      onChange={setSidebarOpen}
                      label="Toggle Context Sidebar"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-4 pt-3.5 border-t border-border">
                    <div>
                      <div className="text-xs font-medium text-foreground">
                        Right Inspector
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Files, Ripgrep Search, Git, Vault, Ports &amp; Checks
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={inspectorOpen}
                      onChange={setInspectorOpen}
                      label="Toggle Right Inspector"
                    />
                  </div>
                </div>
              </>
            )}

            {section === 'providers' && (
              <>
                <h2 className="text-sm font-semibold tracking-tight text-foreground">
                  AI Providers &amp; Accounts
                </h2>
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
                        className="orca-card rounded-[13px] p-3.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-foreground truncate">
                            {String(
                              acc.name ??
                                acc.provider ??
                                acc.email ??
                                `Account ${idx + 1}`
                            )}
                          </div>
                          {Boolean(acc.email || acc.profile) && (
                            <div className="text-[11px] text-muted-foreground truncate">
                              {String(acc.email ?? acc.profile)}
                            </div>
                          )}
                        </div>
                        <Badge variant={acc.active ? 'success' : 'neutral'}>
                          {acc.active
                            ? 'Active'
                            : String(acc.status ?? 'Connected')}
                        </Badge>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {section === 'terminal' && (
              <>
                <h2 className="text-sm font-semibold tracking-tight text-foreground">
                  Agents &amp; Terminal
                </h2>
                <div className="orca-card rounded-2xl p-5 space-y-2.5 text-xs text-muted-foreground">
                  <div className="flex items-center gap-2 text-foreground font-medium">
                    <Monitor className="w-4 h-4" />
                    <span>Persistent Remote Execution</span>
                  </div>
                  <p className="leading-relaxed">
                    All terminals run inside your remote host PTY daemon and
                    stream over Binary TerminalStreamFrame v1. Use the terminal
                    accessory bar for one-shot Ctrl/Alt chords, arrow keys, font
                    sizing, or TUI AI agents. Switching views or tabs keeps all
                    live PTYs and editor drafts mounted.
                  </p>
                </div>
              </>
            )}

            {section === 'flags' && (
              <>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold tracking-tight text-foreground">
                      Private Fork Studio ({enabledForkCount}/10)
                    </h2>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Toggle individual Fork Studio pages in the IconRail, Sidebar &amp; Spotlight.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-muted-foreground">
                      All Pages
                    </span>
                    <ToggleSwitch
                      checked={allForkEnabled}
                      onChange={setAllForkFlags}
                      label="Toggle all Fork Studio pages"
                    />
                  </div>
                </div>
                <div className="orca-card rounded-2xl divide-y divide-border overflow-hidden">
                  {FLAG_LABELS.map((f) => {
                    const enabled = featureFlags[f.key];
                    return (
                      <div
                        key={f.key}
                        className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div>
                          <div className="font-medium text-foreground">
                            {f.label}
                          </div>
                          <div className="text-[10.5px] text-muted-foreground">
                            {f.group}
                          </div>
                        </div>
                        <ToggleSwitch
                          checked={enabled}
                          onChange={(next) => setFeatureFlag(f.key, next)}
                          label={`Toggle ${f.label}`}
                        />
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {section === 'shortcuts' && (
              <>
                <h2 className="text-sm font-semibold tracking-tight text-foreground">
                  iPadOS Hardware Keyboard Shortcuts
                </h2>
                <div className="orca-card rounded-2xl divide-y divide-border overflow-hidden">
                  {SHORTCUTS.map((s) => (
                    <div
                      key={s.keys}
                      className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                    >
                      <span className="text-foreground">{s.desc}</span>
                      <kbd className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-surface border border-border text-muted-foreground shrink-0">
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
