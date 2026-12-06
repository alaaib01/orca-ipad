import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal as XTerm, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Bot, ChevronDown, RefreshCw, Terminal as TerminalIcon } from 'lucide-react';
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
import { Badge, ErrorBanner, IconButton, StatusDot } from '@/components/ui';
import { TerminalAccessoryBar } from './TerminalAccessoryBar';

const DARK_XTERM_THEME: ITheme = {
  background: '#0b0b0d',
  foreground: '#f4f4f5',
  cursor: '#f4f4f5',
  cursorAccent: '#0b0b0d',
  selectionBackground: 'rgba(244, 244, 245, 0.22)',
  black: '#18181b',
  red: '#ef4444',
  green: '#22c55e',
  yellow: '#f59e0b',
  blue: '#3b82f6',
  magenta: '#a78bfa',
  cyan: '#06b6d4',
  white: '#e4e4e7',
  brightBlack: '#52525b',
  brightRed: '#f87171',
  brightGreen: '#4ade80',
  brightYellow: '#fbbf24',
  brightBlue: '#60a5fa',
  brightMagenta: '#c4b5fd',
  brightCyan: '#22d3ee',
  brightWhite: '#fafafa',
};

const LIGHT_XTERM_THEME: ITheme = {
  background: '#ffffff',
  foreground: '#09090b',
  cursor: '#18181b',
  cursorAccent: '#ffffff',
  selectionBackground: 'rgba(24, 24, 27, 0.16)',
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

  const containerRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const streamIdRef = useRef<number | null>(null);
  const terminalIdRef = useRef<string | null>(tab.terminalId ?? null);
  const clientIdRef = useRef<string>(`ipad-${tab.id}-${Math.random().toString(36).slice(2, 7)}`);
  const snapshotChunksRef = useRef<Uint8Array[]>([]);
  const ctrlArmedRef = useRef(false);
  const altArmedRef = useRef(false);

  const [ctrlArmed, setCtrlArmed] = useState(false);
  const [altArmed, setAltArmed] = useState(false);
  const [fontSize, setFontSize] = useState(13);
  const [termState, setTermState] = useState<'connecting' | 'live' | 'exited' | 'error'>('connecting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [agentMenuOpen, setAgentMenuOpen] = useState(false);
  const [attachSeq, setAttachSeq] = useState(0);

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

    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => {
        webgl.dispose();
      });
      term.loadAddon(webgl);
    } catch {
      // Graceful fallback to default canvas/DOM renderer
    }

    try {
      fit.fit();
    } catch {
      // ignore initial fit before layout settles
    }

    xtermRef.current = term;
    fitRef.current = fit;

    const dataDisp = term.onData((data) => {
      if (ctrlArmedRef.current || altArmedRef.current) {
        const transformed = applyOneShotModifier(data, ctrlArmedRef.current, altArmedRef.current);
        clearModifiers();
        sendInput(transformed);
        return;
      }
      sendInput(data);
    });

    const resizeObserver = new ResizeObserver(() => {
      requestAnimationFrame(() => {
        if (!fitRef.current || !xtermRef.current) return;
        try {
          fitRef.current.fit();
          const { cols, rows } = xtermRef.current;
          if (cols > 0 && rows > 0) {
            if (streamIdRef.current !== null) {
              orcaRpc.terminal.sendResize(streamIdRef.current, cols, rows);
            }
            if (terminalIdRef.current) {
              void terminalApi
                .resizeForClient({
                  terminal: terminalIdRef.current,
                  mode: 'mobile-fit',
                  cols,
                  rows,
                  clientId: clientIdRef.current,
                })
                .catch(() => {});
            }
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

  // Update font size & refit
  useEffect(() => {
    if (!xtermRef.current || !fitRef.current) return;
    xtermRef.current.options.fontSize = fontSize;
    try {
      fitRef.current.fit();
    } catch {
      // ignore
    }
  }, [fontSize]);

  // Create/attach remote PTY and subscribe to binary TerminalStreamFrame v1 + JSON events
  useEffect(() => {
    if (connStatus !== 'connected') {
      setTermState('connecting');
      return;
    }

    let cancelled = false;
    let subHandle: { unsubscribe: () => void } | null = null;
    let unbindBinary: (() => void) | null = null;

    const attach = async () => {
      setTermState('connecting');
      setErrorMsg(null);

      try {
        const cols = xtermRef.current?.cols || 100;
        const rows = xtermRef.current?.rows || 32;

        let termId = terminalIdRef.current;
        if (!termId) {
          const created = tab.agentId
            ? await terminalApi.createAgentSession({
                cwd: tab.cwd,
                worktreeId: tab.worktreeId,
                agentId: tab.agentId,
              })
            : await terminalApi.create({
                cwd: tab.cwd,
                worktreeId: tab.worktreeId,
                title: tab.title,
                cols,
                rows,
              });
          if (cancelled) return;
          termId = created.terminal || created.id;
          terminalIdRef.current = termId;
          updateTab(paneId, tab.id, {
            terminalId: termId,
            title: created.title || tab.title,
          });
        }

        const handleBinaryFrame = (frame: TerminalStreamFrame) => {
          const term = xtermRef.current;
          if (!term) return;

          switch (frame.opcode) {
            case TerminalStreamOpcode.Output: {
              term.write(frame.payload);
              orcaRpc.terminal.sendAck(frame.streamId, frame.seq);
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
            case TerminalStreamOpcode.Resized: {
              const info = decodeTerminalStreamJson<{ cols?: number; rows?: number }>(frame.payload);
              if (info?.cols && info?.rows && term.cols !== info.cols && term.rows !== info.rows) {
                // Keep local fit authoritative on iPad, no forced shrink loop
              }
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

        subHandle = terminalApi.subscribe(
          {
            terminal: termId,
            client: { id: clientIdRef.current, type: 'mobile' },
            viewport: { cols, rows },
            capabilities: {
              terminalBinaryStream: 1,
              desktopViewportClaims: 1,
              outputAck: 1,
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
              if (typeof obj.streamToken === 'string' && typeof obj.units === 'number') {
                void terminalApi.ackOutput(obj.streamToken, obj.units).catch(() => {});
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
    };
  }, [connStatus, paneId, tab.id, tab.cwd, tab.worktreeId, tab.agentId, tab.title, updateTab, attachSeq]);

  const handlePaste = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) sendInput(text);
    } catch {
      // Clipboard may require explicit gesture in WKWebView
    }
  }, [sendInput]);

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

  return (
    <div className="flex flex-col h-full w-full min-h-0 bg-editor-surface overflow-hidden">
      {/* Compact Terminal Sub-bar */}
      <div className="flex items-center justify-between gap-2 px-2.5 h-8 border-b border-border/70 bg-sidebar/60 shrink-0 select-none">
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

        <div className="flex items-center gap-1 shrink-0 relative">
          {/* Quick-launch TUI AI Agent dropdown */}
          <button
            type="button"
            onClick={() => setAgentMenuOpen((o) => !o)}
            className="h-6 px-2 rounded-md border border-border bg-card text-[11px] font-medium text-foreground inline-flex items-center gap-1 hover-surface cursor-pointer"
          >
            <Bot className="w-3 h-3 text-ai-action" />
            <span>TUI Agent</span>
            <ChevronDown className="w-3 h-3 text-muted-foreground" />
          </button>

          {agentMenuOpen && (
            <div className="absolute right-8 top-7 w-44 rounded-xl border border-border bg-floating-surface backdrop-blur-xl shadow-xl p-1 z-30">
              {TUI_AGENTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => handleLaunchTuiAgent(a.id, a.label)}
                  className="w-full text-left px-2.5 py-1.5 rounded-md text-xs text-foreground hover-surface cursor-pointer flex items-center gap-2"
                >
                  <Bot className="w-3.5 h-3.5 text-ai-action shrink-0" />
                  <span>{a.label}</span>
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

      {/* XTerm Viewport */}
      <div
        ref={containerRef}
        onClick={() => xtermRef.current?.focus()}
        className="flex-1 min-h-0 orca-xterm-container"
      />

      {/* iPad-First Terminal Touch Accessory Bar */}
      <TerminalAccessoryBar
        ctrlArmed={ctrlArmed}
        altArmed={altArmed}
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
        onPaste={() => void handlePaste()}
        onClear={() => {
          xtermRef.current?.clear();
          if (terminalIdRef.current) {
            void terminalApi.clearBuffer(terminalIdRef.current).catch(() => {});
          }
        }}
        onFontDelta={(delta) => setFontSize((s) => Math.min(22, Math.max(10, s + delta)))}
        onHideKeyboard={() => {
          xtermRef.current?.blur();
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
        }}
        fontSize={fontSize}
      />
    </div>
  );
}
