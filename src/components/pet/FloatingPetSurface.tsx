import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Inbox, MessageSquare, Minimize2, Sparkles, Wand2, X } from 'lucide-react';
import { applyAppearanceToDocument, applyThemeToDocument } from '@/state';
import { DEFAULT_DESKTOP_PET_SETTINGS } from '@/state/uiStore';
import { nativeBridge, type FloatingPetAlignment } from '@/native/bridge';
import { StatusDot, cn } from '@/components/ui';
import { PetAvatar, type PetVisualState } from './PetAvatar';
import { PetCommandHub } from './PetCommandHub';
import { PetBubbleList, usePetBubbles } from './PetBubbleList';
import type {
  FloatingPetSnapshot,
  PetActionHandlers,
  PetHubTabId,
  PetPendingDetail,
} from './petBridgeTypes';

const FALLBACK_SNAPSHOT: FloatingPetSnapshot = {
  theme: 'dark',
  surfaceStyle: 'default',
  accentColor: 'mono',
  connectionStatus: 'connected',
  petSettings: { ...DEFAULT_DESKTOP_PET_SETTINGS, enabled: true, floatingDesktop: true },
  defaultAgent: 'claude',
  activeWorktreeId: null,
  activeWorktreePath: null,
  worktrees: [],
  attentionItems: [],
  notifications: [],
  chat: {
    sessionId: null,
    worktreeId: null,
    cwd: '',
    agentId: 'claude',
    model: '',
    effort: 'medium',
    interactionMode: 'default',
    permissionMode: 'own',
    streaming: false,
    error: null,
    messages: [],
    pendingApproval: null,
    pendingQuestion: null,
  },
  vitals: { connected: true, hostLabel: 'Remote Host', quickCommands: [] },
  timer: { running: false, mode: 'focus', remainingSec: 25 * 60, totalSec: 25 * 60 },
};

/**
 * Standalone surface loaded inside macOS's transparent, borderless, always-on-top NSPanel
 * (`?surface=floating-pet`). Moves freely across all macOS monitors & Spaces and relays
 * live chat, approvals, notifications, and quick actions through the main Orca window.
 */
export function FloatingPetSurface() {
  const [snapshot, setSnapshot] = useState<FloatingPetSnapshot>(FALLBACK_SNAPSHOT);
  const [align, setAlign] = useState<FloatingPetAlignment>({
    alignH: 'right',
    alignV: 'above',
  });
  const [hubOpen, setHubOpen] = useState(false);
  const [hubTab, setHubTab] = useState<PetHubTabId>('chat');
  const [hovered, setHovered] = useState(false);
  const [hearts, setHearts] = useState(0);
  const [celebrating, setCelebrating] = useState(false);
  const [dragDir, setDragDir] = useState<'left' | 'right' | null>(null);

  const pendingResultsRef = useRef<
    Map<string, { resolve: (val: unknown) => void; timer: ReturnType<typeof setTimeout> }>
  >(new Map());
  const actionCounterRef = useRef(0);
  const dragRef = useRef<{
    pointerId: number;
    startScreenX: number;
    startScreenY: number;
    lastScreenX: number;
    lastScreenY: number;
    moved: boolean;
  } | null>(null);
  const lastClickRef = useRef(0);

  // Mark document root transparent so the NSPanel shows pure macOS desktop behind the pet
  useEffect(() => {
    document.documentElement.classList.add('orca-floating-pet-root');
    return () => {
      document.documentElement.classList.remove('orca-floating-pet-root');
    };
  }, []);

  // Sync theme & accent from main window snapshot
  useEffect(() => {
    applyThemeToDocument(snapshot.theme);
    if (snapshot.appearanceSettings) {
      // Same token pipeline as the main window (accent, surface style, Match Terminal palette).
      applyAppearanceToDocument(snapshot.appearanceSettings, snapshot.theme, snapshot.terminalSettings);
    }
    document.documentElement.dataset.surfaceStyle = snapshot.surfaceStyle;
    document.documentElement.dataset.accentColor = snapshot.accentColor;
  }, [
    snapshot.theme,
    snapshot.surfaceStyle,
    snapshot.accentColor,
    snapshot.appearanceSettings,
    snapshot.terminalSettings,
  ]);

  // Subscribe to state pushes & action results from main window via NativeBridge
  useEffect(() => {
    const unsubState = nativeBridge.onFloatingPetState((raw) => {
      if (raw && typeof raw === 'object') {
        setSnapshot((prev) => ({ ...prev, ...(raw as Partial<FloatingPetSnapshot>) }));
      }
    });

    const unsubResult = nativeBridge.onFloatingPetActionResult(({ id, result }) => {
      const pending = pendingResultsRef.current.get(id);
      if (!pending) return;
      pendingResultsRef.current.delete(id);
      clearTimeout(pending.timer);
      pending.resolve(result);
    });

    void nativeBridge.floatingPetRequestState().then((a) => {
      if (a) setAlign(a);
    });

    return () => {
      unsubState();
      unsubResult();
    };
  }, []);

  const callHostAction = useCallback(
    <T = unknown>(action: Record<string, unknown>, timeoutMs = 45_000): Promise<T> => {
      const id = `fpa-${++actionCounterRef.current}-${Date.now()}`;
      return new Promise<T>((resolve) => {
        const timer = setTimeout(() => {
          pendingResultsRef.current.delete(id);
          resolve({ ok: false, error: 'Timed out waiting for Nexora main window' } as T);
        }, timeoutMs);
        pendingResultsRef.current.set(id, {
          resolve: (val) => resolve(val as T),
          timer,
        });
        nativeBridge.floatingPetSendAction(id, action);
      });
    },
    []
  );

  const handlers = useMemo<PetActionHandlers>(
    () => ({
      onSendChat: async (text, worktreeId, agentId) => {
        await callHostAction({ type: 'sendChat', text, worktreeId, agentId });
      },
      onCancelChat: async () => {
        await callHostAction({ type: 'cancelChat' });
      },
      onResetChat: (worktreeId, agentId) => {
        void callHostAction({ type: 'resetChat', worktreeId, agentId });
      },
      onSelectChatContext: (worktreeId, agentId) => {
        void callHostAction({ type: 'selectChatContext', worktreeId, agentId });
      },
      onUpdateChatConfig: async (patch) => {
        setSnapshot((prev) => ({
          ...prev,
          chat: { ...prev.chat, ...patch },
        }));
        await callHostAction({ type: 'updateChatConfig', patch });
      },
      onRespondApproval: async (itemId, revision, optionId) => {
        await callHostAction({ type: 'respondApproval', itemId, revision, optionId });
      },
      onRespondQuestion: async (itemId, revision, questionId, answer, optionId) => {
        await callHostAction({
          type: 'respondQuestion',
          itemId,
          revision,
          questionId,
          answer,
          optionId,
        });
      },
      onPopOutChatToMain: () => {
        void callHostAction({ type: 'popOutChat' });
      },
      onRefinePrompt: async (roughPrompt, targetModel, tweak) => {
        const res = await callHostAction<{
          ok?: boolean;
          prompt?: string;
          assumptions?: string[];
          error?: string;
        }>({ type: 'refinePrompt', roughPrompt, targetModel, tweak }, 90_000);
        return {
          ok: Boolean(res?.ok),
          prompt: res?.prompt,
          assumptions: res?.assumptions,
          error: res?.error,
        };
      },
      onJumpToItem: (item) => {
        void callHostAction({ type: 'jumpToItem', item });
      },
      onAttachSessionInPet: (item) => {
        void callHostAction({ type: 'attachSession', item });
      },
      onAnswerAttentionItem: async (item, answer) => {
        const res = await callHostAction<{ ok?: boolean; error?: string }>({
          type: 'answerAttention',
          item,
          answer,
        });
        return { ok: res?.ok !== false, error: res?.error };
      },
      onLoadPendingDetail: async (item) => {
        const res = await callHostAction<{ ok?: boolean; detail?: PetPendingDetail | null }>({
          type: 'loadPending',
          item,
        });
        return res?.detail ?? null;
      },
      onLaunchView: (view) => {
        void callHostAction({ type: 'launchView', view });
      },
      onLaunchNewTerminal: (initialCommand) => {
        void callHostAction({ type: 'launchTerminal', initialCommand });
      },
      onLaunchNewMainChat: () => {
        void callHostAction({ type: 'launchMainChat' });
      },
      onSendTestNotification: async () => {
        const res = await callHostAction<{ ok?: boolean }>({ type: 'testNotification' });
        return Boolean(res?.ok);
      },
      onMarkNotificationsRead: () => {
        void callHostAction({ type: 'markNotificationsRead' });
      },
      onClearAllNotifications: () => {
        void callHostAction({ type: 'clearAllNotifications' });
      },
      onRefreshVitals: () => {
        void callHostAction({ type: 'refreshVitals' });
      },
      onUpdatePetSettings: (patch) => {
        setSnapshot((prev) => ({
          ...prev,
          petSettings: { ...prev.petSettings, ...patch },
        }));
        void callHostAction({ type: 'updatePetSettings', patch });
      },
      onPetCompanion: () => {
        setHearts((h) => h + 1);
        setCelebrating(true);
        window.setTimeout(() => setCelebrating(false), 1200);
        void callHostAction({ type: 'petCompanion' });
      },
      onTimerAction: (op, minutes) => {
        void callHostAction({ type: 'timerAction', op, minutes });
      },
      onOpenMainWindow: () => {
        nativeBridge.floatingPetOpenMain();
      },
      onHideMainWindow: () => {
        nativeBridge.floatingPetHideMain();
      },
    }),
    [callHostAction]
  );

  const { petSettings, attentionItems, chat } = snapshot;
  const size = Math.min(148, Math.max(64, petSettings.size || 92));
  const waitingItems = attentionItems.filter((i) => i.kind === 'waiting');
  const workingItems = attentionItems.filter((i) => i.kind === 'working');
  // Working/done bubbles auto-dismiss after 3s (paused on hover); questions/approvals stay until answered.
  const { visible: visibleBubbles, dismiss: dismissBubble, setPaused: setBubblesPaused } =
    usePetBubbles(attentionItems, petSettings.showBubbles && !hubOpen && !petSettings.peekMinimized);
  const waitingBubbleCount = visibleBubbles.filter((i) => i.kind === 'waiting').length;

  // Dynamically size the native NSPanel tightly around the pet / bubbles / open Chat Hub
  // while keeping the pet anchored at the exact same desktop screen coordinates!
  useEffect(() => {
    const pad = 16;
    if (petSettings.peekMinimized) {
      void nativeBridge.floatingPetSetLayout({
        width: 112,
        height: 52,
        anchorX: 56,
        anchorY: 26,
        interactive: false,
      });
      return;
    }

    if (hubOpen) {
      const hubW = 408;
      const hubH = 516;
      const gap = 12;
      const totalW = Math.max(hubW, size) + pad * 2;
      const totalH = hubH + gap + size + pad * 2;
      const anchorX = align.alignH === 'right' ? totalW - pad - size / 2 : pad + size / 2;
      const anchorY = align.alignV === 'above' ? totalH - pad - size / 2 : pad + size / 2;
      void nativeBridge
        .floatingPetSetLayout({
          width: totalW,
          height: totalH,
          anchorX,
          anchorY,
          interactive: true,
        })
        .then((nextAlign) => {
          if (nextAlign) setAlign(nextAlign);
        });
      return;
    }

    // Waiting bubbles carry the inline question + choices, so reserve more height for them.
    const bubblesH =
      visibleBubbles.length > 0
        ? (visibleBubbles.length - waitingBubbleCount) * 94 + waitingBubbleCount * 220 + 12
        : 0;
    const quickBarH = petSettings.showQuickBar && hovered ? 42 : 0;
    const totalW = Math.max(
      size + pad * 2,
      visibleBubbles.length > 0 ? 304 : 0,
      petSettings.showQuickBar && hovered ? 228 : 0
    );
    const totalH = pad + bubblesH + size + quickBarH + pad;
    const anchorX = align.alignH === 'right' ? totalW - pad - size / 2 : pad + size / 2;
    const anchorY = pad + bubblesH + size / 2;

    void nativeBridge.floatingPetSetLayout({
      width: totalW,
      height: totalH,
      anchorX,
      anchorY,
      interactive: false,
    });
  }, [
    petSettings.peekMinimized,
    petSettings.showQuickBar,
    hubOpen,
    hovered,
    visibleBubbles.length,
    waitingBubbleCount,
    size,
    align.alignH,
    align.alignV,
  ]);

  // Close hub on Escape
  useEffect(() => {
    if (!hubOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHubOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hubOpen]);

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
          : 'idle';

  // OS-level desktop drag across all macOS displays
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    dragRef.current = {
      pointerId: e.pointerId,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
      lastScreenX: e.screenX,
      lastScreenY: e.screenY,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const totalDx = e.screenX - d.startScreenX;
    const totalDy = e.screenY - d.startScreenY;
    if (!d.moved && Math.hypot(totalDx, totalDy) > 5) {
      d.moved = true;
      setHubOpen(false);
    }
    if (!d.moved) return;

    const stepDx = e.screenX - d.lastScreenX;
    const stepDy = e.screenY - d.lastScreenY;
    if (stepDx === 0 && stepDy === 0) return;
    d.lastScreenX = e.screenX;
    d.lastScreenY = e.screenY;

    if (Math.abs(stepDx) > 2) {
      setDragDir(stepDx < 0 ? 'left' : 'right');
    }

    void nativeBridge.floatingPetMove(stepDx, stepDy).then((nextAlign) => {
      if (nextAlign) setAlign(nextAlign);
    });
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

  if (petSettings.peekMinimized) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-transparent select-none">
        <button
          type="button"
          onClick={() => handlers.onUpdatePetSettings({ peekMinimized: false })}
          className="h-9 px-3 rounded-full orca-popover flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer"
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
        </button>
      </div>
    );
  }

  const alignItemsClass = align.alignH === 'right' ? 'items-end' : 'items-start';
  const justifyClass =
    hubOpen && align.alignV === 'above'
      ? 'justify-end'
      : hubOpen && align.alignV === 'below'
        ? 'justify-start'
        : 'justify-end';

  const petAvatarNode = (
    <div
      role="button"
      tabIndex={0}
      aria-label="Nexora Floating Desktop Pet — drag anywhere across macOS desktop, click to chat, double-click to pet"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      className={cn(
        'cursor-grab active:cursor-grabbing rounded-full shrink-0 transition-transform',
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
  );

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={cn(
        'w-full h-full p-4 bg-transparent flex flex-col gap-2 select-none overflow-visible',
        alignItemsClass,
        justifyClass
      )}
    >
      {/* Hub above pet */}
      {hubOpen && align.alignV === 'above' && (
        <PetCommandHub
          open
          detached
          initialTab={hubTab}
          petState={petState}
          snapshot={snapshot}
          handlers={handlers}
          alignHorizontal={align.alignH}
          alignVertical={align.alignV}
          onClose={() => setHubOpen(false)}
        />
      )}

      {/* Floating Speech Bubbles above pet (Waiting + Current Working Session + Finished) */}
      {!hubOpen && visibleBubbles.length > 0 && (
        <div className="w-[272px] space-y-1.5">
          <PetBubbleList
            items={visibleBubbles}
            handlers={handlers}
            onDismiss={dismissBubble}
            onPauseChange={setBubblesPaused}
            onWatchInPet={(item) => {
              handlers.onAttachSessionInPet(item);
              setHubTab('chat');
              setHubOpen(true);
            }}
          />
        </div>
      )}

      {petAvatarNode}

      {/* Hover Quick Bar below pet */}
      {!hubOpen && petSettings.showQuickBar && hovered && !dragDir && (
        <div className="flex items-center gap-0.5 px-1.5 py-1 rounded-full orca-popover animate-orca-in whitespace-nowrap">
          <button
            type="button"
            onClick={() => {
              setHubTab('chat');
              setHubOpen(true);
            }}
            className="h-6 px-2 rounded-full text-[10.5px] font-medium text-foreground hover-surface inline-flex items-center gap-1 cursor-pointer"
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
          >
            <Wand2 className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => handlers.onUpdatePetSettings({ peekMinimized: true })}
            className="h-6 px-1.5 rounded-full text-muted-foreground hover-surface hover:text-foreground inline-flex items-center cursor-pointer"
          >
            <Minimize2 className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Hub below pet */}
      {hubOpen && align.alignV === 'below' && (
        <PetCommandHub
          open
          detached
          initialTab={hubTab}
          petState={petState}
          snapshot={snapshot}
          handlers={handlers}
          alignHorizontal={align.alignH}
          alignVertical={align.alignV}
          onClose={() => setHubOpen(false)}
        />
      )}
    </div>
  );
}
