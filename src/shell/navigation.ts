import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  BarChart3,
  BookMarked,
  BookOpen,
  Bot,
  Brain,
  CheckSquare,
  FileText,
  FolderArchive,
  Gauge,
  GitBranch,
  GraduationCap,
  HardDrive,
  Layers,
  Layers3,
  ListChecks,
  Puzzle,
  Settings,
  Sparkles,
  TerminalSquare,
  Wand2,
  Workflow,
  Wrench,
  Zap,
} from 'lucide-react';
import type { TopLevelViewId } from '@/state';

export interface NavItemDef {
  id: TopLevelViewId;
  label: string;
  shortLabel?: string;
  icon: LucideIcon;
  shortcut?: string;
  group: 'core' | 'workflows' | 'agentTools' | 'engineering';
  flagKey?: string;
  isCustom?: boolean;
  description?: string;
}

export interface RailNavGroupDef {
  key: 'code' | 'agents' | 'ops' | 'knowledge';
  label: string;
  icon: LucideIcon;
  description: string;
  itemIds: TopLevelViewId[];
}

export const RAIL_NAV_GROUPS: RailNavGroupDef[] = [
  {
    key: 'code',
    label: 'Code & Planning',
    icon: GitBranch,
    description: 'Git control, plans, tasks & build artifacts',
    itemIds: ['fork:git-control', 'worktrees', 'review', 'fork:plans', 'tasks', 'artifacts'],
  },
  {
    key: 'agents',
    label: 'AI & Agents',
    icon: Sparkles,
    description: 'Orchestra, skills, plugins, prompt refiner & bots',
    itemIds: [
      'fork:orchestra',
      'fork:prompt-refiner',
      'agent-setup',
      'skills',
      'fork:skills-context',
      'plugins',
      'bots',
    ],
  },
  {
    key: 'ops',
    label: 'Monitoring & Ops',
    icon: Activity,
    description: 'Active sessions, activity feed, automations, monitor, usage & space',
    itemIds: ['sessions', 'activity', 'automations', 'monitor', 'fork:usage', 'space'],
  },
  {
    key: 'knowledge',
    label: 'Knowledge & Growth',
    icon: BookOpen,
    description: 'Engineering reports, memory maintenance & mastery',
    itemIds: ['fork:reports', 'fork:memory-maintenance', 'fork:mastery'],
  },
];

export const CORE_NAV_ITEMS: NavItemDef[] = [
  {
    id: 'workbench',
    label: 'Workbench',
    icon: TerminalSquare,
    shortcut: '⌘1',
    group: 'core',
    description: 'Terminals, AI agents, code & diffs',
  },
  {
    id: 'sessions',
    label: 'Active Sessions',
    icon: Layers,
    group: 'core',
    description: 'All terminals, agent CLIs & chats across projects',
  },
  {
    id: 'activity',
    label: 'Activity',
    icon: Activity,
    shortcut: '⌘2',
    group: 'core',
    description: 'Live agent events & inbox',
  },
  {
    id: 'tasks',
    label: 'Tasks',
    icon: CheckSquare,
    shortcut: '⌘3',
    group: 'core',
    description: 'GitHub, GitLab, Linear & Jira issues',
  },
  {
    id: 'automations',
    label: 'Automations',
    icon: Zap,
    shortcut: '⌘4',
    group: 'core',
    description: 'Scheduled & event-driven workflows',
  },
  {
    id: 'artifacts',
    label: 'Artifacts',
    icon: FolderArchive,
    shortcut: '⌘5',
    group: 'core',
    description: 'Build outputs, screenshots & logs',
  },
  {
    id: 'skills',
    label: 'Skills',
    icon: Sparkles,
    group: 'core',
    description: 'Reusable agent skills',
  },
  {
    id: 'agent-setup',
    label: 'Agent Setup',
    icon: BookMarked,
    group: 'core',
    description: 'ai-setup rules, skills, hooks, repo installs & publishing',
  },
  {
    id: 'worktrees',
    label: 'Worktrees',
    icon: GitBranch,
    group: 'core',
    description: 'Worktrees per workspace with sessions, merge state & cleanup',
  },
  {
    id: 'review',
    label: 'Review Deck',
    icon: Layers3,
    group: 'core',
    description: "Swipe through an agent's changes: keep, discard or send a note",
  },
  {
    id: 'plugins',
    label: 'Plugins',
    icon: Puzzle,
    group: 'core',
    description: 'Installed host extensions',
  },
  {
    id: 'space',
    label: 'Space',
    icon: HardDrive,
    group: 'core',
    description: 'Workspace & worktree disk usage',
  },
  {
    id: 'monitor',
    label: 'Activity Monitor',
    icon: Gauge,
    group: 'core',
    description: 'Live host CPU, RAM, processes & ports',
  },
  {
    id: 'bots',
    label: 'Bots',
    icon: Bot,
    group: 'core',
    description: 'Remote messaging & automation bots',
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: Settings,
    group: 'core',
    description: 'Host, theme & workspace preferences',
  },
];

export interface ForkGroupDef {
  key: 'workflows' | 'agentTools' | 'engineering';
  label: string;
  items: NavItemDef[];
}

export const FORK_NAV_GROUPS: ForkGroupDef[] = [
  {
    key: 'workflows',
    label: 'Workflows',
    items: [
      {
        id: 'fork:git-control',
        label: 'Git Control',
        icon: GitBranch,
        group: 'workflows',
        flagKey: 'gitControl',
        description: 'Multi-repo git operations & branch policies',
      },
      {
        id: 'fork:plans',
        label: 'Plans',
        icon: ListChecks,
        group: 'workflows',
        flagKey: 'plans',
        description: 'Implementation plans & work items',
      },
      {
        id: 'fork:reports',
        label: 'Reports',
        icon: FileText,
        group: 'workflows',
        flagKey: 'reports',
        description: 'Generated engineering & audit reports',
      },
      {
        id: 'fork:orchestra',
        label: 'Orchestra',
        icon: Workflow,
        group: 'workflows',
        flagKey: 'orchestra',
        description: 'Multi-agent orchestration & DAG runs',
      },
    ],
  },
  {
    key: 'agentTools',
    label: 'Agent tools',
    items: [
      {
        id: 'fork:skills-context',
        label: 'Skills & Context',
        icon: Wrench,
        group: 'agentTools',
        flagKey: 'skillsContext',
        description: 'Agent rules, skills & workspace context',
      },
      {
        id: 'fork:memory-maintenance',
        label: 'Memory Maintenance',
        icon: Brain,
        group: 'agentTools',
        flagKey: 'memoryMaintenance',
        description: 'Review & prune persistent AI memory',
      },
      {
        id: 'fork:prompt-refiner',
        label: 'Prompt Refiner',
        icon: Wand2,
        group: 'agentTools',
        flagKey: 'promptRefiner',
        description: 'Refine & benchmark engineering prompts',
      },
      {
        id: 'fork:usage',
        label: 'AI Usage',
        icon: BarChart3,
        group: 'agentTools',
        flagKey: 'usage',
        description: 'Provider quotas, rate limits & spend',
      },
    ],
  },
  {
    key: 'engineering',
    label: 'Engineering',
    items: [
      {
        id: 'fork:mastery',
        label: 'Engineering Mastery',
        icon: GraduationCap,
        group: 'engineering',
        flagKey: 'mastery',
        description: 'Engineering metrics & skill drills',
      },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItemDef[] = [
  ...CORE_NAV_ITEMS,
  ...FORK_NAV_GROUPS.flatMap((g) => g.items),
];

export function getNavItem(id: TopLevelViewId): NavItemDef | undefined {
  return ALL_NAV_ITEMS.find((item) => item.id === id);
}

export function isForkFeatureEnabled(
  featureFlags: Record<string, boolean> | undefined,
  flagKey?: string
): boolean {
  if (!flagKey || !featureFlags) return true;
  if (flagKey in featureFlags) return Boolean(featureFlags[flagKey]);
  return true;
}
