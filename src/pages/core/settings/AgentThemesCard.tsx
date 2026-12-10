import React, { useMemo, useState } from 'react';
import { Check, Sparkles } from 'lucide-react';
import { useUiStore } from '@/state';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button } from '@/components/ui';
import { SettingCard, SettingRow, ToggleSwitch, type HostSettingsController } from './types';

/* ------------------------- CLI Theme Flag Helpers ------------------------- */

const CLAUDE_THEME_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Default (Claude settings.json)' },
  { value: 'auto', label: 'Auto (Follow OS)' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'dark-daltonized', label: 'Dark (Colorblind-Friendly)' },
  { value: 'light-daltonized', label: 'Light (Colorblind-Friendly)' },
  { value: 'dark-ansi', label: 'Dark ANSI (Use Terminal Colors)' },
  { value: 'light-ansi', label: 'Light ANSI (Use Terminal Colors)' },
];

const CODEX_THEME_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Default (~/.codex/config.toml)' },
  { value: 'ansi', label: 'ANSI (Follow Terminal Palette)' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'dracula', label: 'Dracula' },
  { value: 'tokyo-night', label: 'Tokyo Night' },
  { value: 'catppuccin-mocha', label: 'Catppuccin Mocha' },
  { value: 'catppuccin-latte', label: 'Catppuccin Latte' },
  { value: 'one-dark', label: 'One Dark' },
  { value: 'nord', label: 'Nord' },
  { value: 'gruvbox-dark', label: 'Gruvbox Dark' },
  { value: 'gruvbox-light', label: 'Gruvbox Light' },
  { value: 'solarized-dark', label: 'Solarized Dark' },
  { value: 'solarized-light', label: 'Solarized Light' },
  { value: 'github-light', label: 'GitHub Light' },
  { value: 'monokai', label: 'Monokai' },
];

const AGY_THEME_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Default (~/.gemini/antigravity-cli/settings.json)' },
  { value: 'terminal', label: 'Terminal (Follow Terminal Palette)' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'tokyo night', label: 'Tokyo Night' },
  { value: 'solarized dark', label: 'Solarized Dark' },
  { value: 'solarized light', label: 'Solarized Light' },
  { value: 'colorblind-friendly dark', label: 'Colorblind-Friendly Dark' },
  { value: 'colorblind-friendly light', label: 'Colorblind-Friendly Light' },
];

const CLAUDE_SETTINGS_RE = /--settings\s+['"]\{\s*"theme"\s*:\s*"([^"]+)"\s*\}['"]/i;
const CODEX_THEME_RE = /(?:-c|--config)\s+tui\.theme=(?:"([^"]+)"|'([^']+)'|(\S+))/i;
const AGY_SETTINGS_RE = /--settings\s+['"]\{\s*"colorScheme"\s*:\s*"([^"]+)"\s*\}['"]/i;

function parseClaudeThemeArg(args: string): string {
  const m = CLAUDE_SETTINGS_RE.exec(args);
  return m?.[1] ?? '';
}

function setClaudeThemeArg(args: string, theme: string): string {
  const stripped = args.replace(CLAUDE_SETTINGS_RE, '').replace(/\s{2,}/g, ' ').trim();
  if (!theme) return stripped;
  const flag = `--settings '{"theme":"${theme}"}'`;
  return stripped ? `${stripped} ${flag}` : flag;
}

function parseCodexThemeArg(args: string): string {
  const m = CODEX_THEME_RE.exec(args);
  return m?.[1] ?? m?.[2] ?? m?.[3] ?? '';
}

function setCodexThemeArg(args: string, theme: string): string {
  const stripped = args.replace(CODEX_THEME_RE, '').replace(/\s{2,}/g, ' ').trim();
  if (!theme.trim()) return stripped;
  const clean = theme.trim().replace(/"/g, '');
  const flag = `-c tui.theme="${clean}"`;
  return stripped ? `${stripped} ${flag}` : flag;
}

function parseAgyThemeArg(args: string): string {
  const m = AGY_SETTINGS_RE.exec(args);
  return m?.[1] ?? '';
}

function setAgyThemeArg(args: string, colorScheme: string): string {
  const stripped = args.replace(AGY_SETTINGS_RE, '').replace(/\s{2,}/g, ' ').trim();
  if (!colorScheme) return stripped;
  const flag = `--settings '{"colorScheme":"${colorScheme}"}'`;
  return stripped ? `${stripped} ${flag}` : flag;
}

function mapTerminalThemeToCodex(themeName: string, isDark: boolean): string {
  const norm = themeName.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (norm.includes('dracula')) return 'dracula';
  if (norm.includes('tokyonight')) return 'tokyo-night';
  if (norm.includes('catppuccinmocha')) return 'catppuccin-mocha';
  if (norm.includes('catppuccinlatte')) return 'catppuccin-latte';
  if (norm.includes('onedark')) return 'one-dark';
  if (norm.includes('nord')) return 'nord';
  if (norm.includes('gruvboxdark')) return 'gruvbox-dark';
  if (norm.includes('gruvboxlight')) return 'gruvbox-light';
  if (norm.includes('solarizeddark')) return 'solarized-dark';
  if (norm.includes('solarizedlight')) return 'solarized-light';
  if (norm.includes('githublight')) return 'github-light';
  if (norm.includes('monokai')) return 'monokai';
  return isDark ? 'ansi' : 'light';
}

function mapTerminalThemeToAgy(themeName: string, isDark: boolean): string {
  const norm = themeName.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (norm.includes('tokyonight') && isDark) return 'tokyo night';
  if (norm.includes('solarizeddark')) return 'solarized dark';
  if (norm.includes('solarizedlight')) return 'solarized light';
  return 'terminal';
}

export function AgentThemesCard({ ctrl }: { ctrl: HostSettingsController }) {
  const { hostSettings, agentLaunch, saving, hostLabel, updateHostSettings, mutateAgentLaunch } =
    ctrl;
  const theme = useUiStore((s) => s.theme);
  const terminalSettings = useUiStore((s) => s.terminalSettings);

  const isDarkMode =
    theme === 'dark' ||
    (theme === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: dark)').matches);

  const activeTerminalName =
    isDarkMode || !terminalSettings.useSeparateLightTheme
      ? terminalSettings.darkTheme
      : terminalSettings.lightTheme;

  const userArgsMap = useMemo(
    () =>
      (agentLaunch.agentUserArgs as Record<string, string> | undefined) ??
      (agentLaunch.agentDefaultArgs as Record<string, string> | undefined) ??
      (hostSettings.agentDefaultArgs as Record<string, string> | undefined) ??
      {},
    [agentLaunch.agentDefaultArgs, agentLaunch.agentUserArgs, hostSettings.agentDefaultArgs]
  );

  const claudeSync = hostSettings.claudeCodeThemeSync === true;
  const claudeArgs = userArgsMap.claude ?? '';
  const codexArgs = userArgsMap.codex ?? '';
  const agyArgs = userArgsMap.antigravity ?? '';

  const claudeTheme = parseClaudeThemeArg(claudeArgs);
  const codexTheme = parseCodexThemeArg(codexArgs);
  const agyTheme = parseAgyThemeArg(agyArgs);

  const [customCodexTheme, setCustomCodexTheme] = useState('');
  const [syncingAll, setSyncingAll] = useState(false);

  const isCodexPreset = CODEX_THEME_OPTIONS.some((o) => o.value === codexTheme);

  const handleClaudeSyncToggle = async (enabled: boolean) => {
    nativeBridge.haptic('light');
    if (enabled && claudeTheme) {
      // Remove explicit --settings override so host's custom:orca theme applies cleanly
      await mutateAgentLaunch(
        { type: 'user-arguments', agent: 'claude', value: setClaudeThemeArg(claudeArgs, '') },
        'Claude theme sync'
      );
    }
    await updateHostSettings({ claudeCodeThemeSync: enabled }, 'Claude Code theme sync');
  };

  const handleClaudeExplicitTheme = async (nextTheme: string) => {
    nativeBridge.haptic('light');
    if (nextTheme && claudeSync) {
      await updateHostSettings({ claudeCodeThemeSync: false }, 'Claude Code theme sync');
    }
    await mutateAgentLaunch(
      {
        type: 'user-arguments',
        agent: 'claude',
        value: setClaudeThemeArg(claudeArgs, nextTheme),
      },
      'Claude Code theme'
    );
  };

  const handleCodexTheme = async (nextTheme: string) => {
    nativeBridge.haptic('light');
    await mutateAgentLaunch(
      {
        type: 'user-arguments',
        agent: 'codex',
        value: setCodexThemeArg(codexArgs, nextTheme),
      },
      'Codex TUI theme'
    );
  };

  const handleAgyTheme = async (nextScheme: string) => {
    nativeBridge.haptic('light');
    await mutateAgentLaunch(
      {
        type: 'user-arguments',
        agent: 'antigravity',
        value: setAgyThemeArg(agyArgs, nextScheme),
      },
      'Antigravity (agy) theme'
    );
  };

  const handleSyncAllToTerminal = async () => {
    setSyncingAll(true);
    nativeBridge.haptic('medium');
    try {
      const mappedCodex = mapTerminalThemeToCodex(activeTerminalName, isDarkMode);
      const mappedAgy = mapTerminalThemeToAgy(activeTerminalName, isDarkMode);
      if (claudeTheme) {
        await mutateAgentLaunch(
          { type: 'user-arguments', agent: 'claude', value: setClaudeThemeArg(claudeArgs, '') },
          'Claude theme'
        );
      }
      await updateHostSettings({ claudeCodeThemeSync: true }, 'Claude Code theme sync');
      await mutateAgentLaunch(
        {
          type: 'user-arguments',
          agent: 'codex',
          value: setCodexThemeArg(codexArgs, mappedCodex),
        },
        'Codex theme'
      );
      await mutateAgentLaunch(
        {
          type: 'user-arguments',
          agent: 'antigravity',
          value: setAgyThemeArg(agyArgs, mappedAgy),
        },
        'Antigravity theme'
      );
      nativeBridge.haptic('success');
    } finally {
      setSyncingAll(false);
    }
  };

  return (
    <SettingCard
      title="CLI Agent Themes — Claude · Codex · Antigravity (Remote Host)"
      description={`Controls visual themes for TUI sessions launched on ${hostLabel}. Applies to new sessions immediately.`}
      actions={
        <Button
          size="xs"
          variant="primary"
          loading={syncingAll}
          disabled={saving}
          icon={<Sparkles className="w-3 h-3" />}
          onClick={() => void handleSyncAllToTerminal()}
        >
          Match All to Terminal
        </Button>
      }
    >
      {/* Claude Code */}
      <SettingRow
        title="Claude Code — Sync with Nexora Terminal Palette"
        description="Automatically writes ~/.claude/themes/orca.json and selects custom:orca on your host whenever your terminal theme changes."
        control={
          <ToggleSwitch
            checked={claudeSync}
            disabled={saving || syncingAll}
            onChange={(next) => void handleClaudeSyncToggle(next)}
            label="Sync Claude Code theme with Nexora terminal"
          />
        }
      />
      <SettingRow
        title="Claude Code — Explicit Theme Override"
        description={
          claudeSync
            ? 'Terminal palette sync is active (picking a theme here switches to explicit override).'
            : 'Passes --settings \'{"theme":"..."}\' to claude on launch.'
        }
        control={
          <div className="flex items-center gap-2">
            {claudeSync && <Badge variant="success">custom:orca</Badge>}
            <select
              value={claudeTheme}
              disabled={saving || syncingAll}
              onChange={(e) => void handleClaudeExplicitTheme(e.target.value)}
              className="h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground max-w-[220px]"
            >
              {CLAUDE_THEME_OPTIONS.map((opt) => (
                <option key={opt.value || 'default'} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        }
      />

      {/* Codex CLI */}
      <SettingRow
        title="Codex CLI — TUI Theme ([tui].theme)"
        description='Passes -c tui.theme="..." to codex on launch (works with Nexora managed CODEX_HOME).'
        control={
          <div className="flex items-center gap-2 flex-wrap justify-end">
            <select
              value={isCodexPreset ? codexTheme : '__custom__'}
              disabled={saving || syncingAll}
              onChange={(e) => {
                if (e.target.value === '__custom__') {
                  setCustomCodexTheme(codexTheme || 'dracula');
                } else {
                  setCustomCodexTheme('');
                  void handleCodexTheme(e.target.value);
                }
              }}
              className="h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground max-w-[220px]"
            >
              {CODEX_THEME_OPTIONS.map((opt) => (
                <option key={opt.value || 'default'} value={opt.value}>
                  {opt.label}
                </option>
              ))}
              <option value="__custom__">Custom theme name…</option>
            </select>
            {(!isCodexPreset || customCodexTheme) && (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={customCodexTheme || codexTheme}
                  onChange={(e) => setCustomCodexTheme(e.target.value)}
                  placeholder="theme-slug"
                  className="h-8 w-32 px-2 rounded-[8px] bg-surface border border-border text-xs font-mono text-foreground"
                />
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={saving}
                  icon={<Check className="w-3 h-3" />}
                  onClick={() => void handleCodexTheme(customCodexTheme || codexTheme)}
                >
                  Apply
                </Button>
              </div>
            )}
          </div>
        }
      />

      {/* Antigravity (agy) */}
      <SettingRow
        title="Antigravity (agy) — Color Scheme"
        description={
          'Passes --settings \'{"colorScheme":"..."}\' to agy on launch ("terminal" inherits Nexora’s terminal palette).'
        }
        control={
          <select
            value={agyTheme}
            disabled={saving || syncingAll}
            onChange={(e) => void handleAgyTheme(e.target.value)}
            className="h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground max-w-[240px]"
          >
            {AGY_THEME_OPTIONS.map((opt) => (
              <option key={opt.value || 'default'} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        }
      />
    </SettingCard>
  );
}
