import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Columns2,
  GitBranch,
  Moon,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Rows2,
  Search,
  Sun,
  Terminal,
} from 'lucide-react';
import {
  useConnectionStore,
  useUiStore,
  useWorkbenchStore,
  useWorkspaceStore,
} from '@/state';
import { nativeBridge } from '@/native/bridge';
import { ALL_NAV_ITEMS, isForkFeatureEnabled } from '@/shell/navigation';
import { cn } from './ui';

interface CommandItem {
  id: string;
  section: string;
  label: string;
  subtitle?: string;
  shortcut?: string;
  keywords?: string;
  icon: React.ReactNode;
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
        section: 'Actions',
        label: 'New Terminal',
        subtitle: activeWorktreePath ?? 'Remote shell session',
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
        id: 'action:new-agent',
        section: 'Actions',
        label: 'New AI Agent Session',
        subtitle: 'Start structured Claude / Codex / Gemini chat',
        keywords: 'ai chat claude codex gemini copilot',
        icon: <Bot className="w-4 h-4 text-ai-action" />,
        run: () => {
          setActiveView('workbench');
          openTab({
            kind: 'agent-session',
            title: 'AI Agent',
            worktreeId: activeWorktreeId ?? undefined,
            cwd: activeWorktreePath ?? undefined,
          });
        },
      },
      {
        id: 'action:split-horizontal',
        section: 'Actions',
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
        section: 'Actions',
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
        section: 'Actions',
        label: 'Toggle Sidebar',
        shortcut: '⌘B',
        keywords: 'navigation worktrees drawer',
        icon: <PanelLeft className="w-4 h-4" />,
        run: () => toggleSidebar(),
      },
      {
        id: 'action:toggle-inspector',
        section: 'Actions',
        label: 'Toggle Right Inspector',
        shortcut: '⌘I',
        keywords: 'files git search vault ports checks',
        icon: <PanelRight className="w-4 h-4" />,
        run: () => toggleInspector(),
      },
      {
        id: 'action:toggle-theme',
        section: 'Actions',
        label: theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme',
        subtitle: `Current: ${theme}`,
        keywords: 'appearance dark light mode color',
        icon: theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />,
        run: () => setTheme(theme === 'dark' ? 'light' : 'dark'),
      },
      {
        id: 'action:reconnect',
        section: 'Actions',
        label: 'Reconnect Remote Orca Host',
        keywords: 'host connection websocket retry',
        icon: <RefreshCw className="w-4 h-4" />,
        run: () => {
          void connect();
        },
      },
    ];

    // Worktrees
    for (const wt of worktrees) {
      items.push({
        id: `worktree:${wt.id}`,
        section: 'Worktrees',
        label: wt.branch || wt.name || wt.id,
        subtitle: wt.path,
        keywords: `worktree branch repo ${wt.name ?? ''} ${wt.branch ?? ''} ${wt.path}`,
        icon: <GitBranch className="w-4 h-4" />,
        run: () => {
          selectWorktree(wt.id);
          setActiveView('workbench');
        },
      });
    }

    // Core & Fork Views
    for (const nav of ALL_NAV_ITEMS) {
      if (nav.flagKey && !isForkFeatureEnabled(featureFlags as unknown as Record<string, boolean>, nav.flagKey)) {
        continue;
      }
      const Icon = nav.icon;
      items.push({
        id: `view:${nav.id}`,
        section: nav.group === 'core' ? 'Views' : 'Fork Pages',
        label: nav.label,
        subtitle: nav.description,
        shortcut: nav.shortcut,
        keywords: `${nav.group} ${nav.description ?? ''}`,
        icon: <Icon className="w-4 h-4" />,
        run: () => setActiveView(nav.id),
      });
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
    worktrees,
  ]);

  const filtered = useMemo(() => {
    if (!query.trim()) return commands;
    return commands
      .map((cmd) => ({
        cmd,
        score: Math.max(
          fuzzyScore(query, cmd.label),
          fuzzyScore(query, `${cmd.label} ${cmd.subtitle ?? ''} ${cmd.keywords ?? ''} ${cmd.section}`) * 0.85
        ),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.cmd);
  }, [commands, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  const execute = (item: CommandItem) => {
    nativeBridge.haptic('light');
    setOpen(false);
    item.run();
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4 bg-black/50 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
        className="w-full max-w-xl rounded-2xl border border-border bg-floating-surface backdrop-blur-xl shadow-2xl overflow-hidden flex flex-col max-h-[70vh]"
      >
        {/* Search input */}
        <div className="flex items-center gap-2.5 px-4 h-12 border-b border-border shrink-0">
          <Search className="w-4 h-4 text-muted-foreground shrink-0" />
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
            placeholder="Search views, worktrees, terminals, AI agents, actions…"
            className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground bg-surface border border-border rounded">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto orca-scroll p-2 space-y-0.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              No matching commands for “{query}”
            </div>
          ) : (
            filtered.map((item, idx) => {
              const prevSection = idx > 0 ? filtered[idx - 1].section : null;
              const showSection = prevSection !== item.section;
              const isSelected = idx === selectedIdx;
              return (
                <React.Fragment key={item.id}>
                  {showSection && (
                    <div className="px-2.5 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80">
                      {item.section}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={() => execute(item)}
                    className={cn(
                      'w-full flex items-center gap-3 px-2.5 min-h-[40px] py-1.5 rounded-lg text-left transition-colors cursor-pointer',
                      isSelected ? 'bg-muted text-foreground' : 'text-foreground/90 hover-surface'
                    )}
                  >
                    <span className="text-muted-foreground shrink-0">{item.icon}</span>
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] font-medium truncate">{item.label}</div>
                      {item.subtitle && (
                        <div className="text-[11px] text-muted-foreground truncate">{item.subtitle}</div>
                      )}
                    </div>
                    {item.shortcut && (
                      <kbd className="text-[10.5px] font-mono text-muted-foreground px-1.5 py-0.5 rounded bg-surface border border-border shrink-0">
                        {item.shortcut}
                      </kbd>
                    )}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
