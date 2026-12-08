import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Inbox, MessageSquare, Minimize2, Sparkles, Wand2, X } from 'lucide-react';
import { nativeBridge } from '@/native/bridge';
import { StatusDot, cn } from '@/components/ui';
import { PetAvatar, type PetVisualState } from './PetAvatar';
import { PetCommandHub } from './PetCommandHub';
import type { PetHubTabId } from './petBridgeTypes';
import { usePetHostController } from './usePetHostController';

export function DesktopPetOverlay() {
  const { snapshot, handlers, celebrating, hearts, usingNativeFloatingWindow } =
    usePetHostController();
  const { petSettings, attentionItems, chat } = snapshot;

  const [hubOpen, setHubOpen] = useState(false);
  const [hubTab, setHubTab] = useState<PetHubTabId>('chat');
  const [hovered, setHovered] = useState(false);
  const [sleeping, setSleeping] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());
  const [dragDir, setDragDir] = useState<'left' | 'right' | null>(null);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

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

  useEffect(() => {
    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const waitingItems = useMemo(
    () => attentionItems.filter((i) => i.kind === 'waiting'),
    [attentionItems]
  );
  const workingItems = useMemo(
    () => attentionItems.filter((i) => i.kind === 'working'),
    [attentionItems]
  );

  // Auto-sleep timer when idle in-app
  useEffect(() => {
    if (!petSettings.enabled || usingNativeFloatingWindow || petSettings.autoSleepMinutes <= 0) {
      setSleeping(false);
      return;
    }
    const check = window.setInterval(() => {
      if (workingItems.length > 0 || waitingItems.length > 0 || chat.streaming || hubOpen || hovered) {
        lastActivityRef.current = Date.now();
        setSleeping(false);
        return;
      }
      if (Date.now() - lastActivityRef.current >= petSettings.autoSleepMinutes * 60_000) {
        setSleeping(true);
      }
    }, 15_000);
    return () => window.clearInterval(check);
  }, [
    petSettings.enabled,
    usingNativeFloatingWindow,
    petSettings.autoSleepMinutes,
    workingItems.length,
    waitingItems.length,
    chat.streaming,
    hubOpen,
    hovered,
  ]);

  useEffect(() => {
    const activeIds = new Set(attentionItems.map((i) => i.id));
    setDismissedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (activeIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [attentionItems]);

  // Auto-dismiss non-question notification bubbles after 8s; questions/approvals stay until answered.
  // Keyed on a stable id string (not the per-render bubble array) so re-renders don't restart the timer.
  const bubblesVisible = petSettings.showBubbles && !hubOpen && !petSettings.peekMinimized;
  const autoDismissKey = useMemo(
    () =>
      bubblesVisible
        ? attentionItems
            .filter((i) => !dismissedIds.has(i.id))
            .slice(0, 2)
            .filter((i) => i.kind !== 'waiting')
            .map((i) => i.id)
            .join('\n')
        : '',
    [bubblesVisible, attentionItems, dismissedIds]
  );
  useEffect(() => {
    if (!autoDismissKey) return;
    const ids = autoDismissKey.split('\n');
    const timer = setTimeout(() => {
      setDismissedIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.add(id);
        return next.size === prev.size ? prev : next;
      });
    }, 8_000);
    return () => clearTimeout(timer);
  }, [autoDismissKey]);

  // When native macOS Floating Desktop Pet NSPanel is active, only render there (no duplicate pet!)
  if (!petSettings.enabled || usingNativeFloatingWindow) {
    return null;
  }

  const size = Math.min(148, Math.max(64, petSettings.size || 92));
  const defaultX = Math.max(16, viewport.w - size - 24);
  // Default above the chat composer + status bar so the pet never covers the Send button.
  const defaultY = Math.max(64, viewport.h - size - 168);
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
    : waitingItems.length > 0 || chat.pendingApproval || chat.pendingQuestion
      ? 'waiting'
      : celebrating
        ? 'celebrate'
        : workingItems.length > 0 || chat.streaming
          ? 'working'
          : sleeping
            ? 'sleeping'
            : 'idle';

  const visibleBubbles = bubblesVisible
    ? attentionItems.filter((i) => !dismissedIds.has(i.id)).slice(0, 2)
    : [];

  if (petSettings.peekMinimized) {
    return (
      <div className="fixed bottom-4 right-4 z-40">
        <button
          type="button"
          onClick={() => {
            nativeBridge.haptic('light');
            handlers.onUpdatePetSettings({ peekMinimized: false });
          }}
          className="h-9 px-3 rounded-full orca-popover flex items-center gap-2 text-xs font-medium text-foreground hover:scale-[1.03] transition-transform cursor-pointer"
          title="Restore Nexora Desktop Pet"
        >
          <StatusDot
            kind={
              waitingItems.length > 0
                ? 'question'
                : workingItems.length > 0 || chat.streaming
                  ? 'working'
                  : 'connected'
            }
            pulse={waitingItems.length > 0 || workingItems.length > 0 || chat.streaming}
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
    handlers.onUpdatePetSettings({ position: { x: Math.round(nextX), y: Math.round(nextY) } });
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
        handlers.onPetCompanion();
      } else {
        nativeBridge.haptic('light');
        setHubTab(waitingItems.length > 0 ? 'inbox' : 'chat');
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
      {/* Floating Speech Bubbles (Waiting + Current Working Session + Finished) */}
      {visibleBubbles.length > 0 && (
        <div
          className={cn(
            'absolute bottom-full mb-2 w-[272px] space-y-1.5 pointer-events-auto',
            alignHorizontal === 'right' ? 'right-0' : 'left-0'
          )}
        >
          {visibleBubbles.map((item) => (
            <div
              key={item.id}
              className={cn(
                'rounded-[12px] orca-popover px-3 py-2 space-y-1.5 animate-orca-in',
                item.kind === 'waiting' && 'border border-warning/40'
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => handlers.onJumpToItem(item)}
                  className="flex-1 min-w-0 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-1.5">
                    <StatusDot
                      kind={
                        item.kind === 'waiting'
                          ? 'question'
                          : item.kind === 'working'
                            ? 'working'
                            : 'connected'
                      }
                      pulse={item.kind !== 'done'}
                      size="xs"
                    />
                    <span className="text-[11px] font-semibold text-foreground truncate">
                      {item.kind === 'waiting'
                        ? 'Needs input'
                        : item.kind === 'working'
                          ? 'Working'
                          : 'Finished'}{' '}
                      · {item.title}
                    </span>
                  </div>
                  <div className="text-[10px] text-muted-foreground truncate mt-0.5">
                    {item.waitingPrompt || item.subtitle}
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
                  className="p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>

              <div className="flex items-center gap-1 flex-wrap">
                {item.kind === 'waiting' && item.waitingKind === 'approval' && item.canAnswerInPet && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handlers.onAnswerAttentionItem(item, '__approve__')}
                      className="h-5 px-2 rounded-md bg-primary text-primary-foreground text-[10px] font-medium cursor-pointer"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlers.onAnswerAttentionItem(item, '__deny__')}
                      className="h-5 px-2 rounded-md bg-destructive/15 text-destructive text-[10px] font-medium cursor-pointer"
                    >
                      Decline
                    </button>
                  </>
                )}
                {item.kind === 'waiting' && item.waitingKind === 'terminal' && item.canAnswerInPet && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handlers.onAnswerAttentionItem(item, 'y')}
                      className="h-5 px-2 rounded-md bg-primary text-primary-foreground text-[10px] font-medium cursor-pointer"
                    >
                      Yes (y)
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlers.onAnswerAttentionItem(item, 'n')}
                      className="h-5 px-2 rounded-md bg-destructive/15 text-destructive text-[10px] font-medium cursor-pointer"
                    >
                      No (n)
                    </button>
                  </>
                )}
                {item.kind === 'waiting' && item.canAnswerInPet && (
                  <button
                    type="button"
                    onClick={() => {
                      if (item.sessionId) {
                        handlers.onAttachSessionInPet(item);
                        setHubTab('chat');
                      } else {
                        setHubTab('inbox');
                      }
                      setHubOpen(true);
                    }}
                    className="h-5 px-2 rounded-md bg-ai-action/15 text-ai-action text-[10px] font-medium cursor-pointer"
                  >
                    Answer
                  </button>
                )}
                {item.kind === 'working' && item.sessionId && (
                  <button
                    type="button"
                    onClick={() => {
                      handlers.onAttachSessionInPet(item);
                      setHubTab('chat');
                      setHubOpen(true);
                    }}
                    className="h-5 px-2 rounded-md bg-ai-action/15 text-ai-action text-[10px] font-medium cursor-pointer"
                  >
                    Watch in Pet
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handlers.onJumpToItem(item)}
                  className="h-5 px-2 rounded-md bg-surface border border-border text-foreground text-[10px] font-medium cursor-pointer"
                >
                  Open
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Draggable / Clickable Pet Avatar */}
      <div
        role="button"
        tabIndex={0}
        aria-label="Nexora Desktop Pet — click to chat or open Command Hub, double-click to pet, drag to move"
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
              setHubTab('chat');
              setHubOpen(true);
            }}
            className="h-6 px-2 rounded-full text-[10.5px] font-medium text-foreground hover-surface inline-flex items-center gap-1 cursor-pointer"
            title="Chat with AI agent inside pet"
          >
            <MessageSquare className="w-3 h-3 text-ai-action" />
            <span>Chat</span>
          </button>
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
          </button>
          <button
            type="button"
            onClick={() => handlers.onUpdatePetSettings({ peekMinimized: true })}
            className="h-6 px-1.5 rounded-full text-muted-foreground hover-surface hover:text-foreground inline-flex items-center cursor-pointer"
            title="Minimize pet to corner pill"
          >
            <Minimize2 className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Upgraded 5-Tab Command Hub (with Live Chat!) */}
      <PetCommandHub
        open={hubOpen}
        initialTab={hubTab}
        petState={petState}
        snapshot={snapshot}
        handlers={handlers}
        alignHorizontal={alignHorizontal}
        alignVertical={alignVertical}
        onClose={() => setHubOpen(false)}
      />
    </div>
  );
}
