import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  AtSign,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  HelpCircle,
  History,
  Send,
  Slash,
  Square,
  Terminal,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import {
  useConnectionStore,
  useUiStore,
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

interface ActionOption {
  id: string;
  label: string;
}

interface PendingApproval {
  itemId: string;
  revision: number;
  toolName?: string;
  description?: string;
  input?: unknown;
  options: ActionOption[];
}

interface PendingQuestion {
  itemId: string;
  revision: number;
  prompt: string;
  options: ActionOption[];
}

/* --------------------- Journal Item Projection Helpers -------------------- */

function extractTextFromBlocks(item: Record<string, unknown>): string {
  const blocks = Array.isArray(item.blocks)
    ? item.blocks
    : Array.isArray((item.body as Record<string, unknown> | undefined)?.blocks)
      ? ((item.body as Record<string, unknown>).blocks as unknown[])
      : null;

  if (blocks) {
    const parts: string[] = [];
    for (const b of blocks) {
      if (typeof b === 'string') {
        parts.push(b);
      } else if (b && typeof b === 'object') {
        const bo = b as Record<string, unknown>;
        if (typeof bo.text === 'string') {
          parts.push(bo.text);
        } else if (typeof bo.content === 'string') {
          parts.push(bo.content);
        }
      }
    }
    if (parts.length > 0) return parts.join('\n');
  }

  if (typeof item.text === 'string') return item.text;
  if (typeof item.content === 'string') return item.content;
  if (typeof (item.body as Record<string, unknown> | undefined)?.text === 'string') {
    return String((item.body as Record<string, unknown>).text);
  }
  return '';
}

function normalizeOptions(raw: unknown): ActionOption[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((o) => {
      if (typeof o === 'string') return { id: o, label: o };
      if (o && typeof o === 'object') {
        const obj = o as Record<string, unknown>;
        const id = String(obj.id ?? obj.optionId ?? obj.value ?? obj.label ?? '');
        const label = String(obj.label ?? obj.title ?? obj.name ?? id);
        return id ? { id, label } : null;
      }
      return null;
    })
    .filter((o): o is ActionOption => Boolean(o));
}

function projectJournal(items: Array<Record<string, unknown>>): {
  turns: AgentTurn[];
  approval: PendingApproval | null;
  question: PendingQuestion | null;
  streaming: boolean;
} {
  const turns: AgentTurn[] = [];
  let approval: PendingApproval | null = null;
  let question: PendingQuestion | null = null;
  let streaming = false;

  const pushToolToLastAssistant = (tool: AgentToolCall) => {
    const last = turns[turns.length - 1];
    if (last && last.role === 'assistant') {
      const existing = last.toolCalls ?? [];
      const idx = existing.findIndex((t) => t.id === tool.id);
      const nextTools =
        idx >= 0
          ? existing.map((t, i) => (i === idx ? { ...t, ...tool } : t))
          : [...existing, tool];
      turns[turns.length - 1] = { ...last, toolCalls: nextTools };
    } else {
      turns.push({
        id: `tool-turn-${tool.id}`,
        role: 'assistant',
        text: '',
        toolCalls: [tool],
        streaming: tool.status === 'running' || tool.status === 'pending',
      });
    }
  };

  for (const raw of items) {
    const id = String(raw.id ?? raw.itemId ?? `item-${turns.length}`);
    const kind = String(raw.kind ?? raw.type ?? 'message').toLowerCase();
    const status = String(raw.status ?? '').toLowerCase();
    const revision = typeof raw.revision === 'number' ? raw.revision : 1;

    if (status === 'streaming' || status === 'running' || status === 'in_progress') {
      streaming = true;
    }

    if (kind === 'approval' || kind === 'approval_request') {
      const resolved =
        status === 'resolved' ||
        status === 'approved' ||
        status === 'denied' ||
        status === 'completed' ||
        status === 'cancelled';
      if (!resolved) {
        const opts = normalizeOptions(raw.options);
        approval = {
          itemId: id,
          revision,
          toolName:
            typeof raw.toolName === 'string'
              ? raw.toolName
              : typeof raw.title === 'string'
                ? raw.title
                : undefined,
          description:
            typeof raw.description === 'string'
              ? raw.description
              : typeof raw.summary === 'string'
                ? raw.summary
                : undefined,
          input: raw.input ?? raw.command ?? raw.args,
          options:
            opts.length > 0
              ? opts
              : [
                  { id: 'approve', label: 'Approve' },
                  { id: 'deny', label: 'Deny' },
                ],
        };
      }
      continue;
    }

    if (kind === 'question' || kind === 'user_question') {
      const resolved =
        status === 'resolved' || status === 'answered' || status === 'completed';
      if (!resolved) {
        question = {
          itemId: id,
          revision,
          prompt:
            typeof raw.prompt === 'string'
              ? raw.prompt
              : typeof raw.question === 'string'
                ? raw.question
                : extractTextFromBlocks(raw) || 'Agent needs your input:',
          options: normalizeOptions(raw.options),
        };
      }
      continue;
    }

    if (kind === 'tool' || kind === 'tool_call' || kind === 'toolcall') {
      const toolStatus: AgentToolCall['status'] =
        status === 'completed' || status === 'done' || status === 'success'
          ? 'completed'
          : status === 'error' || status === 'failed'
            ? 'error'
            : status === 'awaiting_approval'
              ? 'awaiting_approval'
              : status === 'pending'
                ? 'pending'
                : 'running';
      pushToolToLastAssistant({
        id,
        name: String(raw.toolName ?? raw.name ?? raw.title ?? 'tool'),
        status: toolStatus,
        input: raw.input ?? raw.args ?? raw.arguments,
        output: raw.output ?? raw.result,
        error: typeof raw.error === 'string' ? raw.error : undefined,
      });
      continue;
    }

    // Message / Turn item
    const roleRaw = String(raw.role ?? (kind === 'user' ? 'user' : 'assistant')).toLowerCase();
    const role: AgentTurn['role'] =
      roleRaw === 'user' ? 'user' : roleRaw === 'system' ? 'system' : 'assistant';
    const text = extractTextFromBlocks(raw);
    const toolCalls = Array.isArray(raw.toolCalls)
      ? (raw.toolCalls as AgentToolCall[])
      : undefined;

    if (!text && (!toolCalls || toolCalls.length === 0)) continue;

    turns.push({
      id,
      role,
      text,
      toolCalls,
      streaming: status === 'streaming' || status === 'running' || Boolean(raw.streaming),
      timestamp:
        typeof raw.timestamp === 'string'
          ? raw.timestamp
          : typeof raw.createdAt === 'string'
            ? raw.createdAt
            : undefined,
    });
  }

  return { turns, approval, question, streaming };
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

  const StatusIcon =
    tool.status === 'completed'
      ? CheckCircle2
      : tool.status === 'error'
        ? XCircle
        : tool.status === 'running' || tool.status === 'pending'
          ? Clock
          : Wrench;

  return (
    <div className="rounded-[10px] border border-border bg-surface/75 overflow-hidden text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-2 px-3 py-2 hover-surface cursor-pointer text-left transition-colors"
      >
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        )}
        <StatusIcon
          className={cn(
            'w-3.5 h-3.5 shrink-0',
            tool.status === 'completed'
              ? 'text-success'
              : tool.status === 'error'
                ? 'text-destructive'
                : 'text-ai-action'
          )}
        />
        <span className="font-mono font-medium text-foreground truncate flex-1">
          {tool.name}
        </span>
        <Badge variant={badgeVariant}>{tool.status}</Badge>
      </button>
      {open && (
        <div className="px-3.5 py-2.5 border-t border-border/80 bg-card space-y-2.5 font-mono text-[11px] overflow-x-auto orca-scroll">
          {tool.input !== undefined && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
                Input
              </div>
              <pre className="whitespace-pre-wrap break-words text-foreground/90">
                {typeof tool.input === 'string'
                  ? tool.input
                  : JSON.stringify(tool.input, null, 2)}
              </pre>
            </div>
          )}
          {tool.output !== undefined && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
                Output
              </div>
              <pre className="whitespace-pre-wrap break-words text-foreground/90 max-h-60 overflow-y-auto orca-scroll">
                {typeof tool.output === 'string'
                  ? tool.output
                  : JSON.stringify(tool.output, null, 2)}
              </pre>
            </div>
          )}
          {tool.error && (
            <div className="text-destructive whitespace-pre-wrap break-words">
              {tool.error}
            </div>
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

  const worktreeTarget =
    tab.cwd || (tab.worktreeId ? `id:${tab.worktreeId}` : undefined);

  const defaultAgent = useUiStore((s) => s.defaultAgent);
  const [agentId, setAgentId] = useState(tab.agentId || defaultAgent || 'claude');
  const [model, setModel] = useState<string>('');
  const [models, setModels] = useState<string[]>([]);
  const [effort, setEffort] = useState<(typeof EFFORTS)[number]>('medium');
  const [sessionId, setSessionId] = useState<string | null>(tab.sessionId ?? null);

  const [turns, setTurns] = useState<AgentTurn[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState<string>(() =>
    typeof tab.metadata?.initialPrompt === 'string' ? tab.metadata.initialPrompt : ''
  );

  const [approval, setApproval] = useState<PendingApproval | null>(null);
  const [question, setQuestion] = useState<PendingQuestion | null>(null);
  const [questionAnswer, setQuestionAnswer] = useState('');

  const [slashOpen, setSlashOpen] = useState(false);
  const [slashCommands, setSlashCommands] = useState<string[]>([
    '/plan',
    '/review',
    '/compact',
    '/clear',
  ]);

  const [vaultOpen, setVaultOpen] = useState(false);
  const [vaultSessions, setVaultSessions] = useState<
    Array<{ id: string; title?: string; agentId?: string; updatedAt?: string }>
  >([]);
  const [vaultLoading, setVaultLoading] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const slashMenuRef = useRef<HTMLDivElement>(null);
  const fenceRef = useRef<string | null>(null);
  const journalMapRef = useRef<Map<string, Record<string, unknown>>>(new Map());

  const scrollToBottom = useCallback(() => {
    requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    });
  }, []);

  const syncFromJournal = useCallback(() => {
    const items = Array.from(journalMapRef.current.values());
    const projected = projectJournal(items);
    setTurns(projected.turns);
    setApproval(projected.approval);
    setQuestion(projected.question);
    setStreaming(projected.streaming);
    scrollToBottom();
  }, [scrollToBottom]);

  // Focus composer if tab opened with an initialPrompt handoff
  useEffect(() => {
    if (typeof tab.metadata?.initialPrompt === 'string' && tab.metadata.initialPrompt.trim()) {
      setInput(tab.metadata.initialPrompt);
      requestAnimationFrame(() => composerRef.current?.focus());
    }
  }, [tab.metadata?.initialPrompt]);

  // Dismiss slash popover on pointerdown outside
  useEffect(() => {
    if (!slashOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!slashMenuRef.current?.contains(e.target as Node)) {
        setSlashOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [slashOpen]);

  // Load model catalog when agent or worktree changes (without `model` in deps!)
  useEffect(() => {
    if (connStatus !== 'connected') return;
    let cancelled = false;
    void agentApi
      .modelCatalog(agentId, sessionId ?? undefined, worktreeTarget)
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res)
          ? res
          : Array.isArray((res as { models?: unknown[] })?.models)
            ? (res as { models: unknown[] }).models
            : [];
        const names = list
          .map((m) =>
            typeof m === 'string'
              ? m
              : (m as { id?: string; name?: string })?.id ||
                (m as { name?: string })?.name ||
                ''
          )
          .filter(Boolean);
        setModels(names);
        setModel((prev) => (prev && names.includes(prev) ? prev : names[0] ?? ''));
      })
      .catch(() => {
        // Optional catalog; host default model will be used
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, sessionId, worktreeTarget, connStatus]);

  // Load history + subscribe to real Orca AgentSessionSubscribeEvent journal stream
  useEffect(() => {
    if (connStatus !== 'connected' || !sessionId) return;
    let cancelled = false;
    journalMapRef.current.clear();

    setLoading(true);
    setError(null);

    void agentApi
      .history(sessionId, 'tail', undefined, 100)
      .then((res) => {
        if (cancelled) return;
        const obj = res && typeof res === 'object' ? (res as Record<string, unknown>) : null;
        if (typeof obj?.fence === 'string') {
          fenceRef.current = obj.fence;
        }
        const pageItems = Array.isArray((obj?.page as Record<string, unknown> | undefined)?.items)
          ? ((obj!.page as Record<string, unknown>).items as Array<Record<string, unknown>>)
          : Array.isArray(obj?.items)
            ? (obj!.items as Array<Record<string, unknown>>)
            : Array.isArray(obj?.turns)
              ? (obj!.turns as Array<Record<string, unknown>>)
              : Array.isArray(obj?.messages)
                ? (obj!.messages as Array<Record<string, unknown>>)
                : Array.isArray(res)
                  ? (res as Array<Record<string, unknown>>)
                  : [];

        if (pageItems.length > 0) {
          journalMapRef.current.clear();
          pageItems.forEach((item, idx) => {
            const key = String(item.id ?? item.itemId ?? `hist-${idx}`);
            journalMapRef.current.set(key, item);
          });
          syncFromJournal();
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Failed to load agent session history'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    void agentApi
      .commands(sessionId)
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res)
          ? res
          : Array.isArray((res as { commands?: unknown[] })?.commands)
            ? (res as { commands: unknown[] }).commands
            : [];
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

        if (typeof e.fence === 'string') {
          fenceRef.current = e.fence;
        }

        // Canonical orca-new journal protocol frames: snapshot | reset | batch | end
        if (type === 'snapshot' || type === 'reset') {
          const page = e.page as { items?: Array<Record<string, unknown>> } | undefined;
          const items = Array.isArray(page?.items)
            ? page.items
            : Array.isArray(e.items)
              ? (e.items as Array<Record<string, unknown>>)
              : [];
          journalMapRef.current.clear();
          items.forEach((item, idx) => {
            const key = String(item.id ?? item.itemId ?? `snap-${idx}`);
            journalMapRef.current.set(key, item);
          });
          syncFromJournal();
          return;
        }

        if (type === 'batch') {
          const batch = (e.batch ?? e) as {
            items?: Array<Record<string, unknown>>;
            removedItemIds?: string[];
          };
          if (Array.isArray(batch.removedItemIds)) {
            for (const rid of batch.removedItemIds) {
              journalMapRef.current.delete(rid);
            }
          }
          if (Array.isArray(batch.items)) {
            for (const item of batch.items) {
              const key = String(item.id ?? item.itemId ?? `batch-${Date.now()}`);
              journalMapRef.current.set(key, item);
            }
          }
          syncFromJournal();
          return;
        }

        if (type === 'end') {
          setStreaming(false);
          setTurns((prev) =>
            prev.map((t) => (t.streaming ? { ...t, streaming: false } : t))
          );
          return;
        }

        // Fallback compatibility for delta-style test payloads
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
            itemId: String(e.itemId ?? e.requestId ?? e.id ?? ''),
            revision: typeof e.revision === 'number' ? e.revision : 1,
            toolName: typeof e.toolName === 'string' ? e.toolName : undefined,
            description: typeof e.description === 'string' ? e.description : undefined,
            input: e.input,
            options: normalizeOptions(e.options).length
              ? normalizeOptions(e.options)
              : [
                  { id: 'approve', label: 'Approve' },
                  { id: 'deny', label: 'Deny' },
                ],
          });
          scrollToBottom();
        } else if (type === 'question') {
          setQuestion({
            itemId: String(e.itemId ?? e.requestId ?? e.id ?? ''),
            revision: typeof e.revision === 'number' ? e.revision : 1,
            prompt: String(e.prompt ?? e.question ?? 'Agent needs your input:'),
            options: normalizeOptions(e.options),
          });
          scrollToBottom();
        } else if (type === 'done' || type === 'turn_complete' || type === 'idle') {
          setStreaming(false);
          setTurns((prev) =>
            prev.map((t) => (t.streaming ? { ...t, streaming: false } : t))
          );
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
      void agentApi.unsubscribe(sessionId).catch(() => {});
    };
  }, [connStatus, sessionId, scrollToBottom, syncFromJournal]);

  const buildSessionOptions = (): Record<string, string> => {
    const opts: Record<string, string> = { reasoningEffort: effort };
    if (model) opts.model = model;
    return opts;
  };

  const handleSend = async () => {
    const text = input.trim();
    if (!text || streaming) return;
    setError(null);
    setInput('');
    setSlashOpen(false);
    nativeBridge.haptic('light');

    const optimisticUserTurn: AgentTurn = {
      id: `user-${Date.now()}`,
      role: 'user',
      text,
      timestamp: new Date().toISOString(),
    };
    setTurns((prev) => [...prev, optimisticUserTurn]);
    setStreaming(true);
    scrollToBottom();

    try {
      const options = buildSessionOptions();
      if (!sessionId) {
        if (!worktreeTarget) {
          throw new Error('Select a worktree in the sidebar before starting an AI agent session.');
        }
        // Pass firstMessage directly into agentSession.create to avoid create/subscribe race
        const created = await agentApi.create({
          worktree: worktreeTarget,
          agent: agentId,
          prompt: text,
          options,
        });
        const nextId = created.id;
        setSessionId(nextId);
        updateTab(paneId, tab.id, {
          sessionId: nextId,
          agentId,
          title: created.title || `${agentId} · chat`,
        });
      } else {
        await agentApi.send({
          sessionId,
          text,
          options,
          expectedRuntimeFence: fenceRef.current,
        });
      }
    } catch (err) {
      setStreaming(false);
      setError(err instanceof Error ? err.message : 'Failed to send prompt');
    }
  };

  const handleCancel = async () => {
    if (!sessionId) return;
    nativeBridge.haptic('medium');
    try {
      await agentApi.cancel(sessionId, fenceRef.current);
    } finally {
      setStreaming(false);
    }
  };

  const handleApproval = async (optionId: string) => {
    if (!sessionId || !approval) return;
    const isApprove = optionId.toLowerCase().includes('approv') || optionId.toLowerCase().includes('allow');
    nativeBridge.haptic(isApprove ? 'success' : 'warning');
    const req = approval;
    setApproval(null);
    try {
      await agentApi.respondToApproval({
        sessionId,
        itemId: req.itemId,
        expectedRevision: req.revision,
        optionId,
        expectedRuntimeFence: fenceRef.current,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to respond to approval'
      );
    }
  };

  const handleAnswerQuestion = async (answerText: string, optionId?: string) => {
    if (!sessionId || !question || (!answerText.trim() && !optionId)) return;
    nativeBridge.haptic('light');
    const q = question;
    setQuestion(null);
    setQuestionAnswer('');
    try {
      await agentApi.respondToQuestion({
        sessionId,
        itemId: q.itemId,
        expectedRevision: q.revision,
        ...(optionId ? { optionId } : {}),
        ...(answerText.trim() ? { answers: answerText.trim() } : {}),
        expectedRuntimeFence: fenceRef.current,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to answer question');
    }
  };

  const openVaultModal = async () => {
    setVaultOpen(true);
    setVaultLoading(true);
    try {
      const res = await agentApi.listVaultSessions(
        tab.cwd ? [tab.cwd] : undefined,
        30
      );
      const list = Array.isArray(res)
        ? res
        : Array.isArray((res as { sessions?: unknown[] })?.sessions)
          ? (res as { sessions: unknown[] }).sessions
          : [];
      setVaultSessions(
        list as Array<{
          id: string;
          title?: string;
          agentId?: string;
          updatedAt?: string;
        }>
      );
    } catch {
      setVaultSessions([]);
    } finally {
      setVaultLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full w-full min-h-0 bg-editor-surface overflow-hidden">
      {/* Top Controls Bar */}
      <div className="flex items-center justify-between gap-2 px-3 h-10 border-b border-border bg-sidebar/80 shrink-0 overflow-x-auto orca-scroll select-none">
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="w-6 h-6 rounded-[7px] bg-ai-action/15 border border-ai-action/30 flex items-center justify-center text-ai-action shrink-0">
            <Bot className="w-3.5 h-3.5" />
          </div>
          <select
            aria-label="Select AI Agent"
            value={agentId}
            onChange={(e) => {
              setAgentId(e.target.value);
              setModel('');
            }}
            className="h-7 px-2.5 rounded-[8px] bg-card border border-border text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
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
              className="h-7 px-2.5 rounded-[8px] bg-card border border-border text-xs font-mono text-foreground max-w-[165px] focus:outline-none focus:ring-2 focus:ring-ring/40"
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
            className="h-7 px-2.5 rounded-[8px] bg-card border border-border text-xs text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
          >
            {EFFORTS.map((ef) => (
              <option key={ef} value={ef}>
                Effort: {ef}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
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
          <IconButton
            label="Resume from AI Vault"
            size="xs"
            onClick={() => void openVaultModal()}
          >
            <History className="w-3.5 h-3.5" />
          </IconButton>
          <Button
            size="xs"
            variant="secondary"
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
      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto orca-scroll overscroll-contain p-4 sm:p-5 space-y-3.5"
      >
        <div className="max-w-3xl mx-auto space-y-3.5">
          {error && (
            <ErrorBanner message={error} onDismiss={() => setError(null)} />
          )}

          {loading && turns.length === 0 ? (
            <LoadingState compact label="Loading session transcript…" />
          ) : turns.length === 0 ? (
            <EmptyState
              icon={<Bot className="w-5 h-5 text-ai-action" />}
              title={`Start a ${AGENTS.find((a) => a.id === agentId)?.label ?? agentId} session`}
              description="Structured turns, live tool calls, approvals, and code edits execute directly on your remote Orca host."
            />
          ) : (
            turns.map((turn) => (
              <div
                key={turn.id}
                className={cn(
                  'rounded-[14px] p-3.5 sm:p-4 space-y-2.5',
                  turn.role === 'user'
                    ? 'ml-auto max-w-[85%] bg-surface border border-border [box-shadow:var(--highlight-rim)]'
                    : 'mr-auto w-full orca-card'
                )}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="font-semibold tracking-tight text-foreground">
                    {turn.role === 'user'
                      ? 'You'
                      : AGENTS.find((a) => a.id === agentId)?.label ?? 'Agent'}
                  </span>
                  {turn.streaming && (
                    <span className="inline-flex items-center gap-1.5 text-agent-working font-medium">
                      <StatusDot kind="working" pulse size="xs" />
                      <span>Streaming</span>
                    </span>
                  )}
                </div>

                {turn.text &&
                  (turn.role === 'user' ? (
                    <div className="text-[13.5px] leading-relaxed whitespace-pre-wrap select-text text-foreground">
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

          {/* Tactile Inline Approval Card */}
          {approval && (
            <div className="rounded-[14px] border border-warning/40 bg-warning/10 p-4 space-y-3 animate-orca-in">
              <div className="flex items-center gap-2 text-xs font-semibold text-warning">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  Approval Required
                  {approval.toolName ? `: ${approval.toolName}` : ''}
                </span>
              </div>
              {approval.description && (
                <p className="text-xs text-foreground leading-relaxed">
                  {approval.description}
                </p>
              )}
              {approval.input !== undefined && (
                <pre className="font-mono text-[11px] p-2.5 rounded-[10px] bg-card border border-border overflow-x-auto orca-scroll">
                  {typeof approval.input === 'string'
                    ? approval.input
                    : JSON.stringify(approval.input, null, 2)}
                </pre>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {approval.options.map((opt, idx) => {
                  const isDeny =
                    opt.id.toLowerCase().includes('deny') ||
                    opt.id.toLowerCase().includes('reject') ||
                    opt.label.toLowerCase().includes('deny');
                  return (
                    <Button
                      key={opt.id}
                      size="sm"
                      variant={
                        isDeny
                          ? 'danger'
                          : idx === 0
                            ? 'primary'
                            : 'secondary'
                      }
                      icon={
                        isDeny ? (
                          <X className="w-3.5 h-3.5" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )
                      }
                      onClick={() => void handleApproval(opt.id)}
                    >
                      {opt.label}
                    </Button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tactile Inline Question Card */}
          {question && (
            <div className="rounded-[14px] border border-agent-question/40 bg-agent-question/10 p-4 space-y-3 animate-orca-in">
              <div className="flex items-center gap-2 text-xs font-semibold text-agent-question">
                <HelpCircle className="w-4 h-4 shrink-0" />
                <span>Agent Question</span>
              </div>
              <p className="text-xs text-foreground leading-relaxed">
                {question.prompt}
              </p>
              {question.options.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {question.options.map((opt) => (
                    <Button
                      key={opt.id}
                      size="xs"
                      variant="secondary"
                      onClick={() => void handleAnswerQuestion(opt.label, opt.id)}
                    >
                      {opt.label}
                    </Button>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={questionAnswer}
                  onChange={(e) => setQuestionAnswer(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      void handleAnswerQuestion(questionAnswer);
                    }
                  }}
                  placeholder="Type your answer…"
                  className="flex-1 h-9 px-3 rounded-[10px] bg-card border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                />
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => void handleAnswerQuestion(questionAnswer)}
                >
                  Answer
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Sleek Glass Composer Dock */}
      <div className="p-3 border-t border-border orca-glass shrink-0 relative">
        <div className="max-w-3xl mx-auto relative" ref={slashMenuRef}>
          {slashOpen && (
            <div className="absolute bottom-full left-0 mb-2 w-56 rounded-[12px] orca-popover p-1.5 z-20 max-h-52 overflow-y-auto orca-scroll overscroll-contain animate-orca-in">
              {slashCommands.map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  onClick={() => {
                    setInput((prev) => `${cmd} ${prev.replace(/^\/\S*\s*/, '')}`);
                    setSlashOpen(false);
                    composerRef.current?.focus();
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[8px] font-mono text-xs text-foreground hover-surface cursor-pointer transition-colors"
                >
                  {cmd}
                </button>
              ))}
            </div>
          )}

          <div className="rounded-[14px] orca-card p-2.5 space-y-2 focus-within:border-foreground/30 transition-colors">
            <textarea
              ref={composerRef}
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
              className="w-full resize-none bg-transparent text-[13.5px] leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none max-h-40 orca-scroll px-1"
            />
            <div className="flex items-center justify-between gap-2 pt-0.5">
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
                  onClick={() => {
                    setInput((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}@`);
                    composerRef.current?.focus();
                  }}
                >
                  <AtSign className="w-3.5 h-3.5" />
                </IconButton>
                {sessionId && (
                  <span className="font-mono text-[10px] text-muted-foreground pl-1.5 hidden sm:inline orca-tabular">
                    {sessionId.slice(0, 8)}
                  </span>
                )}
              </div>

              <Button
                size="sm"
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
          <div className="space-y-1.5">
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
                className="w-full text-left px-3.5 py-2.5 rounded-[11px] orca-card orca-interactive-card cursor-pointer flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-foreground truncate">
                    {s.title || `Session ${s.id.slice(0, 8)}`}
                  </div>
                  {s.updatedAt && (
                    <div className="text-[10.5px] text-muted-foreground orca-tabular">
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
