import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal as XTerm, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { createPasteGuard } from './pasteGuard';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import {
  Bot,
  Check,
  ChevronDown,
  ClipboardCopy,
  CornerDownLeft,
  History,
  ListVideo,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  RotateCcw,
  Share2,
  Sliders,
  Terminal as TerminalIcon,
  TextSelect,
  Trash2,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import {
  getProviderMeta,
  resolveWorktreeSelector,
  useAiCatalog,
  useConnectionStore,
  useUiStore,
  useWorkbenchStore,
  type PaneTab,
} from '@/state';
import {
  agentApi,
  agentLaunchApi,
  generateAgentOperationId,
  generateAgentSessionId,
  orcaRpc,
  sessionTabsApi,
  terminalApi,
  type TerminalSessionInfo,
} from '@/rpc';
import {
  TerminalStreamOpcode,
  decodeTerminalStreamJson,
  decodeTerminalStreamText,
  type TerminalStreamFrame,
} from '@/protocol/terminal-stream';
import { nativeBridge } from '@/native/bridge';
import { resolveTerminalShortcut } from './terminalShortcutPolicy';
import { Badge, Button, ErrorBanner, IconButton, Modal, StatusDot, cn } from '@/components/ui';
import { PromptRefinerPopover } from '@/components/PromptRefinerPopover';
import { TerminalAccessoryBar } from './TerminalAccessoryBar';
import {
  AgentTerminalLauncher,
  RunningTerminalsModal,
  TerminalVaultModal,
  FALLBACK_TUI_AGENTS,
  formatTuiAgentLabel,
  type AgentTerminalLaunchOptions,
  type ResumeProviderSession,
} from './agent-terminal';
import {
  resolveTerminalFontFamily,
  resolveTerminalTheme,
} from './terminalThemes';
import {
  applySelectionEndpoints,
  cellToOverlayPosition,
  extractVisibleScreenText,
  normalizeSelectionEndpoints,
  seedDefaultVisibleSelection,
  seedWordSelectionAtCell,
  viewportPointToCell,
  type TerminalSelectionEndpoints,
} from './terminalSelection';
import { createOsc52Handler } from './osc52Clipboard';

const LONG_PRESS_MS = 420;
const MOVE_SLOP_PX = 10;
const EDGE_SCROLL_PX = 40;
const EDGE_SCROLL_MS = 60;

interface OverlayLayout {
  startX: number;
  startY: number;
  startVisible: boolean;
  endX: number;
  endY: number;
  endVisible: boolean;
  cellH: number;
  menuLeft: number;
  menuTop: number;
  menuAbove: boolean;
}

function resolveDarkMode(pref: 'dark' | 'light' | 'system'): boolean {
  if (pref === 'dark') return true;
  if (pref === 'light') return false;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return true;
}

function applyOneShotModifier(data: string, ctrl: boolean, alt: boolean): string {
  if (!data) return data;
  if (ctrl && data.length === 1) {
    const code = data.toUpperCase().charCodeAt(0);
    if (code >= 64 && code <= 95) {
      return String.fromCharCode(code - 64);
    }
    if (data === ' ') return '\x00';
  }
  if (alt && data.length === 1) {
    return `\x1b${data}`;
  }
  return data;
}

export interface TerminalPaneProps {
  paneId: string;
  tab: PaneTab;
}

export function TerminalPane({ paneId, tab }: TerminalPaneProps) {
  const themePref = useUiStore((s) => s.theme);
  const terminalSettings = useUiStore((s) => s.terminalSettings);
  const connStatus = useConnectionStore((s) => s.status);
  const updateTab = useWorkbenchStore((s) => s.updateTab);
  const openTab = useWorkbenchStore((s) => s.openTab);
  const splitPane = useWorkbenchStore((s) => s.splitPane);
  const closeTab = useWorkbenchStore((s) => s.closeTab);

  const viewportWrapRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const agentMenuRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const streamIdRef = useRef<number | null>(null);
  const terminalIdRef = useRef<string | null>(tab.terminalId ?? null);
  const clientOperationIdRef = useRef<string>(generateAgentOperationId());
  const tabTitleRef = useRef<string>(tab.title);
  tabTitleRef.current = tab.title;
  const tabMetadataRef = useRef(tab.metadata);
  tabMetadataRef.current = tab.metadata;

  // The terminal showing in the active pane takes keyboard focus when it opens or is switched to.
  const isFrontTab = useWorkbenchStore(
    (s) => s.activePaneId === paneId && s.activeTabByPane[paneId] === tab.id
  );
  useEffect(() => {
    if (!isFrontTab) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const focusWhenReady = () => {
      const term = xtermRef.current;
      if (term) {
        const active = document.activeElement;
        // Never pull focus out of another text field the user is typing in.
        if (active instanceof HTMLElement && active !== term.textarea && !active.classList.contains('xterm-helper-textarea') && active.matches('input, textarea, [contenteditable="true"]')) return;
        term.focus();
        return;
      }
      if (++tries < 20) timer = setTimeout(focusWhenReady, 50);
    };
    focusWhenReady();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [isFrontTab]);

  const clientIdRef = useRef<string>(`ipad-${tab.id}-${Math.random().toString(36).slice(2, 7)}`);
  const snapshotChunksRef = useRef<Uint8Array[]>([]);
  // Pending snapshot writes; while > 0, OSC 52 copies in restored bytes are ignored.
  const snapshotReplaysRef = useRef(0);
  const ctrlArmedRef = useRef(false);
  const altArmedRef = useRef(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // In-place selection endpoints + active drag handle + edge auto-scroll refs
  const selEndpointsRef = useRef<TerminalSelectionEndpoints | null>(null);
  const activeHandleRef = useRef<'start' | 'end' | null>(null);
  const edgeScrollRef = useRef<{
    dir: number;
    timer: ReturnType<typeof setInterval> | null;
    clientX: number;
    clientY: number;
  }>({ dir: 0, timer: null, clientX: 0, clientY: 0 });

  // Touch gesture state (tap focus guard + 1-gesture long-press-to-drag selection)
  const touchGestureRef = useRef<{
    active: boolean;
    touchId: number | null;
    x: number;
    y: number;
    moved: boolean;
    wasFocused: boolean;
    hadSelectionAtStart: boolean;
    longPressFired: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  }>({
    active: false,
    touchId: null,
    x: 0,
    y: 0,
    moved: false,
    wasFocused: false,
    hadSelectionAtStart: false,
    longPressFired: false,
    timer: null,
  });

  const [ctrlArmed, setCtrlArmed] = useState(false);
  const [altArmed, setAltArmed] = useState(false);
  const [fontSize, setFontSize] = useState(() => terminalSettings.fontSize || 13);
  const webglAddonRef = useRef<WebglAddon | null>(null);
  const resolvedTheme: ITheme = resolveTerminalTheme(resolveDarkMode(themePref), terminalSettings);
  const resolvedFontFamily = resolveTerminalFontFamily(terminalSettings);

  useEffect(() => {
    setFontSize(terminalSettings.fontSize);
  }, [terminalSettings.fontSize]);
  const [termState, setTermState] = useState<'connecting' | 'live' | 'exited' | 'error'>('connecting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [agentMenuOpen, setAgentMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [runningModalOpen, setRunningModalOpen] = useState(false);
  const [vaultModalOpen, setVaultModalOpen] = useState(false);
  const [renameModalOpen, setRenameModalOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [killConfirmOpen, setKillConfirmOpen] = useState(false);
  const [installedAgents, setInstalledAgents] = useState<string[]>([...FALLBACK_TUI_AGENTS]);
  const [quickCommands, setQuickCommands] = useState<Array<{ label: string; command: string }>>([]);
  const [liveAgentStatus, setLiveAgentStatus] = useState<{
    isRunningAgent: boolean;
    status: 'working' | 'permission' | 'idle' | null;
  } | null>(null);
  const [attachSeq, setAttachSeq] = useState(0);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [selectedText, setSelectedText] = useState('');
  const [showHandles, setShowHandles] = useState(false);
  const [overlayLayout, setOverlayLayout] = useState<OverlayLayout | null>(null);
  const [scrolledUp, setScrolledUp] = useState(false);
  const [copiedFlash, setCopiedFlash] = useState(false);
  const [refinerOpen, setRefinerOpen] = useState(false);

  const flashCopied = useCallback(() => {
    setCopiedFlash(true);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => {
      setCopiedFlash(false);
    }, 1400);
  }, []);

  const stopEdgeScroll = useCallback(() => {
    const es = edgeScrollRef.current;
    if (es.timer) {
      clearInterval(es.timer);
      es.timer = null;
    }
    es.dir = 0;
  }, []);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      if (touchGestureRef.current.timer) clearTimeout(touchGestureRef.current.timer);
      stopEdgeScroll();
    };
  }, [stopEdgeScroll]);

  const clearModifiers = useCallback(() => {
    ctrlArmedRef.current = false;
    altArmedRef.current = false;
    setCtrlArmed(false);
    setAltArmed(false);
  }, []);

  const sendInput = useCallback((raw: string) => {
    const streamId = streamIdRef.current;
    const termId = terminalIdRef.current;
    if (streamId !== null) {
      const ok = orcaRpc.terminal.sendInput(streamId, raw);
      if (ok) return;
    }
    if (termId) {
      void terminalApi.send(termId, raw).catch(() => {});
    }
  }, []);

  const copyString = useCallback(
    async (text: string) => {
      if (!text) return;
      const ok = await nativeBridge.copyText(text);
      if (ok) {
        nativeBridge.haptic('success');
        flashCopied();
      }
    },
    [flashCopied]
  );

  // Restored scrollback replays old PTY bytes; a replayed OSC 52 copy must not overwrite a newer clipboard.
  const writeSnapshot = useCallback((term: XTerm, data: string | Uint8Array) => {
    snapshotReplaysRef.current += 1;
    term.write(data, () => {
      snapshotReplaysRef.current = Math.max(0, snapshotReplaysRef.current - 1);
    });
  }, []);

  // Every paste path (DOM paste event, ⌘V fallback, accessory Paste button) goes through this guard.
  const pasteGuardRef = useRef(createPasteGuard());
  /** Upload scope for images pasted into this terminal. */
  const imageUploadIdRef = useRef(generateAgentSessionId());

  /** Upload a copied image to the host and paste its path: the CLI (Claude Code) loads the path as an attachment. */
  const pasteImage = useCallback(async (image: Blob, name?: string) => {
    try {
      const ext = image.type.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'png';
      const uploaded = await agentApi.uploadAttachment(imageUploadIdRef.current, {
        name: name && name !== 'image.png' ? name : `pasted-${Date.now()}.${ext}`,
        bytes: new Uint8Array(await image.arrayBuffer()),
      });
      xtermRef.current?.paste(uploaded.path);
      nativeBridge.haptic('success');
    } catch {
      nativeBridge.haptic('error');
    }
  }, []);

  const handlePaste = useCallback(async () => {
    const text = await nativeBridge.readText();
    if (text && pasteGuardRef.current.accept(text)) {
      // term.paste honors bracketed-paste mode and normalizes newlines; its onData flows to sendInput.
      const term = xtermRef.current;
      if (term) term.paste(text);
      else sendInput(text);
      nativeBridge.haptic('light');
      return;
    }
    if (text) return;
    // No text on the clipboard: it may hold an image.
    try {
      for (const item of (await navigator.clipboard?.read?.()) ?? []) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) {
          await pasteImage(await item.getType(type));
          return;
        }
      }
    } catch {
      /* clipboard image read denied or unsupported */
    }
  }, [sendInput, pasteImage]);
  const pasteImageRef = useRef(pasteImage);
  pasteImageRef.current = pasteImage;
  const handlePasteRef = useRef(handlePaste);
  handlePasteRef.current = handlePaste;

  const recomputeOverlayLayout = useCallback(() => {
    const term = xtermRef.current;
    const container = containerRef.current;
    const endpoints = selEndpointsRef.current;
    if (!term || !container || !endpoints) {
      setOverlayLayout(null);
      return;
    }
    const { start, end } = normalizeSelectionEndpoints(endpoints);
    const sPos = cellToOverlayPosition(term, container, start.col, start.row);
    const ePos = cellToOverlayPosition(term, container, end.col + 1, end.row);
    if (!sPos || !ePos) {
      setOverlayLayout(null);
      return;
    }

    const menuClearance = 56;
    const menuWidth = menuRef.current?.offsetWidth || 296;
    const margin = 8;
    let menuAnchorX: number;
    let menuTop: number;
    let menuAbove = true;

    if (sPos.visible && sPos.y > menuClearance) {
      menuAnchorX = (sPos.x + (ePos.visible && start.row === end.row ? ePos.x : sPos.x)) / 2;
      menuTop = sPos.y - 10;
      menuAbove = true;
    } else if (ePos.visible && ePos.y + ePos.cellH + menuClearance < ePos.viewportHeight) {
      menuAnchorX = ePos.x;
      menuTop = ePos.y + ePos.cellH + 10;
      menuAbove = false;
    } else {
      menuAnchorX = sPos.viewportWidth / 2;
      menuTop = 10;
      menuAbove = false;
    }

    const menuLeft = Math.max(
      margin,
      Math.min(Math.max(margin, sPos.viewportWidth - menuWidth - margin), menuAnchorX - menuWidth / 2)
    );

    setOverlayLayout({
      startX: sPos.x,
      startY: sPos.y,
      startVisible: sPos.visible,
      endX: ePos.x,
      endY: ePos.y + ePos.cellH,
      endVisible: ePos.visible,
      cellH: sPos.cellH,
      menuLeft,
      menuTop,
      menuAbove,
    });
  }, []);

  const clearSelection = useCallback(() => {
    stopEdgeScroll();
    activeHandleRef.current = null;
    selEndpointsRef.current = null;
    setShowHandles(false);
    setOverlayLayout(null);
    setSelectedText('');
    const term = xtermRef.current;
    if (term) {
      try {
        term.clearSelection();
        term.refresh(0, Math.max(0, term.rows - 1));
      } catch {
        // ignore
      }
    }
  }, [stopEdgeScroll]);

  const applyEndpoints = useCallback(
    (endpoints: TerminalSelectionEndpoints, withHandles: boolean) => {
      const term = xtermRef.current;
      if (!term) return;
      selEndpointsRef.current = endpoints;
      const text = applySelectionEndpoints(term, endpoints);
      setSelectedText(text);
      setShowHandles(withHandles);
      recomputeOverlayLayout();
    },
    [recomputeOverlayLayout]
  );

  const updateHandleAtClientPoint = useCallback(
    (handle: 'start' | 'end', clientX: number, clientY: number) => {
      const term = xtermRef.current;
      const container = containerRef.current;
      const current = selEndpointsRef.current;
      if (!term || !container || !current) return;
      const cell = viewportPointToCell(term, container, clientX, clientY);
      if (!cell) return;
      const next: TerminalSelectionEndpoints =
        handle === 'start'
          ? { anchor: cell, focus: current.focus }
          : { anchor: current.anchor, focus: cell };
      applyEndpoints(next, true);
    },
    [applyEndpoints]
  );

  const startEdgeScroll = useCallback(
    (dir: number) => {
      const es = edgeScrollRef.current;
      if (es.dir === dir) return;
      stopEdgeScroll();
      es.dir = dir;
      es.timer = setInterval(() => {
        const term = xtermRef.current;
        const handle = activeHandleRef.current;
        if (!term || !handle || edgeScrollRef.current.dir === 0) {
          stopEdgeScroll();
          return;
        }
        const beforeY = term.buffer.active.viewportY;
        term.scrollLines(edgeScrollRef.current.dir);
        const afterY = term.buffer.active.viewportY;
        if (beforeY === afterY) {
          nativeBridge.haptic('light');
          stopEdgeScroll();
          return;
        }
        updateHandleAtClientPoint(
          handle,
          edgeScrollRef.current.clientX,
          edgeScrollRef.current.clientY
        );
      }, EDGE_SCROLL_MS);
    },
    [stopEdgeScroll, updateHandleAtClientPoint]
  );

  const driveHandleDrag = useCallback(
    (handle: 'start' | 'end', clientX: number, clientY: number) => {
      edgeScrollRef.current.clientX = clientX;
      edgeScrollRef.current.clientY = clientY;
      updateHandleAtClientPoint(handle, clientX, clientY);
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const relY = clientY - rect.top;
      if (relY < EDGE_SCROLL_PX) {
        startEdgeScroll(-1);
      } else if (relY > rect.height - EDGE_SCROLL_PX) {
        startEdgeScroll(1);
      } else {
        stopEdgeScroll();
      }
    },
    [updateHandleAtClientPoint, startEdgeScroll, stopEdgeScroll]
  );

  const handleSelectAll = useCallback(() => {
    const term = xtermRef.current;
    if (!term) return;
    const lastRow = Math.max(0, term.buffer.active.length - 1);
    const endpoints: TerminalSelectionEndpoints = {
      anchor: { col: 0, row: 0 },
      focus: { col: Math.max(0, term.cols - 1), row: lastRow },
    };
    applyEndpoints(endpoints, true);
    nativeBridge.haptic('selection');
  }, [applyEndpoints]);

  const handleToggleSelectMode = useCallback(() => {
    const term = xtermRef.current;
    if (!term) return;
    if (showHandles || selectedText.length > 0) {
      clearSelection();
      return;
    }
    const endpoints = seedDefaultVisibleSelection(term);
    applyEndpoints(endpoints, true);
    nativeBridge.haptic('selection');
  }, [showHandles, selectedText, clearSelection, applyEndpoints]);

  const handleCopyAction = useCallback(() => {
    const term = xtermRef.current;
    const text =
      term?.getSelection() ||
      selectedText ||
      (term ? extractVisibleScreenText(term) : '');
    if (text) {
      void copyString(text);
    }
  }, [selectedText, copyString]);

  const handleAskAgentWithText = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      nativeBridge.haptic('medium');
      clearSelection();
      const defaultAgent = useUiStore.getState().defaultAgent || 'claude';
      openTab(
        {
          kind: 'agent-session',
          title: `${defaultAgent === 'claude' ? 'Claude' : defaultAgent} · Terminal Context`,
          agentId: defaultAgent,
          worktreeId: tab.worktreeId,
          cwd: tab.cwd,
          metadata: {
            initialPrompt: `Here is output from my terminal:\n\n\`\`\`\n${trimmed.slice(0, 6000)}\n\`\`\`\n\nPlease help analyze or fix this.`,
          },
        },
        paneId
      );
    },
    [clearSelection, openTab, paneId, tab.worktreeId, tab.cwd]
  );

  // Re-clamp menu horizontally once its actual rendered width is known
  useEffect(() => {
    if (showHandles && selEndpointsRef.current) {
      const raf = requestAnimationFrame(() => recomputeOverlayLayout());
      return () => cancelAnimationFrame(raf);
    }
  }, [showHandles, selectedText.length, recomputeOverlayLayout]);

  // Dismiss TUI Agent dropdown on pointerdown outside or Escape
  useEffect(() => {
    if (!agentMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!agentMenuRef.current?.contains(e.target as Node)) {
        setAgentMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAgentMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [agentMenuOpen]);

  // Non-passive native touch listeners on viewport wrapper for 1-gesture long-press + handle drag
  useEffect(() => {
    const wrap = viewportWrapRef.current;
    if (!wrap) return;

    const findTouch = (list: TouchList, id: number | null): Touch | null => {
      if (id === null) return null;
      for (let i = 0; i < list.length; i++) {
        if (list[i]!.identifier === id) return list[i]!;
      }
      return null;
    };

    const onTouchStart = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      // Ignore touches inside the floating selection action pill
      if (target && menuRef.current?.contains(target)) return;

      // Direct touch on start/end selection drag handle
      const handleAttr = target?.closest('[data-sel-handle]')?.getAttribute('data-sel-handle');
      if ((handleAttr === 'start' || handleAttr === 'end') && e.touches.length === 1) {
        e.preventDefault();
        activeHandleRef.current = handleAttr;
        const t = e.touches[0]!;
        touchGestureRef.current.active = true;
        touchGestureRef.current.touchId = t.identifier;
        touchGestureRef.current.longPressFired = true;
        nativeBridge.haptic('light');
        return;
      }

      if (e.touches.length !== 1) {
        if (touchGestureRef.current.timer) {
          clearTimeout(touchGestureRef.current.timer);
          touchGestureRef.current.timer = null;
        }
        return;
      }

      const t = e.touches[0]!;
      const term = xtermRef.current;
      const ta = term?.textarea;
      const wasFocused = Boolean(ta && document.activeElement === ta);
      const hadSel = Boolean(selEndpointsRef.current || term?.hasSelection());

      const g = touchGestureRef.current;
      if (g.timer) clearTimeout(g.timer);
      g.active = true;
      g.touchId = t.identifier;
      g.x = t.clientX;
      g.y = t.clientY;
      g.moved = false;
      g.wasFocused = wasFocused;
      g.hadSelectionAtStart = hadSel;
      g.longPressFired = false;

      // If selection is currently active and user touches outside handles/menu, dismiss it immediately
      if (hadSel) {
        clearSelection();
      }

      g.timer = setTimeout(() => {
        g.timer = null;
        if (!g.active || g.moved) return;
        const curTerm = xtermRef.current;
        const curContainer = containerRef.current;
        if (!curTerm || !curContainer) return;
        const cell = viewportPointToCell(curTerm, curContainer, g.x, g.y);
        if (!cell) return;
        const endpoints = seedWordSelectionAtCell(curTerm, cell);
        applyEndpoints(endpoints, true);
        // Keep the same finger immediately dragging the end handle (1-gesture selection!)
        activeHandleRef.current = 'end';
        g.longPressFired = true;
        nativeBridge.haptic('selection');
      }, LONG_PRESS_MS);
    };

    const onTouchMove = (e: TouchEvent) => {
      const g = touchGestureRef.current;
      if (!g.active) return;
      const t = findTouch(e.touches, g.touchId);
      if (!t) return;

      if (activeHandleRef.current) {
        // Lock scroll while dragging selection handle; edge auto-scroll handles viewport scrolling
        e.preventDefault();
        driveHandleDrag(activeHandleRef.current, t.clientX, t.clientY);
        return;
      }

      if (Math.hypot(t.clientX - g.x, t.clientY - g.y) > MOVE_SLOP_PX) {
        g.moved = true;
        if (g.timer) {
          clearTimeout(g.timer);
          g.timer = null;
        }
      }
    };

    const finishTouch = (e: TouchEvent, cancelled: boolean) => {
      const g = touchGestureRef.current;
      if (g.timer) {
        clearTimeout(g.timer);
        g.timer = null;
      }
      if (!g.active) return;

      const wasDraggingHandle = activeHandleRef.current !== null;
      const { moved, wasFocused, hadSelectionAtStart, longPressFired } = g;
      activeHandleRef.current = null;
      stopEdgeScroll();
      g.active = false;
      g.touchId = null;

      if (cancelled || wasDraggingHandle || longPressFired) {
        if (!cancelled) e.preventDefault();
        return;
      }
      if (moved) return;

      const term = xtermRef.current;
      if (!term) return;

      if (wasFocused) {
        // Prevent WebKit's synthetic mousedown blur on canvas so iPad keyboard NEVER closes & reopens
        e.preventDefault();
      } else if (!hadSelectionAtStart && !term.hasSelection()) {
        // Keyboard was closed & user tapped terminal cleanly: open keyboard once
        e.preventDefault();
        term.focus();
      }
    };

    const onTouchEnd = (e: TouchEvent) => finishTouch(e, false);
    const onTouchCancel = (e: TouchEvent) => finishTouch(e, true);

    wrap.addEventListener('touchstart', onTouchStart, { passive: false });
    wrap.addEventListener('touchmove', onTouchMove, { passive: false });
    wrap.addEventListener('touchend', onTouchEnd, { passive: false });
    wrap.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      wrap.removeEventListener('touchstart', onTouchStart);
      wrap.removeEventListener('touchmove', onTouchMove);
      wrap.removeEventListener('touchend', onTouchEnd);
      wrap.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [applyEndpoints, clearSelection, driveHandleDrag, stopEdgeScroll]);

  // Initialize xterm instance once per tab mount
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    snapshotReplaysRef.current = 0;
    const term = new XTerm({
      allowProposedApi: true,
      cursorBlink: terminalSettings.cursorBlink,
      cursorStyle: terminalSettings.cursorStyle,
      fontSize,
      fontFamily: resolvedFontFamily,
      lineHeight: terminalSettings.lineHeight,
      letterSpacing: terminalSettings.letterSpacing,
      scrollback: terminalSettings.scrollback,
      minimumContrastRatio: terminalSettings.minimumContrastRatio,
      drawBoldTextInBrightColors: terminalSettings.drawBoldTextInBrightColors,
      customGlyphs: true,
      // CLIs that capture the mouse (Claude Code, tmux, vim) swallow plain drags; Option+drag still selects.
      macOptionClickForcesSelection: true,
      theme: resolvedTheme,
    });

    const fit = new FitAddon();
    const unicode = new Unicode11Addon();
    const links = new WebLinksAddon();

    term.loadAddon(fit);
    term.loadAddon(unicode);
    term.loadAddon(links);
    term.unicode.activeVersion = '11';

    term.open(el);

    const ta = term.textarea;
    const onTaFocus = () => setKeyboardOpen(true);
    const onTaBlur = () => setKeyboardOpen(false);
    if (ta) {
      ta.setAttribute('autocorrect', 'off');
      ta.setAttribute('autocapitalize', 'off');
      ta.setAttribute('autocomplete', 'off');
      ta.setAttribute('spellcheck', 'false');
      ta.addEventListener('focus', onTaFocus);
      ta.addEventListener('blur', onTaBlur);
    }

    let domPasteSeen = false;
    let pasteFallbackTimer: ReturnType<typeof setTimeout> | null = null;

    // Hardware keyboard shortcuts: ⌘C copies selection, ⌘V pastes via native clipboard, ⌘A selects all.
    // Returning false only stops xterm from encoding the key; it does not cancel the browser default,
    // so every handled chord also calls preventDefault() to keep the Edit menu / DOM paste from firing too.
    term.attachCustomKeyEventHandler((ev: KeyboardEvent) => {
      if (ev.type !== 'keydown') return true;
      if (ev.metaKey && !ev.ctrlKey && !ev.altKey) {
        const k = ev.key.toLowerCase();
        if (k === 'c' && term.hasSelection()) {
          const sel = term.getSelection();
          if (sel) void copyString(sel);
          ev.preventDefault();
          return false;
        }
        if (k === 'v') {
          // Do NOT preventDefault: the browser/Edit-menu paste then delivers a DOM paste event, which is the
          // single paste owner (onDomPaste). Only if none arrives shortly do we read the native clipboard.
          domPasteSeen = false;
          if (pasteFallbackTimer) clearTimeout(pasteFallbackTimer);
          pasteFallbackTimer = setTimeout(() => {
            pasteFallbackTimer = null;
            if (!domPasteSeen) void handlePaste();
          }, 350);
          return false;
        }
        if (k === 'a') {
          ev.preventDefault();
          handleSelectAll();
          return false;
        }
      }
      // Armed one-shot Ctrl/Alt (accessory bar) transform the next byte; leave those keys to xterm.
      if (ctrlArmedRef.current || altArmedRef.current) return true;
      const shortcut = resolveTerminalShortcut(ev, {
        isMac: nativeBridge.isNativeApp || /Mac/i.test(navigator.platform),
        isFullScreenApp: term.buffer.active.type === 'alternate',
      });
      if (shortcut) {
        ev.preventDefault();
        if (shortcut.type === 'sendInput') {
          term.input(shortcut.data, true);
        } else if (shortcut.position === 'top') {
          term.scrollToTop();
        } else {
          term.scrollToBottom();
        }
        return false;
      }
      return true;
    });

    // Single paste owner: this capture listener consumes every DOM paste event (⌘V via the Edit menu,
    // context menu, iPad long-press) before xterm's own textarea/element listeners, and delivers it once
    // through the dedupe guard. xterm's listeners never see it, so no second copy can be sent.
    const onDomPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData('text/plain') ?? '';
      domPasteSeen = true;
      e.preventDefault();
      e.stopPropagation();
      // A copied image (no text) can't reach a TUI such as Claude Code through the terminal: the
      // CLI reads the clipboard of the machine it runs on. Upload it to the host and paste its path,
      // which the CLI loads as an image attachment.
      const image = text
        ? null
        : (Array.from(e.clipboardData?.items ?? [])
            .find((item) => item.kind === 'file' && item.type.startsWith('image/'))
            ?.getAsFile() ??
            Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith('image/')) ??
            null);
      if (image) {
        void pasteImageRef.current(image, image.name);
        return;
      }
      if (!text) {
        // Image-only clipboards sometimes arrive without file items: read the clipboard directly.
        void handlePasteRef.current();
        return;
      }
      if (text && pasteGuardRef.current.accept(text)) term.paste(text);
    };
    // WebKit may also insert pasted text into xterm's hidden textarea as an `insertFromPaste` input.
    const onBeforeInput = (e: InputEvent) => {
      if (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromPasteAsQuotation') {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    el.addEventListener('beforeinput', onBeforeInput, true);
    el.addEventListener('paste', onDomPaste, true);

    if (terminalSettings.webglRenderer) {
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => {
          webgl.dispose();
          if (webglAddonRef.current === webgl) webglAddonRef.current = null;
        });
        term.loadAddon(webgl);
        webglAddonRef.current = webgl;
      } catch {
        // Graceful fallback to default canvas/DOM renderer
      }
    }

    // Re-measure and clear glyph atlas once bundled OrcaNerdSymbols / web fonts finish loading
    let fontsCancelled = false;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (fontsCancelled || xtermRef.current !== term) return;
        try {
          term.clearTextureAtlas();
          if (el.clientWidth > 0 && el.clientHeight > 0) {
            fit.fit();
          }
          term.refresh(0, Math.max(0, term.rows - 1));
        } catch {
          // ignore
        }
      });
    }

    if (el.clientWidth > 0 && el.clientHeight > 0) {
      try {
        fit.fit();
      } catch {
        // ignore initial fit before layout settles
      }
    }

    xtermRef.current = term;
    fitRef.current = fit;

    const selDisp = term.onSelectionChange(() => {
      const txt = term.getSelection();
      setSelectedText(txt);
      if (!txt) {
        selEndpointsRef.current = null;
        setShowHandles(false);
        setOverlayLayout(null);
      } else if (selEndpointsRef.current) {
        recomputeOverlayLayout();
      }
    });

    // TUIs that own selection (Claude Code, tmux, Neovim) copy via OSC 52, which xterm ignores.
    const osc52Disp = term.parser.registerOscHandler(
      52,
      createOsc52Handler({
        writeClipboardText: (text) => copyString(text),
        isReplaying: () => snapshotReplaysRef.current > 0,
      })
    );

    const scrollDisp = term.onScroll(() => {
      const b = term.buffer.active;
      setScrolledUp(b.type === 'normal' && b.viewportY < b.baseY);
      if (selEndpointsRef.current) {
        recomputeOverlayLayout();
      }
    });

    const dataDisp = term.onData((data) => {
      if (ctrlArmedRef.current || altArmedRef.current) {
        const transformed = applyOneShotModifier(data, ctrlArmedRef.current, altArmedRef.current);
        clearModifiers();
        sendInput(transformed);
        return;
      }
      sendInput(data);
    });

    let rafId: number | null = null;
    const resizeObserver = new ResizeObserver(() => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (!fitRef.current || !xtermRef.current || !containerRef.current) return;
        const { clientWidth, clientHeight } = containerRef.current;
        if (clientWidth <= 0 || clientHeight <= 0) return;
        try {
          fitRef.current.fit();
          const { cols, rows } = xtermRef.current;
          if (cols > 0 && rows > 0) {
            if (streamIdRef.current !== null) {
              orcaRpc.terminal.sendResize(streamIdRef.current, cols, rows);
            }
            if (terminalIdRef.current) {
              void terminalApi
                .updateViewport(terminalIdRef.current, cols, rows, clientIdRef.current)
                .catch(() => {});
            }
          }
          if (selEndpointsRef.current) {
            recomputeOverlayLayout();
          }
        } catch {
          // ignore transient layout errors
        }
      });
    });
    resizeObserver.observe(el);

    const onBlur = () => clearModifiers();
    window.addEventListener('blur', onBlur);
    const unsubLifecycle = nativeBridge.onLifecycle((ev) => {
      if (ev === 'foreground' || ev === 'background') {
        clearModifiers();
      }
    });

    return () => {
      fontsCancelled = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      el.removeEventListener('paste', onDomPaste, true);
      el.removeEventListener('beforeinput', onBeforeInput, true);
      if (pasteFallbackTimer) clearTimeout(pasteFallbackTimer);
      if (ta) {
        ta.removeEventListener('focus', onTaFocus);
        ta.removeEventListener('blur', onTaBlur);
      }
      selDisp.dispose();
      osc52Disp.dispose();
      scrollDisp.dispose();
      dataDisp.dispose();
      resizeObserver.disconnect();
      window.removeEventListener('blur', onBlur);
      unsubLifecycle();
      webglAddonRef.current?.dispose();
      webglAddonRef.current = null;
      term.dispose();
      xtermRef.current = null;
      fitRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id]);

  // Apply theme, typography, cursor, contrast & WebGL renderer live whenever settings change
  useEffect(() => {
    const term = xtermRef.current;
    if (!term) return;
    term.options.theme = resolvedTheme;
    term.options.fontFamily = resolvedFontFamily;
    term.options.lineHeight = terminalSettings.lineHeight;
    term.options.letterSpacing = terminalSettings.letterSpacing;
    term.options.cursorStyle = terminalSettings.cursorStyle;
    term.options.cursorBlink = terminalSettings.cursorBlink;
    term.options.scrollback = terminalSettings.scrollback;
    term.options.minimumContrastRatio = terminalSettings.minimumContrastRatio;
    term.options.drawBoldTextInBrightColors = terminalSettings.drawBoldTextInBrightColors;

    if (terminalSettings.webglRenderer && !webglAddonRef.current) {
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => {
          webgl.dispose();
          if (webglAddonRef.current === webgl) webglAddonRef.current = null;
        });
        term.loadAddon(webgl);
        webglAddonRef.current = webgl;
      } catch {
        // ignore
      }
    } else if (!terminalSettings.webglRenderer && webglAddonRef.current) {
      try {
        webglAddonRef.current.dispose();
      } catch {
        // ignore
      }
      webglAddonRef.current = null;
    }

    try {
      term.clearTextureAtlas();
      if (fitRef.current && containerRef.current && containerRef.current.clientWidth > 0) {
        fitRef.current.fit();
      }
      term.refresh(0, Math.max(0, term.rows - 1));
    } catch {
      // ignore
    }
  }, [resolvedTheme, resolvedFontFamily, terminalSettings]);

  // Update font size & refit when visible
  useEffect(() => {
    if (!xtermRef.current || !fitRef.current || !containerRef.current) return;
    xtermRef.current.options.fontSize = fontSize;
    if (containerRef.current.clientWidth > 0 && containerRef.current.clientHeight > 0) {
      try {
        fitRef.current.fit();
        const { cols, rows } = xtermRef.current;
        if (cols > 0 && rows > 0) {
          if (streamIdRef.current !== null) {
            orcaRpc.terminal.sendResize(streamIdRef.current, cols, rows);
          }
          if (terminalIdRef.current) {
            void terminalApi
              .updateViewport(terminalIdRef.current, cols, rows, clientIdRef.current)
              .catch(() => {});
          }
        }
        if (selEndpointsRef.current) {
          recomputeOverlayLayout();
        }
      } catch {
        // ignore
      }
    }
  }, [fontSize, recomputeOverlayLayout]);

  // Dismiss agent/more dropdown menus on outside pointerdown
  useEffect(() => {
    if (!agentMenuOpen && !moreMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (agentMenuOpen && !agentMenuRef.current?.contains(target)) {
        setAgentMenuOpen(false);
      }
      if (moreMenuOpen && !moreMenuRef.current?.contains(target)) {
        setMoreMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [agentMenuOpen, moreMenuOpen]);

  // Fetch host installed TUI agents when quick-launch menu opens
  useEffect(() => {
    if (!agentMenuOpen || connStatus !== 'connected') return;
    let cancelled = false;
    void agentLaunchApi
      .installedAgents(tab.worktreeId ? { worktreeId: tab.worktreeId } : {})
      .then((res) => {
        if (cancelled) return;
        const disabled = new Set(res?.settings?.disabledTuiAgents ?? []);
        const list = (res?.agents ?? []).filter((a) => !disabled.has(a));
        if (list.length > 0) {
          setInstalledAgents(list);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [agentMenuOpen, connStatus, tab.worktreeId]);

  // Load terminal quick commands when More menu opens
  useEffect(() => {
    if (!moreMenuOpen || connStatus !== 'connected') return;
    let cancelled = false;
    void terminalApi
      .getQuickCommands()
      .then((res) => {
        if (cancelled) return;
        const arr = Array.isArray(res)
          ? res
          : Array.isArray((res as { commands?: unknown[] })?.commands)
            ? (res as { commands: unknown[] }).commands
            : [];
        const parsed = arr
          .map((item) => {
            if (!item || typeof item !== 'object') return null;
            const o = item as Record<string, unknown>;
            const command = typeof o.command === 'string' ? o.command : typeof o.text === 'string' ? o.text : '';
            const label = typeof o.label === 'string' && o.label ? o.label : typeof o.name === 'string' && o.name ? o.name : command;
            return command ? { label, command } : null;
          })
          .filter((x): x is { label: string; command: string } => Boolean(x));
        setQuickCommands(parsed);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [moreMenuOpen, connStatus]);

  // Poll live agent status badge while terminal is connected
  useEffect(() => {
    if (connStatus !== 'connected' || termState !== 'live') {
      setLiveAgentStatus(null);
      return;
    }
    let cancelled = false;
    const poll = () => {
      const handle = terminalIdRef.current;
      if (!handle) return;
      void terminalApi
        .agentStatus(handle)
        .then((res) => {
          if (cancelled || !res?.agentStatus) return;
          setLiveAgentStatus({
            isRunningAgent: Boolean(res.agentStatus.isRunningAgent),
            status: res.agentStatus.status ?? null,
          });
        })
        .catch(() => {});
    };
    poll();
    const timer = setInterval(poll, 5_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [connStatus, termState, attachSeq]);

  // Keep terminalIdRef synced when a pending host tab resolves its PTY handle
  useEffect(() => {
    if (tab.terminalId && tab.terminalId !== terminalIdRef.current) {
      terminalIdRef.current = tab.terminalId;
      setAttachSeq((n) => n + 1);
    }
  }, [tab.terminalId]);

  // Create/attach remote PTY and subscribe to binary TerminalStreamFrame v1 + JSON events
  useEffect(() => {
    if (connStatus !== 'connected') {
      setTermState('connecting');
      return;
    }

    let cancelled = false;
    let subHandle: { id: string; unsubscribe: () => void } | null = null;
    let unbindBinary: (() => void) | null = null;

    const attach = async () => {
      setTermState('connecting');
      setErrorMsg(null);

      try {
        const cols = xtermRef.current?.cols || 100;
        const rows = xtermRef.current?.rows || 32;
        const worktreeTarget =
          resolveWorktreeSelector({
            worktreeId: tab.worktreeId,
            cwd: tab.cwd,
            fallbackToFloating: true,
          }) ?? '__floating__';

        let termId =
          typeof terminalIdRef.current === 'string' && terminalIdRef.current.length > 0
            ? terminalIdRef.current
            : typeof tab.terminalId === 'string' && tab.terminalId.length > 0
              ? tab.terminalId
              : null;
        if (!termId) {
          const meta = tabMetadataRef.current as
            | {
                launchOptions?: AgentTerminalLaunchOptions;
                resumeProviderSession?: ResumeProviderSession;
                initialPrompt?: string;
                pendingHostTab?: boolean;
              }
            | undefined;

          // A synced host terminal tab whose PTY handle is waking/pending: activate it instead of spawning a duplicate
          if (meta?.pendingHostTab && tab.hostTabId) {
            try {
              const snap = await sessionTabsApi.activate(
                worktreeTarget,
                tab.hostTabId,
                tab.hostLeafId
              );
              const matched = snap?.tabs?.find(
                (t) => t.id === tab.hostTabId && typeof t.terminal === 'string' && t.terminal
              );
              if (matched?.terminal) {
                termId = matched.terminal;
                terminalIdRef.current = termId;
                updateTab(paneId, tab.id, {
                  terminalId: termId,
                  metadata: { ...(tabMetadataRef.current ?? {}), pendingHostTab: undefined },
                });
              } else {
                // Wait for live session.tabs.subscribe to deliver the handle
                return;
              }
            } catch {
              return;
            }
          }
        }
        if (!termId) {
          const meta = tabMetadataRef.current as
            | {
                launchOptions?: AgentTerminalLaunchOptions;
                resumeProviderSession?: ResumeProviderSession;
                initialPrompt?: string;
              }
            | undefined;
          const launchOpts = meta?.launchOptions;
          const resumeSession = meta?.resumeProviderSession;
          const initialPrompt =
            launchOpts?.prompt?.trim() ||
            (typeof meta?.initialPrompt === 'string' ? meta.initialPrompt.trim() : '') ||
            undefined;

          let created: TerminalSessionInfo | null = null;

          if (resumeSession && tab.agentId) {
            created = await terminalApi.ensureAgentSession({
              worktree: worktreeTarget,
              agent: tab.agentId,
              providerSession: {
                key: resumeSession.key,
                id: resumeSession.id,
                ...(resumeSession.transcriptPath
                  ? { transcriptPath: resumeSession.transcriptPath }
                  : {}),
                ...(resumeSession.effort ? { effort: resumeSession.effort } : {}),
              },
              ...(resumeSession.ompResumeFilePath
                ? { ompResumeFilePath: resumeSession.ompResumeFilePath }
                : {}),
              ...(launchOpts?.model || launchOpts?.effort || launchOpts?.mode
                ? {
                    launchPreferences: {
                      ...(launchOpts.model ? { model: launchOpts.model } : {}),
                      ...(launchOpts.effort ? { effort: launchOpts.effort } : {}),
                      ...(launchOpts.mode ? { mode: launchOpts.mode } : {}),
                    },
                  }
                : {}),
              presentation: 'background',
            });
          } else if (tab.agentId) {
            const sessionOptions: Record<string, string> = {};
            if (launchOpts?.model) sessionOptions.model = launchOpts.model;
            if (launchOpts?.effort) sessionOptions.effort = launchOpts.effort;
            if (launchOpts?.mode) sessionOptions.mode = launchOpts.mode;

            let launchedViaUnified = false;
            if (orcaRpc.hasServerCapability('agent.launch.v2')) {
              try {
                const launched = await agentLaunchApi.launch({
                  agent: tab.agentId,
                  worktree: worktreeTarget,
                  surface: 'terminal',
                  operationId: clientOperationIdRef.current,
                  ...(initialPrompt
                    ? {
                        prompt: {
                          text: initialPrompt,
                          delivery:
                            launchOpts?.promptDelivery === 'draft' ? 'draft' : 'submit',
                        },
                      }
                    : {}),
                  ...(Object.keys(sessionOptions).length > 0 ? { sessionOptions } : {}),
                  ...(launchOpts?.extraAgentArgs
                    ? { agentArgs: launchOpts.extraAgentArgs }
                    : launchOpts?.agentArgs !== undefined
                      ? { agentArgs: launchOpts.agentArgs }
                      : {}),
                  ...(tab.cwd ? { cwd: tab.cwd } : {}),
                  presentation: 'background',
                });
                if (launched.outcome?.kind === 'terminal' && launched.outcome.handle) {
                  created = {
                    id: launched.outcome.handle,
                    handle: launched.outcome.handle,
                    terminal: launched.outcome.handle,
                    title: formatTuiAgentLabel(tab.agentId),
                    agentId: tab.agentId,
                    launchAgent: tab.agentId,
                  };
                  launchedViaUnified = true;
                } else if (launched.outcome?.kind === 'structured' && launched.outcome.sessionId) {
                  if (!cancelled) {
                    updateTab(paneId, tab.id, {
                      kind: 'agent-session',
                      sessionId: launched.outcome.sessionId,
                      agentId: tab.agentId,
                      title: `${tab.agentId} · chat`,
                    });
                  }
                  return;
                }
              } catch (launchErr) {
                const msg = launchErr instanceof Error ? launchErr.message : String(launchErr);
                const isUnsupported =
                  msg.includes('agent_launch_unsupported') ||
                  msg.includes('method_not_found') ||
                  msg.includes('not found');
                if (!isUnsupported) {
                  // Try createAgentSession fallback before surfacing error
                }
              }
            }

            if (!launchedViaUnified) {
              try {
                created = await terminalApi.createAgentSession({
                  clientOperationId: clientOperationIdRef.current,
                  worktree: worktreeTarget,
                  agent: tab.agentId,
                  ...(initialPrompt ? { prompt: initialPrompt } : {}),
                  ...(initialPrompt && launchOpts?.promptDelivery
                    ? { promptDelivery: launchOpts.promptDelivery }
                    : {}),
                  ...(launchOpts?.agentArgs !== undefined
                    ? { agentArgs: launchOpts.agentArgs }
                    : {}),
                  ...(launchOpts?.extraAgentArgs
                    ? { extraAgentArgs: launchOpts.extraAgentArgs }
                    : {}),
                  ...(Object.keys(sessionOptions).length > 0
                    ? {
                        launchPreferences: {
                          ...(launchOpts?.model ? { model: launchOpts.model } : {}),
                          ...(launchOpts?.effort ? { effort: launchOpts.effort } : {}),
                          ...(launchOpts?.mode ? { mode: launchOpts.mode } : {}),
                        },
                      }
                    : {}),
                  ...(tab.cwd ? { startupCwd: tab.cwd } : {}),
                  presentation: 'background',
                  viewMode: 'terminal',
                });
              } catch (agentErr) {
                const msg = agentErr instanceof Error ? agentErr.message : String(agentErr);
                const lower = msg.toLowerCase();
                const shouldFallbackToPty =
                  lower.includes('agent_session_legacy_required') ||
                  lower.includes('method_not_found') ||
                  lower.includes('not found') ||
                  lower.includes('unsupported');
                if (shouldFallbackToPty) {
                  // Legacy/fallback daemon: spawn agent command inside standard PTY
                  const cmdParts = [tab.agentId];
                  if (launchOpts?.extraAgentArgs) cmdParts.push(launchOpts.extraAgentArgs);
                  created = await terminalApi.create({
                    worktree: worktreeTarget === '__floating__' ? undefined : worktreeTarget,
                    cwd: tab.cwd,
                    title: tabTitleRef.current || formatTuiAgentLabel(tab.agentId),
                    command: cmdParts.join(' '),
                    cols,
                    rows,
                  });
                } else {
                  throw agentErr;
                }
              }
            }
          } else {
            created = await terminalApi.create({
              worktree: worktreeTarget === '__floating__' ? undefined : worktreeTarget,
              cwd: tab.cwd,
              title: tabTitleRef.current,
              cols,
              rows,
            });
          }

          if (cancelled || !created) return;
          const resolvedHandle =
            (typeof created.handle === 'string' && created.handle) ||
            (typeof created.terminal === 'string' && created.terminal) ||
            (typeof created.id === 'string' && created.id) ||
            '';
          if (!resolvedHandle) {
            throw new Error('Remote host did not return a terminal handle.');
          }
          termId = resolvedHandle;
          terminalIdRef.current = termId;
          updateTab(paneId, tab.id, {
            terminalId: termId,
            title: created.title || tabTitleRef.current,
          });
        }

        const handleBinaryFrame = (frame: TerminalStreamFrame) => {
          const term = xtermRef.current;
          if (!term) return;

          switch (frame.opcode) {
            case TerminalStreamOpcode.Output:
            case TerminalStreamOpcode.OutputSpan: {
              term.write(frame.payload);
              orcaRpc.terminal.sendAck(frame.streamId, frame.seq);
              setTermState('live');
              break;
            }
            case TerminalStreamOpcode.SnapshotStart: {
              snapshotChunksRef.current = [];
              break;
            }
            case TerminalStreamOpcode.SnapshotChunk: {
              snapshotChunksRef.current.push(frame.payload);
              break;
            }
            case TerminalStreamOpcode.SnapshotEnd: {
              const chunks = snapshotChunksRef.current;
              snapshotChunksRef.current = [];
              const total = chunks.reduce((acc, c) => acc + c.length, 0);
              const merged = new Uint8Array(total);
              let offset = 0;
              for (const c of chunks) {
                merged.set(c, offset);
                offset += c.length;
              }
              term.reset();
              if (merged.length > 0) {
                writeSnapshot(term, merged);
              }
              orcaRpc.terminal.sendAck(frame.streamId, frame.seq);
              setTermState('live');
              break;
            }
            case TerminalStreamOpcode.Metadata: {
              const meta = decodeTerminalStreamJson<{ title?: string; cwd?: string }>(
                frame.payload
              );
              if (meta?.title && meta.title !== tabTitleRef.current) {
                updateTab(paneId, tab.id, { title: meta.title });
              }
              break;
            }
            case TerminalStreamOpcode.Resized: {
              break;
            }
            case TerminalStreamOpcode.WriteUnavailable: {
              setErrorMsg('Terminal input is temporarily unavailable on host.');
              break;
            }
            case TerminalStreamOpcode.Error: {
              const msg = decodeTerminalStreamText(frame.payload) || 'Terminal stream error';
              setErrorMsg(msg);
              setTermState('error');
              break;
            }
            default:
              break;
          }
        };

        const bindStreamId = (sid: number) => {
          if (streamIdRef.current === sid) return;
          unbindBinary?.();
          streamIdRef.current = sid;
          unbindBinary = orcaRpc.terminal.onFrame(sid, handleBinaryFrame);
          const curCols = xtermRef.current?.cols || cols;
          const curRows = xtermRef.current?.rows || rows;
          if (termId) {
            void terminalApi
              .updateViewport(termId, curCols, curRows, clientIdRef.current, true)
              .catch(() => {});
          }
          setTermState('live');
        };

        // Intentionally omit `outputAck: 1` so host never pauses output after 512 KiB
        subHandle = terminalApi.subscribe(
          {
            terminal: termId,
            client: { id: clientIdRef.current, type: 'desktop' },
            viewport: { cols, rows },
            capabilities: {
              terminalBinaryStream: 1,
              desktopViewportClaims: 1,
            },
          },
          {
            onData: (evt) => {
              if (cancelled || !evt || typeof evt !== 'object') return;
              const obj = evt as Record<string, unknown>;
              if (typeof obj.streamId === 'number') {
                bindStreamId(obj.streamId);
              }
              if (obj.type === 'subscribed' || obj.subscribed === true) {
                setTermState('live');
              }
              if (typeof obj.snapshot === 'string') {
                const snapTerm = xtermRef.current;
                if (snapTerm) {
                  snapTerm.reset();
                  writeSnapshot(snapTerm, obj.snapshot);
                }
                setTermState('live');
              } else if (Array.isArray(obj.lines) && obj.lines.length > 0) {
                xtermRef.current?.write(
                  obj.lines.map((l) => String(l)).join('\r\n') + '\r\n'
                );
                setTermState('live');
              } else if (typeof obj.data === 'string') {
                xtermRef.current?.write(obj.data);
                setTermState('live');
              } else if (typeof obj.output === 'string') {
                xtermRef.current?.write(obj.output);
                setTermState('live');
              }
              if (obj.type === 'exit' || obj.exited === true) {
                setTermState('exited');
              }
            },
            onError: (err) => {
              if (cancelled) return;
              setErrorMsg(err.message);
              setTermState('error');
            },
            onClose: () => {
              if (!cancelled) {
                setTermState('exited');
              }
            },
          }
        );
      } catch (err) {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : 'Failed to start remote terminal');
        setTermState('error');
      }
    };

    void attach();

    const unsubRecovery = orcaRpc.terminal.onRecovery(() => {
      if (terminalIdRef.current) {
        const curCols = xtermRef.current?.cols || 100;
        const curRows = xtermRef.current?.rows || 32;
        void terminalApi
          .updateViewport(terminalIdRef.current, curCols, curRows, clientIdRef.current, true)
          .catch(() => {});
      } else {
        setAttachSeq((n) => n + 1);
      }
    });

    return () => {
      cancelled = true;
      unsubRecovery();
      unbindBinary?.();
      const requestId = subHandle?.id;
      subHandle?.unsubscribe();
      if (streamIdRef.current !== null) {
        orcaRpc.terminal.sendUnsubscribe(streamIdRef.current);
        streamIdRef.current = null;
      }
      if (requestId) {
        void terminalApi.unsubscribe(requestId).catch(() => {});
      }
    };
  }, [connStatus, paneId, tab.id, tab.cwd, tab.worktreeId, tab.agentId, updateTab, attachSeq, writeSnapshot]);

  const handleLaunchTuiAgent = (
    agentId: string,
    label: string,
    options?: AgentTerminalLaunchOptions,
    split = false
  ) => {
    setAgentMenuOpen(false);
    nativeBridge.haptic('light');
    const nextTab: Omit<PaneTab, 'id'> = {
      kind: 'terminal',
      title: label,
      agentId,
      worktreeId: tab.worktreeId,
      cwd: tab.cwd,
      ...(options ? { metadata: { launchOptions: options } } : {}),
    };
    if (split) {
      splitPane(paneId, 'horizontal', nextTab);
    } else {
      openTab(nextTab, paneId);
    }
  };

  const handleAttachExisting = (term: TerminalSessionInfo) => {
    const handle = term.handle || term.id;
    if (!handle) return;
    openTab(
      {
        kind: 'terminal',
        terminalId: handle,
        title:
          term.paneTitle ||
          term.title ||
          (term.launchAgent ? formatTuiAgentLabel(term.launchAgent) : 'Terminal'),
        agentId: term.launchAgent || term.agentId || undefined,
        worktreeId: term.worktreeId || tab.worktreeId,
        cwd: term.worktreePath || term.cwd || tab.cwd,
      },
      paneId
    );
  };

  const handleResumeVaultInTerminal = (params: {
    agentId: string;
    title: string;
    providerSession: ResumeProviderSession;
  }) => {
    openTab(
      {
        kind: 'terminal',
        title: params.title,
        agentId: params.agentId,
        worktreeId: tab.worktreeId,
        cwd: tab.cwd,
        metadata: {
          resumeProviderSession: params.providerSession,
        },
      },
      paneId
    );
  };

  const handleRestartTerminal = () => {
    setMoreMenuOpen(false);
    nativeBridge.haptic('medium');
    terminalIdRef.current = null;
    clientOperationIdRef.current = generateAgentOperationId();
    updateTab(paneId, tab.id, { terminalId: undefined });
    setAttachSeq((n) => n + 1);
  };

  const handleContinueInChat = () => {
    setMoreMenuOpen(false);
    nativeBridge.haptic('light');
    const agent = tab.agentId || useUiStore.getState().defaultAgent || 'claude';
    openTab(
      {
        kind: 'agent-session',
        title: `${agent} · chat`,
        agentId: agent,
        worktreeId: tab.worktreeId,
        cwd: tab.cwd,
      },
      paneId
    );
  };

  const handleConfirmRename = async () => {
    const next = renameDraft.trim();
    const handle = terminalIdRef.current;
    setRenameModalOpen(false);
    if (!next) return;
    updateTab(paneId, tab.id, { title: next });
    if (handle) {
      await terminalApi.rename(handle, next).catch(() => {});
    }
  };

  const handleKillRemotePty = async () => {
    const handle = terminalIdRef.current;
    setKillConfirmOpen(false);
    nativeBridge.haptic('warning');
    if (handle) {
      await terminalApi.close(handle).catch(() => {});
    }
    closeTab(paneId, tab.id);
  };

  // Mouse/trackpad on terminal: prevent blurring focused textarea (zero keyboard flash), allow native xterm drag selection
  const handleTerminalMouseDown = (e: React.MouseEvent) => {
    const ta = xtermRef.current?.textarea;
    if (ta && document.activeElement === ta) {
      e.preventDefault();
    }
    // Clear touch handles if starting a fresh trackpad/mouse selection
    if (selEndpointsRef.current) {
      selEndpointsRef.current = null;
      setShowHandles(false);
      setOverlayLayout(null);
    }
  };

  const handleTerminalMouseUp = () => {
    const term = xtermRef.current;
    if (!term) return;
    if (!term.hasSelection() && document.activeElement !== term.textarea) {
      term.focus();
    }
  };

  // Pointer/mouse dragging for the custom handles (lets iPad trackpad/Apple Pencil adjust handles too)
  const startPointerHandleDrag = (
    handle: 'start' | 'end',
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (e.pointerType === 'touch') return; // Touch handled by non-passive native listeners
    e.preventDefault();
    e.stopPropagation();
    activeHandleRef.current = handle;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const movePointerHandleDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' || !activeHandleRef.current) return;
    e.preventDefault();
    driveHandleDrag(activeHandleRef.current, e.clientX, e.clientY);
  };

  const endPointerHandleDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    activeHandleRef.current = null;
    stopEdgeScroll();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  };

  const keepFocus = (e: React.SyntheticEvent) => e.preventDefault();
  const hasSelection = selectedText.length > 0;
  const stemH = overlayLayout ? Math.max(12, Math.round(overlayLayout.cellH)) : 16;
  const isAgentTui = Boolean(tab.agentId || liveAgentStatus?.isRunningAgent);
  const activeTuiAgentId = tab.agentId || '';
  const tuiProviderMeta = activeTuiAgentId ? getProviderMeta(activeTuiAgentId) : null;
  const aiCatalog = useAiCatalog({
    worktreeId: tab.worktreeId,
    enabled: connStatus === 'connected',
  });

  return (
    <div className="flex flex-col h-full w-full min-h-0 bg-editor-surface overflow-hidden relative">
      {/* Unified Shell / Agent TUI Header Bar */}
      <div
        onPointerDown={keepFocus}
        onMouseDown={keepFocus}
        className="flex items-center justify-between gap-2 px-3 h-9 border-b border-border/80 bg-sidebar/90 shrink-0 select-none"
      >
        {/* Left: Live Status + Identity Badge + Working Directory */}
        <div className="flex items-center gap-2 min-w-0">
          <StatusDot
            kind={
              liveAgentStatus?.status === 'working'
                ? 'working'
                : liveAgentStatus?.status === 'permission'
                  ? 'question'
                  : termState === 'live'
                    ? 'connected'
                    : termState === 'connecting'
                      ? 'working'
                      : termState === 'error'
                        ? 'error'
                        : 'idle'
            }
            pulse={termState === 'connecting' || liveAgentStatus?.status === 'working'}
            size="xs"
          />
          {isAgentTui && tuiProviderMeta ? (
            <span
              className="inline-flex items-center gap-1.5 h-6 px-2 rounded-[7px] border border-border bg-card text-[11px] font-semibold text-foreground shrink-0"
              title={`Agent TUI: ${tuiProviderMeta.label}`}
            >
              <Bot className="w-3.5 h-3.5 shrink-0" style={{ color: tuiProviderMeta.color }} />
              <span>{formatTuiAgentLabel(activeTuiAgentId)}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 h-6 px-2 rounded-[7px] border border-border/80 bg-card/80 text-[11px] font-medium text-foreground/90 shrink-0">
              <TerminalIcon className="w-3 h-3 text-muted-foreground shrink-0" />
              <span>Shell</span>
            </span>
          )}
          <span
            className="font-mono text-[11px] text-muted-foreground truncate px-1.5 py-0.5 rounded-md bg-surface/60 border border-border/50 max-w-[200px]"
            title={tab.cwd || 'remote-pty'}
          >
            {tab.cwd ? tab.cwd.split('/').slice(-2).join('/') : 'remote-pty'}
          </span>
          {liveAgentStatus?.isRunningAgent && liveAgentStatus.status && (
            <Badge
              variant={
                liveAgentStatus.status === 'working'
                  ? 'warning'
                  : liveAgentStatus.status === 'permission'
                    ? 'danger'
                    : 'success'
              }
            >
              {liveAgentStatus.status === 'permission'
                ? 'Needs Input'
                : liveAgentStatus.status === 'working'
                  ? 'Working'
                  : 'Idle'}
            </Badge>
          )}
          {termState === 'exited' && <Badge variant="neutral">Exited</Badge>}
        </div>

        {/* Right: Context-Aware Controls */}
        <div className="flex items-center gap-1 shrink-0 relative">
          {/* Prompt Refiner Popover (Refine & Auto-Copy / Bracketed Paste to CLI) */}
          <div className="relative">
            <button
              type="button"
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={() => {
                nativeBridge.haptic('light');
                setAgentMenuOpen(false);
                setMoreMenuOpen(false);
                setRefinerOpen((o) => !o);
              }}
              className={cn(
                'h-6 px-2 rounded-[7px] border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors',
                refinerOpen
                  ? 'bg-ai-action/18 text-ai-action border-ai-action/45'
                  : 'border-border bg-card text-foreground hover:bg-surface'
              )}
              title="Refine prompt & copy to clipboard"
            >
              <Wand2 className="w-3 h-3 text-ai-action" />
              {isAgentTui && <span className="hidden sm:inline">Refine</span>}
            </button>
            <PromptRefinerPopover
              open={refinerOpen}
              onClose={() => setRefinerOpen(false)}
              cwd={tab.cwd}
              defaultTargetAgent={tab.agentId}
              placement="below"
              insertLabel="Paste to CLI"
              onInsert={(refined) => {
                // Bracketed paste so multiline refined prompts land cleanly in CLI input without auto-submitting
                sendInput(`\x1b[200~${refined}\x1b[201~`);
                xtermRef.current?.focus();
              }}
            />
          </div>

          {/* 1-click Switch to Structured Chat when running an Agent TUI */}
          {isAgentTui && (
            <button
              type="button"
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={handleContinueInChat}
              className="h-6 px-2 rounded-[7px] border border-border bg-card text-[11px] font-medium text-foreground hover:bg-surface inline-flex items-center gap-1 cursor-pointer transition-colors"
              title="Open or continue in structured Agent Chat"
            >
              <MessageSquare className="w-3 h-3 text-ai-action" />
              <span className="hidden sm:inline">Chat</span>
            </button>
          )}

          {/* Touch-friendly In-Place Selection Toggle (prominent on iPad / when active) */}
          {(!nativeBridge.isNativeMac || showHandles || hasSelection) && (
            <button
              type="button"
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={handleToggleSelectMode}
              className={cn(
                'h-6 px-2 rounded-[7px] border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors',
                showHandles || hasSelection
                  ? 'bg-ai-action/18 text-ai-action border-ai-action/45'
                  : 'border-border bg-card [box-shadow:var(--shadow-button),var(--highlight-rim)] text-foreground hover:bg-surface'
              )}
            >
              <TextSelect className="w-3 h-3" />
              <span>{showHandles || hasSelection ? 'Done' : 'Select'}</span>
            </button>
          )}

          {/* Attach Running Host Terminals */}
          <IconButton
            label="Running host terminals"
            size="xs"
            onClick={() => {
              nativeBridge.haptic('light');
              setRunningModalOpen(true);
            }}
          >
            <ListVideo className="w-3.5 h-3.5" />
          </IconButton>

          {/* Quick-launch TUI AI Agent dropdown (shows live connected providers!) */}
          <div className="relative" ref={agentMenuRef}>
            <button
              type="button"
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={() => {
                nativeBridge.haptic('light');
                setMoreMenuOpen(false);
                setAgentMenuOpen((o) => !o);
              }}
              className="h-6 px-2 rounded-[7px] border border-border bg-card [box-shadow:var(--shadow-button),var(--highlight-rim)] text-[11px] font-medium text-foreground inline-flex items-center gap-1 hover:bg-surface cursor-pointer transition-colors"
            >
              <Bot className="w-3 h-3 text-ai-action" />
              <span>{isAgentTui ? 'Switch' : 'Agent TUI'}</span>
              <ChevronDown className="w-3 h-3 text-muted-foreground" />
            </button>

            {agentMenuOpen && (
              <div className="absolute right-0 top-7 w-60 rounded-[12px] orca-popover p-1.5 z-40 animate-orca-in space-y-0.5">
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Connected Providers
                </div>
                {(aiCatalog.providers.length > 0
                  ? aiCatalog.providers.filter((p) => !p.disabled).slice(0, 8)
                  : installedAgents.slice(0, 8).map((id) => ({
                      id,
                      label: formatTuiAgentLabel(id),
                      color: getProviderMeta(id).color,
                      connected: false,
                      installed: true,
                      plan: undefined as string | undefined,
                      accountLabel: undefined as string | undefined,
                    }))
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleLaunchTuiAgent(p.id, formatTuiAgentLabel(p.id))}
                    className="w-full text-left px-2.5 py-1.5 rounded-[8px] text-xs text-foreground hover-surface cursor-pointer flex items-center gap-2 transition-colors"
                  >
                    <span
                      className="w-5 h-5 rounded-[6px] border border-border/70 bg-card flex items-center justify-center shrink-0 relative"
                      style={{ color: p.color }}
                    >
                      <Bot className="w-3 h-3" />
                      {(p.connected || p.installed) && (
                        <span
                          className={cn(
                            'absolute -right-0.5 -bottom-0.5 w-1.5 h-1.5 rounded-full',
                            p.connected ? 'bg-success' : 'bg-sky-500'
                          )}
                        />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <span className="font-medium truncate">{p.label}</span>
                        {p.plan && (
                          <span className="text-[9px] font-semibold uppercase px-1 rounded bg-surface border border-border text-muted-foreground shrink-0">
                            {p.plan}
                          </span>
                        )}
                      </div>
                      {p.accountLabel && (
                        <div className="text-[10px] text-muted-foreground truncate">
                          {p.accountLabel}
                        </div>
                      )}
                    </div>
                  </button>
                ))}
                <div className="border-t border-border my-1" />
                <button
                  type="button"
                  onClick={() => {
                    setAgentMenuOpen(false);
                    setLauncherOpen(true);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[8px] text-xs text-ai-action hover-surface cursor-pointer flex items-center gap-2 font-medium"
                >
                  <Sliders className="w-3.5 h-3.5 shrink-0" />
                  <span>Configure Launch Options…</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAgentMenuOpen(false);
                    setVaultModalOpen(true);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[8px] text-xs text-foreground hover-surface cursor-pointer flex items-center gap-2"
                >
                  <History className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <span>Resume from AI Vault…</span>
                </button>
              </div>
            )}
          </div>

          {/* Terminal Lifecycle & Actions Menu */}
          <div className="relative" ref={moreMenuRef}>
            <IconButton
              label="Terminal actions"
              size="xs"
              onClick={() => {
                nativeBridge.haptic('light');
                setAgentMenuOpen(false);
                setMoreMenuOpen((o) => !o);
              }}
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </IconButton>

            {moreMenuOpen && (
              <div className="absolute right-0 top-7 w-56 rounded-[12px] orca-popover p-1.5 z-40 animate-orca-in space-y-0.5">
                <button
                  type="button"
                  onClick={handleContinueInChat}
                  className="w-full text-left px-2.5 py-2 rounded-[8px] text-xs text-foreground hover-surface cursor-pointer flex items-center gap-2"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-ai-action shrink-0" />
                  <span>Open Agent Chat</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setRenameDraft(tab.title);
                    setRenameModalOpen(true);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[8px] text-xs text-foreground hover-surface cursor-pointer flex items-center gap-2"
                >
                  <Pencil className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <span>Rename Terminal</span>
                </button>
                <button
                  type="button"
                  onClick={handleRestartTerminal}
                  className="w-full text-left px-2.5 py-2 rounded-[8px] text-xs text-foreground hover-surface cursor-pointer flex items-center gap-2"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <span>Restart Session</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    if (terminalIdRef.current) {
                      void terminalApi.resetInputModes(terminalIdRef.current).catch(() => {});
                    }
                    setAttachSeq((n) => n + 1);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[8px] text-xs text-foreground hover-surface cursor-pointer flex items-center gap-2"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <span>Reconnect & Reset Modes</span>
                </button>
                {quickCommands.length > 0 && (
                  <>
                    <div className="border-t border-border my-1" />
                    <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Quick Commands
                    </div>
                    {quickCommands.slice(0, 5).map((qc, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          if (terminalIdRef.current) {
                            void terminalApi
                              .send(terminalIdRef.current, qc.command, { enter: true })
                              .catch(() => {});
                          } else {
                            sendInput(`${qc.command}\r`);
                          }
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-[8px] text-xs text-foreground hover-surface cursor-pointer flex items-center gap-2"
                      >
                        <Zap className="w-3 h-3 text-warning shrink-0" />
                        <span className="truncate font-mono text-[11px]">{qc.label}</span>
                      </button>
                    ))}
                  </>
                )}
                <div className="border-t border-border my-1" />
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setKillConfirmOpen(true);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[8px] text-xs text-destructive hover:bg-destructive/10 cursor-pointer flex items-center gap-2"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Kill Remote PTY</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-2 shrink-0">
          <ErrorBanner
            message={errorMsg}
            onRetry={() => setAttachSeq((n) => n + 1)}
            onDismiss={() => setErrorMsg(null)}
          />
        </div>
      )}

      {/* Live XTerm + In-Place Touch Selection Handles + Floating Selection Action Pill */}
      <div
        ref={viewportWrapRef}
        className="relative flex-1 min-h-0 overflow-hidden"
      >
        <div
          ref={containerRef}
          onMouseDown={handleTerminalMouseDown}
          onMouseUp={handleTerminalMouseUp}
          style={{ backgroundColor: resolvedTheme.background }}
          className="h-full w-full orca-xterm-container"
        />

        {/* In-Place Selection Drag Handles (anchored directly on live colored terminal cells) */}
        {showHandles && overlayLayout && (
          <>
            {overlayLayout.startVisible && (
              <div
                data-sel-handle="start"
                role="slider"
                aria-label="Selection start handle"
                onPointerDown={(e) => startPointerHandleDrag('start', e)}
                onPointerMove={movePointerHandleDrag}
                onPointerUp={endPointerHandleDrag}
                onPointerCancel={endPointerHandleDrag}
                style={{
                  left: `${overlayLayout.startX}px`,
                  top: `${overlayLayout.startY}px`,
                }}
                className="orca-term-handle orca-term-handle-start"
              >
                <span className="orca-term-handle-dot" />
                <span
                  className="orca-term-handle-stem"
                  style={{ height: `${stemH}px` }}
                />
              </div>
            )}

            {overlayLayout.endVisible && (
              <div
                data-sel-handle="end"
                role="slider"
                aria-label="Selection end handle"
                onPointerDown={(e) => startPointerHandleDrag('end', e)}
                onPointerMove={movePointerHandleDrag}
                onPointerUp={endPointerHandleDrag}
                onPointerCancel={endPointerHandleDrag}
                style={{
                  left: `${overlayLayout.endX}px`,
                  top: `${overlayLayout.endY}px`,
                }}
                className="orca-term-handle orca-term-handle-end"
              >
                <span
                  className="orca-term-handle-stem"
                  style={{ height: `${stemH}px` }}
                />
                <span className="orca-term-handle-dot" />
              </div>
            )}
          </>
        )}

        {scrolledUp && (
          <button
            type="button"
            aria-label="Scroll to bottom"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              xtermRef.current?.scrollToBottom();
              setScrolledUp(false);
              nativeBridge.haptic('selection');
            }}
            className="absolute right-3 bottom-3 z-20 w-9 h-9 rounded-full bg-card/90 border border-border shadow-lg flex items-center justify-center text-foreground active:scale-95"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
        )}

        {/* Floating Selection Action Pill (works for BOTH touch handles and trackpad/mouse selection) */}
        {hasSelection && (
          <div
            ref={menuRef}
            role="toolbar"
            aria-label="Selection actions"
            onPointerDown={keepFocus}
            onMouseDown={keepFocus}
            style={
              overlayLayout
                ? {
                    left: `${overlayLayout.menuLeft}px`,
                    top: `${overlayLayout.menuTop}px`,
                    transform: overlayLayout.menuAbove ? 'translateY(-100%)' : 'none',
                  }
                : { right: '12px', top: '10px' }
            }
            className="absolute z-30 orca-popover rounded-[12px] px-1.5 py-1 flex items-center gap-1 animate-orca-in select-none"
          >
            <button
              type="button"
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={() => void copyString(selectedText)}
              className="h-7 px-2.5 rounded-[8px] bg-primary text-primary-foreground text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer active:scale-[0.96] transition-transform"
            >
              {copiedFlash ? (
                <Check className="w-3 h-3" />
              ) : (
                <ClipboardCopy className="w-3 h-3" />
              )}
              <span>{copiedFlash ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={handleSelectAll}
              className="h-7 px-2 rounded-[8px] bg-surface border border-border text-[11px] font-medium text-foreground inline-flex items-center gap-1 hover-surface cursor-pointer"
            >
              <span>All</span>
            </button>
            <button
              type="button"
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={() => {
                sendInput(selectedText);
                clearSelection();
                nativeBridge.haptic('light');
              }}
              className="h-7 px-2 rounded-[8px] bg-surface border border-border text-[11px] font-medium text-foreground inline-flex items-center gap-1 hover-surface cursor-pointer"
              title="Paste selection into terminal"
            >
              <CornerDownLeft className="w-3 h-3" />
              <span>Send</span>
            </button>
            <button
              type="button"
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={() => handleAskAgentWithText(selectedText)}
              className="h-7 px-2 rounded-[8px] bg-ai-action/15 border border-ai-action/35 text-[11px] font-medium text-ai-action inline-flex items-center gap-1 hover:bg-ai-action/25 cursor-pointer"
            >
              <Bot className="w-3 h-3" />
              <span>Agent</span>
            </button>
            <button
              type="button"
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={() => void nativeBridge.shareText(selectedText, 'Terminal Output')}
              aria-label="Share selection"
              className="h-7 w-7 rounded-[8px] bg-surface border border-border text-muted-foreground hover:text-foreground inline-flex items-center justify-center cursor-pointer"
            >
              <Share2 className="w-3 h-3" />
            </button>
            <button
              type="button"
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={clearSelection}
              aria-label="Clear selection"
              className="h-7 w-7 rounded-[8px] text-muted-foreground hover:text-foreground hover-surface inline-flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* iPad-First Terminal Touch Accessory Bar (hidden on native macOS with physical keyboard) */}
      {!nativeBridge.isNativeMac && (
        <TerminalAccessoryBar
          ctrlArmed={ctrlArmed}
          altArmed={altArmed}
          hasSelection={hasSelection}
          selectMode={showHandles || hasSelection}
          keyboardOpen={keyboardOpen}
          copiedFlash={copiedFlash}
          onToggleCtrl={() => {
            const next = !ctrlArmedRef.current;
            ctrlArmedRef.current = next;
            setCtrlArmed(next);
          }}
          onToggleAlt={() => {
            const next = !altArmedRef.current;
            altArmedRef.current = next;
            setAltArmed(next);
          }}
          onSendRaw={sendInput}
          onCopy={handleCopyAction}
          onPaste={() => void handlePaste()}
          onToggleSelectMode={handleToggleSelectMode}
          onClear={() => {
            clearSelection();
            xtermRef.current?.clear();
            if (terminalIdRef.current) {
              void terminalApi.clearBuffer(terminalIdRef.current).catch(() => {});
            }
          }}
          onFontDelta={(delta) => setFontSize((s) => Math.min(22, Math.max(10, s + delta)))}
          onToggleKeyboard={() => {
            if (keyboardOpen) {
              xtermRef.current?.blur();
              if (document.activeElement instanceof HTMLElement) {
                document.activeElement.blur();
              }
            } else {
              xtermRef.current?.focus();
            }
          }}
          fontSize={fontSize}
        />
      )}

      {/* Agent Terminal Launcher Modal */}
      <AgentTerminalLauncher
        open={launcherOpen}
        onClose={() => setLauncherOpen(false)}
        worktreeId={tab.worktreeId}
        worktreeSelector={resolveWorktreeSelector({
          worktreeId: tab.worktreeId,
          cwd: tab.cwd,
          fallbackToFloating: true,
        })}
        cwd={tab.cwd}
        onLaunch={({ agentId, label, options, split }) =>
          handleLaunchTuiAgent(agentId, label, options, split)
        }
      />

      {/* Attach to Running Host Terminals Modal */}
      <RunningTerminalsModal
        open={runningModalOpen}
        onClose={() => setRunningModalOpen(false)}
        worktreeSelector={resolveWorktreeSelector({
          worktreeId: tab.worktreeId,
          cwd: tab.cwd,
        })}
        currentHandle={terminalIdRef.current}
        onAttach={handleAttachExisting}
      />

      {/* Resume AI Vault Session in Terminal Modal */}
      <TerminalVaultModal
        open={vaultModalOpen}
        onClose={() => setVaultModalOpen(false)}
        cwd={tab.cwd}
        onResume={handleResumeVaultInTerminal}
      />

      {/* Rename Terminal Modal */}
      <Modal
        open={renameModalOpen}
        onClose={() => setRenameModalOpen(false)}
        title="Rename Terminal"
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setRenameModalOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" onClick={() => void handleConfirmRename()}>
              Save
            </Button>
          </>
        }
      >
        <input
          type="text"
          value={renameDraft}
          onChange={(e) => setRenameDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleConfirmRename();
          }}
          placeholder="Terminal title"
          className="w-full h-10 px-3 rounded-[9px] bg-card border border-border text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
          autoFocus
        />
      </Modal>

      {/* Kill Remote PTY Confirm Modal */}
      <Modal
        open={killConfirmOpen}
        onClose={() => setKillConfirmOpen(false)}
        title="Kill Remote PTY?"
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setKillConfirmOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="danger" onClick={() => void handleKillRemotePty()}>
              Kill PTY
            </Button>
          </>
        }
      >
        <p className="text-xs text-muted-foreground leading-relaxed">
          This terminates the process running on your remote Nexora host and closes this tab. To
          disconnect while keeping the remote process alive, just close the tab instead.
        </p>
      </Modal>
    </div>
  );
}
