import React, { useEffect, useState } from 'react';
import {
  Check,
  PowerOff,
  RefreshCw,
  ShieldCheck,
  Unlink,
} from 'lucide-react';
import { useConnectionStore } from '@/state';
import { Badge, Button, Modal, SegmentedControl, StatusDot } from '@/components/ui';
import {
  SectionHeader,
  SettingCard,
  SettingRow,
  ToggleSwitch,
  type HostSettingsController,
} from './types';

/** http(s) origin + path without a trailing slash, or null when unusable (mirrors orca-new's Gitea form). */
export function normalizeGiteaServerInput(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

export function HostGeneralSection({ ctrl }: { ctrl: HostSettingsController }) {
  const { hostSettings, saving, hostLabel, updateHostSettings } = ctrl;

  const status = useConnectionStore((s) => s.status);
  const pairing = useConnectionStore((s) => s.pairing);
  const hostInfo = useConnectionStore((s) => s.hostInfo);
  const latencyMs = useConnectionStore((s) => s.latencyMs);
  const connect = useConnectionStore((s) => s.connect);
  const disconnect = useConnectionStore((s) => s.disconnect);
  const unpair = useConnectionStore((s) => s.unpair);

  const remoteMachineName = typeof hostSettings.machineName === 'string' ? hostSettings.machineName : '';
  const [machineNameDraft, setMachineNameDraft] = useState(remoteMachineName);

  const branchPrefix =
    hostSettings.branchPrefix === 'custom' || hostSettings.branchPrefix === 'none'
      ? hostSettings.branchPrefix
      : 'git-username';
  const remoteCustomPrefix =
    typeof hostSettings.branchPrefixCustom === 'string' ? hostSettings.branchPrefixCustom : '';
  const [customPrefixDraft, setCustomPrefixDraft] = useState(remoteCustomPrefix);

  const remoteGiteaUrl =
    typeof hostSettings.giteaApiBaseUrl === 'string' ? hostSettings.giteaApiBaseUrl : '';
  const [giteaDraft, setGiteaDraft] = useState(remoteGiteaUrl);
  const [giteaError, setGiteaError] = useState<string | null>(null);
  const [confirmUnpair, setConfirmUnpair] = useState(false);

  useEffect(() => {
    setGiteaDraft(remoteGiteaUrl);
  }, [remoteGiteaUrl]);

  useEffect(() => {
    setMachineNameDraft(remoteMachineName);
  }, [remoteMachineName]);

  useEffect(() => {
    setCustomPrefixDraft(remoteCustomPrefix);
  }, [remoteCustomPrefix]);

  const hostNotifs =
    hostSettings.hostNotifications && typeof hostSettings.hostNotifications === 'object'
      ? (hostSettings.hostNotifications as Record<string, unknown>)
      : {};

  const prAutoRefresh =
    typeof hostSettings.prAutoRefresh === 'string' ? hostSettings.prAutoRefresh : '5m';

  return (
    <div className="space-y-5">
      <SectionHeader
        title="General & Remote Host"
        description="Manage your paired host connection, display name, branch naming defaults, host notifications, and cleanup behavior."
        scope="host"
        hostLabel={hostLabel}
      />

      {/* Connection Summary & Controls */}
      <SettingCard
        title="Connection"
        description="Single remote Nexora host (E2EE v2 encrypted WebSocket)"
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="xs"
              variant="primary"
              icon={<RefreshCw className="w-3 h-3" />}
              onClick={() => void connect()}
            >
              Reconnect
            </Button>
            <Button
              size="xs"
              variant="secondary"
              icon={<PowerOff className="w-3 h-3" />}
              onClick={disconnect}
            >
              Disconnect
            </Button>
            <Button
              size="xs"
              variant="danger"
              className="ml-3"
              icon={<Unlink className="w-3 h-3" />}
              onClick={() => setConfirmUnpair(true)}
            >
              Unpair
            </Button>
          </div>
        }
      >
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 px-4 py-3.5 text-xs">
          <div className="space-y-1">
            <div className="text-[10.5px] text-muted-foreground">Status</div>
            <div className="inline-flex items-center gap-1.5 font-medium text-foreground capitalize">
              <StatusDot
                kind={status === 'connected' ? 'connected' : status === 'error' ? 'error' : 'working'}
                pulse={status !== 'connected' && status !== 'error'}
                size="xs"
              />
              <span>{status}</span>
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-[10.5px] text-muted-foreground">Latency</div>
            <div className="font-mono font-medium text-foreground orca-tabular">
              {latencyMs !== null ? `${latencyMs} ms` : '—'}
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-[10.5px] text-muted-foreground">Scope</div>
            <Badge
              variant={pairing?.scope === 'mobile' ? 'warning' : 'ai'}
              title={
                pairing?.scope === 'mobile'
                  ? 'Mobile access: limited to mobile-safe actions'
                  : 'Full runtime access'
              }
            >
              {pairing?.scope ?? 'runtime'}
            </Badge>
          </div>
          <div className="space-y-1">
            <div className="text-[10.5px] text-muted-foreground">Security</div>
            <Badge
              variant="success"
              title={
                pairing?.publicKeyB64
                  ? 'End-to-end encrypted connection'
                  : 'Direct WebSocket connection (not end-to-end encrypted)'
              }
            >
              <ShieldCheck className="w-3 h-3" />
              {pairing?.publicKeyB64 ? 'E2EE v2' : 'Direct WS'}
            </Badge>
          </div>
        </div>
        <SettingRow
          title="Host Endpoint"
          description={hostInfo?.hostname || pairing?.hostDescriptor?.hostname || 'Remote host'}
          control={
            <span className="font-mono text-[11px] text-muted-foreground max-w-[260px] truncate block">
              {pairing?.endpoint ?? '—'}
            </span>
          }
        />
        <SettingRow
          title="Host Machine Name"
          description="Friendly name shown in the top bar and across paired devices."
          control={
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                aria-label="Host Machine Name"
                value={machineNameDraft}
                onChange={(e) => setMachineNameDraft(e.target.value)}
                placeholder={hostInfo?.hostname || 'Mac Studio'}
                className="h-8 w-44 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
              />
              <Button
                size="xs"
                variant="secondary"
                disabled={saving || machineNameDraft.trim() === remoteMachineName}
                icon={<Check className="w-3 h-3" />}
                onClick={() =>
                  void updateHostSettings({ machineName: machineNameDraft.trim() }, 'Machine name')
                }
              >
                Save
              </Button>
            </div>
          }
        />
      </SettingCard>

      {/* Worktree & Git Defaults */}
      <SettingCard
        title="Worktrees & Git Defaults"
        description="Applied on the remote host whenever new worktrees are created."
      >
        <SettingRow
          title="Branch Name Prefix"
          description="Prefix automatically added to newly created worktree branches."
          control={
            <SegmentedControl
              size="sm"
              value={branchPrefix}
              onChange={(next) =>
                void updateHostSettings({ branchPrefix: next }, 'Branch prefix')
              }
              options={[
                { value: 'git-username', label: 'Git User' },
                { value: 'custom', label: 'Custom' },
                { value: 'none', label: 'None' },
              ]}
            />
          }
        >
          {branchPrefix === 'custom' && (
            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                aria-label="Custom branch prefix"
                value={customPrefixDraft}
                onChange={(e) => setCustomPrefixDraft(e.target.value)}
                placeholder="feat/"
                className="h-8 w-48 px-2.5 rounded-[8px] bg-surface border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
              />
              <Button
                size="xs"
                variant="secondary"
                disabled={saving || customPrefixDraft === remoteCustomPrefix}
                onClick={() =>
                  void updateHostSettings(
                    { branchPrefixCustom: customPrefixDraft },
                    'Custom branch prefix'
                  )
                }
              >
                Save Prefix
              </Button>
            </div>
          )}
        </SettingRow>

        <SettingRow
          title="Nest Workspaces Under Parent"
          description="Keep child worktrees grouped cleanly beneath their parent worktree."
          control={
            <ToggleSwitch
              checked={hostSettings.nestWorkspaces !== false}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings({ nestWorkspaces: next }, 'Nest workspaces')
              }
              label="Nest workspaces under parent"
            />
          }
        />

        <SettingRow
          title="Refresh Base Branch on Worktree Create"
          description="Fast-forward the local base branch from origin before branching a new worktree."
          control={
            <ToggleSwitch
              checked={hostSettings.refreshLocalBaseRefOnWorktreeCreate === true}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings(
                  { refreshLocalBaseRefOnWorktreeCreate: next },
                  'Refresh local base branch'
                )
              }
              label="Refresh base branch on worktree create"
            />
          }
        />

        <SettingRow
          title="Pull Request Auto-Refresh"
          description="How often the remote host polls GitHub/GitLab PR checks and review state."
          control={
            <select
              aria-label="Pull Request Auto-Refresh"
              value={prAutoRefresh}
              disabled={saving}
              onChange={(e) =>
                void updateHostSettings({ prAutoRefresh: e.target.value }, 'PR auto-refresh')
              }
              className="h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            >
              <option value="off">Off</option>
              <option value="1m">Every 1 min</option>
              <option value="2m">Every 2 min</option>
              <option value="5m">Every 5 min</option>
              <option value="15m">Every 15 min</option>
              <option value="30m">Every 30 min</option>
            </select>
          }
        />

        <SettingRow
          title="Gitea server URL"
          description="Base URL of your Gitea server, used for Gitea pull requests and issues. Leave empty to clear."
        >
          <div className="flex items-center gap-2 pt-1">
            <input
              type="text"
              aria-label="Gitea server URL"
              value={giteaDraft}
              disabled={saving}
              onChange={(e) => {
                setGiteaDraft(e.target.value);
                setGiteaError(null);
              }}
              placeholder="https://git.company.com"
              className="h-8 w-64 px-2.5 rounded-[8px] bg-surface border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            />
            <Button
              size="xs"
              variant="secondary"
              disabled={saving || giteaDraft.trim() === remoteGiteaUrl}
              onClick={() => {
                const trimmed = giteaDraft.trim();
                const next = trimmed ? normalizeGiteaServerInput(trimmed) : null;
                if (trimmed && !next) {
                  setGiteaError('Enter a valid http:// or https:// Gitea server URL.');
                  return;
                }
                void updateHostSettings({ giteaApiBaseUrl: next }, 'Gitea server URL');
              }}
            >
              Save
            </Button>
          </div>
          {giteaError && <p className="text-[11px] text-destructive">{giteaError}</p>}
        </SettingRow>
      </SettingCard>

      {/* Host Notifications & Features */}
      <SettingCard
        title="Host Notifications & Services"
        description="Controls notifications generated by the remote host and host-side bots."
      >
        <SettingRow
          title="Enable Host Notifications"
          description="Master switch for desktop & push notification triggers on this host."
          control={
            <ToggleSwitch
              checked={hostNotifs.enabled !== false}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings(
                  { hostNotifications: { ...hostNotifs, enabled: next } },
                  'Host notifications'
                )
              }
              label="Enable host notifications"
            />
          }
        />
        <SettingRow
          title="Notify When Agent Completes Task"
          control={
            <ToggleSwitch
              checked={hostNotifs.agentTaskComplete !== false}
              disabled={saving || hostNotifs.enabled === false}
              onChange={(next) =>
                void updateHostSettings(
                  { hostNotifications: { ...hostNotifs, agentTaskComplete: next } },
                  'Agent complete notification'
                )
              }
              label="Notify on agent task complete"
            />
          }
        />
        <SettingRow
          title="Notify When Agent Needs Input"
          control={
            <ToggleSwitch
              checked={hostNotifs.agentNeedsInput !== false}
              disabled={saving || hostNotifs.enabled === false}
              onChange={(next) =>
                void updateHostSettings(
                  { hostNotifications: { ...hostNotifs, agentNeedsInput: next } },
                  'Agent needs input notification'
                )
              }
              label="Notify when agent needs input"
            />
          }
        />
        <SettingRow
          title="Notify on Terminal Bell"
          control={
            <ToggleSwitch
              checked={hostNotifs.terminalBell === true}
              disabled={saving || hostNotifs.enabled === false}
              onChange={(next) =>
                void updateHostSettings(
                  { hostNotifications: { ...hostNotifs, terminalBell: next } },
                  'Terminal bell notification'
                )
              }
              label="Notify on terminal bell"
            />
          }
        />
        <SettingRow
          title="Enable Bots Service on Host"
          description="Allow autonomous Bots & Bridges to run on this remote host."
          control={
            <ToggleSwitch
              checked={hostSettings.botsEnabled === true}
              disabled={saving}
              onChange={(next) => void updateHostSettings({ botsEnabled: next }, 'Bots service')}
              label="Enable bots on host"
            />
          }
        />
      </SettingCard>

      {/* Workspace Cleanup Defaults */}
      <SettingCard
        title="Workspace Deletion Cleanup"
        description="Choose what history is removed automatically when you delete a worktree."
      >
        <SettingRow
          title="Delete Chat History With Workspace"
          control={
            <ToggleSwitch
              checked={hostSettings.deleteChatHistoryWithWorkspace === true}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings(
                  { deleteChatHistoryWithWorkspace: next },
                  'Delete chat history'
                )
              }
              label="Delete chat history with workspace"
            />
          }
        />
        <SettingRow
          title="Delete Nexora Chats With Workspace"
          control={
            <ToggleSwitch
              checked={hostSettings.deleteOrcaChatsWithWorkspace === true}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings(
                  { deleteOrcaChatsWithWorkspace: next },
                  'Delete Nexora chats'
                )
              }
              label="Delete Nexora chats with workspace"
            />
          }
        />
        <SettingRow
          title="Delete Agent Transcripts With Workspace"
          control={
            <ToggleSwitch
              checked={hostSettings.deleteAgentTranscriptsWithWorkspace === true}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings(
                  { deleteAgentTranscriptsWithWorkspace: next },
                  'Delete agent transcripts'
                )
              }
              label="Delete agent transcripts with workspace"
            />
          }
        />
      </SettingCard>

      <Modal
        open={confirmUnpair}
        onClose={() => setConfirmUnpair(false)}
        title="Unpair from this host?"
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setConfirmUnpair(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                setConfirmUnpair(false);
                void unpair();
              }}
            >
              Unpair
            </Button>
          </>
        }
      >
        <p className="text-xs text-muted-foreground leading-relaxed">
          This removes the saved pairing from this device. You will need to scan or enter a new
          pairing code to reconnect.
        </p>
      </Modal>
    </div>
  );
}
