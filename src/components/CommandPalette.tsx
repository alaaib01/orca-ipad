import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Columns2,
  CornerDownLeft,
  GitBranch,
  Moon,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Rows2,
  Search,
  Sparkles,
  Sun,
  Terminal,
  History,
} from 'lucide-react';
import { useAwayDigestStore } from './away/AwayDigestSheet';
import {
  useConnectionStore,
  useUiStore,
  useWorkbenchStore,
  useWorkspaceStore,
} from '@/state';
import { nativeBridge } from '@/native/bridge';
import {
  CORE_NAV_ITEMS,
  FORK_NAV_GROUPS,
  isForkFeatureEnabled,
} from '@/shell/navigation';
import { Badge, StatusDot, cn } from './ui';

interface CommandItem {
  id: string;
  section: string;
  label: string;
  subtitle?: string;
  badge?: string;
  shortcut?: string;
  keywords?: string;
  icon: React.ReactNode;
  accent?: boolean;
  statusDot?: 'working' | 'question' | 'unread';
  run: () => void;
}

function fuzzyScore(query: string, text: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const t = text.toLowerCase();
  if (t === q) return 100;
  if (t.startsWith(q)) return 85;
  const idx = t.indexOf(q);
  if (idx >= 0) return 65 - Math.min(idx, 20);
  let qi = 0;
  let score = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      qi += 1;
      score += 2;
    }
  }
  return qi === q.length ? score : 0;
}

export function CommandPalette() {
  const open = useUiStore((s) => s.commandPaletteOpen);
  const setOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const toggleInspector = useUiStore((s) => s.toggleInspector);
  const featureFlags = useUiStore((s) => s.featureFlags);

  const repos = useWorkspaceStore((s) => s.repos);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);
  const selectWorktree = useWorkspaceStore((s) => s.selectWorktree);

  const activePaneId = useWorkbenchStore((s) => s.activePaneId);
  const openTab = useWorkbenchStore((s) => s.openTab);
  const splitPane = useWorkbenchStore((s) => s.splitPane);

  const connect = useConnectionStore((s) => s.connect);

  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIdx(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const commands = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [
      {
        id: 'action:new-terminal',
        section: 'Quick Actions',
        label: 'New Terminal',
        subtitle: activeWorktreePath ?? 'Persistent remote shell session',
        shortcut: '⌘T',
        keywords: 'shell pty bash zsh console',
        icon: <Terminal className="w-4 h-4" />,
        run: () => {
          setActiveView('workbench');
          openTab({
            kind: 'terminal',
            title: 'Terminal',
            worktreeId: activeWorktreeId ?? undefined,
            cwd: activeWorktreePath ?? undefined,
          });
        },
      },
      {
        id: 'action:new-agent-terminal',
        section: 'Quick Actions',
        label: 'New Agent Terminal (TUI)',
        subtitle: 'Launch Claude Code / Codex / Gemini CLI inside a remote PTY',
        keywords: 'agent terminal tui claude codex gemini cli pty',
        icon: <Terminal className="w-4 h-4 text-ai-action" />,
        accent: true,
        run: () => {
          const defaultAgent = useUiStore.getState().defaultAgent || 'claude';
          setActiveView('workbench');
          openTab({
            kind: 'terminal',
            title: defaultAgent === 'claude' ? 'Claude Code' : defaultAgent,
            agentId: defaultAgent,
            worktreeId: activeWorktreeId ?? undefined,
            cwd: activeWorktreePath ?? undefined,
          });
        },
      },
      {
        id: 'action:new-agent',
        section: 'Quick Actions',
        label: 'New AI Agent Chat',
        subtitle: 'Start structured Claude / Codex / Gemini chat session',
        keywords: 'ai chat claude codex gemini copilot structured',
        icon: <Bot className="w-4 h-4 text-ai-action" />,
        accent: true,
        run: () => {
          const defaultAgent = useUiStore.getState().defaultAgent || 'claude';
          setActiveView('workbench');
          openTab({
            kind: 'agent-session',
            title: defaultAgent === 'claude' ? 'Claude Chat' : `${defaultAgent} chat`,
            agentId: defaultAgent,
            worktreeId: activeWorktreeId ?? undefined,
            cwd: activeWorktreePath ?? undefined,
          });
        },
      },
      {
        id: 'action:split-horizontal',
        section: 'Quick Actions',
        label: 'Split Pane Side-by-Side',
        shortcut: '⌘\\',
        keywords: 'split horizontal columns workbench',
        icon: <Columns2 className="w-4 h-4" />,
        run: () => {
          setActiveView('workbench');
          splitPane(activePaneId, 'horizontal', {
            kind: 'terminal',
            title: 'Terminal',
            worktreeId: activeWorktreeId ?? undefined,
            cwd: activeWorktreePath ?? undefined,
          });
        },
      },
      {
        id: 'action:split-vertical',
        section: 'Quick Actions',
        label: 'Split Pane Top & Bottom',
        keywords: 'split vertical rows workbench',
        icon: <Rows2 className="w-4 h-4" />,
        run: () => {
          setActiveView('workbench');
          splitPane(activePaneId, 'vertical', {
            kind: 'terminal',
            title: 'Terminal',
            worktreeId: activeWorktreeId ?? undefined,
            cwd: activeWorktreePath ?? undefined,
          });
        },
      },
      {
        id: 'action:toggle-sidebar',
        section: 'Quick Actions',
        label: 'Toggle Workspace Sidebar',
        shortcut: '⌘B',
        keywords: 'navigation worktrees drawer',
        icon: <PanelLeft className="w-4 h-4" />,
        run: () => toggleSidebar(),
      },
      {
        id: 'action:toggle-inspector',
        section: 'Quick Actions',
        label: 'Toggle Right Inspector',
        shortcut: '⌘I',
        keywords: 'files git search vault ports checks',
        icon: <PanelRight className="w-4 h-4" />,
        run: () => toggleInspector(),
      },
      {
        id: 'action:away-digest',
        section: 'Quick Actions',
        label: 'What did I miss? (last 8 hours)',
        keywords: 'away digest summary agents finished failed waiting',
        icon: <History className="w-4 h-4" />,
        run: () => useAwayDigestStore.getState().open(Date.now() - 8 * 60 * 60_000),
      },
      {
        id: 'action:toggle-theme',
        section: 'Quick Actions',
        label: theme === 'dark' ? 'Switch to Paper Light Theme' : 'Switch to Obsidian Dark Theme',
        subtitle: `Current appearance: ${theme}`,
        keywords: 'appearance dark light mode color theme',
        icon: theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />,
        run: () => setTheme(theme === 'dark' ? 'light' : 'dark'),
      },
      {
        id: 'action:reconnect',
        section: 'Quick Actions',
        label: 'Reconnect Remote Nexora Host',
        keywords: 'host connection websocket retry',
        icon: <RefreshCw className="w-4 h-4" />,
        run: () => {
          void connect();
        },
      },
    ];

    // Projects & Worktrees
    const repoNameById = new Map(
      repos.map((r) => [r.id, r.displayName || r.name || r.id])
    );
    for (const wt of worktrees) {
      const projectName = wt.repoId ? repoNameById.get(wt.repoId) : undefined;
      const wtLabel = wt.branch || wt.displayName || wt.name || wt.id;
      const statusDot =
        wt.agentStatus === 'working' || wt.agentStatus === 'question' || wt.agentStatus === 'unread'
          ? wt.agentStatus
          : undefined;
      items.push({
        id: `worktree:${wt.id}`,
        section: 'Worktrees',
        label: projectName ? `${projectName} / ${wtLabel}` : wtLabel,
        subtitle: wt.path,
        keywords: `project worktree branch repo ${projectName ?? ''} ${wt.displayName ?? ''} ${wt.name ?? ''} ${wt.branch ?? ''} ${wt.path}`,
        icon: <GitBranch className="w-4 h-4" />,
        statusDot,
        run: () => {
          selectWorktree(wt.id);
          setActiveView('workbench');
        },
      });
    }

    // Core Views
    for (const nav of CORE_NAV_ITEMS) {
      const Icon = nav.icon;
      items.push({
        id: `view:${nav.id}`,
        section: 'Core Views',
        label: nav.label,
        subtitle: nav.description,
        shortcut: nav.shortcut,
        keywords: `core view ${nav.description ?? ''}`,
        icon: <Icon className="w-4 h-4" />,
        run: () => setActiveView(nav.id),
      });
    }

    // Private Fork Studio (all 10 pages)
    for (const group of FORK_NAV_GROUPS) {
      for (const nav of group.items) {
        if (nav.flagKey && !isForkFeatureEnabled(featureFlags as unknown as Record<string, boolean>, nav.flagKey)) {
          continue;
        }
        const Icon = nav.icon;
        items.push({
          id: `view:${nav.id}`,
          section: 'Pages',
          label: nav.label,
          subtitle: nav.description,
          badge: group.label,
          keywords: `fork studio ${group.label} ${nav.description ?? ''}`,
          icon: <Icon className="w-4 h-4 text-ai-action" />,
          accent: true,
          run: () => setActiveView(nav.id),
        });
      }
    }

    return items;
  }, [
    activePaneId,
    activeWorktreeId,
    activeWorktreePath,
    connect,
    featureFlags,
    openTab,
    selectWorktree,
    setActiveView,
    setTheme,
    splitPane,
    theme,
    toggleInspector,
    toggleSidebar,
    repos,
    worktrees,
  ]);

  const filtered = useMemo(() => {
    if (!query.trim()) return commands;
    return commands
      .map((cmd) => ({
        cmd,
        score: Math.max(
          fuzzyScore(query, cmd.label),
          fuzzyScore(
            query,
            `${cmd.label} ${cmd.subtitle ?? ''} ${cmd.badge ?? ''} ${cmd.keywords ?? ''} ${cmd.section}`
          ) * 0.85
        ),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.cmd);
  }, [commands, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  useEffect(() => {
    const el = itemRefs.current[selectedIdx];
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedIdx]);

  const execute = (item: CommandItem) => {
    nativeBridge.haptic('light');
    setOpen(false);
    item.run();
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[9vh] px-4 bg-black/55 backdrop-blur-[6px] animate-orca-fade"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
        className="w-full max-w-[600px] rounded-2xl orca-popover overflow-hidden flex flex-col max-h-[72vh] animate-orca-in"
      >
        {/* Spotlight Search Input */}
        <div className="flex items-center gap-3 px-4 h-[52px] border-b border-border shrink-0">
          <Search className="w-[18px] h-[18px] text-muted-foreground shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                setOpen(false);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(i + 1, Math.max(filtered.length - 1, 0)));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(i - 1, 0));
              } else if (e.key === 'Enter' && filtered[selectedIdx]) {
                e.preventDefault();
                execute(filtered[selectedIdx]);
              }
            }}
            placeholder="Jump to worktree, page, terminal, AI agent…"
            className="flex-1 bg-transparent text-[14.5px] text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground bg-surface border border-border rounded-md">
            ESC
          </kbd>
        </div>

        {/* Grouped Results (p-1.5 = 6px + rounded-[10px] item = 16px outer rounded-2xl concentricity) */}
        <div className="flex-1 overflow-y-auto orca-scroll overscroll-contain p-1.5 space-y-0.5">
          {filtered.length === 0 ? (
            <div className="py-12 text-center space-y-1">
              <p className="text-xs font-medium text-foreground">No matching commands</p>
              <p className="text-[11.5px] text-muted-foreground">
                Nothing matched “{query}”
              </p>
            </div>
          ) : (
            filtered.map((item, idx) => {
              const prevSection = idx > 0 ? filtered[idx - 1].section : null;
              const showSection = prevSection !== item.section;
              const isSelected = idx === selectedIdx;
              const isForkSection = item.section === 'Pages';
              return (
                <React.Fragment key={item.id}>
                  {showSection && (
                    <div className="flex items-center gap-1.5 px-2.5 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {isForkSection && <Sparkles className="w-3 h-3 text-ai-action" />}
                      <span>{item.section}</span>
                    </div>
                  )}
                  <button
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    type="button"
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={() => execute(item)}
                    className={cn(
                      'relative w-full flex items-center gap-3 px-2.5 min-h-[42px] py-1.5 rounded-[10px] text-left transition-colors cursor-pointer',
                      isSelected
                        ? 'bg-surface text-foreground [box-shadow:var(--highlight-rim)]'
                        : 'text-foreground/90 hover-surface'
                    )}
                  >
                    {isSelected && (
                      <span className="absolute left-0.5 top-2 bottom-2 w-[2.5px] rounded-full bg-foreground" />
                    )}
                    <span
                      className={cn(
                        'w-7 h-7 rounded-[7px] flex items-center justify-center shrink-0 border',
                        isSelected
                          ? 'bg-card border-border text-foreground'
                          : 'bg-surface/70 border-transparent text-muted-foreground'
                      )}
                    >
                      {item.icon}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-medium truncate">{item.label}</span>
                        {item.statusDot && (
                          <StatusDot
                            kind={item.statusDot}
                            pulse={item.statusDot === 'working'}
                            size="xs"
                          />
                        )}
                      </div>
                      {item.subtitle && (
                        <div className="text-[11px] text-muted-foreground truncate">
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                    {item.badge && (
                      <Badge variant="outline" className="text-[10px] shrink-0">
                        {item.badge}
                      </Badge>
                    )}
                    {item.shortcut && (
                      <kbd className="text-[10.5px] font-mono text-muted-foreground px-1.5 py-0.5 rounded-md bg-card border border-border shrink-0">
                        {item.shortcut}
                      </kbd>
                    )}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        {/* Subtle Keyboard Footer */}
        <div className="hidden sm:flex items-center justify-between px-4 py-2 border-t border-border bg-sidebar/50 text-[11px] text-muted-foreground shrink-0">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="font-mono px-1 py-px rounded bg-surface border border-border text-[10px]">↑↓</kbd>
              <span>Navigate</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="font-mono px-1 py-px rounded bg-surface border border-border text-[10px] inline-flex items-center">
                <CornerDownLeft className="w-2.5 h-2.5" />
              </kbd>
              <span>Open</span>
            </span>
          </div>
          <span className="orca-tabular">{filtered.length} commands</span>
        </div>
      </div>
    </div>
  );
}
