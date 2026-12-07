import React, { useState } from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  Cpu,
  EyeOff,
  Heart,
  Inbox,
  ListChecks,
  Minimize2,
  Play,
  Sparkles,
  Terminal,
  Wand2,
  Workflow,
  X,
} from 'lucide-react';
import {
  useUiStore,
  useWorkbenchStore,
  useWorkspaceStore,
  type PetCharacterId,
} from '@/state';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, IconButton, SegmentedControl, StatusDot, cn } from '@/components/ui';
import { PromptRefinerPopover } from '@/components/PromptRefinerPopover';
import { PetAvatar, type PetVisualState } from './PetAvatar';

export interface PetAttentionItem {
  id: string;
  kind: 'waiting' | 'working' | 'done';
  title: string;
  subtitle: string;
  worktreeId?: string;
  paneId?: string;
  tabId?: string;
}

export interface PetCommandHubProps {
  open: boolean;
  initialTab?: 'inbox' | 'launch' | 'refine' | 'companion';
  petState: PetVisualState;
  attentionItems: PetAttentionItem[];
  alignHorizontal: 'left' | 'right';
  alignVertical: 'above' | 'below';
  onClose: () => void;
  onJumpToItem: (item: PetAttentionItem) => void;
  onPetCompanion: () => void;
}

const CHARACTER_LIST: Array<{ id: PetCharacterId; label: string }> = [
  { id: 'orca', label: 'Orca' },
  { id: 'claudino', label: 'Claudino' },
  { id: 'codex-bot', label: 'Codex Bot' },
  { id: 'gremlin', label: 'Gremlin' },
];

export function PetCommandHub({
  open,
  initialTab = 'inbox',
  petState,
  attentionItems,
  alignHorizontal,
  alignVertical,
  onClose,
  onJumpToItem,
  onPetCompanion,
}: PetCommandHubProps) {
  const [tab, setTab] = useState<'inbox' | 'launch' | 'refine' | 'companion'>(initialTab);
  const petSettings = useUiStore((s) => s.petSettings);
  const updatePetSettings = useUiStore((s) => s.updatePetSettings);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const defaultAgent = useUiStore((s) => s.defaultAgent);
  const openTab = useWorkbenchStore((s) => s.openTab);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);

  React.useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  if (!open) return null;

  const level = Math.floor((petSettings.xp || 0) / 100) + 1;
  const xpInLevel = (petSettings.xp || 0) % 100;
  const waitingCount = attentionItems.filter((i) => i.kind === 'waiting').length;
  const workingCount = attentionItems.filter((i) => i.kind === 'working').length;

  const launchAgentChat = () => {
    nativeBridge.haptic('medium');
    openTab({
      kind: 'agent-session',
      title: `${defaultAgent || 'claude'} · chat`,
      agentId: defaultAgent || 'claude',
      worktreeId: activeWorktreeId ?? undefined,
      cwd: activeWorktreePath ?? undefined,
    });
    setActiveView('workbench');
    onClose();
  };

  const launchTerminal = () => {
    nativeBridge.haptic('medium');
    openTab({
      kind: 'terminal',
      title: 'Terminal',
      worktreeId: activeWorktreeId ?? undefined,
      cwd: activeWorktreePath ?? undefined,
    });
    setActiveView('workbench');
    onClose();
  };

  const horizontalClass = alignHorizontal === 'right' ? 'right-0' : 'left-0';
  const verticalClass = alignVertical === 'above' ? 'bottom-full mb-3' : 'top-full mt-3';

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      className={cn(
        'absolute z-50 w-[min(390px,calc(100vw-2rem))] rounded-[16px] orca-popover overflow-hidden animate-orca-in',
        horizontalClass,
        verticalClass
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-border bg-sidebar/70">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 flex items-center justify-center shrink-0">
            <PetAvatar character={petSettings.character} state={petState} size={28} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-foreground">Orca Companion</span>
              <Badge variant="ai" className="text-[9.5px]">
                Lv.{level}
              </Badge>
            </div>
            <div className="text-[10.5px] text-muted-foreground truncate">
              {waitingCount > 0
                ? `${waitingCount} agent${waitingCount === 1 ? '' : 's'} waiting for you`
                : workingCount > 0
                  ? `${workingCount} agent${workingCount === 1 ? '' : 's'} running remotely`
                  : 'All quiet on your remote host'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <IconButton
            label="High-five pet (+5 XP)"
            size="xs"
            onClick={onPetCompanion}
          >
            <Heart className="w-3.5 h-3.5 text-rose-400" />
          </IconButton>
          <IconButton
            label="Minimize pet to corner pill"
            size="xs"
            onClick={() => {
              updatePetSettings({ peekMinimized: true });
              onClose();
            }}
          >
            <Minimize2 className="w-3.5 h-3.5" />
          </IconButton>
          <IconButton label="Close companion hub" size="xs" onClick={onClose}>
            <X className="w-3.5 h-3.5" />
          </IconButton>
        </div>
      </div>

      {/* Tab Bar */}
      <div className="px-3 py-2 border-b border-border/70 bg-card/60">
        <SegmentedControl
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            {
              value: 'inbox',
              label: waitingCount > 0 ? `Inbox (${waitingCount})` : 'Inbox',
              icon: <Inbox className="w-3 h-3" />,
            },
            { value: 'launch', label: 'Launch', icon: <Play className="w-3 h-3" /> },
            { value: 'refine', label: 'Refine', icon: <Wand2 className="w-3 h-3" /> },
            { value: 'companion', label: 'Pet', icon: <Sparkles className="w-3 h-3" /> },
          ]}
        />
      </div>

      {/* Body */}
      <div className="max-h-[400px] overflow-y-auto orca-scroll p-3">
        {tab === 'inbox' && (
          <div className="space-y-2">
            {attentionItems.length === 0 ? (
              <div className="py-7 text-center space-y-2">
                <CheckCircle2 className="w-6 h-6 text-success mx-auto opacity-85" />
                <div className="text-xs font-medium text-foreground">All agents caught up</div>
                <p className="text-[11px] text-muted-foreground">
                  Waiting approvals, running agents, and finished runs appear here live.
                </p>
                <div className="pt-1 flex items-center justify-center gap-2">
                  <Button size="xs" variant="primary" icon={<Bot className="w-3 h-3" />} onClick={launchAgentChat}>
                    New Chat
                  </Button>
                  <Button size="xs" variant="secondary" icon={<Terminal className="w-3 h-3" />} onClick={launchTerminal}>
                    Terminal
                  </Button>
                </div>
              </div>
            ) : (
              attentionItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onJumpToItem(item);
                    onClose();
                  }}
                  className="w-full text-left p-2.5 rounded-[11px] border border-border bg-surface/60 hover:bg-surface transition-colors cursor-pointer flex items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <StatusDot
                      kind={
                        item.kind === 'waiting'
                          ? 'question'
                          : item.kind === 'working'
                            ? 'working'
                            : 'connected'
                      }
                      pulse={item.kind !== 'done'}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-foreground truncate">
                        {item.title}
                      </div>
                      <div className="text-[10.5px] text-muted-foreground truncate">
                        {item.subtitle}
                      </div>
                    </div>
                  </div>
                  <Badge
                    variant={
                      item.kind === 'waiting'
                        ? 'warning'
                        : item.kind === 'working'
                          ? 'ai'
                          : 'success'
                    }
                  >
                    {item.kind === 'waiting'
                      ? 'Needs You'
                      : item.kind === 'working'
                        ? 'Running'
                        : 'Done'}
                  </Badge>
                </button>
              ))
            )}
          </div>
        )}

        {tab === 'launch' && (
          <div className="grid grid-cols-2 gap-2">
            {[
              {
                label: 'New Agent Chat',
                desc: 'Structured remote session',
                icon: <Bot className="w-4 h-4 text-ai-action" />,
                action: launchAgentChat,
              },
              {
                label: 'New Terminal',
                desc: 'Interactive remote PTY',
                icon: <Terminal className="w-4 h-4 text-foreground" />,
                action: launchTerminal,
              },
              {
                label: 'Plans Board',
                desc: 'Work items & runs',
                icon: <ListChecks className="w-4 h-4 text-emerald-400" />,
                action: () => {
                  setActiveView('fork:plans');
                  onClose();
                },
              },
              {
                label: 'Orchestra',
                desc: 'Multi-agent workflows',
                icon: <Workflow className="w-4 h-4 text-sky-400" />,
                action: () => {
                  setActiveView('fork:orchestra');
                  onClose();
                },
              },
              {
                label: 'Activity Monitor',
                desc: 'Host CPU, RAM & ports',
                icon: <Activity className="w-4 h-4 text-amber-400" />,
                action: () => {
                  setActiveView('monitor');
                  onClose();
                },
              },
              {
                label: 'AI Usage',
                desc: 'Provider quotas & accounts',
                icon: <Cpu className="w-4 h-4 text-rose-400" />,
                action: () => {
                  setActiveView('fork:usage');
                  onClose();
                },
              },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.action}
                className="p-3 rounded-[12px] border border-border bg-surface/55 hover:bg-surface text-left transition-colors cursor-pointer space-y-1.5"
              >
                <div>{item.icon}</div>
                <div className="text-xs font-semibold text-foreground">{item.label}</div>
                <div className="text-[10.5px] text-muted-foreground">{item.desc}</div>
              </button>
            ))}
          </div>
        )}

        {tab === 'refine' && (
          <PromptRefinerPopover
            open
            placement="inline"
            onClose={onClose}
            defaultTargetAgent={defaultAgent}
          />
        )}

        {tab === 'companion' && (
          <div className="space-y-3.5">
            {/* XP Bar */}
            <div className="p-3 rounded-[12px] bg-surface/65 border border-border space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-foreground">
                  Level {level} · {petSettings.xp} XP
                </span>
                <span className="text-[10.5px] text-muted-foreground">
                  {petSettings.petsCount} high-fives
                </span>
              </div>
              <div className="h-2 rounded-full bg-background overflow-hidden border border-border/60">
                <div
                  className="h-full rounded-full bg-ai-action transition-all duration-300"
                  style={{ width: `${xpInLevel}%` }}
                />
              </div>
              <div className="text-[10px] text-muted-foreground">
                Earn +15 XP when remote agents finish & +5 XP per high-five.
              </div>
            </div>

            {/* Character Picker */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-muted-foreground">Character</div>
              <div className="grid grid-cols-4 gap-1.5">
                {CHARACTER_LIST.map((ch) => {
                  const active = petSettings.character === ch.id;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => {
                        nativeBridge.haptic('light');
                        updatePetSettings({ character: ch.id });
                      }}
                      className={cn(
                        'p-2 rounded-[10px] border flex flex-col items-center gap-1 cursor-pointer transition-colors',
                        active
                          ? 'bg-card border-foreground/45 shadow-xs'
                          : 'bg-surface/40 border-border hover:bg-surface'
                      )}
                    >
                      <PetAvatar character={ch.id} state="idle" size={34} />
                      <span className="text-[10px] font-medium text-foreground truncate w-full text-center">
                        {ch.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Quick Toggles */}
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-muted-foreground">Pet Size</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={64}
                  max={148}
                  step={4}
                  value={petSettings.size}
                  onChange={(e) => updatePetSettings({ size: Number(e.target.value) })}
                  className="w-24 accent-foreground"
                />
                <span className="font-mono text-[11px] w-9 text-right">{petSettings.size}px</span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/70">
              <Button
                size="xs"
                variant="secondary"
                icon={<Heart className="w-3 h-3 text-rose-400" />}
                onClick={onPetCompanion}
              >
                High-Five
              </Button>
              <Button
                size="xs"
                variant="ghost"
                icon={<EyeOff className="w-3 h-3" />}
                onClick={() => {
                  updatePetSettings({ enabled: false });
                  onClose();
                }}
              >
                Hide Pet
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
