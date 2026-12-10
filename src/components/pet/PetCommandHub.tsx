import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Activity,
  AppWindow,
  Bell,
  Bot,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Cpu,
  ExternalLink,
  EyeOff,
  Heart,
  Inbox,
  ListChecks,
  Loader2,
  MessageSquare,
  Minimize2,
  Monitor,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Terminal,
  Timer,
  Wand2,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import type { PetCharacterId } from '@/state';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, IconButton, SegmentedControl, StatusDot, cn } from '@/components/ui';
import { getEffortsForModel } from '@/state';
import {
  AiModeDropdown,
  AiProviderModelPicker,
} from '@/components/AiRunConfigPicker';
import { PetAvatar, type PetVisualState } from './PetAvatar';
import type {
  FloatingPetSnapshot,
  PetActionHandlers,
  PetHubTabId,
} from './petBridgeTypes';

export interface PetCommandHubProps {
  open: boolean;
  initialTab?: PetHubTabId;
  petState: PetVisualState;
  snapshot: FloatingPetSnapshot;
  handlers: PetActionHandlers;
  alignHorizontal: 'left' | 'right';
  alignVertical: 'above' | 'below';
  detached?: boolean;
  onClose: () => void;
}

const CHARACTER_LIST: Array<{ id: PetCharacterId; label: string }> = [
  { id: 'orca', label: 'Orca' },
  { id: 'claudino', label: 'Claudino' },
  { id: 'codex-bot', label: 'Codex Bot' },
  { id: 'gremlin', label: 'Gremlin' },
];

function formatTimer(sec: number): string {
  const m = Math.floor(Math.max(0, sec) / 60);
  const s = Math.max(0, sec) % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function PetCommandHub({
  open,
  initialTab = 'chat',
  petState,
  snapshot,
  handlers,
  alignHorizontal,
  alignVertical,
  detached = false,
  onClose,
}: PetCommandHubProps) {
  const [tab, setTab] = useState<PetHubTabId>(initialTab);
  const [chatDraft, setChatDraft] = useState('');
  const [questionDraft, setQuestionDraft] = useState('');
  const [inlineReplyByItem, setInlineReplyByItem] = useState<Record<string, string>>({});
  const [answeringItemId, setAnsweringItemId] = useState<string | null>(null);
  const [refineRough, setRefineRough] = useState('');
  const [refineProvider, setRefineProvider] = useState('claude');
  const [refineModel, setRefineModel] = useState('claude-sonnet-5-5');
  const [refineOut, setRefineOut] = useState('');
  const [refineAssumptions, setRefineAssumptions] = useState<string[]>([]);
  const [refineTweak, setRefineTweak] = useState('');
  const [refining, setRefining] = useState(false);
  const [refineCopied, setRefineCopied] = useState(false);
  const [refineErr, setRefineErr] = useState<string | null>(null);
  const [testNotifStatus, setTestNotifStatus] = useState<string | null>(null);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const chatInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open || tab !== 'chat') return;
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [open, tab, snapshot.chat.messages.length, snapshot.chat.streaming]);

  useEffect(() => {
    if (open && tab === 'chat') {
      const t = window.setTimeout(() => chatInputRef.current?.focus(), 60);
      return () => window.clearTimeout(t);
    }
  }, [open, tab]);

  // Keep the hub inside the viewport: flip to the roomier side and cap height (content scrolls inside).
  const rootRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ v: 'above' | 'below'; maxH: number } | null>(null);
  useLayoutEffect(() => {
    // The native floating window is sized around the hub by the NSPanel layout, so only clamp in-app.
    if (!open || detached || document.documentElement.classList.contains('orca-floating-pet-root')) return;
    const measure = () => {
      const anchor = rootRef.current?.parentElement;
      if (!anchor) return;
      const r = anchor.getBoundingClientRect();
      const margin = 12;
      const above = r.top - margin - 10;
      const below = window.innerHeight - r.bottom - margin - 10;
      const want = alignVertical;
      const preferred = want === 'above' ? above : below;
      const other = want === 'above' ? below : above;
      const v = preferred >= 360 || preferred >= other ? want : want === 'above' ? 'below' : 'above';
      setFit({ v, maxH: Math.max(220, Math.min(520, v === 'above' ? above : below)) });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open, detached, alignVertical]);

  if (!open) return null;

  const { petSettings, attentionItems, notifications, chat, vitals, timer, worktrees } = snapshot;
  const level = Math.floor((petSettings.xp || 0) / 100) + 1;
  const xpInLevel = (petSettings.xp || 0) % 100;
  const waitingCount = attentionItems.filter((i) => i.kind === 'waiting').length;
  const workingCount = attentionItems.filter((i) => i.kind === 'working').length;
  const unreadNotifCount = notifications.filter((n) => !n.read).length;

  const handleSend = () => {
    const clean = chatDraft.trim();
    if (!clean) return;
    setChatDraft('');
    void handlers.onSendChat(clean, chat.worktreeId, chat.agentId);
  };

  const handleRunRefine = async (tweak?: string) => {
    const rough = refineRough.trim();
    if (!rough) return;
    setRefining(true);
    setRefineErr(null);
    setRefineCopied(false);
    try {
      const res = await handlers.onRefinePrompt(rough, refineModel, tweak);
      if (!res.ok || !res.prompt) {
        setRefineErr(res.error || 'Refinement failed');
        return;
      }
      setRefineOut(res.prompt);
      setRefineAssumptions(res.assumptions ?? []);
      if (tweak) setRefineTweak('');
      await nativeBridge.copyText(res.prompt);
      setRefineCopied(true);
      nativeBridge.haptic('success');
    } finally {
      setRefining(false);
    }
  };

  const handleRefineDraftInline = async () => {
    if (!chatDraft.trim()) {
      setTab('refine');
      return;
    }
    setRefineRough(chatDraft);
    setTab('refine');
    setRefining(true);
    setRefineErr(null);
    setRefineCopied(false);
    try {
      const res = await handlers.onRefinePrompt(chatDraft, refineModel);
      if (!res.ok || !res.prompt) {
        setRefineErr(res.error || 'Refinement failed');
        return;
      }
      setRefineOut(res.prompt);
      setRefineAssumptions(res.assumptions ?? []);
      await nativeBridge.copyText(res.prompt);
      setRefineCopied(true);
      nativeBridge.haptic('success');
    } finally {
      setRefining(false);
    }
  };

  const horizontalClass = alignHorizontal === 'right' ? 'right-0' : 'left-0';
  const verticalClass = (fit?.v ?? alignVertical) === 'above' ? 'bottom-full mb-2.5' : 'top-full mt-2.5';

  return (
    <div
      ref={rootRef}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      className={cn(
        'z-50 w-[min(410px,calc(100vw-1rem))] rounded-[16px] orca-popover overflow-hidden flex flex-col animate-orca-in',
        detached ? 'relative' : cn('absolute', horizontalClass, verticalClass)
      )}
      style={detached ? { width: 400, maxHeight: 500 } : { maxHeight: fit?.maxH ?? 520 }}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-border bg-sidebar/80 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 flex items-center justify-center shrink-0">
            <PetAvatar character={petSettings.character} state={petState} size={28} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-foreground">Nexora Companion</span>
              <Badge variant="ai" className="text-[9.5px]">
                Lv.{level}
              </Badge>
              {timer.running && (
                <Badge variant="warning" className="font-mono text-[9.5px]">
                  {formatTimer(timer.remainingSec)}
                </Badge>
              )}
            </div>
            <div className="text-[10.5px] text-muted-foreground truncate">
              {waitingCount > 0
                ? `${waitingCount} agent${waitingCount === 1 ? '' : 's'} waiting for you`
                : workingCount > 0 || chat.streaming
                  ? `${Math.max(1, workingCount)} agent running remotely`
                  : vitals.connected
                    ? `${vitals.hostLabel} · Connected`
                    : 'Offline — open Nexora to reconnect'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {nativeBridge.isNativeMac && (
            <IconButton
              label="Open main Nexora window"
              size="xs"
              onClick={() => handlers.onOpenMainWindow()}
            >
              <AppWindow className="w-3.5 h-3.5" />
            </IconButton>
          )}
          <IconButton label="High-five pet (+5 XP)" size="xs" onClick={handlers.onPetCompanion}>
            <Heart className="w-3.5 h-3.5 text-rose-400" />
          </IconButton>
          <IconButton
            label="Minimize pet to corner pill"
            size="xs"
            onClick={() => {
              handlers.onUpdatePetSettings({ peekMinimized: true });
              onClose();
            }}
          >
            <Minimize2 className="w-3.5 h-3.5" />
          </IconButton>
          <IconButton label="Close companion hub" size="xs" onClick={onClose}>
            <X className="w-3.5 h-3.5" />
          </IconButton>
        </div>
      </div>

      {/* 5-Tab Bar */}
      <div className="px-2.5 py-2 border-b border-border/70 bg-card/70 shrink-0">
        <SegmentedControl<PetHubTabId>
          size="sm"
          value={tab}
          onChange={(next) => {
            setTab(next);
            if (next === 'inbox' && unreadNotifCount > 0) {
              handlers.onMarkNotificationsRead();
            }
            if (next === 'actions') {
              handlers.onRefreshVitals();
            }
          }}
          options={[
            {
              value: 'chat',
              label: chat.streaming ? 'Chat •' : 'Chat',
              icon: <MessageSquare className="w-3 h-3" />,
            },
            {
              value: 'inbox',
              label:
                waitingCount + unreadNotifCount > 0
                  ? `Inbox (${waitingCount + unreadNotifCount})`
                  : 'Inbox',
              icon: <Inbox className="w-3 h-3" />,
            },
            { value: 'actions', label: 'Run', icon: <Zap className="w-3 h-3" /> },
            { value: 'refine', label: 'Refine', icon: <Wand2 className="w-3 h-3" /> },
            { value: 'companion', label: 'Pet', icon: <Sparkles className="w-3 h-3" /> },
          ]}
        />
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* ==================== TAB 1: LIVE PET CHAT ==================== */}
        {tab === 'chat' && (
          <div className="flex-1 min-h-0 flex flex-col">
            {/* Compact Context Strip — Unified Provider/Model/Effort Popover + Mode */}
            {(() => {
              const petModels = snapshot.modelsByProvider?.[chat.agentId] ?? [];
              const petModelObj =
                petModels.find((m) => m.id === chat.model) ??
                petModels.find((m) => m.isDefault);
              return (
                <div className="px-3 py-2 border-b border-border/60 bg-surface/40 shrink-0 space-y-1.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <select
                        aria-label="Chat worktree"
                        value={chat.worktreeId ?? ''}
                        onChange={(e) =>
                          handlers.onSelectChatContext(e.target.value || null, chat.agentId)
                        }
                        className="h-6 px-1.5 rounded-[6px] bg-card border border-border text-[10.5px] font-mono text-foreground max-w-[120px] truncate"
                      >
                        {worktrees.length === 0 && <option value="">No worktree</option>}
                        {worktrees.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.repoName ? `${w.repoName} / ${w.label}` : w.label}
                          </option>
                        ))}
                      </select>
                      <AiProviderModelPicker
                        variant="compact"
                        providerId={chat.agentId}
                        providerLocked={Boolean(chat.sessionId)}
                        onProviderChange={(nextAgent) =>
                          handlers.onSelectChatContext(chat.worktreeId, nextAgent)
                        }
                        model={chat.model}
                        onModelChange={(nextModel) =>
                          void handlers.onUpdateChatConfig({ model: nextModel })
                        }
                        effort={chat.effort || 'medium'}
                        onEffortChange={(nextEffort) =>
                          void handlers.onUpdateChatConfig({ effort: nextEffort })
                        }
                        effortChoices={getEffortsForModel(petModelObj, 'chat')}
                        surface="chat"
                        providersOverride={snapshot.providers}
                        modelsOverride={petModels}
                        worktreeId={chat.worktreeId ?? undefined}
                        className="min-w-0 flex-1"
                      />
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <AiModeDropdown
                        variant="compact"
                        providerId={chat.agentId}
                        surface="chat"
                        supportsAutoMode={petModelObj?.supportsAutoMode}
                        interactionMode={chat.interactionMode || 'default'}
                        onInteractionModeChange={(next) =>
                          void handlers.onUpdateChatConfig({ interactionMode: next })
                        }
                        permissionMode={chat.permissionMode || 'own'}
                        onPermissionModeChange={(next) =>
                          void handlers.onUpdateChatConfig({ permissionMode: next })
                        }
                      />
                      <IconButton
                        label="New chat thread"
                        size="xs"
                        onClick={() => handlers.onResetChat(chat.worktreeId, chat.agentId)}
                      >
                        <Plus className="w-3 h-3" />
                      </IconButton>
                      <IconButton
                        label="Open this chat in main Nexora window"
                        size="xs"
                        onClick={() => {
                          handlers.onPopOutChatToMain();
                          onClose();
                        }}
                      >
                        <ExternalLink className="w-3 h-3" />
                      </IconButton>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Live Session Switcher Strip (attach to any active working/waiting remote session!) */}
            {attentionItems.filter((i) => Boolean(i.sessionId)).length > 0 && (
              <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-border/50 bg-sidebar/40 overflow-x-auto orca-scroll shrink-0">
                <span className="text-[9.5px] font-semibold uppercase tracking-wider text-muted-foreground shrink-0">
                  Live:
                </span>
                {attentionItems
                  .filter((i) => Boolean(i.sessionId))
                  .slice(0, 5)
                  .map((item) => {
                    const isAttached = chat.sessionId === item.sessionId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handlers.onAttachSessionInPet(item)}
                        className={cn(
                          'h-6 px-2 rounded-full border text-[10.5px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors max-w-[170px]',
                          isAttached
                            ? 'bg-card border-foreground/45 text-foreground shadow-xs'
                            : 'bg-surface/60 border-border text-muted-foreground hover:text-foreground hover:bg-surface'
                        )}
                      >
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
                        <span className="truncate">{item.title}</span>
                      </button>
                    );
                  })}
              </div>
            )}

            {/* Messages */}
            <div
              ref={chatScrollRef}
              className="flex-1 min-h-0 overflow-y-auto orca-scroll p-3 space-y-2.5 max-h-[260px]"
            >
              {chat.messages.length === 0 ? (
                <div className="py-6 text-center space-y-2">
                  <Bot className="w-6 h-6 text-ai-action mx-auto opacity-85" />
                  <div className="text-xs font-medium text-foreground">
                    Chat directly from your Desktop Pet
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-relaxed px-4">
                    Ask {chat.agentId} anything about your remote workspace without opening the main Nexora app.
                  </p>
                </div>
              ) : (
                chat.messages.map((m) =>
                  m.role === 'status' ? (
                    <div
                      key={m.id}
                      className="flex items-center gap-1.5 text-[10.5px] font-mono text-muted-foreground px-2 py-1 rounded-md bg-surface/50 border border-border/50"
                    >
                      <Terminal className="w-3 h-3 shrink-0 opacity-75" />
                      <span className="truncate">{m.text}</span>
                    </div>
                  ) : (
                    <div
                      key={m.id}
                      className={cn(
                        'rounded-[11px] px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words select-text',
                        m.role === 'user'
                          ? 'bg-primary text-primary-foreground ml-8'
                          : 'bg-surface border border-border/80 text-foreground mr-4'
                      )}
                    >
                      {m.text}
                    </div>
                  )
                )
              )}

              {/* Inline Approval Card */}
              {chat.pendingApproval && (
                <div className="rounded-[12px] border border-warning/40 bg-warning/10 p-2.5 space-y-2">
                  <div className="text-[11px] font-semibold text-warning">
                    Approval Needed · {chat.pendingApproval.title}
                  </div>
                  <div className="text-[11px] font-mono text-foreground/90 whitespace-pre-wrap break-all">
                    {chat.pendingApproval.summary}
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {chat.pendingApproval.options.map((opt) => (
                      <Button
                        key={opt.id}
                        size="xs"
                        variant={
                          opt.intent === 'reject_once' ||
                          opt.intent === 'reject_always' ||
                          opt.intent === 'deny'
                            ? 'danger'
                            : 'primary'
                        }
                        onClick={() =>
                          void handlers.onRespondApproval(
                            chat.pendingApproval!.itemId,
                            chat.pendingApproval!.revision,
                            opt.id
                          )
                        }
                      >
                        {opt.label}
                      </Button>
                    ))}
                  </div>
                </div>
              )}

              {/* Inline Question Card */}
              {chat.pendingQuestion && (
                <div className="rounded-[12px] border border-ai-action/40 bg-ai-action/10 p-2.5 space-y-2">
                  <div className="text-[11px] font-semibold text-ai-action">
                    Agent Question
                  </div>
                  <div className="text-xs text-foreground">{chat.pendingQuestion.prompt}</div>
                  {chat.pendingQuestion.options.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {chat.pendingQuestion.options.map((opt) => (
                        <Button
                          key={opt.id}
                          size="xs"
                          variant="secondary"
                          onClick={() =>
                            void handlers.onRespondQuestion(
                              chat.pendingQuestion!.itemId,
                              chat.pendingQuestion!.revision,
                              chat.pendingQuestion!.questionId,
                              opt.label,
                              opt.id
                            )
                          }
                        >
                          {opt.label}
                        </Button>
                      ))}
                    </div>
                  )}
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={questionDraft}
                      onChange={(e) => setQuestionDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && questionDraft.trim()) {
                          e.preventDefault();
                          const ans = questionDraft.trim();
                          setQuestionDraft('');
                          void handlers.onRespondQuestion(
                            chat.pendingQuestion!.itemId,
                            chat.pendingQuestion!.revision,
                            chat.pendingQuestion!.questionId,
                            ans
                          );
                        }
                      }}
                      placeholder="Or type custom answer…"
                      className="flex-1 h-7 px-2 rounded-[7px] bg-card border border-border text-[11px] text-foreground"
                    />
                    <Button
                      size="xs"
                      variant="primary"
                      disabled={!questionDraft.trim()}
                      onClick={() => {
                        const ans = questionDraft.trim();
                        if (!ans) return;
                        setQuestionDraft('');
                        void handlers.onRespondQuestion(
                          chat.pendingQuestion!.itemId,
                          chat.pendingQuestion!.revision,
                          chat.pendingQuestion!.questionId,
                          ans
                        );
                      }}
                    >
                      Reply
                    </Button>
                  </div>
                </div>
              )}

              {chat.streaming && (
                <div className="flex items-center gap-2 text-[11px] text-muted-foreground px-1">
                  <StatusDot kind="working" pulse size="xs" />
                  <span>{chat.agentId} is thinking…</span>
                </div>
              )}

              {chat.error && (
                <div className="rounded-[9px] border border-destructive/35 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
                  {chat.error}
                </div>
              )}
            </div>

            {/* Pet Chat Composer */}
            <div className="p-2.5 border-t border-border bg-sidebar/60 shrink-0">
              <div className="rounded-[11px] border border-border bg-card flex flex-col focus-within:ring-2 focus-within:ring-ring/35">
                <textarea
                  ref={chatInputRef}
                  rows={2}
                  value={chatDraft}
                  onChange={(e) => setChatDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  placeholder={`Message ${chat.agentId}… (⏎ to send)`}
                  className="w-full bg-transparent px-2.5 pt-2 pb-1 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none resize-none max-h-24 orca-scroll"
                />
                <div className="flex items-center justify-between gap-1.5 px-2 pb-1.5">
                  <IconButton
                    label="Refine prompt & copy to clipboard"
                    size="xs"
                    onClick={() => void handleRefineDraftInline()}
                  >
                    <Wand2 className="w-3.5 h-3.5 text-ai-action" />
                  </IconButton>
                  <div className="flex items-center gap-1.5">
                    {chat.streaming && (
                      <Button
                        size="xs"
                        variant="danger"
                        icon={<Square className="w-3 h-3" />}
                        onClick={() => void handlers.onCancelChat()}
                      >
                        Stop
                      </Button>
                    )}
                    <Button
                      size="xs"
                      variant="primary"
                      disabled={!chatDraft.trim()}
                      icon={<Send className="w-3 h-3" />}
                      onClick={handleSend}
                    >
                      Send
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ==================== TAB 2: INBOX & NOTIFICATIONS ==================== */}
        {tab === 'inbox' && (
          <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-3 space-y-3.5 max-h-[380px]">
            {/* Live Agents */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground px-0.5">
                <span>Live Agents ({attentionItems.length})</span>
                <Button
                  size="xs"
                  variant="ghost"
                  icon={<Bell className="w-3 h-3" />}
                  onClick={() => {
                    void Promise.resolve(handlers.onSendTestNotification()).then((ok) => {
                      setTestNotifStatus(
                        ok === false
                          ? 'Enable Nexora notifications in macOS System Settings'
                          : 'OS notification sent!'
                      );
                      window.setTimeout(() => setTestNotifStatus(null), 3000);
                    });
                  }}
                >
                  Test Alert
                </Button>
              </div>
              {testNotifStatus && (
                <div className="px-2.5 py-1.5 rounded-[8px] bg-ai-action/10 border border-ai-action/30 text-[11px] text-ai-action">
                  {testNotifStatus}
                </div>
              )}

              {attentionItems.length === 0 ? (
                <div className="py-5 text-center space-y-1.5 rounded-[11px] border border-border/70 bg-surface/40">
                  <CheckCircle2 className="w-5 h-5 text-success mx-auto opacity-85" />
                  <div className="text-xs font-medium text-foreground">All agents caught up</div>
                  <p className="text-[10.5px] text-muted-foreground">
                    Waiting approvals, active working sessions & finished runs appear here live.
                  </p>
                </div>
              ) : (
                attentionItems.map((item) => {
                  const replyVal = inlineReplyByItem[item.id] ?? '';
                  const busy = answeringItemId === item.id;
                  const sendInlineAnswer = async (ans: string) => {
                    if (!ans.trim()) return;
                    setAnsweringItemId(item.id);
                    try {
                      await handlers.onAnswerAttentionItem(item, ans);
                      setInlineReplyByItem((prev) => ({ ...prev, [item.id]: '' }));
                    } finally {
                      setAnsweringItemId(null);
                    }
                  };

                  return (
                    <div
                      key={item.id}
                      className={cn(
                        'p-2.5 rounded-[11px] border space-y-2',
                        item.kind === 'waiting'
                          ? 'border-warning/40 bg-warning/8'
                          : item.kind === 'working'
                            ? 'border-ai-action/30 bg-surface/65'
                            : 'border-border bg-surface/55'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          <div className="mt-1">
                            <StatusDot
                              kind={
                                item.kind === 'waiting'
                                  ? 'question'
                                  : item.kind === 'working'
                                    ? 'working'
                                    : 'connected'
                              }
                              pulse={item.kind !== 'done'}
                              size="sm"
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-foreground truncate">
                              {item.title}
                            </div>
                            <div className="text-[10.5px] text-muted-foreground line-clamp-2 mt-0.5">
                              {item.waitingPrompt || item.subtitle}
                            </div>
                          </div>
                        </div>
                        <Badge
                          variant={
                            item.kind === 'waiting'
                              ? 'warning'
                              : item.kind === 'working'
                                ? 'ai'
                                : 'success'
                          }
                        >
                          {item.kind === 'waiting'
                            ? 'Needs You'
                            : item.kind === 'working'
                              ? 'Working'
                              : 'Done'}
                        </Badge>
                      </div>

                      {/* Direct Answer Controls right inside the Pet when input is needed */}
                      {item.kind === 'waiting' && item.canAnswerInPet && (
                        <div className="space-y-1.5 pt-1 border-t border-border/50">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {item.waitingKind === 'approval' && (
                              <>
                                <Button
                                  size="xs"
                                  variant="primary"
                                  loading={busy}
                                  onClick={() => void sendInlineAnswer('__approve__')}
                                >
                                  Approve
                                </Button>
                                <Button
                                  size="xs"
                                  variant="danger"
                                  disabled={busy}
                                  onClick={() => void sendInlineAnswer('__deny__')}
                                >
                                  Decline
                                </Button>
                              </>
                            )}
                            {item.waitingKind === 'terminal' && (
                              <>
                                <Button
                                  size="xs"
                                  variant="primary"
                                  loading={busy}
                                  onClick={() => void sendInlineAnswer('y')}
                                >
                                  Send Yes (y)
                                </Button>
                                <Button
                                  size="xs"
                                  variant="danger"
                                  disabled={busy}
                                  onClick={() => void sendInlineAnswer('n')}
                                >
                                  Send No (n)
                                </Button>
                              </>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={replyVal}
                              onChange={(e) =>
                                setInlineReplyByItem((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && replyVal.trim()) {
                                  e.preventDefault();
                                  void sendInlineAnswer(replyVal);
                                }
                              }}
                              placeholder={
                                item.terminalId
                                  ? 'Send reply to CLI terminal…'
                                  : 'Answer directly from pet…'
                              }
                              className="flex-1 h-7 px-2 rounded-[7px] bg-card border border-border text-[11px] text-foreground placeholder:text-muted-foreground"
                            />
                            <Button
                              size="xs"
                              variant="primary"
                              disabled={busy || !replyVal.trim()}
                              icon={<Send className="w-3 h-3" />}
                              onClick={() => void sendInlineAnswer(replyVal)}
                            >
                              Send
                            </Button>
                          </div>
                        </div>
                      )}

                      {/* Session Actions: Inspect/Chat in Pet OR Open in Main App */}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {item.sessionId && (
                          <Button
                            size="xs"
                            variant="secondary"
                            icon={<MessageSquare className="w-3 h-3 text-ai-action" />}
                            onClick={() => {
                              handlers.onAttachSessionInPet(item);
                              setTab('chat');
                            }}
                          >
                            {item.kind === 'waiting' ? 'Answer in Pet Chat' : 'Watch in Pet'}
                          </Button>
                        )}
                        <Button
                          size="xs"
                          variant="ghost"
                          icon={<ExternalLink className="w-3 h-3" />}
                          onClick={() => {
                            handlers.onJumpToItem(item);
                            onClose();
                          }}
                        >
                          Open Session
                        </Button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Notification History */}
            <div className="space-y-1.5 pt-2 border-t border-border/70">
              <div className="flex items-center justify-between gap-2 px-0.5">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Recent Alerts ({notifications.length})
                </span>
                <div className="flex items-center gap-2">
                  {notifications.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handlers.onClearAllNotifications()}
                      className="text-[10.5px] text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      Clear all
                    </button>
                  )}
                  <label className="inline-flex items-center gap-1.5 text-[10.5px] text-muted-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={petSettings.nativeNotifications}
                      onChange={(e) =>
                        handlers.onUpdatePetSettings({ nativeNotifications: e.target.checked })
                      }
                      className="accent-foreground"
                    />
                    <span>OS Banners</span>
                  </label>
                </div>
              </div>
              {notifications.length === 0 ? (
                <div className="text-[11px] text-muted-foreground px-1 py-2">
                  No alerts yet this session.
                </div>
              ) : (
                notifications.slice(0, 8).map((n) => (
                  <div
                    key={n.id}
                    className="px-2.5 py-2 rounded-[9px] bg-surface/45 border border-border/60 text-xs space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground truncate">{n.title}</span>
                      <span className="text-[9.5px] font-mono text-muted-foreground shrink-0">
                        {new Date(n.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <div className="text-[10.5px] text-muted-foreground truncate">{n.body}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB 3: ACTIONS & HOST VITALS ==================== */}
        {tab === 'actions' && (
          <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-3 space-y-3 max-h-[380px]">
            {/* Remote Host Vitals Strip */}
            <div className="p-2.5 rounded-[11px] bg-surface/60 border border-border flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <StatusDot kind={vitals.connected ? 'connected' : 'error'} size="xs" />
                  <span className="truncate">{vitals.hostLabel}</span>
                </div>
                <div className="text-[10.5px] text-muted-foreground font-mono mt-0.5">
                  {vitals.ramUsedLabel ? `RAM ${vitals.ramUsedLabel}` : 'Remote Host'}
                  {typeof vitals.activeTerminals === 'number'
                    ? ` · ${vitals.activeTerminals} PTYs`
                    : ''}
                </div>
              </div>
              <IconButton label="Refresh host vitals" size="xs" onClick={handlers.onRefreshVitals}>
                <RefreshCw className="w-3.5 h-3.5" />
              </IconButton>
            </div>

            {/* Quick Launch Grid */}
            <div className="grid grid-cols-2 gap-1.5">
              {[
                {
                  label: 'New Terminal',
                  desc: 'Remote PTY',
                  icon: <Terminal className="w-3.5 h-3.5 text-foreground" />,
                  action: () => {
                    handlers.onLaunchNewTerminal();
                    onClose();
                  },
                },
                {
                  label: 'Full Agent Chat',
                  desc: 'Open in Nexora',
                  icon: <Bot className="w-3.5 h-3.5 text-ai-action" />,
                  action: () => {
                    handlers.onLaunchNewMainChat();
                    onClose();
                  },
                },
                {
                  label: 'Plans Board',
                  desc: 'Work items & runs',
                  icon: <ListChecks className="w-3.5 h-3.5 text-emerald-400" />,
                  action: () => {
                    handlers.onLaunchView('fork:plans');
                    onClose();
                  },
                },
                {
                  label: 'Orchestra',
                  desc: 'Multi-agent runs',
                  icon: <Workflow className="w-3.5 h-3.5 text-sky-400" />,
                  action: () => {
                    handlers.onLaunchView('fork:orchestra');
                    onClose();
                  },
                },
                {
                  label: 'Activity Monitor',
                  desc: 'CPU, RAM & ports',
                  icon: <Activity className="w-3.5 h-3.5 text-amber-400" />,
                  action: () => {
                    handlers.onLaunchView('monitor');
                    onClose();
                  },
                },
                {
                  label: 'AI Usage',
                  desc: 'Quotas & accounts',
                  icon: <Cpu className="w-3.5 h-3.5 text-rose-400" />,
                  action: () => {
                    handlers.onLaunchView('fork:usage');
                    onClose();
                  },
                },
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={item.action}
                  className="p-2.5 rounded-[11px] border border-border bg-surface/50 hover:bg-surface text-left transition-colors cursor-pointer flex items-start gap-2"
                >
                  <div className="mt-0.5 shrink-0">{item.icon}</div>
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-semibold text-foreground truncate">
                      {item.label}
                    </div>
                    <div className="text-[10px] text-muted-foreground truncate">{item.desc}</div>
                  </div>
                </button>
              ))}
            </div>

            {/* Host Quick Commands */}
            {vitals.quickCommands.length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-border/70">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground px-0.5">
                  Host Quick Commands
                </div>
                <div className="space-y-1">
                  {vitals.quickCommands.map((cmd) => (
                    <button
                      key={cmd.id}
                      type="button"
                      onClick={() => {
                        handlers.onLaunchNewTerminal(cmd.command);
                        onClose();
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-[9px] border border-border/80 bg-surface/40 hover:bg-surface flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="text-xs font-medium text-foreground truncate">
                        {cmd.title}
                      </span>
                      <span className="text-[10px] font-mono text-muted-foreground truncate max-w-[140px]">
                        {cmd.command}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* macOS Window Mode Controls */}
            {nativeBridge.isNativeMac && (
              <div className="flex items-center gap-2 pt-2 border-t border-border/70">
                <Button
                  size="xs"
                  variant="secondary"
                  className="flex-1"
                  icon={<AppWindow className="w-3 h-3" />}
                  onClick={() => handlers.onOpenMainWindow()}
                >
                  Show Nexora App
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  className="flex-1"
                  icon={<EyeOff className="w-3 h-3" />}
                  onClick={() => handlers.onHideMainWindow()}
                >
                  Hide Main App
                </Button>
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 4: PROMPT REFINER ==================== */}
        {tab === 'refine' && (
          <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-3 space-y-2.5 max-h-[380px]">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] text-muted-foreground">
                Refines against active repo & auto-copies to clipboard.
              </div>
              <AiProviderModelPicker
                variant="compact"
                providerId={refineProvider}
                onProviderChange={(next) => {
                  setRefineProvider(next);
                  const first = snapshot.modelsByProvider?.[next]?.[0]?.id;
                  if (first) setRefineModel(first);
                }}
                model={refineModel}
                onModelChange={(m) => setRefineModel(m || 'claude-sonnet-5-5')}
                allowHostDefaultModel={false}
                providersOverride={snapshot.providers}
                modelsOverride={snapshot.modelsByProvider?.[refineProvider]}
              />
            </div>

            <textarea
              rows={3}
              value={refineRough}
              onChange={(e) => setRefineRough(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleRunRefine();
                }
              }}
              placeholder="Type your rough prompt… (⌘⏎ to refine & copy)"
              className="w-full rounded-[10px] bg-surface border border-border px-2.5 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35 resize-none"
            />

            <div className="flex items-center justify-end">
              <Button
                size="xs"
                variant="primary"
                disabled={refining || !refineRough.trim()}
                icon={
                  refining ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )
                }
                onClick={() => void handleRunRefine()}
              >
                {refining ? 'Refining…' : 'Refine & Copy'}
              </Button>
            </div>

            {refineErr && (
              <div className="rounded-[9px] border border-destructive/35 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
                {refineErr}
              </div>
            )}

            {refineOut && (
              <div className="space-y-2 pt-2 border-t border-border/70">
                {refineCopied && (
                  <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-[8px] bg-success/12 border border-success/30 text-[11px] text-success font-medium">
                    <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>Copied to clipboard (⌘V)</span>
                  </div>
                )}
                <div className="max-h-36 overflow-y-auto orca-scroll rounded-[10px] bg-surface border border-border p-2.5 text-[11.5px] leading-relaxed text-foreground whitespace-pre-wrap select-text">
                  {refineOut}
                </div>
                {refineAssumptions.length > 0 && (
                  <div className="text-[10px] text-muted-foreground">
                    Assumptions: {refineAssumptions.join(' · ')}
                  </div>
                )}
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={
                      refineCopied ? (
                        <Check className="w-3 h-3 text-success" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )
                    }
                    onClick={() => {
                      void nativeBridge.copyText(refineOut);
                      setRefineCopied(true);
                    }}
                  >
                    Copy
                  </Button>
                  <Button
                    size="xs"
                    variant="primary"
                    icon={<Send className="w-3 h-3" />}
                    onClick={() => {
                      setChatDraft(refineOut);
                      setTab('chat');
                    }}
                  >
                    Use in Pet Chat
                  </Button>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={refineTweak}
                    onChange={(e) => setRefineTweak(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && refineTweak.trim()) {
                        e.preventDefault();
                        void handleRunRefine(refineTweak);
                      }
                    }}
                    placeholder="Quick tweak…"
                    className="flex-1 h-7 px-2 rounded-[7px] bg-surface border border-border text-[11px] text-foreground"
                  />
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={refining || !refineTweak.trim()}
                    onClick={() => void handleRunRefine(refineTweak)}
                  >
                    Apply
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 5: COMPANION & FOCUS TIMER ==================== */}
        {tab === 'companion' && (
          <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-3 space-y-3 max-h-[380px]">
            {/* Focus / Pomodoro Timer */}
            <div className="p-3 rounded-[12px] bg-surface/65 border border-border space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Timer className="w-3.5 h-3.5 text-ai-action" />
                  <span>{timer.mode === 'focus' ? 'Focus Timer' : 'Break Timer'}</span>
                </div>
                <span className="font-mono text-sm font-bold text-foreground orca-tabular">
                  {formatTimer(timer.remainingSec)}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <Button
                  size="xs"
                  variant={timer.running ? 'secondary' : 'primary'}
                  icon={timer.running ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  onClick={() => handlers.onTimerAction('toggle')}
                >
                  {timer.running ? 'Pause' : 'Start'}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => handlers.onTimerAction('start-focus', 25)}
                >
                  25m Focus
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => handlers.onTimerAction('start-break', 5)}
                >
                  5m Break
                </Button>
                <IconButton
                  label="Reset timer"
                  size="xs"
                  onClick={() => handlers.onTimerAction('reset')}
                >
                  <RotateCcw className="w-3 h-3" />
                </IconButton>
              </div>
            </div>

            {/* XP Bar */}
            <div className="p-3 rounded-[12px] bg-surface/55 border border-border space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-foreground">
                  Level {level} · {petSettings.xp} XP
                </span>
                <span className="text-[10.5px] text-muted-foreground">
                  {petSettings.petsCount} high-fives
                </span>
              </div>
              <div className="h-2 rounded-full bg-background overflow-hidden border border-border/60">
                <div
                  className="h-full rounded-full bg-ai-action transition-all duration-300"
                  style={{ width: `${xpInLevel}%` }}
                />
              </div>
            </div>

            {/* Character Picker */}
            <div className="grid grid-cols-4 gap-1.5">
              {CHARACTER_LIST.map((ch) => {
                const active = petSettings.character === ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => {
                      nativeBridge.haptic('light');
                      handlers.onUpdatePetSettings({ character: ch.id });
                    }}
                    className={cn(
                      'p-2 rounded-[10px] border flex flex-col items-center gap-1 cursor-pointer transition-colors',
                      active
                        ? 'bg-card border-foreground/45 shadow-xs'
                        : 'bg-surface/40 border-border hover:bg-surface'
                    )}
                  >
                    <PetAvatar character={ch.id} state="idle" size={32} />
                    <span className="text-[10px] font-medium text-foreground truncate w-full text-center">
                      {ch.label}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* macOS Floating Desktop Toggle */}
            {nativeBridge.isNativeMac && (
              <div className="flex items-center justify-between gap-2 text-xs px-0.5">
                <div className="flex items-center gap-1.5 text-foreground">
                  <Monitor className="w-3.5 h-3.5 text-ai-action" />
                  <span>Float Across macOS Desktop</span>
                </div>
                <input
                  type="checkbox"
                  checked={petSettings.floatingDesktop}
                  onChange={(e) =>
                    handlers.onUpdatePetSettings({ floatingDesktop: e.target.checked })
                  }
                  className="accent-foreground cursor-pointer"
                />
              </div>
            )}

            {/* Size & Toggles */}
            <div className="flex items-center justify-between gap-2 text-xs px-0.5">
              <span className="text-muted-foreground">Pet Size</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={64}
                  max={148}
                  step={4}
                  value={petSettings.size}
                  onChange={(e) =>
                    handlers.onUpdatePetSettings({ size: Number(e.target.value) })
                  }
                  className="w-24 accent-foreground"
                />
                <span className="font-mono text-[11px] w-9 text-right">{petSettings.size}px</span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/70">
              <Button
                size="xs"
                variant="secondary"
                icon={<Heart className="w-3 h-3 text-rose-400" />}
                onClick={handlers.onPetCompanion}
              >
                High-Five
              </Button>
              <Button
                size="xs"
                variant="ghost"
                icon={<EyeOff className="w-3 h-3" />}
                onClick={() => {
                  handlers.onUpdatePetSettings({ enabled: false });
                  onClose();
                }}
              >
                Hide Pet
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
