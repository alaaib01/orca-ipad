import React, { useEffect, useState } from 'react';
import {
  Bell,
  Bot,
  CheckCircle2,
  Cpu,
  Flag,
  Keyboard,
  Monitor,
  Palette,
  PowerOff,
  RefreshCw,
  Send,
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
import { nativeBridge, type NativePushStatus } from '@/native/bridge';
import {
  loadPushPrefs,
  savePushPrefs,
  sendTestPushNotification,
  syncPushRegistrationWithHost,
  unregisterPushFromHost,
  type PushNotificationPrefs,
  type PushSyncOutcome,
} from '@/native/push';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  LoadingState,
  SegmentedControl,
  StatusDot,
  cn,
} from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

type SettingsSection =
  | 'host'
  | 'notifications'
  | 'appearance'
  | 'providers'
  | 'terminal'
  | 'flags'
  | 'shortcuts';

const DEFAULT_AGENT_OPTIONS = [
  { id: 'claude', label: 'Claude (Default)' },
  { id: 'codex', label: 'Codex' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'cursor', label: 'Cursor' },
];

const SECTIONS: Array<{
  id: SettingsSection;
  label: string;
  icon: React.ReactNode;
}> = [
  { id: 'host', label: 'Host & Connection', icon: <Server className="w-4 h-4" /> },
  { id: 'notifications', label: 'Push Notifications', icon: <Bell className="w-4 h-4" /> },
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

  // APNs Push Notifications state
  const [pushPrefs, setPushPrefs] = useState<PushNotificationPrefs>(() => loadPushPrefs());
  const [nativePushStatus, setNativePushStatus] = useState<NativePushStatus | null>(null);
  const [pushSyncOutcome, setPushSyncOutcome] = useState<PushSyncOutcome | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [testPushResult, setTestPushResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testPushBusy, setTestPushBusy] = useState(false);

  const status = useConnectionStore((s) => s.status);
  const pairing = useConnectionStore((s) => s.pairing);
  const hostInfo = useConnectionStore((s) => s.hostInfo);
  const latencyMs = useConnectionStore((s) => s.latencyMs);
  const connect = useConnectionStore((s) => s.connect);
  const disconnect = useConnectionStore((s) => s.disconnect);
  const unpair = useConnectionStore((s) => s.unpair);

  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const defaultAgent = useUiStore((s) => s.defaultAgent);
  const setDefaultAgent = useUiStore((s) => s.setDefaultAgent);
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen);
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const setInspectorOpen = useUiStore((s) => s.setInspectorOpen);
  const featureFlags = useUiStore((s) => s.featureFlags);
  const setFeatureFlag = useUiStore((s) => s.setFeatureFlag);

  const allForkEnabled = FLAG_LABELS.every((f) => featureFlags[f.key]);
  const enabledForkCount = FLAG_LABELS.filter((f) => featureFlags[f.key]).length;

  useEffect(() => {
    if (section !== 'notifications') return;
    void nativeBridge.getPushStatus().then(setNativePushStatus);
  }, [section]);

  const applyPushPrefs = async (next: PushNotificationPrefs) => {
    setPushPrefs(next);
    savePushPrefs(next);
    setTestPushResult(null);
    setPushBusy(true);
    try {
      if (next.enabled) {
        const outcome = await syncPushRegistrationWithHost(next);
        setPushSyncOutcome(outcome);
      } else {
        await unregisterPushFromHost();
        setPushSyncOutcome({
          ok: true,
          message: 'Unregistered push notifications from remote host.',
        });
      }
      const latest = await nativeBridge.getPushStatus();
      setNativePushStatus(latest);
    } finally {
      setPushBusy(false);
    }
  };

  const handleSendTestPush = async () => {
    setTestPushBusy(true);
    setTestPushResult(null);
    try {
      const res = await sendTestPushNotification();
      setTestPushResult(res);
      nativeBridge.haptic(res.ok ? 'success' : 'warning');
    } finally {
      setTestPushBusy(false);
    }
  };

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

            {section === 'notifications' && (
              <>
                <h2 className="text-sm font-semibold tracking-tight text-foreground">
                  iPadOS Push Notifications (APNs)
                </h2>

                {pushSyncOutcome && !pushSyncOutcome.ok && (
                  <ErrorBanner message={pushSyncOutcome.message} />
                )}

                {pushSyncOutcome?.ok && (
                  <div className="rounded-xl border border-success/30 bg-success/10 px-3.5 py-2.5 text-xs text-success flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{pushSyncOutcome.message}</span>
                  </div>
                )}

                {testPushResult && (
                  <div
                    className={cn(
                      'rounded-xl border px-3.5 py-2.5 text-xs flex items-center gap-2',
                      testPushResult.ok
                        ? 'border-success/30 bg-success/10 text-success'
                        : 'border-warning/30 bg-warning/10 text-warning'
                    )}
                  >
                    <Bell className="w-4 h-4 shrink-0" />
                    <span>{testPushResult.message}</span>
                  </div>
                )}

                <div className="orca-card rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-medium text-foreground">
                        Enable APNs Push Notifications
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Receive alerts on iPad when agents need input, finish, or ring the bell
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={pushPrefs.enabled}
                      onChange={(enabled) =>
                        void applyPushPrefs({ ...pushPrefs, enabled })
                      }
                      label="Enable Push Notifications"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 pt-3.5 border-t border-border">
                    <div>
                      <div className="text-xs font-medium text-foreground">
                        Only When Desktop Is Away
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Suppress iPad pushes while your Mac desktop Orca window is active
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={pushPrefs.onlyWhenDesktopAway}
                      onChange={(onlyWhenDesktopAway) =>
                        void applyPushPrefs({ ...pushPrefs, onlyWhenDesktopAway })
                      }
                      label="Only when desktop away"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 pt-3.5 border-t border-border">
                    <div>
                      <div className="text-xs font-medium text-foreground">
                        Only When Agent Needs Input
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Notify only for approvals, questions, or blocked workers
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={pushPrefs.onlyWhenAgentNeedsInput}
                      onChange={(onlyWhenAgentNeedsInput) =>
                        void applyPushPrefs({ ...pushPrefs, onlyWhenAgentNeedsInput })
                      }
                      label="Only when agent needs input"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 pt-3.5 border-t border-border">
                    <div>
                      <div className="text-xs font-medium text-foreground">
                        Notification Sound
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Play default iPadOS alert sound on arrival
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={pushPrefs.sound}
                      onChange={(sound) =>
                        void applyPushPrefs({ ...pushPrefs, sound })
                      }
                      label="Notification sound"
                    />
                  </div>
                </div>

                {/* Live APNs Diagnostic Card */}
                <div className="orca-card rounded-2xl p-5 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">iPadOS Permission</span>
                    <Badge
                      variant={
                        nativePushStatus?.authorizationStatus === 'authorized'
                          ? 'success'
                          : nativePushStatus?.authorizationStatus === 'denied'
                            ? 'danger'
                            : 'neutral'
                      }
                    >
                      {nativePushStatus?.authorizationStatus ?? 'checking…'}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">APNs Environment</span>
                    <span className="font-mono text-foreground">
                      {nativePushStatus?.apnsEnvironment ?? 'sandbox'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Bundle Topic</span>
                    <span className="font-mono text-foreground">
                      {nativePushStatus?.bundleId ?? 'com.orca.ipad.workstation'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Device Token</span>
                    <span className="font-mono text-foreground">
                      {nativePushStatus?.tokenPreview ??
                        (nativePushStatus?.hasToken ? 'Registered' : 'Not registered yet')}
                    </span>
                  </div>
                  {nativePushStatus?.lastError && (
                    <div className="text-[11px] text-warning pt-2 border-t border-border">
                      {nativePushStatus.lastError}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    loading={pushBusy}
                    icon={<RefreshCw className="w-3.5 h-3.5" />}
                    onClick={() => void applyPushPrefs({ ...pushPrefs, enabled: true })}
                  >
                    Register &amp; Sync APNs
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={testPushBusy}
                    icon={<Send className="w-3.5 h-3.5" />}
                    onClick={() => void handleSendTestPush()}
                  >
                    Send Test Push
                  </Button>
                </div>

                <div className="orca-card rounded-2xl p-4 space-y-2 text-[11.5px] text-muted-foreground">
                  <div className="font-medium text-foreground">
                    Host APNs Push Gateway Setup (Apple Developer Account)
                  </div>
                  <p className="leading-relaxed">
                    On your Mac running <code className="font-mono text-foreground">orca-new</code>,
                    configure the local iPad push gateway with your Apple Developer APNs <code className="font-mono text-foreground">.p8</code> key and bundle ID:
                  </p>
                  <pre className="p-2.5 rounded-lg bg-surface border border-border font-mono text-[10.5px] text-foreground overflow-x-auto whitespace-pre-wrap break-all">
{`# 1. Store your Apple APNs .p8 key in macOS Keychain (once)
bash /Volumes/dev/orca-new/fork/scripts/local-push-gateway.sh store-key <AuthKey_KEYID.p8>

# 2. Install & start the iPad APNs gateway (bundle-id must end in .ipad)
bash /Volumes/dev/orca-new/fork/scripts/local-push-gateway.sh install \\
  --app ipad --team-id 76Y3RA785B --key-id <APNS_KEY_ID> --bundle-id <your.bundle.id.ipad>`}
                  </pre>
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
                <div className="orca-card rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-medium text-foreground flex items-center gap-1.5">
                        <Bot className="w-3.5 h-3.5 text-ai-action" />
                        <span>Default AI Coding Agent</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        Used automatically when launching new AI Agent sessions, tasks, and plans
                      </div>
                    </div>
                    <select
                      aria-label="Default AI Coding Agent"
                      value={defaultAgent}
                      onChange={(e) => {
                        nativeBridge.haptic('light');
                        setDefaultAgent(e.target.value);
                      }}
                      className="h-9 px-3 rounded-[9px] bg-surface border border-border text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                    >
                      {DEFAULT_AGENT_OPTIONS.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="orca-card rounded-2xl p-5 space-y-2.5 text-xs text-muted-foreground">
                  <div className="flex items-center gap-2 text-foreground font-medium">
                    <Monitor className="w-4 h-4" />
                    <span>Persistent Remote Execution</span>
                  </div>
                  <p className="leading-relaxed">
                    All terminals run inside your remote host PTY daemon and
                    stream over Binary TerminalStreamFrame v1. Long-press anywhere
                    on a terminal to select text in place with iPad drag handles,
                    or use the accessory bar for Ctrl/Alt chords, Copy/Paste, and
                    TUI agents.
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
