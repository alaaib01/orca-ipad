import React, { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  FilePenLine,
  Hand,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  useUiStore,
  useAiCatalogStore,
  useAgentLaunchDefaults,
  parseAgentLaunchDefaults,
  type AgentLaunchDefault,
} from '@/state';
import { agentLaunchApi, type AgentPermissionChoice } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, SegmentedControl, cn } from '@/components/ui';
import { AiProviderModelPicker } from '@/components/AiRunConfigPicker';
import {
  SectionHeader,
  SettingCard,
  SettingRow,
  ToggleSwitch,
  type HostSettingsController,
} from './types';

const KNOWN_AGENTS: Array<{ id: string; label: string }> = [
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'antigravity', label: 'Antigravity (agy)' },
  { id: 'gemini', label: 'Gemini CLI' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'copilot', label: 'GitHub Copilot' },
  { id: 'aider', label: 'Aider' },
];

const PERMISSION_OPTIONS: Array<{
  value: AgentPermissionChoice;
  label: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  {
    value: 'own',
    label: 'Own Config',
    desc: 'Use each CLI’s native permission defaults',
    icon: <Sliders className="w-3.5 h-3.5" />,
  },
  {
    value: 'ask',
    label: 'Ask',
    desc: 'Prompt before edits & shell commands',
    icon: <Hand className="w-3.5 h-3.5" />,
  },
  {
    value: 'accept-edits',
    label: 'Accept Edits',
    desc: 'Auto-approve file edits, ask for shell',
    icon: <FilePenLine className="w-3.5 h-3.5" />,
  },
  {
    value: 'auto',
    label: 'Auto',
    desc: 'Safe automatic approvals within workspace',
    icon: <ShieldCheck className="w-3.5 h-3.5" />,
  },
  {
    value: 'full-access',
    label: 'Full Access',
    desc: 'Skip permission prompts (unrestricted)',
    icon: <ShieldAlert className="w-3.5 h-3.5 text-warning" />,
  },
];

function AgentConfigRow({
  agentId,
  label,
  installed,
  enabled,
  overridePerm,
  command,
  userArgs,
  envVars,
  saving,
  onMutate,
}: {
  agentId: string;
  label: string;
  installed: boolean;
  enabled: boolean;
  overridePerm: AgentPermissionChoice | 'default';
  command: string;
  userArgs: string;
  envVars: Record<string, string>;
  saving: boolean;
  onMutate: HostSettingsController['mutateAgentLaunch'];
}) {
  const [expanded, setExpanded] = useState(false);
  const [cmdDraft, setCmdDraft] = useState(command);
  const [argsDraft, setArgsDraft] = useState(userArgs);
  const [envKey, setEnvKey] = useState('');
  const [envVal, setEnvVal] = useState('');

  useEffect(() => {
    setCmdDraft(command);
  }, [command]);

  useEffect(() => {
    setArgsDraft(userArgs);
  }, [userArgs]);

  const envEntries = Object.entries(envVars);

  return (
    <div>
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <button
          type="button"
          onClick={() => {
            nativeBridge.haptic('light');
            setExpanded((v) => !v);
          }}
          aria-expanded={expanded}
          className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          )}
          <span className="text-xs font-semibold text-foreground">{label}</span>
          <span className="font-mono text-[10.5px] text-muted-foreground">{agentId}</span>
          {installed && <Badge variant="success">Installed</Badge>}
          {overridePerm !== 'default' && <Badge variant="ai">{overridePerm}</Badge>}
        </button>

        <ToggleSwitch
          checked={enabled}
          disabled={saving}
          onChange={(next) =>
            void onMutate(
              { type: 'availability', agent: agentId, enabled: next },
              `${label} availability`
            )
          }
          label={`Enable ${label}`}
        />
      </div>

      {expanded && (
        <div className="px-4 pb-4 pt-2.5 bg-sidebar/30 border-t border-border/60 space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Permission Override
              </label>
              <select
                value={overridePerm}
                disabled={saving}
                onChange={(e) =>
                  void onMutate(
                    {
                      type: 'permission',
                      agent: agentId,
                      choice: e.target.value as AgentPermissionChoice | 'default',
                    },
                    `${label} permissions`
                  )
                }
                className="w-full h-8 px-2.5 rounded-[8px] bg-card border border-border text-xs text-foreground"
              >
                <option value="default">Follow global default</option>
                <option value="own">Own Config</option>
                <option value="ask">Ask</option>
                <option value="accept-edits">Accept Edits</option>
                <option value="auto">Auto</option>
                <option value="full-access">Full Access</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Custom Command (optional)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={cmdDraft}
                  onChange={(e) => setCmdDraft(e.target.value)}
                  placeholder={agentId}
                  className="flex-1 h-8 px-2.5 rounded-[8px] bg-card border border-border text-xs font-mono text-foreground"
                />
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={saving || cmdDraft === command}
                  icon={<Check className="w-3 h-3" />}
                  onClick={() =>
                    void onMutate(
                      { type: 'command', agent: agentId, value: cmdDraft },
                      `${label} command`
                    )
                  }
                >
                  Save
                </Button>
              </div>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">
              Extra CLI Arguments
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={argsDraft}
                onChange={(e) => setArgsDraft(e.target.value)}
                placeholder="e.g. --model claude-sonnet-5-5"
                className="flex-1 h-8 px-2.5 rounded-[8px] bg-card border border-border text-xs font-mono text-foreground"
              />
              <Button
                size="xs"
                variant="secondary"
                disabled={saving || argsDraft === userArgs}
                icon={<Check className="w-3 h-3" />}
                onClick={() =>
                  void onMutate(
                    { type: 'user-arguments', agent: agentId, value: argsDraft },
                    `${label} CLI arguments`
                  )
                }
              >
                Save
              </Button>
            </div>
          </div>

          {/* Environment Variables */}
          <div className="space-y-2">
            <div className="text-[11px] font-medium text-muted-foreground">
              Environment Variables ({envEntries.length})
            </div>
            {envEntries.length > 0 && (
              <div className="space-y-1">
                {envEntries.map(([k, v]) => (
                  <div
                    key={k}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[8px] bg-card border border-border text-[11px] font-mono"
                  >
                    <span className="truncate">
                      <span className="text-foreground font-medium">{k}</span>
                      <span className="text-muted-foreground">=</span>
                      <span className="text-muted-foreground">{v}</span>
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${k}`}
                      disabled={saving}
                      onClick={() =>
                        void onMutate(
                          { type: 'environment-remove', agent: agentId, name: k },
                          `Removed ${k}`
                        )
                      }
                      className="text-muted-foreground hover:text-destructive cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
              <input
                type="text"
                value={envKey}
                onChange={(e) => setEnvKey(e.target.value)}
                placeholder="VAR_NAME"
                className="w-36 h-8 px-2.5 rounded-[8px] bg-card border border-border text-xs font-mono text-foreground"
              />
              <input
                type="text"
                value={envVal}
                onChange={(e) => setEnvVal(e.target.value)}
                placeholder="value"
                className="flex-1 min-w-[120px] h-8 px-2.5 rounded-[8px] bg-card border border-border text-xs font-mono text-foreground"
              />
              <Button
                size="xs"
                variant="secondary"
                disabled={saving || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(envKey.trim())}
                icon={<Plus className="w-3 h-3" />}
                onClick={async () => {
                  const ok = await onMutate(
                    {
                      type: 'environment-set',
                      agent: agentId,
                      name: envKey.trim(),
                      value: envVal,
                    },
                    `Set ${envKey.trim()}`
                  );
                  if (ok) {
                    setEnvKey('');
                    setEnvVal('');
                  }
                }}
              >
                Add
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function DefaultModelEffortRow({
  agentId,
  label,
  saved,
  disabled,
  onMutate,
}: {
  agentId: string;
  label: string;
  saved: AgentLaunchDefault | undefined;
  disabled: boolean;
  onMutate: HostSettingsController['mutateAgentLaunch'];
}) {
  const resolved = useAgentLaunchDefaults(agentId, 'chat');
  const hasSaved = Boolean(saved?.model || saved?.effort);
  // Show the saved (validated) value; an invalid saved value falls back to host default.
  const model = hasSaved ? resolved.model : '';
  const effort = hasSaved ? resolved.effort : '';

  const save = (patch: { model?: string | null; options?: Record<string, string | null> }, what: string) =>
    void onMutate({ type: 'launch-choices', agent: agentId, patch }, `${label} ${what}`);

  return (
    <div className="px-4 py-3 space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-semibold text-foreground">{label}</span>
        <div className="flex items-center gap-2">
          <AiProviderModelPicker
            variant="field"
            providerId={agentId}
            providerLocked
            showProviderList={false}
            surface="chat"
            model={model}
            effort={effort}
            includeDefaultEffort
            hostDefaultModelLabel="Use agent default"
            disabled={disabled}
            onModelChange={(next) =>
              save(
                { model: next || null, options: { effort: null } },
                'default model'
              )
            }
            onEffortChange={(next) =>
              save({ options: { effort: next || null } }, 'default effort')
            }
            className="w-56"
          />
          <Button
            size="xs"
            variant="secondary"
            disabled={disabled || !hasSaved}
            onClick={() =>
              save({ model: null, options: { effort: null } }, 'default cleared')
            }
          >
            Use agent default
          </Button>
        </div>
      </div>
      {resolved.warning && hasSaved && (
        <p className="text-[11px] text-warning leading-snug">{resolved.warning}</p>
      )}
    </div>
  );
}

// Same choices and default as orca-new (shared/native-chat/settings/native-chat-idle-stop.ts); 0 = never.
export const IDLE_STOP_CHOICES: readonly number[] = [15, 30, 60, 120, 240, 480, 1440, 0];
export const IDLE_STOP_DEFAULT_MINUTES = 30;

export function formatIdleStop(minutes: number): string {
  if (minutes === 0) return 'Never';
  if (minutes % 1440 === 0) return `${minutes / 1440} day${minutes === 1440 ? '' : 's'}`;
  if (minutes % 60 === 0) return `${minutes / 60} hour${minutes === 60 ? '' : 's'}`;
  return `${minutes} minutes`;
}

function ShellEnvNames({
  names,
  disabled,
  onChange,
}: {
  names: string[];
  disabled: boolean;
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const name = draft.trim();
    if (!name || names.includes(name)) {
      setDraft('');
      return;
    }
    onChange([...names, name]);
    setDraft('');
  };
  return (
    <div className="space-y-2 pt-1">
      <div className="flex items-center gap-2">
        <input
          type="text"
          aria-label="Shell variable name"
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            add();
          }}
          placeholder="Variable name"
          className="h-8 w-48 px-2.5 rounded-[8px] bg-surface border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
        />
        <Button size="xs" variant="secondary" disabled={disabled || !draft.trim()} onClick={add}>
          Add
        </Button>
      </div>
      {names.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">No variables added yet.</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {names.map((name) => (
            <button
              key={name}
              type="button"
              disabled={disabled}
              aria-label={`Remove ${name}`}
              onClick={() => onChange(names.filter((n) => n !== name))}
              className="inline-flex items-center gap-1 h-7 px-2 rounded-[8px] bg-surface border border-border text-[11px] font-mono text-foreground hover-surface cursor-pointer"
            >
              {name}
              <span aria-hidden="true">×</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function AgentsSection({ ctrl }: { ctrl: HostSettingsController }) {
  const { hostSettings, agentLaunch, saving, hostLabel, updateHostSettings, mutateAgentLaunch } = ctrl;
  const localDefaultAgent = useUiStore((s) => s.defaultAgent);
  const setLocalDefaultAgent = useUiStore((s) => s.setDefaultAgent);

  const [installedAgents, setInstalledAgents] = useState<string[]>([]);
  const [detecting, setDetecting] = useState(false);

  const idleStopMinutes =
    typeof hostSettings.nativeChatIdleStopMinutes === 'number' &&
    Number.isFinite(hostSettings.nativeChatIdleStopMinutes) &&
    hostSettings.nativeChatIdleStopMinutes >= 0
      ? hostSettings.nativeChatIdleStopMinutes
      : IDLE_STOP_DEFAULT_MINUTES;
  const idleStopOptions = IDLE_STOP_CHOICES.includes(idleStopMinutes)
    ? IDLE_STOP_CHOICES
    : [idleStopMinutes, ...IDLE_STOP_CHOICES];
  const shellEnvNames = Array.isArray(hostSettings.nativeChatShellEnvironmentVariables)
    ? (hostSettings.nativeChatShellEnvironmentVariables as unknown[]).filter(
        (n): n is string => typeof n === 'string'
      )
    : [];

  const loadInstalled = async (refresh = false) => {
    setDetecting(true);
    try {
      if (refresh) {
        await agentLaunchApi.refreshAgents();
      }
      const res = await agentLaunchApi.installedAgents();
      if (Array.isArray(res?.agents)) {
        setInstalledAgents(res.agents);
      }
    } catch {
      // ignore on older hosts
    } finally {
      setDetecting(false);
    }
  };

  useEffect(() => {
    void loadInstalled(false);
  }, []);

  const hostDefaultAgent =
    typeof agentLaunch.defaultTuiAgent === 'string'
      ? agentLaunch.defaultTuiAgent
      : typeof hostSettings.defaultTuiAgent === 'string'
        ? hostSettings.defaultTuiAgent
        : localDefaultAgent || 'claude';

  const defaultSurface =
    hostSettings.agentDefaultSurface === 'chat' ? 'chat' : 'terminal';

  const globalPermission: AgentPermissionChoice =
    typeof agentLaunch.agentPermissionDefault === 'string'
      ? (agentLaunch.agentPermissionDefault as AgentPermissionChoice)
      : 'own';

  const disabledAgents = new Set<string>(
    Array.isArray(agentLaunch.disabledTuiAgents)
      ? (agentLaunch.disabledTuiAgents as string[])
      : Array.isArray(hostSettings.disabledTuiAgents)
        ? (hostSettings.disabledTuiAgents as string[])
        : []
  );

  const permissionOverrides =
    (agentLaunch.agentPermissionOverrides as Record<string, AgentPermissionChoice> | undefined) ?? {};
  const customCommands =
    (agentLaunch.agentCommands as Record<string, string> | undefined) ??
    (agentLaunch.customCommands as Record<string, string> | undefined) ??
    {};
  const userArgsMap =
    (agentLaunch.agentUserArgs as Record<string, string> | undefined) ??
    (agentLaunch.agentDefaultArgs as Record<string, string> | undefined) ??
    (hostSettings.agentDefaultArgs as Record<string, string> | undefined) ??
    {};
  const envMap =
    (agentLaunch.agentDefaultEnv as Record<string, Record<string, string>> | undefined) ??
    (hostSettings.agentDefaultEnv as Record<string, Record<string, string>> | undefined) ??
    {};

  const agentRows = useMemo(() => {
    const map = new Map(KNOWN_AGENTS.map((a) => [a.id, a.label]));
    for (const id of installedAgents) {
      if (!map.has(id)) map.set(id, id);
    }
    return Array.from(map.entries()).map(([id, label]) => ({
      id,
      label,
      installed: installedAgents.includes(id),
    }));
  }, [installedAgents]);

  const launchDefaults = useMemo(() => parseAgentLaunchDefaults(agentLaunch), [agentLaunch]);
  const setHostLaunchChoices = useAiCatalogStore((s) => s.setHostLaunchChoices);
  // Keep the shared store (used by every picker/launcher) in step with the host after a save.
  useEffect(() => {
    setHostLaunchChoices(launchDefaults);
  }, [launchDefaults, setHostLaunchChoices]);
  const defaultRows = agentRows.filter(
    (a) => !disabledAgents.has(a.id) && (a.installed || a.id === hostDefaultAgent)
  );

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Agents & Permissions"
        description="Configure your default AI agent, permission safety mode, native chat behavior, and per-agent CLI overrides on the remote host."
        scope="host"
        hostLabel={hostLabel}
        actions={
          <Button
            size="xs"
            variant="secondary"
            loading={detecting}
            icon={<RefreshCw className="w-3 h-3" />}
            onClick={() => void loadInstalled(true)}
          >
            Re-detect CLIs
          </Button>
        }
      />

      {/* Primary Agent & Launch Defaults */}
      <SettingCard title="Launch Defaults">
        <SettingRow
          title="Default AI Coding Agent"
          description="Used across new Agent Terminals, Agent Chats, Tasks, and Plans (synced to host & this device)."
          control={
            <AiProviderModelPicker
              variant="field"
              providerId={hostDefaultAgent}
              showModelPicker={false}
              disabled={saving}
              onProviderChange={(next) => {
                nativeBridge.haptic('light');
                setLocalDefaultAgent(next);
                void mutateAgentLaunch({ type: 'default', agent: next }, 'Default agent');
              }}
              className="w-56"
            />
          }
        />

        <SettingRow
          title="Default Launch Surface"
          description="Choose whether host-initiated agent launches open as a TUI Terminal or Structured Chat."
          control={
            <SegmentedControl
              size="sm"
              value={defaultSurface}
              onChange={(next) =>
                void updateHostSettings({ agentDefaultSurface: next }, 'Default launch surface')
              }
              options={[
                { value: 'terminal', label: 'Terminal', icon: <Terminal className="w-3 h-3" /> },
                { value: 'chat', label: 'Chat', icon: <Bot className="w-3 h-3" /> },
              ]}
            />
          }
        />
      </SettingCard>

      {/* Default model & effort per agent */}
      <SettingCard
        title="Default model & effort"
        description="Preselected for new chats, terminals, automations and pickers. Stored on the host, which also applies it to launches. Existing sessions keep their own model."
      >
        {defaultRows.length === 0 ? (
          <p className="px-4 py-3 text-[11px] text-muted-foreground">No enabled agents detected.</p>
        ) : (
          defaultRows.map((a) => (
            <DefaultModelEffortRow
              key={a.id}
              agentId={a.id}
              label={a.label}
              saved={launchDefaults[a.id]}
              disabled={saving}
              onMutate={mutateAgentLaunch}
            />
          ))
        )}
      </SettingCard>

      {/* Global Permission Mode */}
      <SettingCard
        title="Global Permission Mode"
        description="Applies to all agents unless overridden per agent below."
      >
        <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {PERMISSION_OPTIONS.map((opt) => {
            const active = globalPermission === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={saving}
                onClick={() => {
                  nativeBridge.haptic('light');
                  void mutateAgentLaunch(
                    { type: 'permission', choice: opt.value },
                    `Permission mode: ${opt.label}`
                  );
                }}
                className={cn(
                  'rounded-[11px] p-3 text-left border transition-all cursor-pointer space-y-1',
                  active
                    ? 'bg-card border-foreground/40 [box-shadow:var(--shadow-card)]'
                    : 'bg-surface/60 border-border hover-surface'
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    {opt.icon}
                    {opt.label}
                  </span>
                  {active && <Check className="w-3.5 h-3.5 text-success shrink-0" />}
                </div>
                <p className="text-[11px] text-muted-foreground leading-snug">{opt.desc}</p>
              </button>
            );
          })}
        </div>
      </SettingCard>

      {/* Native Agent Chat Behavior */}
      <SettingCard
        title="Structured Agent Chat Behavior"
        description="Host-side defaults for Nexora native chat sessions."
      >
        <SettingRow
          title="Auto-Name New Conversations"
          description="Generate concise thread titles automatically from the first message."
          control={
            <ToggleSwitch
              checked={hostSettings.nativeChatAutoName !== false}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings({ nativeChatAutoName: next }, 'Auto-name chats')
              }
              label="Auto-name new conversations"
            />
          }
        />
        <SettingRow
          title="Queue follow-ups"
          description="Messages sent while the agent works wait as cards until the turn ends, instead of going into the running turn. Cmd/Ctrl+Enter does the opposite for one message, and with nothing typed steers the first waiting card into the running turn. Messages with images wait as cards too."
          control={
            <ToggleSwitch
              checked={hostSettings.nativeChatQueueFollowUps !== false}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings({ nativeChatQueueFollowUps: next }, 'Queue follow-ups')
              }
              label="Queue follow-up messages"
            />
          }
        />
        <SettingRow
          title="Resume In-Flight Work on Host Restart"
          control={
            <ToggleSwitch
              checked={hostSettings.nativeChatResumeWorkOnRestart === true}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings(
                  { nativeChatResumeWorkOnRestart: next },
                  'Resume work on restart'
                )
              }
              label="Resume work on host restart"
            />
          }
        />
        <SettingRow
          title="Auto-Continue After Usage Limit Reset"
          control={
            <ToggleSwitch
              checked={hostSettings.nativeChatAutoContinueAfterUsageLimit === true}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings(
                  { nativeChatAutoContinueAfterUsageLimit: next },
                  'Auto-continue after limit'
                )
              }
              label="Auto-continue after usage limit"
            />
          }
        />
        <SettingRow
          title="Idle Context Compaction"
          description="Compact idle chat contexts to reduce token overhead on resume."
          control={
            <ToggleSwitch
              checked={hostSettings.nativeChatIdleCompaction !== false}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings({ nativeChatIdleCompaction: next }, 'Idle compaction')
              }
              label="Idle context compaction"
            />
          }
        />
        <SettingRow
          title="Stop idle agents after"
          description="Ends a chat's agent once the chat has been idle this long, to free memory. The chat stays, and your next message starts the agent again. Choose Never for agents that keep working in the background between turns."
          control={
            <select
              aria-label="Stop idle agents after"
              value={String(idleStopMinutes)}
              disabled={saving}
              onChange={(e) =>
                void updateHostSettings(
                  { nativeChatIdleStopMinutes: Number(e.target.value) },
                  'Idle agent timeout'
                )
              }
              className="h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            >
              {idleStopOptions.map((m) => (
                <option key={m} value={String(m)}>
                  {formatIdleStop(m)}
                </option>
              ))}
            </select>
          }
        />
        <SettingRow
          title="CI result lines"
          description="A line in the chat when CI finishes on a pull request the agent opened or pushed to."
          control={
            <ToggleSwitch
              checked={hostSettings.nativeChatCiResultLines !== false}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings({ nativeChatCiResultLines: next }, 'CI result lines')
              }
              label="CI result lines"
            />
          }
        />
        <SettingRow
          title="Generate chat titles with Antigravity"
          description="Sends each chat's first message to Antigravity to name it, which uses your Antigravity quota on your Google account."
          control={
            <ToggleSwitch
              checked={hostSettings.antigravityChatNaming === true}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings({ antigravityChatNaming: next }, 'Antigravity chat titles')
              }
              label="Generate chat titles with Antigravity"
            />
          }
        />
        <SettingRow
          title="Inherit Login Shell Environment"
          description="Pass your host shell PATH and environment into structured agent chats."
          control={
            <ToggleSwitch
              checked={hostSettings.nativeChatInheritShellEnvironment !== false}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings(
                  { nativeChatInheritShellEnvironment: next },
                  'Inherit shell environment'
                )
              }
              label="Inherit login shell environment"
            />
          }
        />
        {hostSettings.nativeChatInheritShellEnvironment !== false && (
          <SettingRow
            title="Variables to pass from your shell"
            description="PATH, locale, and SSH_AUTH_SOCK are always passed. Applies the next time a chat starts or resumes."
          >
            <ShellEnvNames
              names={shellEnvNames}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings(
                  { nativeChatShellEnvironmentVariables: next },
                  'Shell environment variables'
                )
              }
            />
          </SettingRow>
        )}
        <SettingRow
          title="Agent Status Hooks"
          description="Report live working / needs-input / unread status badges from TUI agents."
          control={
            <ToggleSwitch
              checked={hostSettings.agentStatusHooksEnabled !== false}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings({ agentStatusHooksEnabled: next }, 'Agent status hooks')
              }
              label="Agent status hooks"
            />
          }
        />
        <SettingRow
          title="Claude Subagent Navigation"
          description="Enable inline subagent roster cards and transcript inspection."
          control={
            <ToggleSwitch
              checked={hostSettings.claudeSubagentNavigationEnabled !== false}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings(
                  { claudeSubagentNavigationEnabled: next },
                  'Claude subagent navigation'
                )
              }
              label="Claude subagent navigation"
            />
          }
        />
      </SettingCard>

      {/* Per-Agent Configuration */}
      <SettingCard
        title={`Installed & Available Agents (${agentRows.length})`}
        description="Toggle agents on/off or expand any agent to customize permissions, CLI command, arguments, or environment variables."
      >
        {agentRows.map((a) => (
          <AgentConfigRow
            key={a.id}
            agentId={a.id}
            label={a.label}
            installed={a.installed}
            enabled={!disabledAgents.has(a.id)}
            overridePerm={permissionOverrides[a.id] ?? 'default'}
            command={customCommands[a.id] ?? ''}
            userArgs={userArgsMap[a.id] ?? ''}
            envVars={envMap[a.id] ?? {}}
            saving={saving}
            onMutate={mutateAgentLaunch}
          />
        ))}
      </SettingCard>
    </div>
  );
}
