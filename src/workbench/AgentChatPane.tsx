import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  AtSign,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  HelpCircle,
  History,
  Send,
  Slash,
  Square,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import {
  useConnectionStore,
  useWorkbenchStore,
  type PaneTab,
} from '@/state';
import { agentApi, type AgentToolCall, type AgentTurn } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { MarkdownView } from '@/components/MarkdownView';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  IconButton,
  LoadingState,
  Modal,
  StatusDot,
  cn,
} from '@/components/ui';

const AGENTS = [
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'cursor', label: 'Cursor' },
];

const EFFORTS = ['low', 'medium', 'high'] as const;

interface PendingApproval {
  requestId: string;
  toolName?: string;
  description?: string;
  input?: unknown;
}

interface PendingQuestion {
  requestId: string;
  prompt: string;
  options?: string[];
}

function ToolCallCard({ tool }: { tool: AgentToolCall }) {
  const [open, setOpen] = useState(false);
  const badgeVariant =
    tool.status === 'completed'
      ? 'success'
      : tool.status === 'error'
      ? 'danger'
      : tool.status === 'awaiting_approval'
      ? 'warning'
      : 'ai';

  return (
    <div className="rounded-lg border border-border bg-surface/70 overflow-hidden text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 hover-surface cursor-pointer text-left"
      >
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        )}
        <Wrench className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        <span className="font-mono font-medium text-foreground truncate flex-1">{tool.name}</span>
        <Badge variant={badgeVariant}>{tool.status}</Badge>
      </button>
      {open && (
        <div className="px-3 py-2 border-t border-border/70 bg-card space-y-2 font-mono text-[11px] overflow-x-auto orca-scroll">
          {tool.input !== undefined && (
            <div>
              <div className="text-[10px] uppercase text-muted-foreground mb-0.5">Input</div>
              <pre className="whitespace-pre-wrap break-words text-foreground/90">
                {typeof tool.input === 'string' ? tool.input : JSON.stringify(tool.input, null, 2)}
              </pre>
            </div>
          )}
          {tool.output !== undefined && (
            <div>
              <div className="text-[10px] uppercase text-muted-foreground mb-0.5">Output</div>
              <pre className="whitespace-pre-wrap break-words text-foreground/90 max-h-60 overflow-y-auto">
                {typeof tool.output === 'string' ? tool.output : JSON.stringify(tool.output, null, 2)}
              </pre>
            </div>
          )}
          {tool.error && (
            <div className="text-destructive whitespace-pre-wrap break-words">{tool.error}</div>
          )}
        </div>
      )}
    </div>
  );
}

export interface AgentChatPaneProps {
  paneId: string;
  tab: PaneTab;
}

export function AgentChatPane({ paneId, tab }: AgentChatPaneProps) {
  const connStatus = useConnectionStore((s) => s.status);
  const updateTab = useWorkbenchStore((s) => s.updateTab);
  const openTab = useWorkbenchStore((s) => s.openTab);

  const [agentId, setAgentId] = useState(tab.agentId || 'claude');
  const [model, setModel] = useState<string>('');
  const [models, setModels] = useState<string[]>([]);
  const [effort, setEffort] = useState<(typeof EFFORTS)[number]>('medium');
  const [sessionId, setSessionId] = useState<string | null>(tab.sessionId ?? null);

  const [turns, setTurns] = useState<AgentTurn[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState('');

  const [approval, setApproval] = useState<PendingApproval | null>(null);
  const [question, setQuestion] = useState<PendingQuestion | null>(null);
  const [questionAnswer, setQuestionAnswer] = useState('');

  const [slashOpen, setSlashOpen] = useState(false);
  const [slashCommands, setSlashCommands] = useState<string[]>(['/plan', '/review', '/compact', '/clear']);

  const [vaultOpen, setVaultOpen] = useState(false);
  const [vaultSessions, setVaultSessions] = useState<Array<{ id: string; title?: string; agentId?: string; updatedAt?: string }>>([]);
  const [vaultLoading, setVaultLoading] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = useCallback(() => {
    requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    });
  }, []);

  // Load model catalog when agent changes
  useEffect(() => {
    if (connStatus !== 'connected') return;
    let cancelled = false;
    void agentApi
      .modelCatalog(agentId)
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res)
          ? res
          : Array.isArray((res as { models?: unknown[] })?.models)
          ? (res as { models: unknown[] }).models
          : [];
        const names = list
          .map((m) => (typeof m === 'string' ? m : (m as { id?: string; name?: string })?.id || (m as { name?: string })?.name || ''))
          .filter(Boolean);
        setModels(names);
        if (names.length > 0 && !model) {
          setModel(names[0]);
        }
      })
      .catch(() => {
        // Optional catalog; host default model will be used
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, connStatus, model]);

  // Attach to existing sessionId or load its history + subscribe to streaming events
  useEffect(() => {
    if (connStatus !== 'connected' || !sessionId) return;
    let cancelled = false;

    setLoading(true);
    setError(null);

    void agentApi
      .history({ sessionId, cwd: tab.cwd, limit: 100 })
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res)
          ? res
          : Array.isArray((res as { turns?: unknown[] })?.turns)
          ? (res as { turns: unknown[] }).turns
          : Array.isArray((res as { messages?: unknown[] })?.messages)
          ? (res as { messages: unknown[] }).messages
          : [];
        setTurns(list as AgentTurn[]);
        scrollToBottom();
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load agent session history');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    void agentApi
      .commands(sessionId)
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res) ? res : [];
        const cmds = list
          .map((c) => (typeof c === 'string' ? c : (c as { name?: string })?.name || ''))
          .filter(Boolean)
          .map((c) => (c.startsWith('/') ? c : `/${c}`));
        if (cmds.length > 0) setSlashCommands(cmds);
      })
      .catch(() => {});

    const sub = agentApi.subscribe(sessionId, {
      onData: (evt) => {
        if (cancelled || !evt || typeof evt !== 'object') return;
        const e = evt as Record<string, unknown>;
        const type = String(e.type ?? e.event ?? '');

        if (type === 'delta' || type === 'text_delta' || typeof e.delta === 'string') {
          const chunk = String(e.delta ?? e.text ?? '');
          setStreaming(true);
          setTurns((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.role === 'assistant' && last.streaming) {
              return [...prev.slice(0, -1), { ...last, text: last.text + chunk }];
            }
            return [
              ...prev,
              {
                id: String(e.turnId ?? `turn-${Date.now()}`),
                role: 'assistant',
                text: chunk,
                streaming: true,
                timestamp: new Date().toISOString(),
              },
            ];
          });
          scrollToBottom();
        } else if (type === 'tool_call' || type === 'tool_update') {
          const tool = (e.toolCall ?? e.tool ?? e) as AgentToolCall;
          if (!tool?.name) return;
          setTurns((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.role === 'assistant') {
              const existing = last.toolCalls ?? [];
              const idx = existing.findIndex((t) => t.id === tool.id);
              const nextTools =
                idx >= 0
                  ? existing.map((t, i) => (i === idx ? { ...t, ...tool } : t))
                  : [...existing, tool];
              return [...prev.slice(0, -1), { ...last, toolCalls: nextTools }];
            }
            return [
              ...prev,
              {
                id: `turn-${Date.now()}`,
                role: 'assistant',
                text: '',
                toolCalls: [tool],
                streaming: true,
              },
            ];
          });
          scrollToBottom();
        } else if (type === 'approval_request') {
          setApproval({
            requestId: String(e.requestId ?? e.id ?? ''),
            toolName: typeof e.toolName === 'string' ? e.toolName : undefined,
            description: typeof e.description === 'string' ? e.description : undefined,
            input: e.input,
          });
          scrollToBottom();
        } else if (type === 'question') {
          setQuestion({
            requestId: String(e.requestId ?? e.id ?? ''),
            prompt: String(e.prompt ?? e.question ?? 'Agent needs your input:'),
            options: Array.isArray(e.options) ? (e.options as string[]) : undefined,
          });
          scrollToBottom();
        } else if (type === 'done' || type === 'turn_complete' || type === 'idle') {
          setStreaming(false);
          setTurns((prev) => prev.map((t) => (t.streaming ? { ...t, streaming: false } : t)));
        } else if (type === 'error') {
          setStreaming(false);
          setError(String(e.message ?? e.error ?? 'Agent error'));
        }
      },
      onError: (err) => {
        if (!cancelled) {
          setStreaming(false);
          setError(err.message);
        }
      },
    });

    return () => {
      cancelled = true;
      sub.unsubscribe();
    };
  }, [connStatus, sessionId, tab.cwd, scrollToBottom]);

  const ensureSession = async (): Promise<string> => {
    if (sessionId) return sessionId;
    const created = await agentApi.create({
      cwd: tab.cwd || '.',
      agentId,
      model: model || undefined,
      effort,
    });
    const nextId = created.id;
    setSessionId(nextId);
    updateTab(paneId, tab.id, {
      sessionId: nextId,
      agentId,
      title: created.title || `${agentId} · chat`,
    });
    return nextId;
  };

  const handleSend = async () => {
    const text = input.trim();
    if (!text || streaming) return;
    setError(null);
    setInput('');
    setSlashOpen(false);
    nativeBridge.haptic('light');

    const userTurn: AgentTurn = {
      id: `user-${Date.now()}`,
      role: 'user',
      text,
      timestamp: new Date().toISOString(),
    };
    setTurns((prev) => [...prev, userTurn]);
    setStreaming(true);
    scrollToBottom();

    try {
      const sid = await ensureSession();
      await agentApi.send({
        sessionId: sid,
        text,
        model: model || undefined,
        effort,
      });
    } catch (err) {
      setStreaming(false);
      setError(err instanceof Error ? err.message : 'Failed to send prompt');
    }
  };

  const handleCancel = async () => {
    if (!sessionId) return;
    nativeBridge.haptic('medium');
    try {
      await agentApi.cancel(sessionId);
    } finally {
      setStreaming(false);
    }
  };

  const handleApproval = async (approved: boolean) => {
    if (!sessionId || !approval) return;
    nativeBridge.haptic(approved ? 'success' : 'warning');
    const req = approval;
    setApproval(null);
    try {
      await agentApi.respondToApproval({
        sessionId,
        requestId: req.requestId,
        approved,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to respond to approval');
    }
  };

  const handleAnswerQuestion = async (answer: string) => {
    if (!sessionId || !question || !answer.trim()) return;
    nativeBridge.haptic('light');
    const q = question;
    setQuestion(null);
    setQuestionAnswer('');
    try {
      await agentApi.respondToQuestion({
        sessionId,
        requestId: q.requestId,
        answer: answer.trim(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to answer question');
    }
  };

  const openVaultModal = async () => {
    setVaultOpen(true);
    setVaultLoading(true);
    try {
      const res = await agentApi.listVaultSessions({ cwd: tab.cwd, limit: 30 });
      const list = Array.isArray(res)
        ? res
        : Array.isArray((res as { sessions?: unknown[] })?.sessions)
        ? (res as { sessions: unknown[] }).sessions
        : [];
      setVaultSessions(list as Array<{ id: string; title?: string; agentId?: string; updatedAt?: string }>);
    } catch {
      setVaultSessions([]);
    } finally {
      setVaultLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full w-full min-h-0 bg-editor-surface overflow-hidden">
      {/* Top Controls Bar */}
      <div className="flex items-center justify-between gap-2 px-2.5 h-10 border-b border-border bg-sidebar/70 shrink-0 overflow-x-auto orca-scroll select-none">
        <div className="flex items-center gap-1.5 shrink-0">
          <Bot className="w-3.5 h-3.5 text-ai-action shrink-0" />
          <select
            aria-label="Select AI Agent"
            value={agentId}
            onChange={(e) => {
              setAgentId(e.target.value);
              setModel('');
            }}
            className="h-7 px-2 rounded-md bg-card border border-border text-xs font-medium text-foreground focus:outline-none"
          >
            {AGENTS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>

          {models.length > 0 && (
            <select
              aria-label="Select Model"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="h-7 px-2 rounded-md bg-card border border-border text-xs font-mono text-foreground max-w-[150px] focus:outline-none"
            >
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="Reasoning effort"
            value={effort}
            onChange={(e) => setEffort(e.target.value as (typeof EFFORTS)[number])}
            className="h-7 px-2 rounded-md bg-card border border-border text-xs text-muted-foreground focus:outline-none"
          >
            {EFFORTS.map((ef) => (
              <option key={ef} value={ef}>
                Effort: {ef}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {streaming && (
            <Button
              size="xs"
              variant="danger"
              icon={<Square className="w-3 h-3" />}
              onClick={() => void handleCancel()}
            >
              Stop
            </Button>
          )}
          <IconButton label="Resume from AI Vault" size="xs" onClick={() => void openVaultModal()}>
            <History className="w-3.5 h-3.5" />
          </IconButton>
          <Button
            size="xs"
            variant="ghost"
            icon={<Terminal className="w-3.5 h-3.5" />}
            onClick={() => {
              nativeBridge.haptic('light');
              openTab(
                {
                  kind: 'terminal',
                  title: `${agentId} (TUI)`,
                  agentId,
                  worktreeId: tab.worktreeId,
                  cwd: tab.cwd,
                },
                paneId
              );
            }}
          >
            TUI
          </Button>
        </div>
      </div>

      {/* Transcript */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto orca-scroll p-3 sm:p-4 space-y-3">
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        {loading && turns.length === 0 ? (
          <LoadingState compact label="Loading session transcript…" />
        ) : turns.length === 0 ? (
          <EmptyState
            icon={<Bot className="w-5 h-5 text-ai-action" />}
            title={`Start a ${AGENTS.find((a) => a.id === agentId)?.label ?? agentId} session`}
            description="Structured turns, tool calls, approvals, and edits run directly on your remote Orca host."
          />
        ) : (
          turns.map((turn) => (
            <div
              key={turn.id}
              className={cn(
                'rounded-xl border p-3 space-y-2.5 max-w-3xl',
                turn.role === 'user'
                  ? 'ml-auto bg-surface border-border'
                  : 'mr-auto bg-card border-border/80 w-full'
              )}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span className="font-medium text-foreground">
                  {turn.role === 'user' ? 'You' : AGENTS.find((a) => a.id === agentId)?.label ?? 'Agent'}
                </span>
                {turn.streaming && (
                  <span className="inline-flex items-center gap-1 text-agent-working">
                    <StatusDot kind="working" pulse size="xs" />
                    <span>Streaming</span>
                  </span>
                )}
              </div>

              {turn.text &&
                (turn.role === 'user' ? (
                  <div className="text-[13.5px] leading-relaxed whitespace-pre-wrap select-text">
                    {turn.text}
                  </div>
                ) : (
                  <MarkdownView content={turn.text} />
                ))}

              {turn.toolCalls && turn.toolCalls.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {turn.toolCalls.map((tool) => (
                    <ToolCallCard key={tool.id} tool={tool} />
                  ))}
                </div>
              )}
            </div>
          ))
        )}

        {/* Inline Approval Card */}
        {approval && (
          <div className="max-w-3xl rounded-xl border border-warning/40 bg-warning/10 p-3.5 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-warning">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Approval Required{approval.toolName ? `: ${approval.toolName}` : ''}</span>
            </div>
            {approval.description && (
              <p className="text-xs text-foreground">{approval.description}</p>
            )}
            {approval.input !== undefined && (
              <pre className="font-mono text-[11px] p-2 rounded-lg bg-card border border-border overflow-x-auto">
                {typeof approval.input === 'string'
                  ? approval.input
                  : JSON.stringify(approval.input, null, 2)}
              </pre>
            )}
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="primary"
                icon={<Check className="w-3.5 h-3.5" />}
                onClick={() => void handleApproval(true)}
              >
                Approve
              </Button>
              <Button
                size="sm"
                variant="danger"
                icon={<X className="w-3.5 h-3.5" />}
                onClick={() => void handleApproval(false)}
              >
                Deny
              </Button>
            </div>
          </div>
        )}

        {/* Inline Question Card */}
        {question && (
          <div className="max-w-3xl rounded-xl border border-agent-question/40 bg-agent-question/10 p-3.5 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-agent-question">
              <HelpCircle className="w-4 h-4 shrink-0" />
              <span>Agent Question</span>
            </div>
            <p className="text-xs text-foreground">{question.prompt}</p>
            {question.options && question.options.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {question.options.map((opt) => (
                  <Button
                    key={opt}
                    size="xs"
                    variant="secondary"
                    onClick={() => void handleAnswerQuestion(opt)}
                  >
                    {opt}
                  </Button>
                ))}
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={questionAnswer}
                onChange={(e) => setQuestionAnswer(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleAnswerQuestion(questionAnswer);
                }}
                placeholder="Type your answer…"
                className="flex-1 h-8 px-2.5 rounded-lg bg-card border border-border text-xs text-foreground focus:outline-none"
              />
              <Button
                size="xs"
                variant="primary"
                onClick={() => void handleAnswerQuestion(questionAnswer)}
              >
                Answer
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Composer */}
      <div className="p-2.5 border-t border-border bg-sidebar shrink-0 relative">
        {slashOpen && (
          <div className="absolute bottom-full left-2.5 mb-1.5 w-52 rounded-xl border border-border bg-floating-surface backdrop-blur-xl shadow-xl p-1 z-20 max-h-48 overflow-y-auto orca-scroll">
            {slashCommands.map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => {
                  setInput((prev) => `${cmd} ${prev.replace(/^\/\S*\s*/, '')}`);
                  setSlashOpen(false);
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-md font-mono text-xs text-foreground hover-surface cursor-pointer"
              >
                {cmd}
              </button>
            ))}
          </div>
        )}

        <div className="rounded-xl border border-border bg-card p-2 space-y-1.5">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="Ask the agent to inspect code, run commands, or implement changes…"
            className="w-full resize-none bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none max-h-36 orca-scroll"
          />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <IconButton
                label="Slash commands"
                size="xs"
                active={slashOpen}
                onClick={() => setSlashOpen((o) => !o)}
              >
                <Slash className="w-3.5 h-3.5" />
              </IconButton>
              <IconButton
                label="Mention file (@)"
                size="xs"
                onClick={() => setInput((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}@`)}
              >
                <AtSign className="w-3.5 h-3.5" />
              </IconButton>
              {sessionId && (
                <span className="font-mono text-[10px] text-muted-foreground pl-1 hidden sm:inline">
                  {sessionId.slice(0, 8)}
                </span>
              )}
            </div>

            <Button
              size="xs"
              variant="primary"
              disabled={!input.trim() || streaming}
              icon={<Send className="w-3.5 h-3.5" />}
              onClick={() => void handleSend()}
            >
              Send
            </Button>
          </div>
        </div>
      </div>

      {/* Resume from AI Vault Modal */}
      <Modal
        open={vaultOpen}
        onClose={() => setVaultOpen(false)}
        title="Resume from AI Vault"
        subtitle="Select a previous remote session to attach to this pane."
      >
        {vaultLoading ? (
          <LoadingState compact label="Loading AI Vault…" />
        ) : vaultSessions.length === 0 ? (
          <EmptyState compact title="No saved sessions found" />
        ) : (
          <div className="space-y-1">
            {vaultSessions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setSessionId(s.id);
                  if (s.agentId) setAgentId(s.agentId);
                  updateTab(paneId, tab.id, {
                    sessionId: s.id,
                    title: s.title || s.agentId || 'AI Session',
                  });
                  setVaultOpen(false);
                }}
                className="w-full text-left px-3 py-2 rounded-lg border border-border bg-surface/60 hover-surface cursor-pointer flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-foreground truncate">
                    {s.title || `Session ${s.id.slice(0, 8)}`}
                  </div>
                  {s.updatedAt && (
                    <div className="text-[10.5px] text-muted-foreground">
                      {new Date(s.updatedAt).toLocaleString()}
                    </div>
                  )}
                </div>
                {s.agentId && <Badge variant="ai">{s.agentId}</Badge>}
              </button>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
