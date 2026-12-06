import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal as XTerm, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import {
  Bot,
  Check,
  ChevronDown,
  ClipboardCopy,
  CornerDownLeft,
  RefreshCw,
  Share2,
  Terminal as TerminalIcon,
  TextSelect,
  X,
} from 'lucide-react';
import {
  useConnectionStore,
  useUiStore,
  useWorkbenchStore,
  type PaneTab,
} from '@/state';
import { orcaRpc, terminalApi } from '@/rpc';
import {
  TerminalStreamOpcode,
  decodeTerminalStreamJson,
  decodeTerminalStreamText,
  type TerminalStreamFrame,
} from '@/protocol/terminal-stream';
import { nativeBridge } from '@/native/bridge';
import { Badge, ErrorBanner, IconButton, StatusDot, cn } from '@/components/ui';
import { TerminalAccessoryBar } from './TerminalAccessoryBar';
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

const DARK_XTERM_THEME: ITheme = {
  background: '#07080a',
  foreground: '#f4f5f8',
  cursor: '#f4f5f8',
  cursorAccent: '#07080a',
  selectionBackground: 'rgba(124, 58, 237, 0.38)',
  black: '#181a20',
  red: '#ef4444',
  green: '#22c55e',
  yellow: '#f59e0b',
  blue: '#3b82f6',
  magenta: '#a78bfa',
  cyan: '#06b6d4',
  white: '#e4e6ed',
  brightBlack: '#5c6370',
  brightRed: '#f87171',
  brightGreen: '#4ade80',
  brightYellow: '#fbbf24',
  brightBlue: '#60a5fa',
  brightMagenta: '#c4b5fd',
  brightCyan: '#22d3ee',
  brightWhite: '#ffffff',
};

const LIGHT_XTERM_THEME: ITheme = {
  background: '#ffffff',
  foreground: '#0c0e14',
  cursor: '#111318',
  cursorAccent: '#ffffff',
  selectionBackground: 'rgba(124, 58, 237, 0.24)',
  black: '#18181b',
  red: '#dc2626',
  green: '#16a34a',
  yellow: '#d97706',
  blue: '#2563eb',
  magenta: '#7c3aed',
  cyan: '#0891b2',
  white: '#e4e4e7',
  brightBlack: '#71717a',
  brightRed: '#ef4444',
  brightGreen: '#22c55e',
  brightYellow: '#f59e0b',
  brightBlue: '#3b82f6',
  brightMagenta: '#8b5cf6',
  brightCyan: '#06b6d4',
  brightWhite: '#fafafa',
};

const TUI_AGENTS = [
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex CLI' },
  { id: 'gemini', label: 'Gemini CLI' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'aider', label: 'Aider' },
  { id: 'cursor', label: 'Cursor Agent' },
];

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
  const connStatus = useConnectionStore((s) => s.status);
  const updateTab = useWorkbenchStore((s) => s.updateTab);
  const openTab = useWorkbenchStore((s) => s.openTab);

  const viewportWrapRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const agentMenuRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const streamIdRef = useRef<number | null>(null);
  const terminalIdRef = useRef<string | null>(tab.terminalId ?? null);
  const tabTitleRef = useRef<string>(tab.title);
  tabTitleRef.current = tab.title;

  const clientIdRef = useRef<string>(`ipad-${tab.id}-${Math.random().toString(36).slice(2, 7)}`);
  const snapshotChunksRef = useRef<Uint8Array[]>([]);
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
  const [fontSize, setFontSize] = useState(13);
  const [termState, setTermState] = useState<'connecting' | 'live' | 'exited' | 'error'>('connecting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [agentMenuOpen, setAgentMenuOpen] = useState(false);
  const [attachSeq, setAttachSeq] = useState(0);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [selectedText, setSelectedText] = useState('');
  const [showHandles, setShowHandles] = useState(false);
  const [overlayLayout, setOverlayLayout] = useState<OverlayLayout | null>(null);
  const [copiedFlash, setCopiedFlash] = useState(false);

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

  const handlePaste = useCallback(async () => {
    const text = await nativeBridge.readText();
    if (text) {
      sendInput(text);
      nativeBridge.haptic('light');
    }
  }, [sendInput]);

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

    const term = new XTerm({
      allowProposedApi: true,
      cursorBlink: true,
      fontSize,
      fontFamily: '"SF Mono", ui-monospace, "OrcaNerdSymbols", Menlo, Monaco, Consolas, monospace',
      lineHeight: 1.25,
      scrollback: 5000,
      theme: resolveDarkMode(themePref) ? DARK_XTERM_THEME : LIGHT_XTERM_THEME,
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

    // Hardware keyboard shortcuts: ⌘C copies selection, ⌘V pastes via native clipboard, ⌘A selects all
    term.attachCustomKeyEventHandler((ev: KeyboardEvent) => {
      if (ev.type !== 'keydown') return true;
      if (ev.metaKey && !ev.ctrlKey && !ev.altKey) {
        const k = ev.key.toLowerCase();
        if (k === 'c' && term.hasSelection()) {
          const sel = term.getSelection();
          if (sel) void copyString(sel);
          return false;
        }
        if (k === 'v') {
          void handlePaste();
          return false;
        }
        if (k === 'a') {
          handleSelectAll();
          return false;
        }
      }
      return true;
    });

    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => {
        webgl.dispose();
      });
      term.loadAddon(webgl);
    } catch {
      // Graceful fallback to default canvas/DOM renderer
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

    const scrollDisp = term.onScroll(() => {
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
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (ta) {
        ta.removeEventListener('focus', onTaFocus);
        ta.removeEventListener('blur', onTaBlur);
      }
      selDisp.dispose();
      scrollDisp.dispose();
      dataDisp.dispose();
      resizeObserver.disconnect();
      window.removeEventListener('blur', onBlur);
      unsubLifecycle();
      term.dispose();
      xtermRef.current = null;
      fitRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id]);

  // Update xterm theme dynamically when theme changes
  useEffect(() => {
    if (!xtermRef.current) return;
    xtermRef.current.options.theme = resolveDarkMode(themePref)
      ? DARK_XTERM_THEME
      : LIGHT_XTERM_THEME;
  }, [themePref]);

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

  // Create/attach remote PTY and subscribe to binary TerminalStreamFrame v1 + JSON events
  useEffect(() => {
    if (connStatus !== 'connected') {
      setTermState('connecting');
      return;
    }

    let cancelled = false;
    let subHandle: { unsubscribe: () => void } | null = null;
    let unbindBinary: (() => void) | null = null;
    let attachedTermId: string | null = null;

    const attach = async () => {
      setTermState('connecting');
      setErrorMsg(null);

      try {
        const cols = xtermRef.current?.cols || 100;
        const rows = xtermRef.current?.rows || 32;
        const worktreeTarget =
          tab.worktreeId ? `id:${tab.worktreeId}` : tab.cwd || undefined;

        let termId =
          typeof terminalIdRef.current === 'string' && terminalIdRef.current.length > 0
            ? terminalIdRef.current
            : null;
        if (!termId) {
          const created = tab.agentId
            ? await terminalApi.createAgentSession({
                worktree: worktreeTarget,
                agent: tab.agentId,
              })
            : await terminalApi.create({
                worktree: worktreeTarget,
                cwd: tab.cwd,
                worktreeId: tab.worktreeId,
                title: tabTitleRef.current,
                cols,
                rows,
              });
          if (cancelled) return;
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
        attachedTermId = termId;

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
                term.write(merged);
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
          orcaRpc.terminal.sendClaimViewport(sid, curCols, curRows);
          orcaRpc.terminal.sendSnapshotRequest(sid);
        };

        // Intentionally omit `outputAck: 1` so host never pauses output after 512 KiB
        subHandle = terminalApi.subscribe(
          {
            terminal: termId,
            client: { id: clientIdRef.current, type: 'mobile' },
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
              if (typeof obj.snapshot === 'string') {
                xtermRef.current?.reset();
                xtermRef.current?.write(obj.snapshot);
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

        setTermState('live');
      } catch (err) {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : 'Failed to start remote terminal');
        setTermState('error');
      }
    };

    void attach();

    const unsubRecovery = orcaRpc.terminal.onRecovery(() => {
      if (streamIdRef.current !== null) {
        const curCols = xtermRef.current?.cols || 100;
        const curRows = xtermRef.current?.rows || 32;
        orcaRpc.terminal.sendClaimViewport(streamIdRef.current, curCols, curRows);
        orcaRpc.terminal.sendSnapshotRequest(streamIdRef.current);
      } else {
        setAttachSeq((n) => n + 1);
      }
    });

    return () => {
      cancelled = true;
      unsubRecovery();
      unbindBinary?.();
      subHandle?.unsubscribe();
      if (streamIdRef.current !== null) {
        orcaRpc.terminal.sendUnsubscribe(streamIdRef.current);
        streamIdRef.current = null;
      }
      if (attachedTermId) {
        void terminalApi.unsubscribe(attachedTermId).catch(() => {});
      }
    };
  }, [connStatus, paneId, tab.id, tab.cwd, tab.worktreeId, tab.agentId, updateTab, attachSeq]);

  const handleLaunchTuiAgent = (agentId: string, label: string) => {
    setAgentMenuOpen(false);
    nativeBridge.haptic('light');
    openTab(
      {
        kind: 'terminal',
        title: label,
        agentId,
        worktreeId: tab.worktreeId,
        cwd: tab.cwd,
      },
      paneId
    );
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

  return (
    <div className="flex flex-col h-full w-full min-h-0 bg-editor-surface overflow-hidden relative">
      {/* Compact Terminal Sub-bar */}
      <div
        onPointerDown={keepFocus}
        onMouseDown={keepFocus}
        className="flex items-center justify-between gap-2 px-3 h-8 border-b border-border/80 bg-sidebar/80 shrink-0 select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <StatusDot
            kind={
              termState === 'live'
                ? 'connected'
                : termState === 'connecting'
                  ? 'working'
                  : termState === 'error'
                    ? 'error'
                    : 'idle'
            }
            pulse={termState === 'connecting'}
            size="xs"
          />
          <TerminalIcon className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          <span className="font-mono text-[11px] text-muted-foreground truncate">
            {tab.cwd ? tab.cwd.split('/').slice(-2).join('/') : 'remote-pty'}
          </span>
          {tab.agentId && <Badge variant="ai">{tab.agentId}</Badge>}
        </div>

        <div className="flex items-center gap-1 shrink-0 relative" ref={agentMenuRef}>
          {/* One-tap In-Place Selection Toggle */}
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

          {/* Quick-launch TUI AI Agent dropdown */}
          <button
            type="button"
            onPointerDown={keepFocus}
            onMouseDown={keepFocus}
            onClick={() => {
              nativeBridge.haptic('light');
              setAgentMenuOpen((o) => !o);
            }}
            className="h-6 px-2 rounded-[7px] border border-border bg-card [box-shadow:var(--shadow-button),var(--highlight-rim)] text-[11px] font-medium text-foreground inline-flex items-center gap-1 hover:bg-surface cursor-pointer transition-colors"
          >
            <Bot className="w-3 h-3 text-ai-action" />
            <span>TUI Agent</span>
            <ChevronDown className="w-3 h-3 text-muted-foreground" />
          </button>

          {agentMenuOpen && (
            <div className="absolute right-7 top-7 w-48 rounded-[12px] orca-popover p-1.5 z-30 animate-orca-in">
              {TUI_AGENTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => handleLaunchTuiAgent(a.id, a.label)}
                  className="w-full text-left px-2.5 py-2 rounded-[8px] text-xs text-foreground hover-surface cursor-pointer flex items-center gap-2 transition-colors"
                >
                  <Bot className="w-3.5 h-3.5 text-ai-action shrink-0" />
                  <span className="font-medium">{a.label}</span>
                </button>
              ))}
            </div>
          )}

          <IconButton
            label="Reconnect terminal stream"
            size="xs"
            onClick={() => setAttachSeq((n) => n + 1)}
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </IconButton>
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

      {/* iPad-First Terminal Touch Accessory Bar */}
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
    </div>
  );
}
