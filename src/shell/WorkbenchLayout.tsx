import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Bot,
  Columns2,
  FileCode2,
  FileDiff,
  FolderTree,
  GitBranch,
  GitCommitHorizontal,
  ListChecks,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Undo2,
  Rows2,
  Terminal,
  Workflow,
  X,
} from 'lucide-react';
import {
  forceSyncActiveWorktree,
  reopenClosedHostTab,
  getProviderMeta,
  resolveWorktreeSelector,
  useAiCatalog,
  useUiStore,
  useWorkbenchStore,
  useWorkspaceStore,
} from '@/state';
import type { PaneTab, SplitNode } from '@/state';
import { agentApi, sessionTabsApi, terminalApi } from '@/rpc';
import { UPDATE_HOST_MESSAGE } from '@/rpc/hostSupport';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, IconButton, Modal, StatusDot, cn } from '@/components/ui';
import { OrcaLogo } from '@/components/OrcaLogo';
import { AgentChatPane } from '@/workbench/AgentChatPane';
import { DiffPane } from '@/workbench/DiffPane';
import { EditorPane } from '@/workbench/EditorPane';
import { GitGraphPane } from '@/workbench/GitGraphPane';
import { TerminalPane } from '@/workbench/TerminalPane';
import type { ViewportTier } from './useViewportTier';

function tabKindIcon(kind: PaneTab['kind']) {
  switch (kind) {
    case 'terminal':
      return <Terminal className="w-3.5 h-3.5 shrink-0" />;
    case 'agent-session':
      return <Bot className="w-3.5 h-3.5 shrink-0 text-ai-action" />;
    case 'editor':
      return <FileCode2 className="w-3.5 h-3.5 shrink-0" />;
    case 'diff':
      return <FileDiff className="w-3.5 h-3.5 shrink-0 text-warning" />;
    case 'git-graph':
      return <GitCommitHorizontal className="w-3.5 h-3.5 shrink-0 text-unread" />;
  }
}

function collectLeafPaneIds(node: SplitNode): string[] {
  if (node.type === 'leaf') return [node.paneId];
  return [...collectLeafPaneIds(node.first), ...collectLeafPaneIds(node.second)];
}

/* ---------------------------- + New Tab Popover --------------------------- */

function NewTabMenuButton({
  hasWorktree,
  onNewTerminal,
  onNewAgentChat,
  onNewAgentTerminal,
  onNewDiff,
  onNewGitGraph,
}: {
  hasWorktree: boolean;
  onNewTerminal: () => void;
  onNewAgentChat: (providerId?: string) => void;
  onNewAgentTerminal: (providerId?: string) => void;
  onNewDiff: () => void;
  onNewGitGraph: () => void;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const { providers, refreshProviders } = useAiCatalog({ enabled: open });

  const updatePos = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const menuWidth = 256;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
    let left = rect.left;
    if (left + menuWidth > vw - 12) {
      left = Math.max(12, vw - menuWidth - 12);
    }
    const maxHeight = Math.min(440, vh - 24);
    let top = rect.bottom + 6;
    if (top + maxHeight > vh - 12 && rect.top - 6 > 160) {
      top = Math.max(12, rect.top - maxHeight - 6);
    }
    setPos({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePos();
  }, [open, updatePos]);

  useEffect(() => {
    if (!open) return;
    if (providers.length === 0) {
      void refreshProviders();
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      }
    };
    const onScrollOrResize = () => updatePos();
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open, providers.length, refreshProviders, updatePos]);

  const choose = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <div ref={triggerRef} className="relative shrink-0">
      <IconButton
        label="New Tab"
        size="xs"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          nativeBridge.haptic('selection');
          setOpen((v) => !v);
        }}
        className={cn(open && 'bg-muted text-foreground')}
      >
        <Plus className="w-3.5 h-3.5" />
      </IconButton>
      {open &&
        pos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label="New tab options"
            style={{ top: pos.top, left: pos.left, width: 256 }}
            className="fixed z-[160] max-h-[min(440px,calc(100vh-24px))] overflow-y-auto orca-scroll rounded-[12px] orca-popover text-foreground p-1.5 select-none"
          >
            {/* Shell Terminal */}
            <button
              type="button"
              role="menuitem"
              onClick={() => choose(onNewTerminal)}
              className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-[8px] text-xs text-foreground hover:bg-muted/80 cursor-pointer transition-colors"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Terminal className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                <span className="font-medium truncate">Shell Terminal</span>
              </span>
              <span className="text-[10px] font-mono text-muted-foreground shrink-0">⌘T</span>
            </button>

            {/* Agent Chat */}
            <div className="my-1.5 h-px bg-border/60" />
            <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Agent Chat
            </div>
            {providers.length > 0 ? (
              providers.map((p) => {
                const meta = getProviderMeta(p.id);
                return (
                  <button
                    key={`chat-${p.id}`}
                    type="button"
                    role="menuitem"
                    onClick={() => choose(() => onNewAgentChat(p.id))}
                    className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-[8px] text-xs text-foreground hover:bg-muted/80 cursor-pointer transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: meta.color }}
                      />
                      <MessageSquarePlus className="w-3.5 h-3.5 text-ai-action shrink-0" />
                      <span className="truncate font-medium">{p.label || meta.label} Chat</span>
                    </span>
                    {p.plan && (
                      <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground shrink-0">
                        {p.plan}
                      </span>
                    )}
                  </button>
                );
              })
            ) : (
              <button
                type="button"
                role="menuitem"
                onClick={() => choose(() => onNewAgentChat())}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-[8px] text-xs text-foreground hover:bg-muted/80 cursor-pointer transition-colors"
              >
                <Bot className="w-3.5 h-3.5 text-ai-action shrink-0" />
                <span className="font-medium">Agent Chat</span>
              </button>
            )}

            {/* Agent TUI */}
            <div className="my-1.5 h-px bg-border/60" />
            <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Agent Terminal (TUI)
            </div>
            {providers.length > 0 ? (
              providers.map((p) => {
                const meta = getProviderMeta(p.id);
                return (
                  <button
                    key={`tui-${p.id}`}
                    type="button"
                    role="menuitem"
                    onClick={() => choose(() => onNewAgentTerminal(p.id))}
                    className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-[8px] text-xs text-foreground hover:bg-muted/80 cursor-pointer transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: meta.color }}
                      />
                      <Terminal className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      <span className="truncate font-medium">
                        {p.id === 'claude' ? 'Claude Code' : `${p.label || meta.label} TUI`}
                      </span>
                    </span>
                    <span className="text-[9.5px] font-mono text-muted-foreground shrink-0">
                      TUI
                    </span>
                  </button>
                );
              })
            ) : (
              <button
                type="button"
                role="menuitem"
                onClick={() => choose(() => onNewAgentTerminal())}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-[8px] text-xs text-foreground hover:bg-muted/80 cursor-pointer transition-colors"
              >
                <Terminal className="w-3.5 h-3.5 text-ai-action shrink-0" />
                <span className="font-medium">Agent Terminal</span>
              </button>
            )}

            {/* Git & Review */}
            {hasWorktree && (
              <>
                <div className="my-1.5 h-px bg-border/60" />
                <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Git &amp; Review
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => choose(onNewDiff)}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-[8px] text-xs text-foreground hover:bg-muted/80 cursor-pointer transition-colors"
                >
                  <FileDiff className="w-3.5 h-3.5 text-warning shrink-0" />
                  <span className="font-medium">Git Diff</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => choose(onNewGitGraph)}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-[8px] text-xs text-foreground hover:bg-muted/80 cursor-pointer transition-colors"
                >
                  <GitCommitHorizontal className="w-3.5 h-3.5 text-unread shrink-0" />
                  <span className="font-medium">Commit Graph</span>
                </button>
              </>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}

/* --------------------------- Pane Content Router -------------------------- */

function PaneContent({ paneId, tab }: { paneId: string; tab: PaneTab }) {
  switch (tab.kind) {
    case 'terminal':
      return <TerminalPane paneId={paneId} tab={tab} />;
    case 'agent-session':
      return <AgentChatPane paneId={paneId} tab={tab} />;
    case 'editor':
      return <EditorPane paneId={paneId} tab={tab} />;
    case 'diff':
      return <DiffPane paneId={paneId} tab={tab} />;
    case 'git-graph':
      return <GitGraphPane paneId={paneId} tab={tab} />;
  }
}

/* --------------------------- Workbench Launcher --------------------------- */

interface LauncherCard {
  id: string;
  title: string;
  subtitle: string;
  badge?: string;
  icon: React.ReactNode;
  accentClass: string;
  onClick: () => void;
}

function WorkbenchLauncher({
  onNewTerminal,
  onNewAgentTerminal,
  onNewAgent,
}: {
  onNewTerminal: () => void;
  onNewAgentTerminal: () => void;
  onNewAgent: () => void;
}) {
  const setActiveView = useUiStore((s) => s.setActiveView);
  const setInspectorTab = useUiStore((s) => s.setInspectorTab);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktree = worktrees.find((w) => w.id === activeWorktreeId);

  const primaryCards: LauncherCard[] = [
    {
      id: 'agent-terminal',
      title: 'Agent Terminal',
      subtitle: 'Claude Code, Codex, or Gemini CLI inside a persistent PTY',
      badge: 'TUI',
      icon: <Terminal className="w-4 h-4" />,
      accentClass: 'bg-ai-action/12 text-ai-action border-ai-action/25',
      onClick: onNewAgentTerminal,
    },
    {
      id: 'agent',
      title: 'Agent Chat',
      subtitle: 'Structured AI turns with live tool cards, diffs & approvals',
      badge: 'Chat',
      icon: <Bot className="w-4 h-4" />,
      accentClass: 'bg-ai-action/12 text-ai-action border-ai-action/25',
      onClick: onNewAgent,
    },
    {
      id: 'terminal',
      title: 'Shell Terminal',
      subtitle: 'Remote PTY shell that survives disconnect & sleep',
      badge: '⌘T',
      icon: <Terminal className="w-4 h-4" />,
      accentClass: 'bg-surface text-foreground border-border',
      onClick: onNewTerminal,
    },
  ];

  const workspaceCards: LauncherCard[] = [
    {
      id: 'git-control',
      title: 'Git Control',
      subtitle: 'Branches, worktrees, diffs & reviews',
      icon: <GitBranch className="w-4 h-4" />,
      accentClass: 'bg-success/12 text-success border-success/25',
      onClick: () => {
        nativeBridge.haptic('light');
        setActiveView('fork:git-control');
      },
    },
    {
      id: 'plans',
      title: 'Plans',
      subtitle: 'Work items, board & DAG',
      icon: <ListChecks className="w-4 h-4" />,
      accentClass: 'bg-unread/12 text-unread border-unread/25',
      onClick: () => {
        nativeBridge.haptic('light');
        setActiveView('fork:plans');
      },
    },
    {
      id: 'orchestra',
      title: 'Orchestra',
      subtitle: 'Multi-agent runs & workflows',
      icon: <Workflow className="w-4 h-4" />,
      accentClass: 'bg-warning/12 text-warning border-warning/25',
      onClick: () => {
        nativeBridge.haptic('light');
        setActiveView('fork:orchestra');
      },
    },
    {
      id: 'files',
      title: 'Browse Files',
      subtitle: 'Remote repository explorer',
      badge: '⌘I',
      icon: <FolderTree className="w-4 h-4" />,
      accentClass: 'bg-surface text-foreground/85 border-border',
      onClick: () => {
        nativeBridge.haptic('light');
        setInspectorTab('files');
      },
    },
  ];

  return (
    <div className="flex-1 min-h-0 overflow-y-auto orca-scroll bg-editor-surface orca-hero-glow flex items-center justify-center p-5 sm:p-8">
      <div className="w-full max-w-3xl space-y-6">
        <div className="flex flex-col items-center text-center space-y-2.5">
          <div className="w-11 h-11 rounded-[13px] orca-card flex items-center justify-center text-foreground">
            <OrcaLogo className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-[15px] font-semibold tracking-tight text-foreground">
              Workbench
            </h2>
            <p className="text-xs text-muted-foreground max-w-md">
              {activeWorktree
                ? `Active worktree · ${activeWorktree.branch || activeWorktree.name || activeWorktree.id}`
                : 'Start a remote terminal or AI agent session, or jump into Fork Studio.'}
            </p>
          </div>
        </div>

        {/* Primary Session Launchers (3-column balanced row) */}
        <div className="space-y-2">
          <div className="px-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Start Session
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {primaryCards.map((card) => (
              <button
                key={card.id}
                type="button"
                onClick={card.onClick}
                className="group orca-card orca-interactive-card rounded-[14px] p-4 text-left flex flex-col gap-3 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      'w-8 h-8 rounded-[8px] border flex items-center justify-center shrink-0',
                      card.accentClass
                    )}
                  >
                    {card.icon}
                  </span>
                  {card.badge && (
                    <Badge
                      variant={card.badge === 'TUI' || card.badge === 'Chat' ? 'ai' : 'outline'}
                      className="font-mono text-[10px]"
                    >
                      {card.badge}
                    </Badge>
                  )}
                </div>
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[13px] font-semibold tracking-tight text-foreground truncate">
                      {card.title}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-muted-foreground/60 group-hover:text-foreground group-hover:translate-x-0.5 transition-all shrink-0" />
                  </div>
                  <p className="text-[11.5px] text-muted-foreground leading-relaxed line-clamp-2">
                    {card.subtitle}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Secondary Workspace & Fork Shortcuts (4-column balanced row, zero orphan) */}
        <div className="space-y-2">
          <div className="px-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Workspaces &amp; Fork Studio
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {workspaceCards.map((card) => (
              <button
                key={card.id}
                type="button"
                onClick={card.onClick}
                className="group orca-card orca-interactive-card rounded-[12px] p-3 text-left flex items-start gap-2.5 cursor-pointer"
              >
                <span
                  className={cn(
                    'w-7 h-7 rounded-[7px] border flex items-center justify-center shrink-0 mt-0.5',
                    card.accentClass
                  )}
                >
                  {card.icon}
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[12.5px] font-semibold tracking-tight text-foreground truncate">
                      {card.title}
                    </span>
                    <ArrowRight className="w-3 h-3 text-muted-foreground/55 group-hover:text-foreground group-hover:translate-x-0.5 transition-all shrink-0" />
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-snug line-clamp-2">
                    {card.subtitle}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------- Leaf Pane -------------------------------- */

interface LeafPaneProps {
  paneId: string;
  canClosePane: boolean;
}

function LeafPane({ paneId, canClosePane }: LeafPaneProps) {
  const tabs = useWorkbenchStore((s) => s.panes[paneId] ?? []);
  const activeTabId = useWorkbenchStore((s) => s.activeTabByPane[paneId]);
  const activePaneId = useWorkbenchStore((s) => s.activePaneId);
  const setActivePane = useWorkbenchStore((s) => s.setActivePane);
  const setActiveTab = useWorkbenchStore((s) => s.setActiveTab);
  const openTab = useWorkbenchStore((s) => s.openTab);
  const closeTab = useWorkbenchStore((s) => s.closeTab);
  const splitPane = useWorkbenchStore((s) => s.splitPane);
  const closePane = useWorkbenchStore((s) => s.closePane);

  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);
  const syncingWorkspaceId = useWorkbenchStore((s) => s.syncingWorkspaceId);
  const isSyncing = Boolean(activeWorktreeId && syncingWorkspaceId === activeWorktreeId);

  const isFocused = activePaneId === paneId;
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  const [pendingCloseTab, setPendingCloseTab] = useState<PaneTab | null>(null);
  const [closingTab, setClosingTab] = useState(false);
  const [reopenNote, setReopenNote] = useState<string | null>(null);
  const [reopening, setReopening] = useState(false);

  const handleReopenClosed = async () => {
    if (reopening) return;
    nativeBridge.haptic('light');
    setReopening(true);
    const res = await reopenClosedHostTab();
    setReopening(false);
    const note =
      res.status === 'reopened'
        ? null
        : res.status === 'nothing'
          ? 'No closed tab to reopen'
          : res.status === 'unsupported'
            ? UPDATE_HOST_MESSAGE
            : res.message;
    setReopenNote(note);
    if (note) window.setTimeout(() => setReopenNote((prev) => (prev === note ? null : prev)), 3000);
  };

  const requestCloseTab = (tab: PaneTab) => {
    nativeBridge.haptic('light');
    if (tab.kind === 'terminal' || tab.kind === 'agent-session') {
      setPendingCloseTab(tab);
      return;
    }
    closeTab(paneId, tab.id);
  };

  const confirmCloseRemoteTab = async () => {
    if (!pendingCloseTab) return;
    const tab = pendingCloseTab;
    setClosingTab(true);
    setPendingCloseTab(null);
    // Unmount and dismiss locally FIRST so TerminalPane/hostSessionSync cannot race or respawn on exit
    closeTab(paneId, tab.id);
    try {
      if (tab.kind === 'terminal' && tab.terminalId) {
        await terminalApi.close(tab.terminalId).catch(() => {});
      } else if (tab.kind === 'agent-session' && tab.sessionId) {
        await agentApi.close(tab.sessionId).catch(() => {});
      }
    } finally {
      setClosingTab(false);
    }
  };

  const handleNewTerminal = () => {
    nativeBridge.haptic('light');
    openTab(
      {
        kind: 'terminal',
        title: 'Terminal',
        worktreeId: activeWorktreeId ?? undefined,
        cwd: activeWorktreePath ?? undefined,
      },
      paneId
    );
  };

  const handleNewAgentTerminal = (agentIdOverride?: string) => {
    nativeBridge.haptic('light');
    const override = typeof agentIdOverride === 'string' && agentIdOverride.trim() ? agentIdOverride : undefined;
    const agent = override || useUiStore.getState().defaultAgent || 'claude';
    const meta = getProviderMeta(agent);
    openTab(
      {
        kind: 'terminal',
        title: agent === 'claude' ? 'Claude Code' : `${meta.label} TUI`,
        agentId: agent,
        worktreeId: activeWorktreeId ?? undefined,
        cwd: activeWorktreePath ?? undefined,
      },
      paneId
    );
  };

  const handleNewAgent = (agentIdOverride?: string) => {
    nativeBridge.haptic('light');
    const override = typeof agentIdOverride === 'string' && agentIdOverride.trim() ? agentIdOverride : undefined;
    const agent = override || useUiStore.getState().defaultAgent || 'claude';
    const meta = getProviderMeta(agent);
    openTab(
      {
        kind: 'agent-session',
        title: `${meta.label} Chat`,
        agentId: agent,
        worktreeId: activeWorktreeId ?? undefined,
        cwd: activeWorktreePath ?? undefined,
      },
      paneId
    );
  };

  const handleNewDiff = () => {
    nativeBridge.haptic('light');
    openTab(
      {
        kind: 'diff',
        title: 'Changes',
        worktreeId: activeWorktreeId ?? undefined,
        cwd: activeWorktreePath ?? undefined,
      },
      paneId
    );
  };

  const handleNewGitGraph = () => {
    nativeBridge.haptic('light');
    openTab(
      {
        kind: 'git-graph',
        title: 'Commit Graph',
        worktreeId: activeWorktreeId ?? undefined,
        cwd: activeWorktreePath ?? undefined,
      },
      paneId
    );
  };

  return (
    <div
      onPointerDown={() => {
        if (!isFocused) setActivePane(paneId);
      }}
      className="relative flex flex-col h-full w-full min-w-0 min-h-0 bg-editor-surface overflow-hidden"
    >
      {/* Subtle Focus Accent Hairline on Active Pane when Split */}
      {canClosePane && (
        <div
          aria-hidden="true"
          className={cn(
            'h-[2px] w-full shrink-0 transition-colors duration-150',
            isFocused ? 'bg-foreground/65' : 'bg-transparent'
          )}
        />
      )}

      {/* Elevated Per-Pane Tab Strip */}
      <div className="flex items-center justify-between gap-1.5 h-10 px-2 bg-sidebar/90 border-b border-border shrink-0 select-none">
        <div
          role="tablist"
          aria-label="Open tabs"
          className="flex items-center gap-1 min-w-0 flex-1 overflow-x-auto orca-scroll py-1"
        >
          {tabs.map((tab, idx) => {
            const isTabActive = activeTab?.id === tab.id;
            const activateThisTab = () => {
              setActivePane(paneId);
              setActiveTab(paneId, tab.id);
              if (tab.hostTabId) {
                const selector = resolveWorktreeSelector({
                  worktreeId: tab.worktreeId ?? activeWorktreeId,
                  cwd: tab.cwd ?? activeWorktreePath,
                });
                if (selector) {
                  void sessionTabsApi
                    .activate(selector, tab.hostTabId, tab.hostLeafId)
                    .catch(() => {});
                }
              }
            };
            return (
              <div
                key={tab.id}
                role="tab"
                tabIndex={isTabActive ? 0 : -1}
                aria-selected={isTabActive}
                title={tab.title}
                onClick={activateThisTab}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    activateThisTab();
                  } else if (e.key === 'ArrowRight' && tabs.length > 1) {
                    e.preventDefault();
                    const next = tabs[(idx + 1) % tabs.length];
                    setActiveTab(paneId, next.id);
                  } else if (e.key === 'ArrowLeft' && tabs.length > 1) {
                    e.preventDefault();
                    const prev = tabs[(idx - 1 + tabs.length) % tabs.length];
                    setActiveTab(paneId, prev.id);
                  }
                }}
                className={cn(
                  'group flex items-center gap-1.5 h-7 ps-2 pe-1.5 rounded-[8px] text-xs cursor-pointer transition-all shrink-0 max-w-[204px]',
                  isTabActive
                    ? 'bg-card text-foreground border border-transparent [box-shadow:var(--shadow-card),var(--highlight-rim)] font-medium'
                    : 'text-muted-foreground border border-transparent hover-surface hover-text-fg'
                )}
              >
                {tabKindIcon(tab.kind)}
                <span className="truncate">{tab.title}</span>
                {(tab.agentState === 'working' ||
                  tab.agentState === 'permission' ||
                  tab.agentState === 'attention' ||
                  tab.unread) && (
                  <StatusDot
                    kind={
                      tab.agentState === 'working'
                        ? 'working'
                        : tab.agentState === 'permission' || tab.agentState === 'attention'
                          ? 'question'
                          : 'unread'
                    }
                    pulse={tab.agentState === 'working'}
                    size="xs"
                  />
                )}
                <button
                  type="button"
                  aria-label={`Close ${tab.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    requestCloseTab(tab);
                  }}
                  className={cn(
                    'p-0.5 rounded-md hover:bg-muted text-muted-foreground hover-text-fg cursor-pointer shrink-0 transition-opacity transition-colors',
                    !isTabActive && 'orca-tab-close-idle'
                  )}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
          <NewTabMenuButton
            hasWorktree={Boolean(activeWorktreeId || activeWorktreePath)}
            onNewTerminal={handleNewTerminal}
            onNewAgentChat={(providerId) => handleNewAgent(providerId)}
            onNewAgentTerminal={(providerId) => handleNewAgentTerminal(providerId)}
            onNewDiff={handleNewDiff}
            onNewGitGraph={handleNewGitGraph}
          />
          {activeWorktreeId && (
            <IconButton
              label="Sync remote host tabs"
              size="xs"
              onClick={() => {
                nativeBridge.haptic('light');
                void forceSyncActiveWorktree();
              }}
            >
              <RefreshCw className={cn('w-3 h-3', isSyncing && 'animate-spin')} />
            </IconButton>
          )}
          {activeWorktreeId && (
            <IconButton
              label="Reopen closed tab"
              size="xs"
              disabled={reopening}
              onClick={() => void handleReopenClosed()}
            >
              <Undo2 className="w-3 h-3" />
            </IconButton>
          )}
          {reopenNote && (
            <span role="status" className="text-[10.5px] text-muted-foreground whitespace-nowrap px-1">
              {reopenNote}
            </span>
          )}
        </div>

        {/* Pane Split / Close Actions */}
        <div className="flex items-center gap-0.5 shrink-0 pl-1.5 border-l border-border/70">
          <IconButton
            label="Split side-by-side (⌘\)"
            size="xs"
            onClick={() => {
              nativeBridge.haptic('light');
              splitPane(paneId, 'horizontal', {
                kind: 'terminal',
                title: 'Terminal',
                worktreeId: activeWorktreeId ?? undefined,
                cwd: activeWorktreePath ?? undefined,
              });
            }}
          >
            <Columns2 className="w-3.5 h-3.5" />
          </IconButton>
          <IconButton
            label="Split top & bottom"
            size="xs"
            onClick={() => {
              nativeBridge.haptic('light');
              splitPane(paneId, 'vertical', {
                kind: 'terminal',
                title: 'Terminal',
                worktreeId: activeWorktreeId ?? undefined,
                cwd: activeWorktreePath ?? undefined,
              });
            }}
          >
            <Rows2 className="w-3.5 h-3.5" />
          </IconButton>
          {canClosePane && (
            <IconButton
              label="Close pane"
              size="xs"
              onClick={() => {
                nativeBridge.haptic('light');
                closePane(paneId);
              }}
            >
              <X className="w-3.5 h-3.5" />
            </IconButton>
          )}
        </div>
      </div>

      {/* Pane Body — Keep ALL open tabs mounted with CSS so PTYs, streams & drafts stay alive */}
      {tabs.length > 0 ? (
        <div className="relative flex-1 min-h-0 overflow-hidden">
          {tabs.map((tab) => {
            const isTabActive = activeTab?.id === tab.id;
            return (
              <div
                key={tab.id}
                className={isTabActive ? 'h-full w-full' : 'hidden'}
              >
                <PaneContent paneId={paneId} tab={tab} />
              </div>
            );
          })}
        </div>
      ) : (
        <WorkbenchLauncher
          onNewTerminal={() => handleNewTerminal()}
          onNewAgentTerminal={() => handleNewAgentTerminal()}
          onNewAgent={() => handleNewAgent()}
        />
      )}

      <Modal
        open={Boolean(pendingCloseTab)}
        onClose={() => {
          if (!closingTab) setPendingCloseTab(null);
        }}
        title={`Close "${pendingCloseTab?.title ?? 'Session'}"?`}
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={closingTab}
              onClick={() => setPendingCloseTab(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              loading={closingTab}
              onClick={() => void confirmCloseRemoteTab()}
            >
              Close Session
            </Button>
          </>
        }
      >
        <p className="text-xs text-muted-foreground leading-relaxed">
          {pendingCloseTab?.kind === 'agent-session'
            ? 'This will close the agent chat tab and terminate its active session on the remote host.'
            : pendingCloseTab?.agentId
              ? 'This will close the agent terminal and terminate its running process on the remote host.'
              : 'This will close the terminal tab and terminate its remote PTY shell.'}
        </p>
      </Modal>
    </div>
  );
}

/* ----------------------------- Recursive Split ---------------------------- */

interface SplitRendererProps {
  node: SplitNode;
  totalPanes: number;
}

function SplitRenderer({ node, totalPanes }: SplitRendererProps) {
  const resizeSplit = useWorkbenchStore((s) => s.resizeSplit);
  const containerRef = useRef<HTMLDivElement>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const handleDividerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (node.type !== 'split') return;
      e.preventDefault();
      dragCleanupRef.current?.();

      const target = e.currentTarget;
      const pointerId = e.pointerId;
      try {
        target.setPointerCapture(pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }

      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const isHorizontal = node.direction === 'horizontal';

      const onMove = (ev: PointerEvent) => {
        const rawRatio = isHorizontal
          ? (ev.clientX - rect.left) / Math.max(rect.width, 1)
          : (ev.clientY - rect.top) / Math.max(rect.height, 1);
        const clamped = Math.min(0.82, Math.max(0.18, rawRatio));
        resizeSplit(node.id, clamped);
      };

      const cleanup = () => {
        if (target.hasPointerCapture(pointerId)) {
          target.releasePointerCapture(pointerId);
        }
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', cleanup);
        window.removeEventListener('pointercancel', cleanup);
        if (dragCleanupRef.current === cleanup) {
          dragCleanupRef.current = null;
        }
      };

      dragCleanupRef.current = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', cleanup);
      window.addEventListener('pointercancel', cleanup);
    },
    [node, resizeSplit]
  );

  if (node.type === 'leaf') {
    return <LeafPane paneId={node.paneId} canClosePane={totalPanes > 1} />;
  }

  const isHorizontal = node.direction === 'horizontal';
  const pctFirst = `${(node.ratio * 100).toFixed(2)}%`;
  const pctSecond = `${((1 - node.ratio) * 100).toFixed(2)}%`;

  return (
    <div
      ref={containerRef}
      className={cn(
        'flex h-full w-full min-w-0 min-h-0 overflow-hidden',
        isHorizontal ? 'flex-row' : 'flex-col'
      )}
    >
      <div
        className="min-w-0 min-h-0 overflow-hidden"
        style={isHorizontal ? { width: pctFirst } : { height: pctFirst }}
      >
        <SplitRenderer node={node.first} totalPanes={totalPanes} />
      </div>

      {/* Touch-friendly 14px drag-to-resize divider with crisp hairline & tactile handle pill */}
      <div
        role="separator"
        aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
        onPointerDown={handleDividerPointerDown}
        className={cn(
          'relative shrink-0 flex items-center justify-center touch-none select-none z-10 group',
          isHorizontal ? 'w-3.5 -mx-[6.5px] cursor-col-resize' : 'h-3.5 -my-[6.5px] cursor-row-resize'
        )}
      >
        <div
          className={cn(
            'bg-border group-hover:bg-foreground/45 group-active:bg-foreground/80 transition-colors',
            isHorizontal ? 'w-[1px] group-hover:w-[2px] h-full' : 'h-[1px] group-hover:h-[2px] w-full'
          )}
        />
        <div
          className={cn(
            'absolute rounded-full bg-surface border border-border group-hover:bg-foreground/80 group-hover:border-transparent group-active:scale-110 transition-all shadow-xs',
            isHorizontal ? 'w-1.5 h-8' : 'h-1.5 w-8'
          )}
        />
      </div>

      <div
        className="min-w-0 min-h-0 overflow-hidden"
        style={isHorizontal ? { width: pctSecond } : { height: pctSecond }}
      >
        <SplitRenderer node={node.second} totalPanes={totalPanes} />
      </div>
    </div>
  );
}

/* ---------------------------- WorkbenchLayout ----------------------------- */

export interface WorkbenchLayoutProps {
  tier: ViewportTier;
}

export function WorkbenchLayout({ tier }: WorkbenchLayoutProps) {
  const layout = useWorkbenchStore((s) => s.layout);
  const activePaneId = useWorkbenchStore((s) => s.activePaneId);
  const setActivePane = useWorkbenchStore((s) => s.setActivePane);
  const panes = useWorkbenchStore((s) => s.panes);

  const leafIds = collectLeafPaneIds(layout);

  // On compact tier (<= 768px), focus a single pane while keeping others mounted via CSS
  if (tier === 'compact') {
    const focusedId = leafIds.includes(activePaneId) ? activePaneId : leafIds[0];
    return (
      <div className="relative flex flex-col h-full w-full min-w-0 min-h-0 overflow-hidden">
        {leafIds.map((pid) => (
          <div
            key={pid}
            className={pid === focusedId ? 'h-full w-full' : 'hidden'}
          >
            <LeafPane paneId={pid} canClosePane={leafIds.length > 1} />
          </div>
        ))}
        {leafIds.length > 1 && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 p-1 rounded-full orca-popover pb-safe">
            {leafIds.map((pid, idx) => {
              const firstTab = panes[pid]?.[0];
              const active = pid === focusedId;
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => {
                    nativeBridge.haptic('light');
                    setActivePane(pid);
                  }}
                  className={cn(
                    'h-7 px-3 rounded-full text-xs font-medium cursor-pointer transition-all',
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover-surface'
                  )}
                >
                  {firstTab?.title ? firstTab.title.slice(0, 14) : `Pane ${idx + 1}`}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="h-full w-full min-w-0 min-h-0 overflow-hidden">
      <SplitRenderer node={layout} totalPanes={leafIds.length} />
    </div>
  );
}
