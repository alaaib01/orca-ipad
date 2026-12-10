import React, { useEffect, useState } from 'react';
import {
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Monitor,
  Moon,
  RefreshCw,
  RotateCcw,
  Send,
  Sun,
} from 'lucide-react';
import {
  useUiStore,
  type AccentColorId,
  type AppSurfaceStyle,
  type ChatWidthMode,
  type PetCharacterId,
  type SidebarAppearanceMode,
  type ThemePreference,
} from '@/state';
import type { ForkFeatureFlags } from '@/rpc';
import { nativeBridge, type NativePushStatus } from '@/native/bridge';
import {
  loadPushPrefs,
  savePushPrefs,
  sendTestPushNotification,
  syncPushRegistrationWithHost,
  unregisterPushFromHost,
  type ApnsEnvironmentPref,
  type PushNotificationPrefs,
  type PushSyncOutcome,
} from '@/native/push';
import { Badge, Button, ErrorBanner, SegmentedControl, cn } from '@/components/ui';
import {
  SectionHeader,
  SettingCard,
  SettingRow,
  ToggleSwitch,
  type HostSettingsController,
} from './types';
import { AgentThemesCard } from './AgentThemesCard';

/* -------------------------- Appearance & Layout --------------------------- */

const THEME_CARDS: Array<{
  id: ThemePreference;
  label: string;
  desc: string;
  icon: React.ReactNode;
  previewBg: string;
  previewCard: string;
  previewAccent: string;
}> = [
  {
    id: 'dark',
    label: 'Obsidian Dark',
    desc: 'Low-glare studio dark theme',
    icon: <Moon className="w-3.5 h-3.5" />,
    previewBg: 'bg-[#09090c]',
    previewCard: 'bg-[#14161c] border-white/10',
    previewAccent: 'bg-[#f4f5f8]',
  },
  {
    id: 'light',
    label: 'Paper Light',
    desc: 'Crisp high-contrast daylight theme',
    icon: <Sun className="w-3.5 h-3.5" />,
    previewBg: 'bg-[#f5f6f8]',
    previewCard: 'bg-white border-black/10',
    previewAccent: 'bg-[#111318]',
  },
  {
    id: 'system',
    label: 'Match System',
    desc: 'Follows macOS / iPadOS appearance',
    icon: <Monitor className="w-3.5 h-3.5" />,
    previewBg: 'bg-gradient-to-r from-[#09090c] via-[#09090c] to-[#f5f6f8]',
    previewCard: 'bg-[#1b1e26]/85 border-white/15',
    previewAccent: 'bg-[#a78bfa]',
  },
];

const SURFACE_STYLES: Array<{
  id: AppSurfaceStyle;
  label: string;
  desc: string;
}> = [
  { id: 'default', label: 'Studio Default', desc: 'Crisp neutral paper & obsidian surfaces' },
  { id: 'match-terminal', label: 'Match Terminal', desc: 'Synthesizes app chrome from your terminal theme' },
  { id: 'midnight', label: 'Midnight OLED', desc: 'Deeper blacks with elevated contrast' },
  { id: 'slate', label: 'Cool Slate', desc: 'Subtle blue-slate studio tint' },
  { id: 'high-contrast', label: 'High Contrast', desc: 'Sharper borders & pure ink legibility' },
];

const ACCENT_SWATCHES: Array<{ id: AccentColorId; label: string; color: string }> = [
  { id: 'mono', label: 'Monochrome', color: '#71717a' },
  { id: 'blue', label: 'Ocean Blue', color: '#3b82f6' },
  { id: 'violet', label: 'Studio Violet', color: '#8b5cf6' },
  { id: 'emerald', label: 'Emerald', color: '#10b981' },
  { id: 'amber', label: 'Amber', color: '#f59e0b' },
  { id: 'rose', label: 'Rose', color: '#f43f5e' },
  { id: 'cyan', label: 'Cyan', color: '#06b6d4' },
];

const SIDEBAR_TINT_SWATCHES = [
  '#18181b',
  '#1e3a8a',
  '#4c1d95',
  '#064e3b',
  '#7c2d12',
  '#831843',
  '#164e63',
];

const PET_CHARACTERS: Array<{ id: PetCharacterId; label: string; desc: string }> = [
  { id: 'orca', label: 'Orca', desc: 'Expressive killer whale mascot' },
  { id: 'claudino', label: 'Claudino', desc: 'Arcane code mage companion' },
  { id: 'codex-bot', label: 'Codex Bot', desc: 'Retro visor terminal droid' },
  { id: 'gremlin', label: 'Gremlin', desc: 'Mischievous bug hunter imp' },
];

export function AppearanceSection({ ctrl }: { ctrl: HostSettingsController }) {
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen);
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const setInspectorOpen = useUiStore((s) => s.setInspectorOpen);
  const appearance = useUiStore((s) => s.appearanceSettings);
  const updateAppearance = useUiStore((s) => s.updateAppearanceSettings);
  const resetAppearance = useUiStore((s) => s.resetAppearanceSettings);
  const petSettings = useUiStore((s) => s.petSettings);
  const updatePetSettings = useUiStore((s) => s.updatePetSettings);
  const resetPetSettings = useUiStore((s) => s.resetPetSettings);

  const syncChatAppearanceToHost = (next: Partial<typeof appearance>) => {
    const merged = { ...appearance, ...next };
    updateAppearance(next);
    void ctrl.updateHostSettings(
      {
        nativeChatAppearance: {
          fontSize: merged.chatFontSize,
          codeFontSize: merged.chatCodeFontSize,
          lineHeight: merged.chatLineHeight,
          width: merged.chatWidth,
          matchTerminalInterface: merged.chatMatchTerminal,
        },
      },
      'Agent chat appearance'
    );
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Appearance, Theming & Agent Themes"
        description="Customize app surface style, accent colors, sidebar tint, chat typography, Claude/Codex/Antigravity themes, and Desktop Pet."
        scope="device"
        actions={
          <Button
            size="xs"
            variant="ghost"
            icon={<RotateCcw className="w-3 h-3" />}
            onClick={() => {
              nativeBridge.haptic('light');
              resetAppearance();
            }}
          >
            Reset Defaults
          </Button>
        }
      />

      {/* Base Mode */}
      <SettingCard title="Color Mode & Surface Style">
        <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          {THEME_CARDS.map((card) => {
            const active = theme === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => {
                  nativeBridge.haptic('light');
                  setTheme(card.id);
                  void ctrl.updateHostSettings({ theme: card.id }, 'App theme mode');
                }}
                className={cn(
                  'rounded-[13px] p-3 text-left border transition-all cursor-pointer space-y-2.5',
                  active
                    ? 'bg-card border-foreground/45 [box-shadow:var(--shadow-card)]'
                    : 'bg-surface/50 border-border hover-surface'
                )}
              >
                <div
                  className={cn(
                    'h-12 rounded-[8px] p-2 flex items-center gap-1.5 border border-border/60 overflow-hidden',
                    card.previewBg
                  )}
                >
                  <div className={cn('w-6 h-full rounded-[4px] border', card.previewCard)} />
                  <div className={cn('flex-1 h-full rounded-[4px] border p-1.5 space-y-1', card.previewCard)}>
                    <div className={cn('h-1.5 w-8 rounded-full opacity-80', card.previewAccent)} />
                    <div className="h-1 w-12 rounded-full bg-muted-foreground/30" />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      {card.icon}
                      <span>{card.label}</span>
                    </div>
                    <p className="text-[10.5px] text-muted-foreground mt-0.5">{card.desc}</p>
                  </div>
                  {active && <Check className="w-4 h-4 text-success shrink-0" />}
                </div>
              </button>
            );
          })}
        </div>

        <SettingRow
          title="App Surface Style"
          description="Match Terminal automatically tints every panel to harmonize with your selected terminal theme."
          control={
            <select
              value={appearance.surfaceStyle}
              onChange={(e) => {
                const surfaceStyle = e.target.value as AppSurfaceStyle;
                nativeBridge.haptic('light');
                updateAppearance({ surfaceStyle });
                const hostAppTheme = surfaceStyle === 'match-terminal' ? 'match-terminal' : null;
                void ctrl.updateHostSettings(
                  {
                    pluginAppThemeDark: hostAppTheme,
                    pluginAppThemeLight: hostAppTheme,
                  },
                  'App surface style'
                );
              }}
              className="h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground"
            >
              {SURFACE_STYLES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} — {s.desc}
                </option>
              ))}
            </select>
          }
        />

        <SettingRow
          title="Accent Color"
          description="Applies across primary actions, focus rings, and AI highlights."
          control={
            <div className="flex items-center gap-2 flex-wrap justify-end">
              {ACCENT_SWATCHES.map((sw) => {
                const active = appearance.accentColor === sw.id;
                return (
                  <button
                    key={sw.id}
                    type="button"
                    title={sw.label}
                    aria-label={sw.label}
                    onClick={() => {
                      nativeBridge.haptic('light');
                      updateAppearance({ accentColor: sw.id });
                    }}
                    className={cn(
                      'w-6 h-6 rounded-full flex items-center justify-center border transition-transform cursor-pointer',
                      active
                        ? 'scale-110 ring-2 ring-foreground/60 ring-offset-2 ring-offset-card border-white/40'
                        : 'border-black/20 hover:scale-105'
                    )}
                    style={{ backgroundColor: sw.color }}
                  >
                    {active && <Check className="w-3 h-3 text-white drop-shadow" />}
                  </button>
                );
              })}
            </div>
          }
        />
      </SettingCard>

      {/* CLI Agent Themes (Claude Code, Codex, Antigravity) */}
      <AgentThemesCard ctrl={ctrl} />

      {/* Left Sidebar Appearance */}
      <SettingCard
        title="Sidebar Tint & Style"
        description={`Synced with remote host (${ctrl.hostLabel}) leftSidebarAppearanceMode.`}
      >
        <SettingRow
          title="Sidebar Surface Mode"
          control={
            <SegmentedControl<SidebarAppearanceMode>
              size="sm"
              value={appearance.sidebarAppearanceMode}
              onChange={(sidebarAppearanceMode) => {
                nativeBridge.haptic('light');
                updateAppearance({ sidebarAppearanceMode });
                void ctrl.updateHostSettings(
                  { leftSidebarAppearanceMode: sidebarAppearanceMode },
                  'Sidebar appearance mode'
                );
              }}
              options={[
                { value: 'default', label: 'Default' },
                { value: 'match-terminal', label: 'Match Terminal' },
                { value: 'tinted', label: 'Tinted' },
              ]}
            />
          }
        />
        {appearance.sidebarAppearanceMode === 'tinted' && (
          <>
            <SettingRow
              title="Sidebar Tint Color"
              control={
                <div className="flex items-center gap-2 flex-wrap justify-end">
                  {SIDEBAR_TINT_SWATCHES.map((hex) => {
                    const active = appearance.sidebarTintColor.toLowerCase() === hex;
                    return (
                      <button
                        key={hex}
                        type="button"
                        aria-label={`Sidebar tint ${hex}`}
                        onClick={() => {
                          updateAppearance({ sidebarTintColor: hex });
                          void ctrl.updateHostSettings(
                            { leftSidebarTintColor: hex },
                            'Sidebar tint color'
                          );
                        }}
                        className={cn(
                          'w-5 h-5 rounded-full border cursor-pointer',
                          active
                            ? 'ring-2 ring-foreground/60 ring-offset-1 ring-offset-card border-white/40'
                            : 'border-white/15'
                        )}
                        style={{ backgroundColor: hex }}
                      />
                    );
                  })}
                  <input
                    type="color"
                    aria-label="Custom sidebar tint color"
                    value={appearance.sidebarTintColor}
                    onChange={(e) => {
                      const hex = e.target.value;
                      updateAppearance({ sidebarTintColor: hex });
                      void ctrl.updateHostSettings(
                        { leftSidebarTintColor: hex },
                        'Sidebar tint color'
                      );
                    }}
                    className="w-7 h-7 rounded-md bg-transparent border border-border cursor-pointer"
                  />
                </div>
              }
            />
            <SettingRow
              title="Tint Strength"
              control={
                <div className="flex items-center gap-2.5">
                  <input
                    type="range"
                    min={0}
                    max={35}
                    step={1}
                    aria-label="Sidebar tint opacity"
                    value={Math.round(appearance.sidebarTintOpacity * 100)}
                    onChange={(e) => {
                      const opacity = Number(e.target.value) / 100;
                      updateAppearance({ sidebarTintOpacity: opacity });
                      void ctrl.updateHostSettings(
                        { leftSidebarTintOpacity: opacity },
                        'Sidebar tint opacity'
                      );
                    }}
                    className="w-28 accent-foreground"
                  />
                  <span className="font-mono text-xs text-foreground w-10 text-right orca-tabular">
                    {Math.round(appearance.sidebarTintOpacity * 100)}%
                  </span>
                </div>
              }
            />
          </>
        )}
      </SettingCard>

      {/* Native Agent Chat Appearance */}
      <SettingCard
        title="Agent Chat Appearance"
        description={`Controls reading width, text size, code block size & line spacing (synced to ${ctrl.hostLabel}).`}
      >
        <SettingRow
          title="Reading Width"
          control={
            <SegmentedControl<ChatWidthMode>
              size="sm"
              value={appearance.chatWidth}
              onChange={(chatWidth) => syncChatAppearanceToHost({ chatWidth })}
              options={[
                { value: 'comfortable', label: 'Comfortable' },
                { value: 'wide', label: 'Wide' },
                { value: 'full', label: 'Full' },
              ]}
            />
          }
        />
        <SettingRow
          title="Chat Text Size"
          control={
            <div className="flex items-center gap-2.5">
              <input
                type="range"
                min={12}
                max={20}
                step={0.5}
                aria-label="Chat text size"
                value={appearance.chatFontSize}
                onChange={(e) => syncChatAppearanceToHost({ chatFontSize: Number(e.target.value) })}
                className="w-28 accent-foreground"
              />
              <span className="font-mono text-xs text-foreground w-12 text-right orca-tabular">
                {appearance.chatFontSize}px
              </span>
            </div>
          }
        />
        <SettingRow
          title="Chat Code Block Size"
          control={
            <div className="flex items-center gap-2.5">
              <input
                type="range"
                min={11}
                max={18}
                step={0.5}
                aria-label="Chat code block size"
                value={appearance.chatCodeFontSize}
                onChange={(e) =>
                  syncChatAppearanceToHost({ chatCodeFontSize: Number(e.target.value) })
                }
                className="w-28 accent-foreground"
              />
              <span className="font-mono text-xs text-foreground w-12 text-right orca-tabular">
                {appearance.chatCodeFontSize}px
              </span>
            </div>
          }
        />
        <SettingRow
          title="Chat Line Height"
          control={
            <div className="flex items-center gap-2.5">
              <input
                type="range"
                min={1.3}
                max={1.9}
                step={0.05}
                aria-label="Chat line height"
                value={appearance.chatLineHeight}
                onChange={(e) =>
                  syncChatAppearanceToHost({ chatLineHeight: Number(e.target.value) })
                }
                className="w-28 accent-foreground"
              />
              <span className="font-mono text-xs text-foreground w-12 text-right orca-tabular">
                {appearance.chatLineHeight.toFixed(2)}
              </span>
            </div>
          }
        />
        <SettingRow
          title="Match Terminal Interface in Chat"
          description="Use monospace styling and terminal colors for agent chat sessions."
          control={
            <ToggleSwitch
              checked={appearance.chatMatchTerminal}
              onChange={(chatMatchTerminal) => syncChatAppearanceToHost({ chatMatchTerminal })}
              label="Match terminal interface in chat"
            />
          }
        />
      </SettingCard>

      {/* Desktop Pet Companion */}
      <SettingCard
        title="Desktop Pet Companion"
        description="Interactive macOS & desktop companion that reacts live to remote agents, surfaces waiting approvals, and opens the quick Command Hub."
        actions={
          <Button
            size="xs"
            variant="ghost"
            icon={<RotateCcw className="w-3 h-3" />}
            onClick={() => {
              nativeBridge.haptic('light');
              resetPetSettings();
            }}
          >
            Reset Pet
          </Button>
        }
      >
        <SettingRow
          title="Show Desktop Pet"
          description="Enabled by default on macOS / desktop screens. Drag anywhere or click to open the Pet Command Hub."
          control={
            <ToggleSwitch
              checked={petSettings.enabled}
              onChange={(enabled) => updatePetSettings({ enabled, peekMinimized: false })}
              label="Enable desktop pet"
            />
          }
        />
        {petSettings.enabled && (
          <>
            <SettingRow
              title="Companion Character"
              control={
                <SegmentedControl<PetCharacterId>
                  size="sm"
                  value={petSettings.character}
                  onChange={(character) => {
                    nativeBridge.haptic('light');
                    updatePetSettings({ character });
                  }}
                  options={PET_CHARACTERS.map((c) => ({ value: c.id, label: c.label }))}
                />
              }
            />
            <SettingRow
              title="Pet Size"
              control={
                <div className="flex items-center gap-2.5">
                  <input
                    type="range"
                    min={64}
                    max={148}
                    step={4}
                    aria-label="Pet size"
                    value={petSettings.size}
                    onChange={(e) => updatePetSettings({ size: Number(e.target.value) })}
                    className="w-28 accent-foreground"
                  />
                  <span className="font-mono text-xs text-foreground w-10 text-right orca-tabular">
                    {petSettings.size}px
                  </span>
                </div>
              }
            />
            {nativeBridge.isNativeMac && (
              <SettingRow
                title="Float Across macOS Desktop (All Apps & Spaces)"
                description="Detach the pet into a native always-on-top macOS floating panel so you can drag it anywhere on your desktop and chat with agents without opening Nexora."
                control={
                  <ToggleSwitch
                    checked={petSettings.floatingDesktop}
                    onChange={(floatingDesktop) => updatePetSettings({ floatingDesktop })}
                    label="Float pet across macOS desktop"
                  />
                }
              />
            )}
            <SettingRow
              title="Native OS Agent & Timer Notifications"
              description="Send macOS / iPadOS notification banners when an agent needs input, finishes a run, or your focus timer completes."
              control={
                <div className="flex items-center gap-2">
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() =>
                      void nativeBridge.sendLocalNotification({
                        title: 'Nexora Companion Alert',
                        body: 'Desktop notifications are active!',
                        sound: true,
                      })
                    }
                  >
                    Test
                  </Button>
                  <ToggleSwitch
                    checked={petSettings.nativeNotifications}
                    onChange={(nativeNotifications) => updatePetSettings({ nativeNotifications })}
                    label="Enable native OS notifications from pet"
                  />
                </div>
              }
            />
            <SettingRow
              title="Floating Agent Alert Bubbles"
              description="Float glass speech bubbles next to the pet when an agent needs input or finishes."
              control={
                <ToggleSwitch
                  checked={petSettings.showBubbles}
                  onChange={(showBubbles) => updatePetSettings({ showBubbles })}
                  label="Show pet floating alert bubbles"
                />
              }
            />
            <SettingRow
              title="Hover Quick Action Pill"
              description="Show quick actions (Inbox, Refine Prompt, New Chat, Snooze) when hovering the pet."
              control={
                <ToggleSwitch
                  checked={petSettings.showQuickBar}
                  onChange={(showQuickBar) => updatePetSettings({ showQuickBar })}
                  label="Show pet hover quick actions"
                />
              }
            />
            <SettingRow
              title="Gentle Celebration Chimes"
              description="Play a soft Web Audio chime when an agent finishes or needs approval."
              control={
                <ToggleSwitch
                  checked={petSettings.soundEffects}
                  onChange={(soundEffects) => updatePetSettings({ soundEffects })}
                  label="Enable pet sound chimes"
                />
              }
            />
          </>
        )}
      </SettingCard>

      <SettingCard title="Typography, Scale & Effects (This Device)">
        <SettingRow
          title="Interface Font"
          description="Choose between bundled Geist UI typography or Apple System SF Pro."
          control={
            <SegmentedControl
              size="sm"
              value={appearance.uiFont}
              onChange={(uiFont) => updateAppearance({ uiFont })}
              options={[
                { value: 'geist', label: 'Geist' },
                { value: 'system', label: 'System SF Pro' },
              ]}
            />
          }
        />
        <SettingRow
          title="Interface Density"
          control={
            <SegmentedControl
              size="sm"
              value={appearance.density}
              onChange={(density) => updateAppearance({ density })}
              options={[
                { value: 'comfortable', label: 'Comfortable' },
                { value: 'compact', label: 'Compact' },
              ]}
            />
          }
        />
        <SettingRow
          title="Interface Zoom"
          description="Scale UI text and controls comfortably for Mac monitors or iPad distance."
          control={
            <SegmentedControl
              size="sm"
              value={String(appearance.uiScale)}
              onChange={(v) => updateAppearance({ uiScale: Number(v) })}
              options={[
                { value: '90', label: '90%' },
                { value: '95', label: '95%' },
                { value: '100', label: '100%' },
                { value: '105', label: '105%' },
                { value: '110', label: '110%' },
              ]}
            />
          }
        />
        <SettingRow
          title="Code Editor Font Size"
          control={
            <div className="flex items-center gap-2.5">
              <input
                type="range"
                min={11}
                max={20}
                step={1}
                aria-label="Code editor font size"
                value={appearance.editorFontSize}
                onChange={(e) => {
                  const editorFontSize = Number(e.target.value);
                  updateAppearance({ editorFontSize });
                  void ctrl.updateHostSettings({ editorFontSize }, 'Editor font size');
                }}
                className="w-28 accent-foreground"
              />
              <span className="font-mono text-xs text-foreground w-10 text-right orca-tabular">
                {appearance.editorFontSize}px
              </span>
            </div>
          }
        />
        <SettingRow
          title="Reduce Visual Effects"
          description="Disables frosted-glass backdrop blur and panel animations for maximum snappiness."
          control={
            <ToggleSwitch
              checked={appearance.reduceEffects}
              onChange={(reduceEffects) => {
                updateAppearance({ reduceEffects });
                void ctrl.updateHostSettings({ reduceVisualEffects: reduceEffects }, 'Reduce visual effects');
              }}
              label="Reduce visual effects"
            />
          }
        />
      </SettingCard>

      <SettingCard title="Workspace Panels (This Device)">
        <SettingRow
          title="Context Sidebar"
          description="Show Projects, Worktrees & Fork Studio navigation on the left."
          control={
            <ToggleSwitch
              checked={sidebarOpen}
              onChange={setSidebarOpen}
              label="Toggle Context Sidebar"
            />
          }
        />
        <SettingRow
          title="Right Inspector"
          description="Show Files, Ripgrep Search, Git, Vault, Ports & Checks on the right."
          control={
            <ToggleSwitch
              checked={inspectorOpen}
              onChange={setInspectorOpen}
              label="Toggle Right Inspector"
            />
          }
        />
      </SettingCard>

      <SettingCard
        title="Host Worktree Card Style & Density"
        description={`Synced to remote host (${ctrl.hostLabel}) so desktop & paired apps match.`}
      >
        <SettingRow
          title="Compact Worktree Cards"
          description="Use tighter vertical spacing in the worktree list."
          control={
            <ToggleSwitch
              checked={ctrl.hostSettings.compactWorktreeCards === true}
              disabled={ctrl.saving}
              onChange={(next) =>
                void ctrl.updateHostSettings({ compactWorktreeCards: next }, 'Compact worktree cards')
              }
              label="Compact worktree cards"
            />
          }
        />
        <SettingRow
          title="Show Worktree Details Row"
          description="Display branch/status metadata line beneath worktree titles."
          control={
            <ToggleSwitch
              checked={ctrl.hostSettings.worktreeCardDetailsRow !== false}
              disabled={ctrl.saving}
              onChange={(next) =>
                void ctrl.updateHostSettings(
                  { worktreeCardDetailsRow: next },
                  'Worktree details row'
                )
              }
              label="Show worktree details row"
            />
          }
        />
        <SettingRow
          title="Modern Worktree Card Style (v2)"
          description="Enable Nexora's updated worktree card layout on your host."
          control={
            <ToggleSwitch
              checked={ctrl.hostSettings.experimentalWorktreeCardV2 === true}
              disabled={ctrl.saving}
              onChange={(next) =>
                void ctrl.updateHostSettings(
                  { experimentalWorktreeCardV2: next },
                  'Worktree card style v2'
                )
              }
              label="Worktree card style v2"
            />
          }
        />
      </SettingCard>
    </div>
  );
}

/* --------------------------- Push Notifications --------------------------- */

export function NotificationsSection({ ctrl }: { ctrl: HostSettingsController }) {
  const [pushPrefs, setPushPrefs] = useState<PushNotificationPrefs>(() => loadPushPrefs());
  const [nativePushStatus, setNativePushStatus] = useState<NativePushStatus | null>(null);
  const [pushSyncOutcome, setPushSyncOutcome] = useState<PushSyncOutcome | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [testPushResult, setTestPushResult] = useState<{ ok: boolean; message: string } | null>(
    null
  );
  const [testPushBusy, setTestPushBusy] = useState(false);
  const [showGatewayHelp, setShowGatewayHelp] = useState(false);

  useEffect(() => {
    void nativeBridge.getPushStatus().then(setNativePushStatus);
  }, []);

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
      setNativePushStatus(await nativeBridge.getPushStatus());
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

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Push Notifications (APNs)"
        description="Register this device's APNs token with your remote Nexora host to receive alerts when agents need approval, finish a run, or ring the bell."
        scope="host"
        hostLabel={ctrl.hostLabel}
        actions={
          <>
            <Button
              size="xs"
              variant="secondary"
              loading={testPushBusy}
              icon={<Send className="w-3 h-3" />}
              onClick={() => void handleSendTestPush()}
            >
              Send Test
            </Button>
            <Button
              size="xs"
              variant="primary"
              loading={pushBusy}
              icon={<RefreshCw className="w-3 h-3" />}
              onClick={() => void applyPushPrefs({ ...pushPrefs, enabled: true })}
            >
              Sync APNs
            </Button>
          </>
        }
      />

      {pushSyncOutcome && !pushSyncOutcome.ok && <ErrorBanner message={pushSyncOutcome.message} />}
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

      <SettingCard title="Delivery Filters">
        <SettingRow
          title="Enable APNs Push Notifications"
          description="Register this device with your paired remote Nexora host."
          control={
            <ToggleSwitch
              checked={pushPrefs.enabled}
              onChange={(enabled) => void applyPushPrefs({ ...pushPrefs, enabled })}
              label="Enable APNs push notifications"
            />
          }
        />
        <SettingRow
          title="Only When Desktop Is Away"
          description="Suppress pushes while the Nexora desktop window on your host is active."
          control={
            <ToggleSwitch
              checked={pushPrefs.onlyWhenDesktopAway}
              onChange={(onlyWhenDesktopAway) =>
                void applyPushPrefs({ ...pushPrefs, onlyWhenDesktopAway })
              }
              label="Only when desktop is away"
            />
          }
        />
        <SettingRow
          title="Only When Agent Needs Input"
          description="Alert only for approvals, questions, or blocked workers."
          control={
            <ToggleSwitch
              checked={pushPrefs.onlyWhenAgentNeedsInput}
              onChange={(onlyWhenAgentNeedsInput) =>
                void applyPushPrefs({ ...pushPrefs, onlyWhenAgentNeedsInput })
              }
              label="Only when agent needs input"
            />
          }
        />
        <SettingRow
          title="APNs Environment"
          description="Use Sandbox for Xcode / local testing builds (auto-detected from your provisioning profile). Switch to Production only for App Store / TestFlight builds."
          control={
            <SegmentedControl<ApnsEnvironmentPref>
              size="sm"
              value={pushPrefs.apnsEnvironmentOverride ?? 'auto'}
              onChange={(apnsEnvironmentOverride) =>
                void applyPushPrefs({ ...pushPrefs, apnsEnvironmentOverride })
              }
              options={[
                { value: 'auto', label: `Auto (${nativePushStatus?.apnsEnvironment ?? 'sandbox'})` },
                { value: 'sandbox', label: 'Sandbox' },
                { value: 'production', label: 'Production' },
              ]}
            />
          }
        />
        <SettingRow
          title="Notification Sound"
          control={
            <ToggleSwitch
              checked={pushPrefs.sound}
              onChange={(sound) => void applyPushPrefs({ ...pushPrefs, sound })}
              label="Notification sound"
            />
          }
        />
      </SettingCard>

      <SettingCard title="APNs Status">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 px-4 py-3.5 text-xs">
          <div className="space-y-1">
            <div className="text-[10.5px] text-muted-foreground">Permission</div>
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
          <div className="space-y-1">
            <div className="text-[10.5px] text-muted-foreground">Environment</div>
            <div className="font-mono text-foreground">
              {nativePushStatus?.apnsEnvironment ?? 'sandbox'}
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-[10.5px] text-muted-foreground">Bundle Topic</div>
            <div className="font-mono text-foreground truncate">
              {nativePushStatus?.bundleId ??
                (nativeBridge.isNativeMac ? 'com.orca.mac.workstation' : 'com.orca.ipad.workstation')}
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-[10.5px] text-muted-foreground">Device Token</div>
            <div className="font-mono text-foreground truncate">
              {nativePushStatus?.tokenPreview ??
                (nativePushStatus?.hasToken ? 'Registered' : 'Not registered')}
            </div>
          </div>
        </div>
        {nativePushStatus?.lastError && (
          <div className="px-4 py-2.5 text-[11px] text-warning space-y-1">
            <div>{nativePushStatus.lastError}</div>
            {nativePushStatus.lastError.toLowerCase().includes('not allowed') && (
              <div className="text-muted-foreground">
                Tip: Apple blocks APNs on unsigned builds (e.g. CLI <code className="font-mono">CODE_SIGNING_ALLOWED=NO</code>). Run the app signed from Xcode with Push Notifications capability enabled to receive native APNs tokens.
              </div>
            )}
          </div>
        )}
      </SettingCard>

      <SettingCard>
        <button
          type="button"
          onClick={() => setShowGatewayHelp((v) => !v)}
          className="w-full flex items-center justify-between gap-2 px-4 py-3 text-xs font-medium text-foreground hover-surface cursor-pointer"
        >
          <span>Host APNs Push Gateway Setup (Apple Developer .p8 Key)</span>
          {showGatewayHelp ? (
            <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />
          )}
        </button>
        {showGatewayHelp && (
          <div className="px-4 pb-4 pt-2 space-y-2 text-[11.5px] text-muted-foreground">
            <p className="leading-relaxed">
              Run once on your Mac host with your Apple Developer APNs <code className="font-mono text-foreground">.p8</code> key:
            </p>
            <pre className="p-2.5 rounded-lg bg-surface border border-border font-mono text-[10.5px] text-foreground overflow-x-auto whitespace-pre-wrap break-all">
{`bash /Volumes/dev/orca-new/fork/scripts/local-push-gateway.sh store-key <AuthKey_KEYID.p8>
bash /Volumes/dev/orca-new/fork/scripts/local-push-gateway.sh install \\
  --app ipad --team-id 76Y3RA785B --key-id <APNS_KEY_ID> --bundle-id <your.bundle.id.ipad>`}
            </pre>
          </div>
        )}
      </SettingCard>
    </div>
  );
}

/* ----------------------------- Fork Studio Flags -------------------------- */

const FLAG_GROUPS: Array<{
  group: string;
  items: Array<{ key: keyof ForkFeatureFlags; label: string; desc: string }>;
}> = [
  {
    group: 'Workflows',
    items: [
      { key: 'gitControl', label: 'Git Control', desc: 'Graph, Changes, Branches, Worktrees, Stashes, Conflicts, Reviews & CI' },
      { key: 'plans', label: 'Plans', desc: 'Implementation plans, task board & dependency DAG' },
      { key: 'reports', label: 'Reports', desc: 'Agent reports, reviews, decisions & notes' },
      { key: 'orchestra', label: 'Orchestra', desc: 'Multi-agent runs, workers, gates & workflow designer' },
    ],
  },
  {
    group: 'Agent Tools',
    items: [
      { key: 'skillsContext', label: 'Skills & Context', desc: 'Skill groups, target assignments & drift status' },
      { key: 'memoryMaintenance', label: 'Memory Maintenance', desc: 'Consolidation, audit, sessions handoff & cleanup' },
      { key: 'promptRefiner', label: 'Prompt Refiner', desc: 'Clarify and sharpen engineering prompts' },
      { key: 'usage', label: 'AI Usage', desc: 'Live provider quotas, account switcher & token analytics' },
    ],
  },
  {
    group: 'Engineering',
    items: [
      { key: 'mastery', label: 'Engineering Mastery', desc: 'Socratic learning workspace & spaced review' },
    ],
  },
];

export function ForkFlagsSection() {
  const featureFlags = useUiStore((s) => s.featureFlags);
  const setFeatureFlag = useUiStore((s) => s.setFeatureFlag);
  const allItems = FLAG_GROUPS.flatMap((g) => g.items);
  const allEnabled = allItems.every((f) => featureFlags[f.key]);
  const enabledCount = allItems.filter((f) => featureFlags[f.key]).length;

  return (
    <div className="space-y-5">
      <SectionHeader
        title={`Private Fork Studio (${enabledCount}/${allItems.length})`}
        description="Choose which Fork Studio pages appear in the Icon Rail, Sidebar, and Command Palette."
        scope="device"
        actions={
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">All Pages</span>
            <ToggleSwitch
              checked={allEnabled}
              onChange={(enabled) => {
                for (const item of allItems) setFeatureFlag(item.key, enabled);
              }}
              label="Toggle all Fork Studio pages"
            />
          </div>
        }
      />

      {FLAG_GROUPS.map((grp) => (
        <SettingCard key={grp.group} title={grp.group}>
          {grp.items.map((item) => (
            <SettingRow
              key={item.key}
              title={item.label}
              description={item.desc}
              control={
                <ToggleSwitch
                  checked={featureFlags[item.key]}
                  onChange={(next) => setFeatureFlag(item.key, next)}
                  label={`Toggle ${item.label}`}
                />
              }
            />
          ))}
        </SettingCard>
      ))}
    </div>
  );
}

/* --------------------------- Keyboard Shortcuts --------------------------- */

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

export function ShortcutsSection() {
  return (
    <div className="space-y-5">
      <SectionHeader
        title="Keyboard Shortcuts"
        description="Works with both Mac keyboards and iPad hardware keyboards (⌘ shortcuts never hijack Ctrl chords in terminals)."
        scope="device"
      />
      <SettingCard>
        {SHORTCUTS.map((s) => (
          <div key={s.keys} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
            <span className="text-foreground">{s.desc}</span>
            <kbd className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-surface border border-border text-muted-foreground shrink-0">
              {s.keys}
            </kbd>
          </div>
        ))}
      </SettingCard>
    </div>
  );
}
