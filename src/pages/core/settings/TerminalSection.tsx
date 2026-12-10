import React, { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  Check,
  Moon,
  Pencil,
  Plus,
  RotateCcw,
  Sun,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useUiStore, useWorkspaceStore } from '@/state';
import { settingsApi, type HostTerminalQuickCommand } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import {
  TERMINAL_FONT_PRESETS,
  TERMINAL_THEME_PRESETS,
  resolveTerminalFontFamily,
  resolveTerminalTheme,
  type TerminalFontPresetId,
} from '@/workbench/terminalThemes';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  IconButton,
  Modal,
  SegmentedControl,
  cn,
} from '@/components/ui';
import {
  SectionHeader,
  SettingCard,
  SettingRow,
  ToggleSwitch,
  type HostSettingsController,
} from './types';
import { AgentThemesCard } from './AgentThemesCard';

export function TerminalSection({ ctrl }: { ctrl: HostSettingsController }) {
  const { hostSettings, saving, hostLabel, updateHostSettings } = ctrl;
  const repos = useWorkspaceStore((s) => s.repos);
  const appTheme = useUiStore((s) => s.theme);
  const terminalSettings = useUiStore((s) => s.terminalSettings);
  const updateTerminalSettings = useUiStore((s) => s.updateTerminalSettings);
  const resetTerminalSettings = useUiStore((s) => s.resetTerminalSettings);

  const [paletteMode, setPaletteMode] = useState<'dark' | 'light'>(
    appTheme === 'light' ? 'light' : 'dark'
  );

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

  const selectThemePreset = (mode: 'dark' | 'light', id: string) => {
    nativeBridge.haptic('light');
    if (mode === 'dark') {
      updateTerminalSettings({ darkTheme: id });
      void updateHostSettings({ terminalThemeDark: id }, `Dark terminal theme (${id})`);
    } else {
      updateTerminalSettings({ lightTheme: id });
      void updateHostSettings({ terminalThemeLight: id }, `Light terminal theme (${id})`);
    }
  };

  const previewTheme = resolveTerminalTheme(paletteMode === 'dark', terminalSettings);
  const previewFont = resolveTerminalFontFamily(terminalSettings);
  const visiblePresets = TERMINAL_THEME_PRESETS.filter((p) => p.mode === paletteMode);
  const activePresetId =
    paletteMode === 'dark' ? terminalSettings.darkTheme : terminalSettings.lightTheme;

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
        title="Terminals, Colors, Fonts & Quick Commands"
        description="Live-tune terminal colors, ANSI contrast, monospace font, Nerd Font symbols, cursor, scrollback, and host quick commands."
        scope="host"
        hostLabel={hostLabel}
        actions={
          <Button
            size="xs"
            variant="ghost"
            icon={<RotateCcw className="w-3 h-3" />}
            onClick={() => {
              nativeBridge.haptic('light');
              resetTerminalSettings();
            }}
          >
            Reset Defaults
          </Button>
        }
      />

      {/* Live Terminal Preview + Color Themes */}
      <SettingCard
        title="Color Theme & Live Preview"
        description="Changes apply immediately to every open terminal tab and sync theme names to your remote host."
        actions={
          <SegmentedControl
            size="sm"
            value={paletteMode}
            onChange={setPaletteMode}
            options={[
              { value: 'dark', label: 'Dark Themes', icon: <Moon className="w-3 h-3" /> },
              { value: 'light', label: 'Light Themes', icon: <Sun className="w-3 h-3" /> },
            ]}
          />
        }
      >
        {/* Live Preview Box */}
        <div className="p-4 space-y-3">
          <div
            className="rounded-[12px] border border-border/80 p-3.5 overflow-x-auto"
            style={{
              backgroundColor: previewTheme.background,
              color: previewTheme.foreground,
              fontFamily: previewFont,
              fontSize: `${terminalSettings.fontSize}px`,
              lineHeight: terminalSettings.lineHeight,
              letterSpacing: `${terminalSettings.letterSpacing}px`,
            }}
          >
            <div>
              <span style={{ color: previewTheme.cyan }}>~/dev/orca-ipad</span>{' '}
              <span style={{ color: previewTheme.magenta }}>{'\uE0A0'} main</span>{' '}
              <span style={{ color: previewTheme.green }}>✓</span>{' '}
              <span style={{ color: previewTheme.brightBlack }}>24ms</span>
            </div>
            <div>
              <span style={{ color: previewTheme.blue, fontWeight: 600 }}>❯</span>{' '}
              <span>pnpm test</span>{' '}
              <span style={{ color: previewTheme.yellow }}>--reporter=dot</span>
            </div>
            <div>
              <span style={{ color: previewTheme.green, fontWeight: 600 }}>PASS</span>{' '}
              <span>tests/e2e-orcad.test.ts</span>{' '}
              <span style={{ color: previewTheme.brightBlack }}>(22/22 passed)</span>
            </div>
            <div>
              <span style={{ color: previewTheme.red }}>- old_hardcoded_palette</span>{' '}
              <span style={{ color: previewTheme.green }}>+ live_theme_and_contrast</span>
              <span
                className="inline-block align-middle ml-1"
                style={{
                  backgroundColor:
                    terminalSettings.cursorStyle === 'underline'
                      ? 'transparent'
                      : previewTheme.cursor,
                  borderBottom:
                    terminalSettings.cursorStyle === 'underline'
                      ? `2px solid ${previewTheme.cursor}`
                      : undefined,
                  width: terminalSettings.cursorStyle === 'bar' ? '2px' : '0.6em',
                  height: '1.1em',
                }}
              />
            </div>
          </div>

          {/* Swatch Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {visiblePresets.map((preset) => {
              const active = preset.id.toLowerCase() === activePresetId.toLowerCase();
              const swatches = [
                preset.theme.red,
                preset.theme.green,
                preset.theme.yellow,
                preset.theme.blue,
                preset.theme.magenta,
                preset.theme.cyan,
              ];
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => selectThemePreset(paletteMode, preset.id)}
                  className={cn(
                    'rounded-[11px] p-2.5 text-left border transition-all cursor-pointer space-y-2',
                    active
                      ? 'border-foreground/50 bg-card [box-shadow:var(--shadow-card)]'
                      : 'border-border bg-surface/50 hover-surface'
                  )}
                >
                  <div
                    className="h-9 rounded-[7px] px-2.5 flex items-center justify-between border border-black/10 dark:border-white/10"
                    style={{
                      backgroundColor: preset.theme.background,
                      color: preset.theme.foreground,
                    }}
                  >
                    <span className="font-mono text-[11px] font-medium">Aa</span>
                    <div className="flex items-center gap-1">
                      {swatches.map((hex, i) => (
                        <span
                          key={i}
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11.5px] font-medium text-foreground truncate">
                      {preset.name}
                    </span>
                    {active && <Check className="w-3.5 h-3.5 text-success shrink-0" />}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <SettingRow
          title="Use Separate Light Terminal Theme"
          description="Automatically switch to your Light theme when Nexora is in Paper Light mode."
          control={
            <ToggleSwitch
              checked={terminalSettings.useSeparateLightTheme}
              disabled={saving}
              onChange={(next) => {
                updateTerminalSettings({ useSeparateLightTheme: next });
                void updateHostSettings(
                  { terminalUseSeparateLightTheme: next },
                  'Separate light terminal theme'
                );
              }}
              label="Use separate light terminal theme"
            />
          }
        />
      </SettingCard>

      {/* Typography, Contrast & Cursor */}
      <SettingCard
        title="Fonts, Contrast & Rendering"
        description="Nexora automatically appends bundled OrcaNerdSymbols right after your chosen font so Powerline/Starship/Claude icons never show missing boxes."
      >
        <SettingRow
          title="Terminal Font Family"
          control={
            <select
              aria-label="Terminal Font Family"
              value={terminalSettings.fontPreset}
              onChange={(e) =>
                updateTerminalSettings({ fontPreset: e.target.value as TerminalFontPresetId })
              }
              className="h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground"
            >
              {TERMINAL_FONT_PRESETS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          }
        >
          {terminalSettings.fontPreset === 'custom' && (
            <input
              type="text"
              value={terminalSettings.customFontFamily}
              onChange={(e) => updateTerminalSettings({ customFontFamily: e.target.value })}
              placeholder='"MesloLGS NF", "Berkeley Mono"'
              className="w-full max-w-md h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs font-mono text-foreground"
            />
          )}
        </SettingRow>

        <SettingRow
          title="Font Size"
          description="Applies immediately to all open terminals."
          control={
            <div className="flex items-center gap-2.5">
              <input
                type="range"
                min={10}
                max={22}
                step={1}
                aria-label="Terminal font size"
                value={terminalSettings.fontSize}
                onChange={(e) => updateTerminalSettings({ fontSize: Number(e.target.value) })}
                className="w-28 accent-foreground"
              />
              <span className="font-mono text-xs text-foreground w-10 text-right orca-tabular">
                {terminalSettings.fontSize}px
              </span>
            </div>
          }
        />

        <SettingRow
          title="Line Height"
          control={
            <div className="flex items-center gap-2.5">
              <input
                type="range"
                min={1.0}
                max={1.6}
                step={0.05}
                aria-label="Terminal line height"
                value={terminalSettings.lineHeight}
                onChange={(e) => updateTerminalSettings({ lineHeight: Number(e.target.value) })}
                className="w-28 accent-foreground"
              />
              <span className="font-mono text-xs text-foreground w-10 text-right orca-tabular">
                {terminalSettings.lineHeight.toFixed(2)}
              </span>
            </div>
          }
        />

        <SettingRow
          title="Letter Spacing"
          control={
            <div className="flex items-center gap-2.5">
              <input
                type="range"
                min={-1}
                max={3}
                step={0.5}
                aria-label="Terminal letter spacing"
                value={terminalSettings.letterSpacing}
                onChange={(e) => updateTerminalSettings({ letterSpacing: Number(e.target.value) })}
                className="w-28 accent-foreground"
              />
              <span className="font-mono text-xs text-foreground w-10 text-right orca-tabular">
                {terminalSettings.letterSpacing}px
              </span>
            </div>
          }
        />

        <SettingRow
          title="Minimum Contrast Enforcement"
          description="Automatically lifts hard-to-read ANSI foreground/background color pairs (4.5:1 recommended for crisp CLI readability)."
          control={
            <SegmentedControl
              size="sm"
              value={String(terminalSettings.minimumContrastRatio)}
              onChange={(v) => updateTerminalSettings({ minimumContrastRatio: Number(v) })}
              options={[
                { value: '1', label: 'Off' },
                { value: '3', label: '3:1' },
                { value: '4.5', label: '4.5:1 AA' },
                { value: '7', label: '7:1 AAA' },
              ]}
            />
          }
        />

        <SettingRow
          title="Draw Bold Text in Bright Colors"
          control={
            <ToggleSwitch
              checked={terminalSettings.drawBoldTextInBrightColors}
              onChange={(drawBoldTextInBrightColors) =>
                updateTerminalSettings({ drawBoldTextInBrightColors })
              }
              label="Draw bold text in bright colors"
            />
          }
        />

        <SettingRow
          title="Cursor Style & Blink"
          control={
            <div className="flex items-center gap-2.5">
              <SegmentedControl
                size="sm"
                value={terminalSettings.cursorStyle}
                onChange={(cursorStyle) => updateTerminalSettings({ cursorStyle })}
                options={[
                  { value: 'block', label: 'Block' },
                  { value: 'bar', label: 'Bar' },
                  { value: 'underline', label: 'Line' },
                ]}
              />
              <ToggleSwitch
                checked={terminalSettings.cursorBlink}
                onChange={(cursorBlink) => updateTerminalSettings({ cursorBlink })}
                label="Cursor blink"
              />
            </div>
          }
        />

        <SettingRow
          title="Scrollback Buffer"
          control={
            <SegmentedControl
              size="sm"
              value={String(terminalSettings.scrollback)}
              onChange={(v) => updateTerminalSettings({ scrollback: Number(v) })}
              options={[
                { value: '1000', label: '1k' },
                { value: '5000', label: '5k' },
                { value: '10000', label: '10k' },
                { value: '25000', label: '25k' },
              ]}
            />
          }
        />

        <SettingRow
          title="GPU WebGL Renderer"
          description="Off (default) uses crisp WebKit DOM/Canvas rendering for sharper macOS/iPadOS fonts and Nerd symbols. Turn on only if streaming huge logs."
          control={
            <ToggleSwitch
              checked={terminalSettings.webglRenderer}
              onChange={(webglRenderer) => updateTerminalSettings({ webglRenderer })}
              label="GPU WebGL Renderer"
            />
          }
        />

        <SettingRow
          title="Experimental Rust Terminal Host (Remote)"
          description="Use the high-throughput Rust PTY host on the remote machine for new terminals."
          badge={<Badge variant="outline">Host</Badge>}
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

      {/* CLI Agent Themes (Claude Code, Codex, Antigravity) */}
      <AgentThemesCard ctrl={ctrl} />

      {/* Terminal Quick Commands */}
      <SettingCard
        title={`Terminal Quick Commands (${commands.length})`}
        description="One-tap shell snippets and agent prompts saved on your remote host."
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
        subtitle="Saved to your remote Nexora host and synced across desktop, Mac, and iPad."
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
