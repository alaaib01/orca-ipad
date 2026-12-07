import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  agentApi,
  forkApi,
  monitorApi,
  settingsApi,
  type AgentJournalRenderItem,
} from '@/rpc';
import type { RpcSubscriptionHandle } from '@/protocol/rpc-client';
import {
  resolveWorktreeSelector,
  useConnectionStore,
  useUiStore,
  useWorkbenchStore,
  useWorkspaceStore,
  type DesktopPetSettings,
  type TopLevelViewId,
} from '@/state';
import { nativeBridge } from '@/native/bridge';
import { projectJournalItems } from '@/workbench/agent-chat/journalProjection';
import type {
  FloatingPetSnapshot,
  PetActionHandlers,
  PetAttentionItem,
  PetChatMessage,
  PetChatSnapshot,
  PetFocusTimerState,
  PetHostVitals,
  PetNotificationItem,
  PetWorktreeOption,
} from './petBridgeTypes';

function formatBytesShort(bytes?: number): string | undefined {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return undefined;
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
}

export function playPetChime(kind: 'celebrate' | 'waiting' | 'timer') {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes =
      kind === 'celebrate'
        ? [523.25, 659.25, 783.99]
        : kind === 'timer'
          ? [587.33, 783.99, 1046.5]
          : [440, 554.37];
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
    window.setTimeout(() => void ctx.close().catch(() => {}), 800);
  } catch {
    // ignore Web Audio failures
  }
}

export interface PetHostControllerResult {
  snapshot: FloatingPetSnapshot;
  handlers: PetActionHandlers;
  celebrating: boolean;
  hearts: number;
  usingNativeFloatingWindow: boolean;
}

export function usePetHostController(): PetHostControllerResult {
  const theme = useUiStore((s) => s.theme);
  const surfaceStyle = useUiStore((s) => s.appearanceSettings.surfaceStyle);
  const accentColor = useUiStore((s) => s.appearanceSettings.accentColor);
  const petSettings = useUiStore((s) => s.petSettings);
  const updatePetSettings = useUiStore((s) => s.updatePetSettings);
  const addPetXp = useUiStore((s) => s.addPetXp);
  const setActiveView = useUiStore((s) => s.setActiveView);
  const defaultAgent = useUiStore((s) => s.defaultAgent);

  const connectionStatus = useConnectionStore((s) => s.status);
  const pairing = useConnectionStore((s) => s.pairing);

  const repos = useWorkspaceStore((s) => s.repos);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const selectWorktree = useWorkspaceStore((s) => s.selectWorktree);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);

  const panes = useWorkbenchStore((s) => s.panes);
  const setActiveTab = useWorkbenchStore((s) => s.setActiveTab);
  const openTab = useWorkbenchStore((s) => s.openTab);

  const [celebrating, setCelebrating] = useState(false);
  const [hearts, setHearts] = useState(0);
  const [notifications, setNotifications] = useState<PetNotificationItem[]>([]);

  // Mini Pet Chat state
  const [chatSessionId, setChatSessionId] = useState<string | null>(null);
  const [chatWorktreeId, setChatWorktreeId] = useState<string | null>(activeWorktreeId);
  const [chatAgentId, setChatAgentId] = useState<string>(defaultAgent || 'claude');
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatServerWorking, setChatServerWorking] = useState<boolean | null>(null);
  const [optimisticMsgs, setOptimisticMsgs] = useState<PetChatMessage[]>([]);
  const [journalTick, setJournalTick] = useState(0);

  const journalMapRef = useRef<Map<string, AgentJournalRenderItem | Record<string, unknown>>>(
    new Map()
  );
  const chatSubRef = useRef<RpcSubscriptionHandle | null>(null);
  const chatFenceRef = useRef<number | null>(1);

  // Vitals & quick commands
  const [vitals, setVitals] = useState<PetHostVitals>({
    connected: connectionStatus === 'connected',
    hostLabel: pairing?.hostLabel || 'Remote Host',
    quickCommands: [],
  });

  // Focus / Pomodoro timer
  const [timer, setTimer] = useState<PetFocusTimerState>({
    running: false,
    mode: 'focus',
    remainingSec: 25 * 60,
    totalSec: 25 * 60,
  });

  // Keep default chat worktree aligned if unset
  useEffect(() => {
    if (!chatWorktreeId && activeWorktreeId) {
      setChatWorktreeId(activeWorktreeId);
    }
  }, [activeWorktreeId, chatWorktreeId]);

  const repoNameById = useMemo(
    () => new Map(repos.map((r) => [r.id, r.displayName || r.name || r.id])),
    [repos]
  );

  const worktreeOptions = useMemo<PetWorktreeOption[]>(
    () =>
      worktrees.map((wt) => ({
        id: wt.id,
        label: wt.branch || wt.name || wt.id,
        cwd: wt.path || '',
        repoName: wt.repoId ? repoNameById.get(wt.repoId) : undefined,
        agentStatus: wt.agentStatus,
      })),
    [worktrees, repoNameById]
  );

  const selectedChatWorktree = useMemo(() => {
    return (
      worktreeOptions.find((w) => w.id === chatWorktreeId) ??
      worktreeOptions.find((w) => w.id === activeWorktreeId) ??
      worktreeOptions[0] ??
      null
    );
  }, [worktreeOptions, chatWorktreeId, activeWorktreeId]);

  // Build unified live attention items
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
        const isWaiting =
          st === 'question' || st === 'waiting' || st === 'permission' || st === 'blocked';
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

  // Project live Pet Chat journal items
  const chatSnapshot = useMemo<PetChatSnapshot>(() => {
    void journalTick;
    const projection = projectJournalItems(journalMapRef.current.values(), {
      serverWorking: chatServerWorking,
    });

    const messages: PetChatMessage[] = [];
    for (const item of projection.items) {
      if (item.kind === 'message') {
        if (item.role === 'user' || item.role === 'assistant') {
          messages.push({
            id: item.itemId,
            role: item.role,
            text: item.text,
            createdAt: item.observedAt,
          });
        }
      } else if (item.kind === 'tool-call') {
        messages.push({
          id: item.itemId,
          role: 'status',
          toolName: item.name,
          text:
            item.state === 'running'
              ? `Running ${item.name}…`
              : item.state === 'failed'
                ? `${item.name} failed`
                : `Finished ${item.name}`,
          createdAt: item.observedAt,
        });
      }
    }

    // Reconcile optimistic user messages
    const existingUsers = new Set(
      messages.filter((m) => m.role === 'user').map((m) => m.text.trim())
    );
    for (const opt of optimisticMsgs) {
      if (!existingUsers.has(opt.text.trim())) {
        messages.push(opt);
      }
    }

    const firstApproval = projection.pendingApprovals[0] ?? null;
    const firstQuestion = projection.pendingQuestions[0] ?? null;

    return {
      sessionId: chatSessionId,
      worktreeId: selectedChatWorktree?.id ?? null,
      cwd: selectedChatWorktree?.cwd ?? activeWorktreePath ?? '',
      agentId: chatAgentId,
      streaming: projection.streaming,
      error: chatError,
      messages: messages.slice(-40),
      pendingApproval: firstApproval
        ? {
            itemId: firstApproval.itemId,
            revision: firstApproval.revision,
            title: firstApproval.title || firstApproval.toolName || 'Permission Required',
            summary:
              firstApproval.description ||
              firstApproval.decisionReason ||
              'Approve agent action?',
            options:
              firstApproval.options.length > 0
                ? firstApproval.options.map((o) => ({
                    id: o.id,
                    label: o.label,
                    intent: o.intent,
                  }))
                : [
                    { id: 'approve', label: 'Approve', intent: 'allow' },
                    { id: 'deny', label: 'Decline', intent: 'deny' },
                  ],
          }
        : null,
      pendingQuestion: firstQuestion
        ? {
            itemId: firstQuestion.itemId,
            revision: firstQuestion.revision,
            questionId: firstQuestion.questions[0]?.id || 'q1',
            prompt: firstQuestion.questions[0]?.question || firstQuestion.question,
            options: (firstQuestion.questions[0]?.options ?? firstQuestion.options).map((o) => ({
              id: o.id,
              label: o.label,
            })),
          }
        : null,
    };
  }, [
    journalTick,
    chatServerWorking,
    optimisticMsgs,
    chatSessionId,
    selectedChatWorktree,
    activeWorktreePath,
    chatAgentId,
    chatError,
  ]);

  // Subscribe to live Pet Chat session journal
  useEffect(() => {
    chatSubRef.current?.unsubscribe();
    chatSubRef.current = null;
    if (!chatSessionId || connectionStatus !== 'connected') return;

    const handle = agentApi.subscribe(chatSessionId, {
      onData: (rawEv) => {
        if (!rawEv || typeof rawEv !== 'object') return;
        const ev = rawEv as Record<string, unknown>;
        if (typeof ev.runtimeFence === 'number') {
          chatFenceRef.current = ev.runtimeFence;
        }
        const evType = String(ev.type ?? '');
        if (evType === 'snapshot' || evType === 'reset') {
          journalMapRef.current.clear();
          const items = Array.isArray(ev.items) ? ev.items : [];
          for (const it of items) {
            if (it && typeof it === 'object') {
              const id = String((it as Record<string, unknown>).itemId ?? (it as Record<string, unknown>).id ?? Math.random());
              journalMapRef.current.set(id, it as Record<string, unknown>);
            }
          }
          if (typeof ev.working === 'boolean') setChatServerWorking(ev.working);
          setJournalTick((t) => t + 1);
        } else if (evType === 'batch' || evType === 'delta' || evType === 'item') {
          const items = Array.isArray(ev.items)
            ? ev.items
            : ev.item && typeof ev.item === 'object'
              ? [ev.item]
              : [];
          for (const it of items) {
            if (it && typeof it === 'object') {
              const id = String((it as Record<string, unknown>).itemId ?? (it as Record<string, unknown>).id ?? Math.random());
              journalMapRef.current.set(id, it as Record<string, unknown>);
            }
          }
          if (typeof ev.working === 'boolean') setChatServerWorking(ev.working);
          setJournalTick((t) => t + 1);
        } else if (evType === 'status') {
          if (typeof ev.working === 'boolean') setChatServerWorking(ev.working);
          setJournalTick((t) => t + 1);
        } else if (evType === 'end') {
          setChatServerWorking(false);
          setJournalTick((t) => t + 1);
        }
      },
      onError: (err) => {
        setChatError(err instanceof Error ? err.message : 'Pet chat stream error');
      },
    });
    chatSubRef.current = handle;

    return () => {
      handle.unsubscribe();
      if (chatSubRef.current === handle) chatSubRef.current = null;
    };
  }, [chatSessionId, connectionStatus]);

  const pushNotificationRecord = useCallback(
    (item: Omit<PetNotificationItem, 'id' | 'createdAt' | 'read'>, sendOS: boolean) => {
      const id = `pet-notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const entry: PetNotificationItem = {
        ...item,
        id,
        createdAt: Date.now(),
        read: false,
      };
      setNotifications((prev) => [entry, ...prev].slice(0, 30));
      if (sendOS && petSettings.nativeNotifications) {
        void nativeBridge.sendLocalNotification({
          id,
          title: item.title,
          body: item.body,
          worktreeId: item.worktreeId,
          sound: true,
        });
      }
    },
    [petSettings.nativeNotifications]
  );

  // React to live agent status transitions -> OS notifications + celebrate + XP + chime
  const prevWorkingRef = useRef(false);
  const prevWaitingIdsRef = useRef<Set<string>>(new Set());
  const prevDoneIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const working = attentionItems.filter((i) => i.kind === 'working');
    const waiting = attentionItems.filter((i) => i.kind === 'waiting');
    const done = attentionItems.filter((i) => i.kind === 'done');

    const currentWaitingIds = new Set(waiting.map((i) => i.id));
    const currentDoneIds = new Set(done.map((i) => i.id));

    for (const item of waiting) {
      if (!prevWaitingIdsRef.current.has(item.id)) {
        if (petSettings.soundEffects) playPetChime('waiting');
        pushNotificationRecord(
          {
            kind: 'waiting',
            title: `Agent needs input · ${item.title}`,
            body: item.subtitle,
            worktreeId: item.worktreeId,
          },
          true
        );
      }
    }

    for (const item of done) {
      if (!prevDoneIdsRef.current.has(item.id) && prevWorkingRef.current) {
        setCelebrating(true);
        addPetXp(15, false);
        if (petSettings.soundEffects) playPetChime('celebrate');
        pushNotificationRecord(
          {
            kind: 'done',
            title: `Agent finished · ${item.title}`,
            body: 'Ready for your review in Orca.',
            worktreeId: item.worktreeId,
          },
          true
        );
        window.setTimeout(() => setCelebrating(false), 3200);
      }
    }

    prevWorkingRef.current = working.length > 0;
    prevWaitingIdsRef.current = currentWaitingIds;
    prevDoneIdsRef.current = currentDoneIds;
  }, [attentionItems, petSettings.soundEffects, addPetXp, pushNotificationRecord]);

  // Focus / Pomodoro timer tick
  useEffect(() => {
    if (!timer.running) return;
    const id = window.setInterval(() => {
      setTimer((prev) => {
        if (!prev.running) return prev;
        if (prev.remainingSec <= 1) {
          const finishedFocus = prev.mode === 'focus';
          setCelebrating(true);
          window.setTimeout(() => setCelebrating(false), 3200);
          if (finishedFocus) addPetXp(25, false);
          if (petSettings.soundEffects) playPetChime('timer');
          pushNotificationRecord(
            {
              kind: 'timer',
              title: finishedFocus ? 'Focus session complete!' : 'Break finished!',
              body: finishedFocus
                ? 'Great work (+25 XP). Time for a short break.'
                : 'Ready to dive back in?',
            },
            true
          );
          return {
            running: false,
            mode: finishedFocus ? 'break' : 'focus',
            remainingSec: finishedFocus ? 5 * 60 : 25 * 60,
            totalSec: finishedFocus ? 5 * 60 : 25 * 60,
          };
        }
        return { ...prev, remainingSec: prev.remainingSec - 1 };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timer.running, petSettings.soundEffects, addPetXp, pushNotificationRecord]);

  // Fetch remote host vitals & quick commands
  const refreshVitals = useCallback(async () => {
    const base: PetHostVitals = {
      connected: connectionStatus === 'connected',
      hostLabel: pairing?.hostLabel || 'Remote Host',
      quickCommands: vitals.quickCommands,
    };
    if (connectionStatus !== 'connected') {
      setVitals(base);
      return;
    }
    try {
      const [memRaw, cmds] = await Promise.all([
        monitorApi.getMemorySnapshot().catch(() => null),
        settingsApi.getTerminalQuickCommands().catch(() => []),
      ]);
      const mem = memRaw as {
        host?: { usedBytes?: number; totalBytes?: number };
        summary?: { totalRssBytes?: number; terminalCount?: number };
      } | null;
      const ramUsed =
        mem?.host?.usedBytes && mem?.host?.totalBytes
          ? `${formatBytesShort(mem.host.usedBytes)} / ${formatBytesShort(mem.host.totalBytes)}`
          : formatBytesShort(mem?.summary?.totalRssBytes);
      setVitals({
        connected: true,
        hostLabel: pairing?.hostLabel || 'Remote Host',
        ramUsedLabel: ramUsed,
        activeTerminals: mem?.summary?.terminalCount,
        quickCommands: (Array.isArray(cmds) ? cmds : [])
          .filter((c) => Boolean(c.command || c.prompt))
          .slice(0, 6)
          .map((c) => ({
            id: c.id,
            title: c.label || c.id,
            command: c.command ?? c.prompt ?? '',
            kind: c.action ?? 'terminal-command',
          })),
      });
    } catch {
      setVitals(base);
    }
  }, [connectionStatus, pairing?.hostLabel, vitals.quickCommands]);

  useEffect(() => {
    if (connectionStatus === 'connected') {
      void refreshVitals();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectionStatus]);

  // Action handlers
  const handleSendChat = useCallback(
    async (text: string, overrideWorktreeId?: string | null, overrideAgentId?: string) => {
      const clean = text.trim();
      if (!clean) return;
      if (connectionStatus !== 'connected') {
        setChatError('Connect to your remote Orca host first.');
        return;
      }
      setChatError(null);
      const targetWtId = overrideWorktreeId ?? selectedChatWorktree?.id ?? activeWorktreeId;
      const targetWt = worktreeOptions.find((w) => w.id === targetWtId) ?? selectedChatWorktree;
      const targetAgent = (overrideAgentId || chatAgentId || defaultAgent || 'claude').trim();

      const optMsg: PetChatMessage = {
        id: `opt-${Date.now()}`,
        role: 'user',
        text: clean,
        createdAt: Date.now(),
      };
      setOptimisticMsgs((prev) => [...prev, optMsg]);
      setChatServerWorking(true);

      try {
        if (!chatSessionId) {
          const wtSelector = resolveWorktreeSelector({
            worktreeId: targetWt?.id ?? null,
            cwd: targetWt?.cwd ?? activeWorktreePath ?? undefined,
            fallbackToFloating: true,
          });
          if (!wtSelector) {
            throw new Error('Select a workspace/worktree first.');
          }
          const created = await agentApi.create({
            worktree: wtSelector,
            agent: targetAgent,
            prompt: clean,
          });
          setChatSessionId(created.sessionId ?? created.id ?? null);
          setChatWorktreeId(targetWt?.id ?? null);
          setChatAgentId(targetAgent);
        } else {
          const res = await agentApi.send({
            sessionId: chatSessionId,
            text: clean,
            delivery: 'queue-if-active',
            expectedRuntimeFence: chatFenceRef.current,
          });
          if (typeof res.fence === 'number') chatFenceRef.current = res.fence;
        }
        addPetXp(3, false);
      } catch (err) {
        setChatServerWorking(false);
        setChatError(err instanceof Error ? err.message : 'Failed to send chat message');
      }
    },
    [
      connectionStatus,
      selectedChatWorktree,
      activeWorktreeId,
      worktreeOptions,
      chatAgentId,
      defaultAgent,
      chatSessionId,
      activeWorktreePath,
      addPetXp,
    ]
  );

  const handleCancelChat = useCallback(async () => {
    if (!chatSessionId) return;
    try {
      await agentApi.cancel(chatSessionId, chatFenceRef.current);
      setChatServerWorking(false);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to stop agent');
    }
  }, [chatSessionId]);

  const handleResetChat = useCallback((wtId?: string | null, agId?: string) => {
    chatSubRef.current?.unsubscribe();
    chatSubRef.current = null;
    journalMapRef.current.clear();
    chatFenceRef.current = 1;
    setChatSessionId(null);
    setOptimisticMsgs([]);
    setChatError(null);
    setChatServerWorking(null);
    if (wtId !== undefined) setChatWorktreeId(wtId);
    if (agId) setChatAgentId(agId);
    setJournalTick((t) => t + 1);
  }, []);

  const handleSelectChatContext = useCallback(
    (wtId: string | null, agId: string) => {
      if (wtId !== chatWorktreeId || agId !== chatAgentId) {
        handleResetChat(wtId, agId);
      }
    },
    [chatWorktreeId, chatAgentId, handleResetChat]
  );

  const handleRespondApproval = useCallback(
    async (itemId: string, revision: number, optionId: string) => {
      if (!chatSessionId) return;
      try {
        const res = await agentApi.respondToApproval({
          sessionId: chatSessionId,
          itemId,
          expectedRevision: revision,
          optionId,
          expectedRuntimeFence: chatFenceRef.current,
        });
        if (typeof res.fence === 'number') chatFenceRef.current = res.fence;
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'Approval failed');
      }
    },
    [chatSessionId]
  );

  const handleRespondQuestion = useCallback(
    async (
      itemId: string,
      revision: number,
      questionId: string,
      answer: string,
      optionId?: string
    ) => {
      if (!chatSessionId) return;
      try {
        const res = await agentApi.respondToQuestion({
          sessionId: chatSessionId,
          itemId,
          expectedRevision: revision,
          ...(optionId
            ? { optionId }
            : { answers: [{ questionId, optionIds: [], other: answer }] }),
          expectedRuntimeFence: chatFenceRef.current,
        });
        if (typeof res.fence === 'number') chatFenceRef.current = res.fence;
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'Reply failed');
      }
    },
    [chatSessionId]
  );

  const handlePopOutChatToMain = useCallback(() => {
    const wt = selectedChatWorktree;
    if (wt?.id) selectWorktree(wt.id);
    openTab({
      kind: 'agent-session',
      title: `${chatAgentId || 'claude'} · pet chat`,
      agentId: chatAgentId || 'claude',
      sessionId: chatSessionId ?? undefined,
      worktreeId: wt?.id ?? activeWorktreeId ?? undefined,
      cwd: wt?.cwd ?? activeWorktreePath ?? undefined,
    });
    setActiveView('workbench');
    nativeBridge.floatingPetOpenMain();
  }, [
    selectedChatWorktree,
    selectWorktree,
    openTab,
    chatAgentId,
    chatSessionId,
    activeWorktreeId,
    activeWorktreePath,
    setActiveView,
  ]);

  const handleRefinePrompt = useCallback(
    async (roughPrompt: string, targetModel: string, tweak?: string) => {
      const cwd = selectedChatWorktree?.cwd || activeWorktreePath || '';
      if (!cwd) {
        return { ok: false, error: 'Select a workspace/worktree first.' };
      }
      try {
        const res = (await forkApi.promptRefiner.refine({
          cwd,
          roughPrompt: roughPrompt.trim(),
          targetModel,
          answered: tweak?.trim()
            ? [{ question: 'What should change?', answer: tweak.trim() }]
            : [],
          agent: 'claude',
          model: 'claude-sonnet-5-5',
        })) as {
          ok?: boolean;
          prompt?: string;
          refinedPrompt?: string;
          assumptions?: string[];
          message?: string;
        };
        if (res?.ok === false) {
          return { ok: false, error: res.message || 'Refinement failed' };
        }
        const prompt = (res?.prompt ?? res?.refinedPrompt ?? '').trim();
        if (!prompt) return { ok: false, error: 'Refiner returned an empty prompt.' };
        await nativeBridge.copyText(prompt);
        return {
          ok: true,
          prompt,
          assumptions: Array.isArray(res?.assumptions) ? res.assumptions : [],
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Prompt refinement failed',
        };
      }
    },
    [selectedChatWorktree?.cwd, activeWorktreePath]
  );

  const handleJumpToItem = useCallback(
    (item: PetAttentionItem) => {
      nativeBridge.haptic('light');
      if (item.worktreeId) selectWorktree(item.worktreeId);
      if (item.paneId && item.tabId) setActiveTab(item.paneId, item.tabId);
      setActiveView('workbench');
      nativeBridge.floatingPetOpenMain();
    },
    [selectWorktree, setActiveTab, setActiveView]
  );

  const handleLaunchView = useCallback(
    (view: TopLevelViewId) => {
      setActiveView(view);
      nativeBridge.floatingPetOpenMain();
    },
    [setActiveView]
  );

  const handleLaunchNewTerminal = useCallback(
    (initialCommand?: string) => {
      openTab({
        kind: 'terminal',
        title: initialCommand ? initialCommand.slice(0, 20) : 'Terminal',
        worktreeId: activeWorktreeId ?? undefined,
        cwd: activeWorktreePath ?? undefined,
        ...(initialCommand ? { metadata: { initialPrompt: initialCommand } } : {}),
      });
      setActiveView('workbench');
      nativeBridge.floatingPetOpenMain();
    },
    [openTab, activeWorktreeId, activeWorktreePath, setActiveView]
  );

  const handleLaunchNewMainChat = useCallback(() => {
    openTab({
      kind: 'agent-session',
      title: `${defaultAgent || 'claude'} · chat`,
      agentId: defaultAgent || 'claude',
      worktreeId: activeWorktreeId ?? undefined,
      cwd: activeWorktreePath ?? undefined,
    });
    setActiveView('workbench');
    nativeBridge.floatingPetOpenMain();
  }, [openTab, defaultAgent, activeWorktreeId, activeWorktreePath, setActiveView]);

  const handleSendTestNotification = useCallback(async () => {
    const ok = await nativeBridge.sendLocalNotification({
      title: 'Orca Companion Ready',
      subtitle: pairing?.hostLabel || 'Remote Host',
      body: 'Desktop notifications are working! Click any alert to jump right into Orca.',
      worktreeId: activeWorktreeId ?? undefined,
      sound: true,
    });
    pushNotificationRecord(
      {
        kind: 'info',
        title: 'Test notification sent',
        body: ok
          ? 'Native notification delivered.'
          : 'Enable Orca notifications in System Settings to see OS banners.',
      },
      false
    );
    return ok;
  }, [pairing?.hostLabel, activeWorktreeId, pushNotificationRecord]);

  const handleMarkNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const handlePetCompanion = useCallback(() => {
    setHearts((h) => h + 1);
    setCelebrating(true);
    addPetXp(5, true);
    nativeBridge.haptic('success');
    window.setTimeout(() => setCelebrating(false), 1200);
  }, [addPetXp]);

  const handleTimerAction = useCallback(
    (op: 'start-focus' | 'start-break' | 'toggle' | 'reset', minutes?: number) => {
      if (op === 'start-focus') {
        const sec = (minutes ?? 25) * 60;
        setTimer({ running: true, mode: 'focus', remainingSec: sec, totalSec: sec });
      } else if (op === 'start-break') {
        const sec = (minutes ?? 5) * 60;
        setTimer({ running: true, mode: 'break', remainingSec: sec, totalSec: sec });
      } else if (op === 'toggle') {
        setTimer((prev) => ({ ...prev, running: !prev.running }));
      } else if (op === 'reset') {
        setTimer((prev) => ({ ...prev, running: false, remainingSec: prev.totalSec }));
      }
    },
    []
  );

  const handlers = useMemo<PetActionHandlers>(
    () => ({
      onSendChat: handleSendChat,
      onCancelChat: handleCancelChat,
      onResetChat: handleResetChat,
      onSelectChatContext: handleSelectChatContext,
      onRespondApproval: handleRespondApproval,
      onRespondQuestion: handleRespondQuestion,
      onPopOutChatToMain: handlePopOutChatToMain,
      onRefinePrompt: handleRefinePrompt,
      onJumpToItem: handleJumpToItem,
      onLaunchView: handleLaunchView,
      onLaunchNewTerminal: handleLaunchNewTerminal,
      onLaunchNewMainChat: handleLaunchNewMainChat,
      onSendTestNotification: handleSendTestNotification,
      onMarkNotificationsRead: handleMarkNotificationsRead,
      onRefreshVitals: () => void refreshVitals(),
      onUpdatePetSettings: (patch: Partial<DesktopPetSettings>) => updatePetSettings(patch),
      onPetCompanion: handlePetCompanion,
      onTimerAction: handleTimerAction,
      onOpenMainWindow: () => nativeBridge.floatingPetOpenMain(),
      onHideMainWindow: () => nativeBridge.floatingPetHideMain(),
    }),
    [
      handleSendChat,
      handleCancelChat,
      handleResetChat,
      handleSelectChatContext,
      handleRespondApproval,
      handleRespondQuestion,
      handlePopOutChatToMain,
      handleRefinePrompt,
      handleJumpToItem,
      handleLaunchView,
      handleLaunchNewTerminal,
      handleLaunchNewMainChat,
      handleSendTestNotification,
      handleMarkNotificationsRead,
      refreshVitals,
      updatePetSettings,
      handlePetCompanion,
      handleTimerAction,
    ]
  );

  const snapshot = useMemo<FloatingPetSnapshot>(
    () => ({
      theme,
      surfaceStyle,
      accentColor,
      connectionStatus,
      petSettings,
      defaultAgent,
      activeWorktreeId,
      activeWorktreePath,
      worktrees: worktreeOptions,
      attentionItems,
      notifications,
      chat: chatSnapshot,
      vitals,
      timer,
    }),
    [
      theme,
      surfaceStyle,
      accentColor,
      connectionStatus,
      petSettings,
      defaultAgent,
      activeWorktreeId,
      activeWorktreePath,
      worktreeOptions,
      attentionItems,
      notifications,
      chatSnapshot,
      vitals,
      timer,
    ]
  );

  const usingNativeFloatingWindow =
    nativeBridge.isNativeMac && petSettings.enabled && petSettings.floatingDesktop;

  // Toggle native macOS Floating Desktop NSPanel on/off
  useEffect(() => {
    if (!nativeBridge.isNativeMac) return;
    void nativeBridge.floatingPetSetEnabled(usingNativeFloatingWindow);
  }, [usingNativeFloatingWindow]);

  // Publish live state snapshots to the macOS Floating Desktop Pet window
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  useEffect(() => {
    if (!usingNativeFloatingWindow) return;
    nativeBridge.floatingPetPublishState(snapshot);
  }, [usingNativeFloatingWindow, snapshot]);

  // Handle requests & actions coming back from the macOS Floating Desktop Pet window
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!nativeBridge.isNativeMac) return;

    const unsubReq = nativeBridge.onFloatingPetRequestState(() => {
      nativeBridge.floatingPetPublishState(snapshotRef.current);
    });

    const unsubAction = nativeBridge.onFloatingPetAction(({ id, action }) => {
      const h = handlersRef.current;
      const type = String(action?.type ?? '');
      const reply = (result: unknown) => {
        if (id) nativeBridge.floatingPetSendActionResult(id, result);
      };

      void (async () => {
        try {
          switch (type) {
            case 'sendChat':
              await h.onSendChat(
                String(action.text ?? ''),
                typeof action.worktreeId === 'string' ? action.worktreeId : null,
                typeof action.agentId === 'string' ? action.agentId : undefined
              );
              reply({ ok: true });
              break;
            case 'cancelChat':
              await h.onCancelChat();
              reply({ ok: true });
              break;
            case 'resetChat':
              h.onResetChat(
                typeof action.worktreeId === 'string' ? action.worktreeId : null,
                typeof action.agentId === 'string' ? action.agentId : undefined
              );
              reply({ ok: true });
              break;
            case 'selectChatContext':
              h.onSelectChatContext(
                typeof action.worktreeId === 'string' ? action.worktreeId : null,
                String(action.agentId ?? 'claude')
              );
              reply({ ok: true });
              break;
            case 'respondApproval':
              await h.onRespondApproval(
                String(action.itemId ?? ''),
                Number(action.revision ?? 1),
                String(action.optionId ?? 'approve')
              );
              reply({ ok: true });
              break;
            case 'respondQuestion':
              await h.onRespondQuestion(
                String(action.itemId ?? ''),
                Number(action.revision ?? 1),
                String(action.questionId ?? 'q1'),
                String(action.answer ?? ''),
                typeof action.optionId === 'string' ? action.optionId : undefined
              );
              reply({ ok: true });
              break;
            case 'popOutChat':
              h.onPopOutChatToMain();
              reply({ ok: true });
              break;
            case 'refinePrompt': {
              const res = await h.onRefinePrompt(
                String(action.roughPrompt ?? ''),
                String(action.targetModel ?? 'claude-sonnet-5-5'),
                typeof action.tweak === 'string' ? action.tweak : undefined
              );
              reply(res);
              break;
            }
            case 'jumpToItem':
              h.onJumpToItem(action.item as PetAttentionItem);
              reply({ ok: true });
              break;
            case 'launchView':
              h.onLaunchView(action.view as TopLevelViewId);
              reply({ ok: true });
              break;
            case 'launchTerminal':
              h.onLaunchNewTerminal(
                typeof action.initialCommand === 'string' ? action.initialCommand : undefined
              );
              reply({ ok: true });
              break;
            case 'launchMainChat':
              h.onLaunchNewMainChat();
              reply({ ok: true });
              break;
            case 'testNotification': {
              const ok = await h.onSendTestNotification();
              reply({ ok: Boolean(ok) });
              break;
            }
            case 'markNotificationsRead':
              h.onMarkNotificationsRead();
              reply({ ok: true });
              break;
            case 'refreshVitals':
              h.onRefreshVitals();
              reply({ ok: true });
              break;
            case 'updatePetSettings':
              h.onUpdatePetSettings((action.patch ?? {}) as Partial<DesktopPetSettings>);
              reply({ ok: true });
              break;
            case 'petCompanion':
              h.onPetCompanion();
              reply({ ok: true });
              break;
            case 'timerAction':
              h.onTimerAction(
                action.op as 'start-focus' | 'start-break' | 'toggle' | 'reset',
                typeof action.minutes === 'number' ? action.minutes : undefined
              );
              reply({ ok: true });
              break;
            case 'openMain':
              h.onOpenMainWindow();
              reply({ ok: true });
              break;
            case 'hideMain':
              h.onHideMainWindow();
              reply({ ok: true });
              break;
            default:
              reply({ ok: false, error: `Unknown pet action: ${type}` });
          }
        } catch (err) {
          reply({ ok: false, error: err instanceof Error ? err.message : 'Action failed' });
        }
      })();
    });

    return () => {
      unsubReq();
      unsubAction();
    };
  }, []);

  return {
    snapshot,
    handlers,
    celebrating,
    hearts,
    usingNativeFloatingWindow,
  };
}
