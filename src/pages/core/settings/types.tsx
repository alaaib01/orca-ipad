import React from 'react';
import {
  Bell,
  Bot,
  Cpu,
  Flag,
  FolderGit2,
  Keyboard,
  Laptop,
  Palette,
  Server,
  Terminal,
} from 'lucide-react';
import { nativeBridge } from '@/native/bridge';
import { Badge, cn } from '@/components/ui';

export type SettingsSectionId =
  | 'host'
  | 'projects'
  | 'agents'
  | 'providers'
  | 'terminal'
  | 'appearance'
  | 'notifications'
  | 'flags'
  | 'shortcuts';

export interface SettingsSectionMeta {
  id: SettingsSectionId;
  group: 'host' | 'device';
  label: string;
  shortDesc: string;
  keywords: string;
  icon: React.ReactNode;
}

export const SETTINGS_SECTIONS: SettingsSectionMeta[] = [
  {
    id: 'host',
    group: 'host',
    label: 'General & Host',
    shortDesc: 'Connection, machine name, branch defaults & cleanup',
    keywords:
      'host connection machine name branch prefix worktree nest pr auto refresh bots notifications cleanup reconnect unpair gitea server url',
    icon: <Server className="w-4 h-4" />,
  },
  {
    id: 'projects',
    group: 'host',
    label: 'Projects & Groups',
    shortDesc: 'Add, clone, organize, color, hide & configure repos',
    keywords:
      'projects repos repositories git folder clone groups badge color base branch trust fork sync hidden remove',
    icon: <FolderGit2 className="w-4 h-4" />,
  },
  {
    id: 'agents',
    group: 'host',
    label: 'Agents & Permissions',
    shortDesc: 'Default agent, permission modes, CLI args & chat behavior',
    keywords:
      'agents claude codex gemini opencode cursor permission ask auto yolo full access accept edits surface chat terminal cli args env hooks subagent idle stop timeout memory ci result lines antigravity chat titles naming queue follow-ups shell environment variables',
    icon: <Bot className="w-4 h-4" />,
  },
  {
    id: 'providers',
    group: 'host',
    label: 'AI Providers',
    shortDesc: 'Switch Claude, Codex & Antigravity accounts on host',
    keywords:
      'providers accounts claude codex antigravity copilot gemini deepseek kimi minimax switch subscription quota share history endpoint region overseas china glm zai z.ai zhipu bigmodel coding plan site usage linear integration api key tracker issues',
    icon: <Cpu className="w-4 h-4" />,
  },
  {
    id: 'terminal',
    group: 'host',
    label: 'Terminals & Commands',
    shortDesc: 'Host terminal themes, daemon & quick commands',
    keywords:
      'terminal theme dark light ghostty rust host quick commands snippets prompt pty',
    icon: <Terminal className="w-4 h-4" />,
  },
  {
    id: 'appearance',
    group: 'device',
    label: 'Appearance & Themes',
    shortDesc: 'App style, accents, Claude/Codex/AGY themes, chat & pet',
    keywords:
      'appearance theme dark light system obsidian paper surface match terminal accent color sidebar tint claude codex agy antigravity chat width font zoom pet companion inspector layout compact worktree cards density',
    icon: <Palette className="w-4 h-4" />,
  },
  {
    id: 'notifications',
    group: 'device',
    label: 'Push Notifications',
    shortDesc: 'Native APNs alerts, filters & test push',
    keywords: 'push notifications apns alerts sound desktop away apple developer test',
    icon: <Bell className="w-4 h-4" />,
  },
  {
    id: 'flags',
    group: 'device',
    label: 'Fork Studio',
    shortDesc: 'Show or hide the 9 Private Fork Studio pages',
    keywords:
      'fork studio feature flags git control plans reports orchestra skills context memory prompt refiner usage mastery',
    icon: <Flag className="w-4 h-4" />,
  },
  {
    id: 'shortcuts',
    group: 'device',
    label: 'Keyboard Shortcuts',
    shortDesc: 'Hardware keyboard command reference',
    keywords: 'keyboard shortcuts hotkeys command palette split tab',
    icon: <Keyboard className="w-4 h-4" />,
  },
];

export interface HostSettingsController {
  hostSettings: Record<string, unknown>;
  agentLaunch: Record<string, unknown>;
  loading: boolean;
  saving: boolean;
  hostLabel: string;
  updateHostSettings: (patch: Record<string, unknown>, label?: string) => Promise<boolean>;
  mutateAgentLaunch: (
    mutation: import('@/rpc').AgentLaunchSettingsMutationPayload,
    label?: string
  ) => Promise<boolean>;
  refreshAll: () => Promise<void>;
}

export function ScopePill({ scope, hostLabel }: { scope: 'host' | 'device'; hostLabel?: string }) {
  if (scope === 'host') {
    return (
      <Badge variant="ai" className="text-[10px] gap-1">
        <Server className="w-3 h-3" />
        <span>Remote Host{hostLabel ? ` · ${hostLabel}` : ''}</span>
      </Badge>
    );
  }
  return (
    <Badge variant="neutral" className="text-[10px] gap-1">
      <Laptop className="w-3 h-3" />
      <span>{nativeBridge.isNativeMac ? 'This Mac' : 'This Device'}</span>
    </Badge>
  );
}

export function SectionHeader({
  title,
  description,
  scope,
  hostLabel,
  actions,
}: {
  title: string;
  description: string;
  scope: 'host' | 'device';
  hostLabel?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 pb-1">
      <div className="space-y-1 min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[15px] font-semibold tracking-tight text-foreground">{title}</h2>
          <ScopePill scope={scope} hostLabel={hostLabel} />
        </div>
        <p className="text-xs text-muted-foreground leading-relaxed">{description}</p>
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export function SettingCard({
  title,
  description,
  actions,
  children,
  className,
}: {
  title?: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('orca-card rounded-2xl overflow-hidden', className)}>
      {(title || description || actions) && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-border bg-sidebar/40">
          <div className="min-w-0">
            {title && (
              <h3 className="text-xs font-semibold tracking-tight text-foreground truncate">
                {title}
              </h3>
            )}
            {description && (
              <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">
                {description}
              </p>
            )}
          </div>
          {actions && <div className="flex items-center gap-1.5 shrink-0">{actions}</div>}
        </div>
      )}
      <div className="divide-y divide-border">{children}</div>
    </section>
  );
}

export function SettingRow({
  title,
  description,
  badge,
  control,
  children,
}: {
  title: string;
  description?: string;
  badge?: React.ReactNode;
  control?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="px-4 py-3.5 space-y-2.5">
      <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-foreground">{title}</span>
            {badge}
          </div>
          {description && (
            <p className="text-[11px] text-muted-foreground leading-relaxed">{description}</p>
          )}
        </div>
        {control && <div className="shrink-0">{control}</div>}
      </div>
      {children}
    </div>
  );
}

export function ToggleSwitch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => {
        nativeBridge.haptic('light');
        onChange(!checked);
      }}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors duration-150 disabled:opacity-45 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/45',
        checked ? 'bg-success border-success/60' : 'bg-surface border-border'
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
