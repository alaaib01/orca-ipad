import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Inbox, Minimize2, Sparkles, Wand2, X } from 'lucide-react';
import {
  useUiStore,
  useWorkbenchStore,
  useWorkspaceStore,
} from '@/state';
import { nativeBridge } from '@/native/bridge';
import { StatusDot, cn } from '@/components/ui';
import { PetAvatar, type PetVisualState } from './PetAvatar';
import { PetCommandHub, type PetAttentionItem } from './PetCommandHub';

function playSoftChime(kind: 'celebrate' | 'waiting') {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = kind === 'celebrate' ? [523.25, 659.25, 783.99] : [440, 554.37];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.09);
      gain.gain.setValueAtTime(0.001, now + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.045, now + idx * 0.09 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.09 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.3);
    });
    window.setTimeout(() => void ctx.close().catch(() => {}), 700);
  } catch {
    // ignore Web Audio autoplay/sandbox errors
  }
}

export function DesktopPetOverlay() {
  const petSettings = useUiStore((s) => s.petSettings);
  const updatePetSettings = useUiStore((s) => s.updatePetSettings);
  const addPetXp = useUiStore((s) => s.addPetXp);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const defaultAgent = useUiStore((s) => s.defaultAgent);

  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const selectWorktree = useWorkspaceStore((s) => s.selectWorktree);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);

  const panes = useWorkbenchStore((s) => s.panes);
  const setActiveTab = useWorkbenchStore((s) => s.setActiveTab);
  const openTab = useWorkbenchStore((s) => s.openTab);

  const [hubOpen, setHubOpen] = useState(false);
  const [hubTab, setHubTab] = useState<'inbox' | 'launch' | 'refine' | 'companion'>('inbox');
  const [hovered, setHovered] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [sleeping, setSleeping] = useState(false);
  const [hearts, setHearts] = useState(0);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());
  const [dragDir, setDragDir] = useState<'left' | 'right' | null>(null);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  const prevWorkingRef = useRef(false);
  const prevWaitingIdsRef = useRef<Set<string>>(new Set());
  const lastActivityRef = useRef(Date.now());
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    lastX: number;
    moved: boolean;
  } | null>(null);
  const lastClickRef = useRef(0);

  // Track window viewport resizes so the pet never floats off-screen
  useEffect(() => {
    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Build unified live attention list from remote host worktrees + open agent tabs
  const attentionItems = useMemo<PetAttentionItem[]>(() => {
    const list: PetAttentionItem[] = [];
    const seenWorktrees = new Set<string>();

    for (const wt of worktrees) {
      if (wt.agentStatus === 'question') {
        seenWorktrees.add(wt.id);
        list.push({
          id: `wt-wait-${wt.id}`,
          kind: 'waiting',
          title: wt.branch || wt.name || 'Worktree',
          subtitle: 'Agent waiting for your approval or reply',
          worktreeId: wt.id,
        });
      } else if (wt.agentStatus === 'working') {
        seenWorktrees.add(wt.id);
        list.push({
          id: `wt-work-${wt.id}`,
          kind: 'working',
          title: wt.branch || wt.name || 'Worktree',
          subtitle: 'Remote agent is working',
          worktreeId: wt.id,
        });
      } else if (wt.agentStatus === 'unread' || wt.isUnread) {
        seenWorktrees.add(wt.id);
        list.push({
          id: `wt-done-${wt.id}`,
          kind: 'done',
          title: wt.branch || wt.name || 'Worktree',
          subtitle: 'Agent finished a run',
          worktreeId: wt.id,
        });
      }
    }

    for (const [paneId, tabs] of Object.entries(panes)) {
      for (const t of tabs) {
        if (t.kind !== 'agent-session' && !t.agentId) continue;
        if (t.worktreeId && seenWorktrees.has(t.worktreeId)) continue;
        const st = (t.agentState || '').toLowerCase();
        const isWaiting = st === 'question' || st === 'waiting' || st === 'permission' || st === 'blocked';
        const isWorking = st === 'working' || st === 'running';
        if (isWaiting || isWorking || t.unread) {
          list.push({
            id: `tab-${t.id}`,
            kind: isWaiting ? 'waiting' : isWorking ? 'working' : 'done',
            title: t.title || t.agentId || 'Agent',
            subtitle: t.cwd ? t.cwd.split('/').slice(-2).join('/') : 'Workbench pane',
            worktreeId: t.worktreeId,
            paneId,
            tabId: t.id,
          });
        }
      }
    }

    return list.sort((a, b) => {
      const rank = { waiting: 0, working: 1, done: 2 };
      return rank[a.kind] - rank[b.kind];
    });
  }, [worktrees, panes]);

  const waitingItems = useMemo(
    () => attentionItems.filter((i) => i.kind === 'waiting'),
    [attentionItems]
  );
  const workingItems = useMemo(
    () => attentionItems.filter((i) => i.kind === 'working'),
    [attentionItems]
  );
  const doneItems = useMemo(
    () => attentionItems.filter((i) => i.kind === 'done'),
    [attentionItems]
  );

  // React to live agent state transitions (celebrate + XP + chime)
  useEffect(() => {
    if (!petSettings.enabled) return;

    const isWorking = workingItems.length > 0;
    const currentWaitingIds = new Set(waitingItems.map((i) => i.id));

    if (isWorking || waitingItems.length > 0) {
      lastActivityRef.current = Date.now();
      setSleeping(false);
    }

    // Celebrate when working finishes and something is done
    if (prevWorkingRef.current && !isWorking && doneItems.length > 0) {
      setCelebrating(true);
      addPetXp(15, false);
      if (petSettings.soundEffects) playSoftChime('celebrate');
      const timer = window.setTimeout(() => setCelebrating(false), 3200);
      prevWorkingRef.current = isWorking;
      return () => window.clearTimeout(timer);
    }

    // Chime when a brand-new waiting approval arrives
    for (const id of currentWaitingIds) {
      if (!prevWaitingIdsRef.current.has(id)) {
        if (petSettings.soundEffects) playSoftChime('waiting');
        break;
      }
    }

    prevWorkingRef.current = isWorking;
    prevWaitingIdsRef.current = currentWaitingIds;
  }, [
    petSettings.enabled,
    petSettings.soundEffects,
    workingItems.length,
    waitingItems,
    doneItems.length,
    addPetXp,
  ]);

  // Auto-sleep timer when idle
  useEffect(() => {
    if (!petSettings.enabled || petSettings.autoSleepMinutes <= 0) {
      setSleeping(false);
      return;
    }
    const check = window.setInterval(() => {
      if (workingItems.length > 0 || waitingItems.length > 0 || hubOpen || hovered) {
        lastActivityRef.current = Date.now();
        setSleeping(false);
        return;
      }
      const idleMs = Date.now() - lastActivityRef.current;
      if (idleMs >= petSettings.autoSleepMinutes * 60_000) {
        setSleeping(true);
      }
    }, 15_000);
    return () => window.clearInterval(check);
  }, [
    petSettings.enabled,
    petSettings.autoSleepMinutes,
    workingItems.length,
    waitingItems.length,
    hubOpen,
    hovered,
  ]);

  const size = Math.min(148, Math.max(64, petSettings.size || 92));
  const defaultX = Math.max(16, viewport.w - size - 24);
  const defaultY = Math.max(64, viewport.h - size - 24);
  const posX = Math.min(
    Math.max(12, petSettings.position?.x ?? defaultX),
    Math.max(12, viewport.w - size - 12)
  );
  const posY = Math.min(
    Math.max(52, petSettings.position?.y ?? defaultY),
    Math.max(52, viewport.h - size - 12)
  );

  const alignHorizontal: 'left' | 'right' = posX > viewport.w / 2 ? 'right' : 'left';
  const alignVertical: 'above' | 'below' = posY > viewport.h / 2 ? 'above' : 'below';

  const petState: PetVisualState = dragDir
    ? dragDir === 'left'
      ? 'dragging-left'
      : 'dragging-right'
    : waitingItems.length > 0
      ? 'waiting'
      : celebrating
        ? 'celebrate'
        : workingItems.length > 0
          ? 'working'
          : sleeping
            ? 'sleeping'
            : 'idle';

  const visibleBubbles = useMemo(() => {
    if (!petSettings.showBubbles || hubOpen || petSettings.peekMinimized) return [];
    return attentionItems
      .filter((i) => (i.kind === 'waiting' || i.kind === 'done') && !dismissedIds.has(i.id))
      .slice(0, 2);
  }, [petSettings.showBubbles, hubOpen, petSettings.peekMinimized, attentionItems, dismissedIds]);

  const handleJumpToItem = useCallback(
    (item: PetAttentionItem) => {
      nativeBridge.haptic('light');
      if (item.worktreeId) {
        selectWorktree(item.worktreeId);
      }
      if (item.paneId && item.tabId) {
        setActiveTab(item.paneId, item.tabId);
      }
      setActiveView('workbench');
    },
    [selectWorktree, setActiveTab, setActiveView]
  );

  const handlePetCompanion = useCallback(() => {
    lastActivityRef.current = Date.now();
    setSleeping(false);
    setHearts((h) => h + 1);
    setCelebrating(true);
    addPetXp(5, true);
    nativeBridge.haptic('success');
    window.setTimeout(() => setCelebrating(false), 1200);
  }, [addPetXp]);

  if (!petSettings.enabled) return null;

  // Minimized corner peek pill
  if (petSettings.peekMinimized) {
    return (
      <div className="fixed bottom-4 right-4 z-40">
        <button
          type="button"
          onClick={() => {
            nativeBridge.haptic('light');
            updatePetSettings({ peekMinimized: false });
          }}
          className="h-9 px-3 rounded-full orca-popover flex items-center gap-2 text-xs font-medium text-foreground hover:scale-[1.03] transition-transform cursor-pointer"
          title="Restore Orca Desktop Pet"
        >
          <StatusDot
            kind={
              waitingItems.length > 0
                ? 'question'
                : workingItems.length > 0
                  ? 'working'
                  : 'connected'
            }
            pulse={waitingItems.length > 0 || workingItems.length > 0}
            size="xs"
          />
          <Sparkles className="w-3.5 h-3.5 text-ai-action" />
          <span>Pet</span>
          {waitingItems.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-warning text-black font-bold text-[10px] leading-none">
              {waitingItems.length}
            </span>
          )}
        </button>
      </div>
    );
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    lastActivityRef.current = Date.now();
    setSleeping(false);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: posX,
      originY: posY,
      lastX: e.clientX,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) > 6) {
      d.moved = true;
      setHubOpen(false);
    }
    if (!d.moved) return;

    const deltaStepX = e.clientX - d.lastX;
    if (Math.abs(deltaStepX) > 3) {
      setDragDir(deltaStepX < 0 ? 'left' : 'right');
      d.lastX = e.clientX;
    }

    const nextX = Math.min(Math.max(12, d.originX + dx), Math.max(12, viewport.w - size - 12));
    const nextY = Math.min(Math.max(52, d.originY + dy), Math.max(52, viewport.h - size - 12));
    updatePetSettings({ position: { x: Math.round(nextX), y: Math.round(nextY) } });
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragDir(null);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    if (!d.moved) {
      const now = Date.now();
      if (now - lastClickRef.current < 280) {
        // Double click => pet / high-five!
        handlePetCompanion();
      } else {
        nativeBridge.haptic('light');
        setHubTab(waitingItems.length > 0 ? 'inbox' : 'inbox');
        setHubOpen((v) => !v);
      }
      lastClickRef.current = now;
    }
  };

  return (
    <div
      style={{ left: posX, top: posY }}
      onMouseEnter={() => {
        setHovered(true);
        lastActivityRef.current = Date.now();
        setSleeping(false);
      }}
      onMouseLeave={() => setHovered(false)}
      className="fixed z-40 select-none"
    >
      {/* Floating Speech Bubbles (Needs You / Finished) */}
      {visibleBubbles.length > 0 && (
        <div
          className={cn(
            'absolute bottom-full mb-2 w-60 space-y-1.5 pointer-events-auto',
            alignHorizontal === 'right' ? 'right-0' : 'left-0'
          )}
        >
          {visibleBubbles.map((item) => (
            <div
              key={item.id}
              className="rounded-[12px] orca-popover px-3 py-2 flex items-start justify-between gap-2 animate-orca-in"
            >
              <button
                type="button"
                onClick={() => handleJumpToItem(item)}
                className="flex-1 min-w-0 text-left cursor-pointer"
              >
                <div className="flex items-center gap-1.5">
                  <StatusDot
                    kind={item.kind === 'waiting' ? 'question' : 'connected'}
                    pulse={item.kind === 'waiting'}
                    size="xs"
                  />
                  <span className="text-[11px] font-semibold text-foreground truncate">
                    {item.kind === 'waiting' ? 'Needs input' : 'Finished'} · {item.title}
                  </span>
                </div>
                <div className="text-[10px] text-muted-foreground truncate mt-0.5">
                  Tap to jump to workspace
                </div>
              </button>
              <button
                type="button"
                aria-label="Dismiss bubble"
                onClick={() =>
                  setDismissedIds((prev) => {
                    const next = new Set(prev);
                    next.add(item.id);
                    return next;
                  })
                }
                className="p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Draggable / Clickable Pet Avatar */}
      <div
        role="button"
        tabIndex={0}
        aria-label="Orca Desktop Pet — click for Command Hub, double-click to pet, drag to move"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setHubOpen((v) => !v);
          }
        }}
        className={cn(
          'cursor-grab active:cursor-grabbing rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-transform',
          hovered && !dragDir && 'scale-105'
        )}
      >
        <PetAvatar
          character={petSettings.character}
          state={petState}
          size={size}
          hearts={hearts}
        />
      </div>

      {/* Hover Quick Action Pill */}
      {petSettings.showQuickBar && hovered && !hubOpen && !dragDir && (
        <div
          className={cn(
            'absolute top-full mt-1 flex items-center gap-0.5 px-1.5 py-1 rounded-full orca-popover animate-orca-in whitespace-nowrap',
            alignHorizontal === 'right' ? 'right-0' : 'left-0'
          )}
        >
          <button
            type="button"
            onClick={() => {
              setHubTab('inbox');
              setHubOpen(true);
            }}
            className="h-6 px-2 rounded-full text-[10.5px] font-medium text-foreground hover-surface inline-flex items-center gap-1 cursor-pointer"
            title="Open Pet Inbox"
          >
            <Inbox className="w-3 h-3" />
            <span>Inbox</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setHubTab('refine');
              setHubOpen(true);
            }}
            className="h-6 px-2 rounded-full text-[10.5px] font-medium text-ai-action hover-surface inline-flex items-center gap-1 cursor-pointer"
            title="Refine prompt & copy to clipboard"
          >
            <Wand2 className="w-3 h-3" />
            <span>Refine</span>
          </button>
          <button
            type="button"
            onClick={() => {
              openTab({
                kind: 'agent-session',
                title: `${defaultAgent || 'claude'} · chat`,
                agentId: defaultAgent || 'claude',
                worktreeId: activeWorktreeId ?? undefined,
                cwd: activeWorktreePath ?? undefined,
              });
              setActiveView('workbench');
            }}
            className="h-6 px-2 rounded-full text-[10.5px] font-medium text-foreground hover-surface inline-flex items-center gap-1 cursor-pointer"
            title="New Agent Chat"
          >
            <Bot className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => updatePetSettings({ peekMinimized: true })}
            className="h-6 px-1.5 rounded-full text-muted-foreground hover-surface hover:text-foreground inline-flex items-center cursor-pointer"
            title="Minimize pet to corner pill"
          >
            <Minimize2 className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Command Hub Popover */}
      <PetCommandHub
        open={hubOpen}
        initialTab={hubTab}
        petState={petState}
        attentionItems={attentionItems}
        alignHorizontal={alignHorizontal}
        alignVertical={alignVertical}
        onClose={() => setHubOpen(false)}
        onJumpToItem={handleJumpToItem}
        onPetCompanion={handlePetCompanion}
      />
    </div>
  );
}
