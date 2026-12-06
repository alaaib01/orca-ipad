import React, { useCallback, useRef } from 'react';
import {
  Bot,
  Columns2,
  FileCode2,
  FileDiff,
  GitCommitHorizontal,
  Plus,
  Rows2,
  Terminal,
  X,
} from 'lucide-react';
import { useWorkbenchStore, useWorkspaceStore } from '@/state';
import type { PaneTab, SplitNode } from '@/state';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, EmptyState, IconButton, cn } from '@/components/ui';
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

/* --------------------------- Pane Content Router -------------------------- */

function PaneContent({ paneId, tab }: { paneId: string; tab: PaneTab }) {
  switch (tab.kind) {
    case 'terminal':
      return <TerminalPane key={tab.id} paneId={paneId} tab={tab} />;
    case 'agent-session':
      return <AgentChatPane key={tab.id} paneId={paneId} tab={tab} />;
    case 'editor':
      return <EditorPane key={tab.id} paneId={paneId} tab={tab} />;
    case 'diff':
      return <DiffPane key={tab.id} paneId={paneId} tab={tab} />;
    case 'git-graph':
      return <GitGraphPane key={tab.id} paneId={paneId} tab={tab} />;
  }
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

  const isFocused = activePaneId === paneId;
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];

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

  const handleNewAgent = () => {
    nativeBridge.haptic('light');
    openTab(
      {
        kind: 'agent-session',
        title: 'AI Agent',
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
      className={cn(
        'flex flex-col h-full w-full min-w-0 min-h-0 bg-editor-surface overflow-hidden',
        isFocused && 'ring-1 ring-inset ring-border'
      )}
    >
      {/* Per-pane tab bar */}
      <div className="flex items-center justify-between gap-1 h-9 px-1.5 bg-sidebar border-b border-border shrink-0 select-none">
        <div className="flex items-center gap-0.5 min-w-0 flex-1 overflow-x-auto orca-scroll">
          {tabs.map((tab) => {
            const isTabActive = activeTab?.id === tab.id;
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isTabActive}
                onClick={() => {
                  setActivePane(paneId);
                  setActiveTab(paneId, tab.id);
                }}
                className={cn(
                  'group flex items-center gap-1.5 h-7 pl-2.5 pr-1.5 rounded-md text-xs cursor-pointer transition-colors shrink-0 max-w-[180px]',
                  isTabActive
                    ? 'bg-card text-foreground border border-border font-medium'
                    : 'text-muted-foreground border border-transparent hover-surface hover-text-fg'
                )}
              >
                {tabKindIcon(tab.kind)}
                <span className="truncate">{tab.title}</span>
                <button
                  type="button"
                  aria-label={`Close ${tab.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    nativeBridge.haptic('light');
                    closeTab(paneId, tab.id);
                  }}
                  className="p-0.5 rounded hover:bg-muted text-muted-foreground hover-text-fg cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
          <IconButton label="New Terminal Tab" size="xs" onClick={handleNewTerminal}>
            <Plus className="w-3.5 h-3.5" />
          </IconButton>
        </div>

        {/* Pane split / close actions */}
        <div className="flex items-center gap-0.5 shrink-0 pl-1 border-l border-border/60">
          <IconButton
            label="Split side-by-side"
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

      {/* Pane body */}
      {activeTab ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <PaneContent paneId={paneId} tab={activeTab} />
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center bg-editor-surface">
          <EmptyState
            icon={<Terminal className="w-5 h-5" />}
            title="Empty Workbench Pane"
            description="Open a persistent remote terminal, AI agent session, or file from the inspector."
            action={
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Terminal className="w-3.5 h-3.5" />}
                  onClick={handleNewTerminal}
                >
                  New Terminal
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Bot className="w-3.5 h-3.5 text-ai-action" />}
                  onClick={handleNewAgent}
                >
                  New AI Agent
                </Button>
              </div>
            }
          />
        </div>
      )}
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

  const handleDividerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (node.type !== 'split') return;
      e.preventDefault();
      const target = e.currentTarget;
      target.setPointerCapture(e.pointerId);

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

      const onUp = () => {
        target.releasePointerCapture(e.pointerId);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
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

      {/* Touch-friendly 12px drag-to-resize divider with crisp 1px visual line */}
      <div
        role="separator"
        aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
        onPointerDown={handleDividerPointerDown}
        className={cn(
          'relative shrink-0 flex items-center justify-center touch-none select-none z-10 group',
          isHorizontal ? 'w-3 -mx-[5.5px] cursor-col-resize' : 'h-3 -my-[5.5px] cursor-row-resize'
        )}
      >
        <div
          className={cn(
            'bg-border group-hover:bg-foreground/50 group-active:bg-foreground transition-colors',
            isHorizontal ? 'w-[1px] group-hover:w-[2px] h-full' : 'h-[1px] group-hover:h-[2px] w-full'
          )}
        />
        <div
          className={cn(
            'absolute rounded-full bg-muted-foreground/40 group-hover:bg-foreground/70 transition-colors',
            isHorizontal ? 'w-1 h-7' : 'h-1 w-7'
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

  // On compact tier (<= 768px), focus a single pane at a time with a floating switcher
  if (tier === 'compact') {
    const focusedId = leafIds.includes(activePaneId) ? activePaneId : leafIds[0];
    return (
      <div className="relative flex flex-col h-full w-full min-w-0 min-h-0 overflow-hidden">
        <LeafPane paneId={focusedId} canClosePane={leafIds.length > 1} />
        {leafIds.length > 1 && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 p-1 rounded-full bg-floating-surface backdrop-blur-xl border border-border shadow-lg pb-safe">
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
                    'h-7 px-3 rounded-full text-xs font-medium cursor-pointer transition-colors',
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
