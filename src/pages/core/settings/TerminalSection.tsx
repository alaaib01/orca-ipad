import React, { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  Check,
  Pencil,
  Plus,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useWorkspaceStore } from '@/state';
import { settingsApi, type HostTerminalQuickCommand } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  IconButton,
  Modal,
  SegmentedControl,
} from '@/components/ui';
import {
  SectionHeader,
  SettingCard,
  SettingRow,
  ToggleSwitch,
  type HostSettingsController,
} from './types';

const COMMON_DARK_THEMES = [
  'Ghostty Default Style Dark',
  'TokyoNight',
  'Catppuccin Mocha',
  'Dracula',
  'One Dark',
  'Nord',
  'GruvboxDark',
  'Solarized Dark Higher Contrast',
];

const COMMON_LIGHT_THEMES = [
  'Builtin Tango Light',
  'Catppuccin Latte',
  'GitHub Light',
  'Solarized Light',
  'GruvboxLight',
];

export function TerminalSection({ ctrl }: { ctrl: HostSettingsController }) {
  const { hostSettings, saving, hostLabel, updateHostSettings } = ctrl;
  const repos = useWorkspaceStore((s) => s.repos);

  const remoteDarkTheme =
    typeof hostSettings.terminalThemeDark === 'string'
      ? hostSettings.terminalThemeDark
      : 'Ghostty Default Style Dark';
  const remoteLightTheme =
    typeof hostSettings.terminalThemeLight === 'string'
      ? hostSettings.terminalThemeLight
      : 'Builtin Tango Light';

  const [darkDraft, setDarkDraft] = useState(remoteDarkTheme);
  const [lightDraft, setLightDraft] = useState(remoteLightTheme);

  // Quick Commands state
  const [commands, setCommands] = useState<HostTerminalQuickCommand[]>([]);
  const [cmdsLoading, setCmdsLoading] = useState(false);
  const [cmdsError, setCmdsError] = useState<string | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [editId, setEditId] = useState<string>('');
  const [editLabel, setEditLabel] = useState('');
  const [editAction, setEditAction] = useState<'terminal-command' | 'agent-prompt'>(
    'terminal-command'
  );
  const [editCommand, setEditCommand] = useState('');
  const [editAppendEnter, setEditAppendEnter] = useState(true);
  const [editAgent, setEditAgent] = useState('claude');
  const [editPrompt, setEditPrompt] = useState('');
  const [editRepoId, setEditRepoId] = useState('');
  const [editBusy, setEditBusy] = useState(false);

  useEffect(() => {
    setDarkDraft(remoteDarkTheme);
  }, [remoteDarkTheme]);

  useEffect(() => {
    setLightDraft(remoteLightTheme);
  }, [remoteLightTheme]);

  const loadQuickCommands = useCallback(async () => {
    setCmdsLoading(true);
    setCmdsError(null);
    try {
      const list = await settingsApi.getTerminalQuickCommands();
      setCommands(list);
    } catch (err) {
      setCmdsError(err instanceof Error ? err.message : 'Failed to load quick commands');
    } finally {
      setCmdsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadQuickCommands();
  }, [loadQuickCommands]);

  const openNewModal = () => {
    setEditId(`qc-${Date.now().toString(36)}`);
    setEditLabel('');
    setEditAction('terminal-command');
    setEditCommand('');
    setEditAppendEnter(true);
    setEditAgent('claude');
    setEditPrompt('');
    setEditRepoId('');
    setEditOpen(true);
  };

  const openEditModal = (cmd: HostTerminalQuickCommand) => {
    setEditId(cmd.id);
    setEditLabel(cmd.label);
    setEditAction(cmd.action === 'agent-prompt' ? 'agent-prompt' : 'terminal-command');
    setEditCommand(cmd.command ?? '');
    setEditAppendEnter(cmd.appendEnter !== false);
    setEditAgent(cmd.agent || 'claude');
    setEditPrompt(cmd.prompt ?? '');
    setEditRepoId(cmd.scope?.type === 'repo' ? cmd.scope.repoId : '');
    setEditOpen(true);
  };

  const handleSaveCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editLabel.trim()) return;
    setEditBusy(true);
    setCmdsError(null);
    try {
      const scope = editRepoId
        ? ({ type: 'repo', repoId: editRepoId } as const)
        : ({ type: 'global' } as const);
      const updated = await settingsApi.upsertTerminalQuickCommand({
        id: editId || `qc-${Date.now().toString(36)}`,
        label: editLabel.trim(),
        action: editAction,
        ...(editAction === 'agent-prompt'
          ? { agent: editAgent, prompt: editPrompt }
          : { command: editCommand, appendEnter: editAppendEnter }),
        scope,
      });
      setCommands(updated);
      setEditOpen(false);
      nativeBridge.haptic('success');
    } catch (err) {
      setCmdsError(err instanceof Error ? err.message : 'Failed to save quick command');
    } finally {
      setEditBusy(false);
    }
  };

  const handleDeleteCommand = async (id: string) => {
    setCmdsError(null);
    try {
      const updated = await settingsApi.deleteTerminalQuickCommand(id);
      setCommands(updated);
      nativeBridge.haptic('warning');
    } catch (err) {
      setCmdsError(err instanceof Error ? err.message : 'Failed to delete quick command');
    }
  };

  const repoNameById = new Map(repos.map((r) => [r.id, r.displayName || r.name]));

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Terminals & Quick Commands"
        description="Configure remote host terminal themes, daemon options, and reusable shell or agent quick commands."
        scope="host"
        hostLabel={hostLabel}
      />

      {/* Host Terminal Themes & Engine */}
      <SettingCard
        title="Host Terminal Appearance & Engine"
        description="Saved on your remote Orca host."
      >
        <SettingRow
          title="Dark Terminal Theme"
          control={
            <div className="flex items-center gap-1.5">
              <input
                list="orca-dark-terminal-themes"
                value={darkDraft}
                onChange={(e) => setDarkDraft(e.target.value)}
                className="h-8 w-52 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground"
              />
              <datalist id="orca-dark-terminal-themes">
                {COMMON_DARK_THEMES.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              <Button
                size="xs"
                variant="secondary"
                disabled={saving || darkDraft.trim() === remoteDarkTheme}
                icon={<Check className="w-3 h-3" />}
                onClick={() =>
                  void updateHostSettings(
                    { terminalThemeDark: darkDraft.trim() },
                    'Dark terminal theme'
                  )
                }
              >
                Save
              </Button>
            </div>
          }
        />

        <SettingRow
          title="Use Separate Light Terminal Theme"
          control={
            <ToggleSwitch
              checked={hostSettings.terminalUseSeparateLightTheme !== false}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings(
                  { terminalUseSeparateLightTheme: next },
                  'Separate light terminal theme'
                )
              }
              label="Use separate light terminal theme"
            />
          }
        />

        {hostSettings.terminalUseSeparateLightTheme !== false && (
          <SettingRow
            title="Light Terminal Theme"
            control={
              <div className="flex items-center gap-1.5">
                <input
                  list="orca-light-terminal-themes"
                  value={lightDraft}
                  onChange={(e) => setLightDraft(e.target.value)}
                  className="h-8 w-52 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground"
                />
                <datalist id="orca-light-terminal-themes">
                  {COMMON_LIGHT_THEMES.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={saving || lightDraft.trim() === remoteLightTheme}
                  icon={<Check className="w-3 h-3" />}
                  onClick={() =>
                    void updateHostSettings(
                      { terminalThemeLight: lightDraft.trim() },
                      'Light terminal theme'
                    )
                  }
                >
                  Save
                </Button>
              </div>
            }
          />
        )}

        <SettingRow
          title="Experimental Rust Terminal Host"
          description="Use the high-throughput Rust PTY host on the remote machine for new terminals."
          badge={<Badge variant="outline">Experimental</Badge>}
          control={
            <ToggleSwitch
              checked={hostSettings.experimentalRustTerminalHost === true}
              disabled={saving}
              onChange={(next) =>
                void updateHostSettings(
                  { experimentalRustTerminalHost: next },
                  'Rust terminal host'
                )
              }
              label="Experimental Rust terminal host"
            />
          }
        />
      </SettingCard>

      {/* Terminal Quick Commands */}
      <SettingCard
        title={`Terminal Quick Commands (${commands.length})`}
        description="One-tap shell snippets and agent prompts available inside every remote terminal."
        actions={
          <Button
            size="xs"
            variant="primary"
            icon={<Plus className="w-3 h-3" />}
            onClick={openNewModal}
          >
            New Command
          </Button>
        }
      >
        {cmdsError && (
          <div className="p-3">
            <ErrorBanner message={cmdsError} onRetry={() => void loadQuickCommands()} />
          </div>
        )}

        {!cmdsLoading && commands.length === 0 ? (
          <EmptyState
            compact
            icon={<Terminal className="w-4 h-4" />}
            title="No quick commands yet"
            description="Save frequent build/test scripts or agent prompts to run in one tap from any terminal."
            action={
              <Button size="xs" variant="secondary" onClick={openNewModal}>
                Create Quick Command
              </Button>
            }
          />
        ) : (
          commands.map((cmd) => {
            const isAgentPrompt = cmd.action === 'agent-prompt';
            const scopeLabel =
              cmd.scope?.type === 'repo'
                ? repoNameById.get(cmd.scope.repoId) || cmd.scope.repoId
                : 'Global';
            return (
              <div
                key={cmd.id}
                className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2">
                    {isAgentPrompt ? (
                      <Bot className="w-3.5 h-3.5 text-ai-action shrink-0" />
                    ) : (
                      <Terminal className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                    )}
                    <span className="font-semibold text-foreground truncate">{cmd.label}</span>
                    <Badge variant={cmd.scope?.type === 'repo' ? 'outline' : 'neutral'}>
                      {scopeLabel}
                    </Badge>
                    {isAgentPrompt && cmd.agent && <Badge variant="ai">{cmd.agent}</Badge>}
                  </div>
                  <div className="text-[11px] font-mono text-muted-foreground truncate pl-5">
                    {isAgentPrompt ? cmd.prompt : cmd.command}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <IconButton
                    label={`Edit ${cmd.label}`}
                    size="xs"
                    onClick={() => openEditModal(cmd)}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </IconButton>
                  <IconButton
                    label={`Delete ${cmd.label}`}
                    size="xs"
                    onClick={() => void handleDeleteCommand(cmd.id)}
                  >
                    <Trash2 className="w-3.5 h-3.5 text-destructive" />
                  </IconButton>
                </div>
              </div>
            );
          })
        )}
      </SettingCard>

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Quick Command"
        subtitle="Saved to your remote Orca host and synced across desktop, Mac, and iPad."
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={editBusy}
              disabled={!editLabel.trim()}
              onClick={(e) => void handleSaveCommand(e)}
            >
              Save Command
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleSaveCommand(e)} className="space-y-3.5">
          <SegmentedControl
            fullWidth
            value={editAction}
            onChange={(v) => setEditAction(v)}
            options={[
              { value: 'terminal-command', label: 'Shell Command', icon: <Terminal className="w-3.5 h-3.5" /> },
              { value: 'agent-prompt', label: 'Agent Prompt', icon: <Bot className="w-3.5 h-3.5" /> },
            ]}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-foreground">Label</label>
              <input
                type="text"
                value={editLabel}
                onChange={(e) => setEditLabel(e.target.value)}
                placeholder="Run tests"
                className="w-full h-9 px-3 rounded-[9px] bg-surface border border-border text-xs text-foreground"
                autoFocus
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-foreground">Scope</label>
              <select
                value={editRepoId}
                onChange={(e) => setEditRepoId(e.target.value)}
                className="w-full h-9 px-2.5 rounded-[9px] bg-surface border border-border text-xs text-foreground"
              >
                <option value="">Global (all projects)</option>
                {repos.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.displayName || r.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {editAction === 'terminal-command' ? (
            <>
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Command Text</label>
                <textarea
                  rows={3}
                  value={editCommand}
                  onChange={(e) => setEditCommand(e.target.value)}
                  placeholder="pnpm typecheck && pnpm test"
                  className="w-full px-3 py-2 rounded-[9px] bg-surface border border-border text-xs font-mono text-foreground resize-none"
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-foreground">Press Enter automatically</span>
                <ToggleSwitch
                  checked={editAppendEnter}
                  onChange={setEditAppendEnter}
                  label="Press Enter automatically"
                />
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Agent</label>
                <select
                  value={editAgent}
                  onChange={(e) => setEditAgent(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-[9px] bg-surface border border-border text-xs text-foreground"
                >
                  <option value="claude">Claude</option>
                  <option value="codex">Codex</option>
                  <option value="gemini">Gemini</option>
                  <option value="opencode">OpenCode</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Prompt</label>
                <textarea
                  rows={4}
                  value={editPrompt}
                  onChange={(e) => setEditPrompt(e.target.value)}
                  placeholder="Review uncommitted changes for bugs and edge cases."
                  className="w-full px-3 py-2 rounded-[9px] bg-surface border border-border text-xs text-foreground resize-none"
                />
              </div>
            </>
          )}
        </form>
      </Modal>
    </div>
  );
}
