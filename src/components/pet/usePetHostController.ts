import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  agentApi,
  forkApi,
  monitorApi,
  settingsApi,
  terminalApi,
  type AgentJournalRenderItem,
  type AgentSessionStatusSummary,
  type TerminalSessionInfo,
} from '@/rpc';
import type { RpcSubscriptionHandle } from '@/protocol/rpc-client';
import {
  resolveWorktreeSelector,
  useAiCatalog,
  useConnectionStore,
  useUiStore,
  useWorkbenchStore,
  useSeedAgentDefaults,
  useWorkspaceStore,
  type DesktopPetSettings,
  type TopLevelViewId,
} from '@/state';
import { nativeBridge } from '@/native/bridge';
import { mergeJournalItem, projectJournalItems } from '@/workbench/agent-chat/journalProjection';
import type {
  FloatingPetSnapshot,
  PetActionHandlers,
  PetAttentionItem,
  PetChatConfigPatch,
  PetChatMessage,
  PetChatSnapshot,
  PetAnswerResult,
  PetFocusTimerState,
  PetHostVitals,
  PetNotificationItem,
  PetPendingDetail,
  PetWorktreeOption,
} from './petBridgeTypes';
import { buildPendingDetail, PET_OPTION_ANSWER_PREFIX } from './petInline';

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
  const appearanceSettings = useUiStore((s) => s.appearanceSettings);
  const terminalSettings = useUiStore((s) => s.terminalSettings);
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

  // Live host-wide structured agent sessions (via agentSession.subscribeStatus)
  const [liveAgentSessions, setLiveAgentSessions] = useState<AgentSessionStatusSummary[]>([]);
  // Live host-wide running terminals with attention metadata (via terminal.list)
  const [liveTerminals, setLiveTerminals] = useState<TerminalSessionInfo[]>([]);

  // Mini Pet Chat state
  const [chatSessionId, setChatSessionId] = useState<string | null>(null);
  const [chatWorktreeId, setChatWorktreeId] = useState<string | null>(activeWorktreeId);
  const [chatAgentId, setChatAgentId] = useState<string>(defaultAgent || 'claude');
  const [chatModel, setChatModel] = useState<string>('');
  const [chatEffort, setChatEffort] = useState<string>('medium');
  const [chatInteractionMode, setChatInteractionMode] = useState<'default' | 'plan'>('default');
  const [chatPermissionMode, setChatPermissionMode] = useState<string>('own');
  const [chatError, setChatError] = useState<string | null>(null);

  // Seed pet chat model/effort from the agent's saved default (Settings → default
  // model/effort per agent) until the user picks one; never while a session is live.
  const { markTouched: markChatDefaultsTouched } = useSeedAgentDefaults(
    chatAgentId,
    'chat',
    (d) => {
      setChatModel(d.model);
      setChatEffort(d.effort || 'medium');
    },
    !chatSessionId
  );

  const aiCatalog = useAiCatalog({
    activeProvider: chatAgentId,
    worktreeId: chatWorktreeId ?? activeWorktreeId ?? undefined,
    enabled: connectionStatus === 'connected',
  });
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

  // Subscribe to ALL live remote agent sessions across ALL worktrees
  useEffect(() => {
    if (connectionStatus !== 'connected') {
      setLiveAgentSessions([]);
      return;
    }
    const map = new Map<string, AgentSessionStatusSummary>();
    const flush = () => setLiveAgentSessions(Array.from(map.values()));

    const sub = agentApi.subscribeStatus({
      onData: (ev) => {
        if (!ev || typeof ev !== 'object') return;
        if (ev.type === 'snapshot' && Array.isArray(ev.sessions)) {
          map.clear();
          for (const s of ev.sessions) {
            if (s?.sessionId) map.set(s.sessionId, s);
          }
          flush();
        } else if (ev.type === 'status' && ev.session?.sessionId) {
          map.set(ev.session.sessionId, ev.session);
          flush();
        } else if (ev.type === 'removed' && Array.isArray(ev.sessionIds)) {
          for (const id of ev.sessionIds) map.delete(id);
          flush();
        }
      },
      onError: () => {},
    });

    return () => {
      sub.unsubscribe();
    };
  }, [connectionStatus]);

  // Poll remote CLI agent terminals lightly (every 6s while connected) so CLI TUI sessions
  // waiting for permission / actively running also show up in the Pet & accept direct answers
  useEffect(() => {
    if (connectionStatus !== 'connected' || !petSettings.enabled) {
      setLiveTerminals([]);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const list = await terminalApi.list({ includeAttention: true, includePreview: false });
        if (!cancelled && Array.isArray(list)) {
          setLiveTerminals(list);
        }
      } catch {
        // ignore transient poll failures
      }
    };
    void poll();
    const id = window.setInterval(() => void poll(), 6000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [connectionStatus, petSettings.enabled]);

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

  const worktreeById = useMemo(
    () => new Map(worktrees.map((w) => [w.id, w])),
    [worktrees]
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

  // Build unified live attention & active-session list:
  // 1. Live structured remote sessions (agentSession.subscribeStatus)
  // 2. Live remote CLI agent terminals (terminal.list)
  // 3. Open workbench tabs (panes)
  // 4. Worktree rollup fallback (worktrees)
  const attentionItems = useMemo<PetAttentionItem[]>(() => {
    const list: PetAttentionItem[] = [];
    const seenSessionIds = new Set<string>();
    const seenTerminalIds = new Set<string>();
    const coveredWorktreeIds = new Set<string>();

    // Helper: find matching open pane/tab for a session or terminal
    const findPaneTab = (opts: { sessionId?: string; terminalId?: string; worktreeId?: string }) => {
      for (const [paneId, tabs] of Object.entries(panes)) {
        for (const t of tabs) {
          if (opts.sessionId && t.sessionId === opts.sessionId) return { paneId, tab: t };
          if (opts.terminalId && t.terminalId === opts.terminalId) return { paneId, tab: t };
        }
      }
      return null;
    };

    // 1. Structured remote agent sessions
    for (const s of liveAgentSessions) {
      const st = (s.status || '').toLowerCase();
      const hasApproval = Boolean(s.awaitsApproval);
      const hasQuestion = Boolean(s.awaitsBlockingQuestion) || s.awaitsAnswer === true;
      const isWaiting =
        hasApproval ||
        hasQuestion ||
        st === 'question' ||
        st === 'waiting' ||
        st === 'permission' ||
        st === 'blocked';
      const isWorking = !isWaiting && (st === 'working' || st === 'running' || st === 'active');
      const wt = s.workspaceId ? worktreeById.get(s.workspaceId) : undefined;
      const isDone = !isWaiting && !isWorking && Boolean(wt?.isUnread || wt?.agentStatus === 'unread');

      if (!isWaiting && !isWorking && !isDone) continue;

      seenSessionIds.add(s.sessionId);
      if (s.workspaceId) coveredWorktreeIds.add(s.workspaceId);

      const paneMatch = findPaneTab({ sessionId: s.sessionId });
      const branchLabel = wt ? wt.branch || wt.name || '' : '';
      const title =
        s.conversationName ||
        (branchLabel ? `${s.agent || 'agent'} · ${branchLabel}` : `${s.agent || 'agent'} session`);

      const waitingPrompt = s.awaitsApproval
        ? `${s.awaitsApproval.tool}${s.awaitsApproval.input ? `: ${s.awaitsApproval.input}` : ''}`
        : s.awaitsBlockingQuestion?.text || (hasQuestion ? 'Agent is asking a question' : undefined);

      const subtitle = isWaiting
        ? waitingPrompt || 'Waiting for your approval or reply'
        : isWorking
          ? s.latestPrompt?.trim() || `${s.agent || 'Agent'} is working…`
          : 'Finished a run · ready to review';

      list.push({
        id: `session:${s.sessionId}`,
        kind: isWaiting ? 'waiting' : isWorking ? 'working' : 'done',
        title,
        subtitle,
        agentId: s.agent || 'claude',
        worktreeId: s.workspaceId || wt?.id,
        cwd: wt?.path,
        sessionId: s.sessionId,
        paneId: paneMatch?.paneId,
        tabId: paneMatch?.tab.id,
        canAnswerInPet: true,
        waitingPrompt,
        waitingKind: hasApproval ? 'approval' : hasQuestion ? 'question' : undefined,
      });
    }

    // 2. Live remote CLI agent terminals (PTYs)
    for (const term of liveTerminals) {
      const termRec = term as unknown as Record<string, unknown>;
      const termId = String(term.handle || term.id || '');
      if (!termId) continue;
      const attention = termRec.attention as Record<string, unknown> | undefined;
      const agentStatusObj = termRec.agentStatus as Record<string, unknown> | undefined;
      const rawStatus = String(
        agentStatusObj?.status ?? attention?.status ?? attention?.kind ?? term.status ?? ''
      ).toLowerCase();

      const needsInput =
        rawStatus === 'permission' ||
        rawStatus === 'question' ||
        rawStatus === 'waiting' ||
        rawStatus === 'blocked' ||
        attention?.needsInput === true;
      const isWorking =
        !needsInput &&
        (rawStatus === 'working' ||
          rawStatus === 'running' ||
          agentStatusObj?.isRunningAgent === true);

      if (!needsInput && !isWorking) continue;

      seenTerminalIds.add(termId);
      const wtId =
        typeof termRec.worktreeId === 'string'
          ? termRec.worktreeId
          : typeof termRec.workspaceId === 'string'
            ? termRec.workspaceId
            : undefined;
      if (wtId) coveredWorktreeIds.add(wtId);

      const wt = wtId ? worktreeById.get(wtId) : undefined;
      const paneMatch = findPaneTab({ terminalId: termId });
      const agentName = String(
        agentStatusObj?.agent ?? termRec.agent ?? term.title ?? 'CLI Agent'
      );
      const waitingPrompt =
        typeof attention?.message === 'string'
          ? attention.message
          : typeof attention?.summary === 'string'
            ? attention.summary
            : needsInput
              ? 'Terminal agent waiting for input (y/n or reply)'
              : undefined;

      list.push({
        id: `term:${termId}`,
        kind: needsInput ? 'waiting' : 'working',
        title: term.title || `${agentName}${wt ? ` · ${wt.branch || wt.name}` : ''}`,
        subtitle: waitingPrompt || `${agentName} running in remote terminal`,
        agentId: typeof agentStatusObj?.agent === 'string' ? agentStatusObj.agent : undefined,
        worktreeId: wtId,
        cwd: term.cwd || wt?.path,
        terminalId: termId,
        paneId: paneMatch?.paneId,
        tabId: paneMatch?.tab.id,
        canAnswerInPet: true,
        waitingPrompt,
        waitingKind: needsInput ? 'terminal' : undefined,
      });
    }

    // 3. Open workbench tabs (in case host status hasn't arrived yet)
    for (const [paneId, tabs] of Object.entries(panes)) {
      for (const t of tabs) {
        if (t.sessionId && seenSessionIds.has(t.sessionId)) continue;
        if (t.terminalId && seenTerminalIds.has(t.terminalId)) continue;
        if (t.kind !== 'agent-session' && !t.agentId) continue;
        const st = (t.agentState || '').toLowerCase();
        const isWaiting =
          st === 'question' || st === 'waiting' || st === 'permission' || st === 'blocked';
        const isWorking = st === 'working' || st === 'running';
        if (!isWaiting && !isWorking && !t.unread) continue;
        if (t.worktreeId) coveredWorktreeIds.add(t.worktreeId);
        list.push({
          id: t.sessionId ? `session:${t.sessionId}` : t.terminalId ? `term:${t.terminalId}` : `tab:${t.id}`,
          kind: isWaiting ? 'waiting' : isWorking ? 'working' : 'done',
          title: t.title || t.agentId || 'Agent',
          subtitle: isWaiting
            ? 'Waiting for input'
            : isWorking
              ? t.cwd
                ? `Working in ${t.cwd.split('/').slice(-2).join('/')}`
                : 'Working…'
              : 'Finished run',
          agentId: t.agentId,
          worktreeId: t.worktreeId,
          cwd: t.cwd,
          sessionId: t.sessionId,
          terminalId: t.terminalId,
          paneId,
          tabId: t.id,
          canAnswerInPet: Boolean(t.sessionId || t.terminalId),
          waitingKind: t.terminalId ? 'terminal' : 'question',
        });
      }
    }

    // 4. Worktree status fallback for anything not yet covered
    for (const wt of worktrees) {
      if (coveredWorktreeIds.has(wt.id)) continue;
      if (wt.agentStatus === 'question') {
        list.push({
          id: `wt:${wt.id}`,
          kind: 'waiting',
          title: wt.branch || wt.name || 'Worktree',
          subtitle: 'Agent waiting for your approval or reply',
          worktreeId: wt.id,
          cwd: wt.path,
          canAnswerInPet: false,
        });
      } else if (wt.agentStatus === 'working') {
        list.push({
          id: `wt:${wt.id}`,
          kind: 'working',
          title: wt.branch || wt.name || 'Worktree',
          subtitle: 'Remote agent is working',
          worktreeId: wt.id,
          cwd: wt.path,
          canAnswerInPet: false,
        });
      } else if (wt.agentStatus === 'unread' || wt.isUnread) {
        list.push({
          id: `wt:${wt.id}`,
          kind: 'done',
          title: wt.branch || wt.name || 'Worktree',
          subtitle: 'Agent finished a run',
          worktreeId: wt.id,
          cwd: wt.path,
          canAnswerInPet: false,
        });
      }
    }

    return list.sort((a, b) => {
      const rank = { waiting: 0, working: 1, done: 2 };
      return rank[a.kind] - rank[b.kind];
    });
  }, [liveAgentSessions, liveTerminals, panes, worktrees, worktreeById]);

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
      model: chatModel,
      effort: chatEffort,
      interactionMode: chatInteractionMode,
      permissionMode: chatPermissionMode,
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
    chatModel,
    chatEffort,
    chatInteractionMode,
    chatPermissionMode,
    chatError,
  ]);

  // Subscribe to live Pet Chat session journal
  useEffect(() => {
    chatSubRef.current?.unsubscribe();
    chatSubRef.current = null;
    if (!chatSessionId || connectionStatus !== 'connected') return;

    const viewerId = `nexora-pet-${chatSessionId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 8)}`;
    const handle = agentApi.subscribe(
      chatSessionId,
      {
        onData: (rawEv) => {
          if (!rawEv || typeof rawEv !== 'object') return;
          const ev = rawEv as Record<string, unknown>;
          if (typeof ev.fence === 'number' && ev.fence >= 1) {
            chatFenceRef.current = ev.fence;
          } else if (typeof ev.runtimeFence === 'number' && ev.runtimeFence >= 1) {
            chatFenceRef.current = ev.runtimeFence;
          }
          const evType = String(ev.type ?? '');
          if (evType === 'snapshot' || evType === 'reset') {
            journalMapRef.current.clear();
            const page = (ev.page as Record<string, unknown> | undefined) ?? ev;
            if (typeof page.fence === 'number' && page.fence >= 1) {
              chatFenceRef.current = page.fence;
            }
            const items = Array.isArray(page.items)
              ? page.items
              : Array.isArray(ev.items)
                ? ev.items
                : [];
            for (const it of items) {
              if (it && typeof it === 'object') {
                const id = String(
                  (it as Record<string, unknown>).itemId ??
                    (it as Record<string, unknown>).id ??
                    Math.random()
                );
                journalMapRef.current.set(id, it as Record<string, unknown>);
              }
            }
            const latestTurn = page.latestTurn as { turn?: { state?: string } } | null | undefined;
            if (typeof page.working === 'boolean') setChatServerWorking(page.working);
            else if (typeof ev.working === 'boolean') setChatServerWorking(ev.working);
            else if (latestTurn?.turn?.state) setChatServerWorking(latestTurn.turn.state === 'running');
            setJournalTick((t) => t + 1);
          } else if (evType === 'batch' || evType === 'delta' || evType === 'item') {
            const batch = (ev.batch as Record<string, unknown> | undefined) ?? ev;
            if (Array.isArray(batch.removedItemIds)) {
              for (const rid of batch.removedItemIds) {
                journalMapRef.current.delete(String(rid));
              }
            }
            const items = Array.isArray(batch.items)
              ? batch.items
              : Array.isArray(ev.items)
                ? ev.items
                : ev.item && typeof ev.item === 'object'
                  ? [ev.item]
                  : [];
            for (const it of items) {
              if (it && typeof it === 'object') {
                const id = String(
                  (it as Record<string, unknown>).itemId ??
                    (it as Record<string, unknown>).id ??
                    Math.random()
                );
                const prev = journalMapRef.current.get(id);
                journalMapRef.current.set(
                  id,
                  mergeJournalItem(prev, it as Record<string, unknown>, false)
                );
              }
            }
            const latestTurn = ev.latestTurn as { turn?: { state?: string } } | null | undefined;
            if (typeof ev.working === 'boolean') setChatServerWorking(ev.working);
            else if (latestTurn?.turn?.state) setChatServerWorking(latestTurn.turn.state === 'running');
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
      },
      { liveTextViewerId: viewerId, liveTextShown: true }
    );
    chatSubRef.current = handle;

    return () => {
      handle.unsubscribe();
      if (chatSubRef.current === handle) chatSubRef.current = null;
    };
  }, [chatSessionId, connectionStatus]);

  // Deterministic OS notification tracking so resolved "waiting" notifications are AUTOMATICALLY cleared!
  const activeWaitingNotifIdsRef = useRef<Map<string, string>>(new Map());

  const clearWaitingNotificationForKey = useCallback((attentionItemId: string) => {
    const notifId = activeWaitingNotifIdsRef.current.get(attentionItemId);
    if (notifId) {
      activeWaitingNotifIdsRef.current.delete(attentionItemId);
      nativeBridge.clearLocalNotifications([notifId]);
      setNotifications((prev) => prev.filter((n) => n.id !== notifId));
    }
  }, []);

  const pushNotificationRecord = useCallback(
    (
      item: Omit<PetNotificationItem, 'id' | 'createdAt' | 'read'> & { deterministicId?: string },
      sendOS: boolean
    ) => {
      const id =
        item.deterministicId || `pet-notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const entry: PetNotificationItem = {
        id,
        kind: item.kind,
        title: item.title,
        body: item.body,
        worktreeId: item.worktreeId,
        createdAt: Date.now(),
        read: false,
      };
      setNotifications((prev) => [entry, ...prev.filter((n) => n.id !== id)].slice(0, 30));
      if (sendOS && petSettings.nativeNotifications) {
        void nativeBridge.sendLocalNotification({
          id,
          title: item.title,
          body: item.body,
          worktreeId: item.worktreeId,
          sound: true,
        });
      }
      return id;
    },
    [petSettings.nativeNotifications]
  );

  // React to live agent status transitions -> emit OS alerts & AUTO-CLEAR waiting alerts once resolved!
  const prevWorkingRef = useRef(false);
  const prevWaitingIdsRef = useRef<Set<string>>(new Set());
  const prevDoneIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const working = attentionItems.filter((i) => i.kind === 'working');
    const waiting = attentionItems.filter((i) => i.kind === 'waiting');
    const done = attentionItems.filter((i) => i.kind === 'done');

    const currentWaitingIds = new Set(waiting.map((i) => i.id));
    const currentDoneIds = new Set(done.map((i) => i.id));

    // 1. AUTO-CLEAR any previously waiting notification whose input has now been answered/resolved!
    const clearedOsIds: string[] = [];
    for (const [itemId, notifId] of Array.from(activeWaitingNotifIdsRef.current.entries())) {
      if (!currentWaitingIds.has(itemId)) {
        activeWaitingNotifIdsRef.current.delete(itemId);
        clearedOsIds.push(notifId);
      }
    }
    if (clearedOsIds.length > 0) {
      nativeBridge.clearLocalNotifications(clearedOsIds);
      const clearedSet = new Set(clearedOsIds);
      setNotifications((prev) => prev.filter((n) => !clearedSet.has(n.id)));
    }

    // 2. Emit new waiting alerts with deterministic IDs
    for (const item of waiting) {
      if (!prevWaitingIdsRef.current.has(item.id)) {
        if (petSettings.soundEffects) playPetChime('waiting');
        const deterministicId = `orca-wait-${item.id}`;
        activeWaitingNotifIdsRef.current.set(item.id, deterministicId);
        pushNotificationRecord(
          {
            deterministicId,
            kind: 'waiting',
            title: `Input needed · ${item.title}`,
            body: item.waitingPrompt || item.subtitle,
            worktreeId: item.worktreeId,
          },
          true
        );
      }
    }

    // 3. Emit finished alerts when working transitions to done
    for (const item of done) {
      if (!prevDoneIdsRef.current.has(item.id) && prevWorkingRef.current) {
        setCelebrating(true);
        addPetXp(15, false);
        if (petSettings.soundEffects) playPetChime('celebrate');
        pushNotificationRecord(
          {
            kind: 'done',
            title: `Agent finished · ${item.title}`,
            body: 'Ready for your review in Nexora.',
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
        setChatError('Connect to your remote Nexora host first.');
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
            ...(chatModel ? { model: chatModel } : {}),
            ...(chatEffort ? { effort: chatEffort } : {}),
            ...(chatInteractionMode === 'plan' ? { interactionMode: 'plan' } : {}),
            ...(chatPermissionMode && chatPermissionMode !== 'own'
              ? { permissionMode: chatPermissionMode }
              : {}),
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
          clearWaitingNotificationForKey(`session:${chatSessionId}`);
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
      chatModel,
      chatEffort,
      chatInteractionMode,
      chatPermissionMode,
      defaultAgent,
      chatSessionId,
      activeWorktreePath,
      addPetXp,
      clearWaitingNotificationForKey,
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
      if (agId !== chatAgentId) {
        setChatModel('');
        void aiCatalog.ensureModels(agId);
      }
      if (wtId !== chatWorktreeId || agId !== chatAgentId) {
        handleResetChat(wtId, agId);
      }
    },
    [chatWorktreeId, chatAgentId, handleResetChat, aiCatalog]
  );

  const handleUpdateChatConfig = useCallback(
    async (patch: PetChatConfigPatch) => {
      if (patch.model !== undefined || patch.effort !== undefined) markChatDefaultsTouched();
      if (patch.model !== undefined) setChatModel(patch.model);
      if (patch.effort !== undefined) setChatEffort(patch.effort);
      if (patch.interactionMode !== undefined) setChatInteractionMode(patch.interactionMode);
      if (patch.permissionMode !== undefined) setChatPermissionMode(patch.permissionMode);

      if (!chatSessionId) return;
      try {
        const entries: Array<[string, string]> = [];
        if (patch.model !== undefined && patch.model) entries.push(['model', patch.model]);
        if (patch.effort !== undefined && patch.effort) entries.push(['effort', patch.effort]);
        if (patch.interactionMode !== undefined) {
          entries.push(['interactionMode', patch.interactionMode]);
        }
        if (patch.permissionMode !== undefined) {
          entries.push(['permissionMode', patch.permissionMode]);
        }
        for (const [k, v] of entries) {
          const res = await agentApi.setOption(chatSessionId, k, v, chatFenceRef.current);
          if (typeof res.fence === 'number') chatFenceRef.current = res.fence;
        }
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'Failed to update chat options');
      }
    },
    [chatSessionId, markChatDefaultsTouched]
  );

  // Attach any existing live remote session directly into the Pet Chat (without opening main app!)
  const handleAttachSessionInPet = useCallback((item: PetAttentionItem) => {
    if (item.sessionId) {
      journalMapRef.current.clear();
      chatFenceRef.current = 1;
      setOptimisticMsgs([]);
      setChatError(null);
      setChatServerWorking(item.kind === 'working');
      if (item.worktreeId) setChatWorktreeId(item.worktreeId);
      if (item.agentId) setChatAgentId(item.agentId);
      setChatSessionId(item.sessionId);
      setJournalTick((t) => t + 1);
    } else if (item.worktreeId) {
      setChatWorktreeId(item.worktreeId);
      if (item.agentId) setChatAgentId(item.agentId);
    }
  }, []);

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
        clearWaitingNotificationForKey(`session:${chatSessionId}`);
        nativeBridge.haptic('success');
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'Approval failed');
      }
    },
    [chatSessionId, clearWaitingNotificationForKey]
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
        clearWaitingNotificationForKey(`session:${chatSessionId}`);
        nativeBridge.haptic('success');
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'Reply failed');
      }
    },
    [chatSessionId, clearWaitingNotificationForKey]
  );

  // Answer ANY waiting session directly from a Floating Bubble or Inbox card (structured chat OR CLI terminal!)
  const handleLoadPendingDetail = useCallback(
    async (item: PetAttentionItem): Promise<PetPendingDetail | null> => {
      if (!item.sessionId || item.terminalId) return null;
      try {
        const hist = await agentApi.history(item.sessionId, 'tail', undefined, 30);
        const rawItems = Array.isArray(hist?.page?.items) ? hist.page.items : [];
        return buildPendingDetail(projectJournalItems(rawItems));
      } catch {
        return null;
      }
    },
    []
  );

  const handleAnswerAttentionItem = useCallback(
    async (item: PetAttentionItem, answer: string): Promise<PetAnswerResult | void> => {
      const clean = answer.trim();
      if (!clean) return { ok: false, error: 'Empty answer' };

      // Case A: Remote CLI terminal PTY waiting for input
      if (item.terminalId) {
        try {
          await terminalApi.send(item.terminalId, `${clean}\r`);
          clearWaitingNotificationForKey(item.id);
          nativeBridge.haptic('success');
          return { ok: true };
        } catch (err) {
          const error = err instanceof Error ? err.message : 'Failed to send reply to terminal';
          setChatError(error);
          return { ok: false, error };
        }
      }

      // Case B: Structured remote agent session
      if (item.sessionId) {
        try {
          const hist = await agentApi.history(item.sessionId, 'tail', undefined, 30);
          const rawItems = Array.isArray(hist?.page?.items) ? hist.page.items : [];
          const proj = projectJournalItems(rawItems);
          const pendingApp = proj.pendingApprovals[0];
          const pendingQ = proj.pendingQuestions[0];

          if (pendingApp && clean.startsWith(PET_OPTION_ANSWER_PREFIX)) {
            const optionId = clean.slice(PET_OPTION_ANSWER_PREFIX.length);
            if (!pendingApp.options.some((o) => o.id === optionId)) {
              return { ok: false, error: 'This approval is no longer pending' };
            }
            await agentApi.respondToApproval({
              sessionId: item.sessionId,
              itemId: pendingApp.itemId,
              expectedRevision: pendingApp.revision,
              optionId,
              expectedRuntimeFence: hist?.fence ?? 1,
            });
          } else if (pendingApp && (clean === '__approve__' || clean === '__deny__')) {
            const wantDeny = clean === '__deny__';
            const opt =
              pendingApp.options.find((o) =>
                wantDeny
                  ? o.intent === 'reject_once' ||
                    o.intent === 'reject_always' ||
                    /deny|reject|decline|no/i.test(o.label)
                  : o.intent === 'allow_once' ||
                    o.intent === 'allow_always' ||
                    /approve|allow|yes|accept/i.test(o.label)
              ) ??
              (wantDeny
                ? pendingApp.options[pendingApp.options.length - 1]
                : pendingApp.options[0]);
            await agentApi.respondToApproval({
              sessionId: item.sessionId,
              itemId: pendingApp.itemId,
              expectedRevision: pendingApp.revision,
              optionId: opt?.id || (wantDeny ? 'deny' : 'approve'),
              expectedRuntimeFence: hist?.fence ?? 1,
            });
          } else if (pendingQ) {
            const qDef = pendingQ.questions[0];
            const matchedOpt = (qDef?.options ?? pendingQ.options).find(
              (o) => o.label.toLowerCase() === clean.toLowerCase() || o.id === clean
            );
            await agentApi.respondToQuestion({
              sessionId: item.sessionId,
              itemId: pendingQ.itemId,
              expectedRevision: pendingQ.revision,
              ...(matchedOpt
                ? { optionId: matchedOpt.id }
                : { answers: [{ questionId: qDef?.id || 'q1', optionIds: [], other: clean }] }),
            });
          } else {
            await agentApi.send({
              sessionId: item.sessionId,
              text: clean === '__approve__' ? 'yes' : clean === '__deny__' ? 'no' : clean,
              delivery: 'queue-if-active',
            });
          }

          clearWaitingNotificationForKey(item.id);
          nativeBridge.haptic('success');
          return { ok: true };
        } catch (err) {
          const error = err instanceof Error ? err.message : 'Failed to answer agent';
          setChatError(error);
          return { ok: false, error };
        }
      }
      return { ok: false, error: 'Open the session to answer' };
    },
    [clearWaitingNotificationForKey]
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

  // Open any live session (working, waiting, or done) directly inside Orca's main workbench
  const handleJumpToItem = useCallback(
    (item: PetAttentionItem) => {
      nativeBridge.haptic('light');
      if (item.worktreeId) selectWorktree(item.worktreeId);
      if (item.paneId && item.tabId) {
        setActiveTab(item.paneId, item.tabId);
      } else if (item.sessionId) {
        openTab({
          kind: 'agent-session',
          title: item.title,
          agentId: item.agentId || 'claude',
          sessionId: item.sessionId,
          worktreeId: item.worktreeId,
          cwd: item.cwd,
        });
      } else if (item.terminalId) {
        openTab({
          kind: 'terminal',
          title: item.title,
          terminalId: item.terminalId,
          agentId: item.agentId,
          worktreeId: item.worktreeId,
          cwd: item.cwd,
        });
      }
      setActiveView('workbench');
      nativeBridge.floatingPetOpenMain();
    },
    [selectWorktree, setActiveTab, openTab, setActiveView]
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
      title: 'Nexora Companion Ready',
      subtitle: pairing?.hostLabel || 'Remote Host',
      body: 'Desktop notifications are working! Click any alert to jump right into Nexora.',
      worktreeId: activeWorktreeId ?? undefined,
      sound: true,
    });
    pushNotificationRecord(
      {
        kind: 'info',
        title: 'Test notification sent',
        body: ok
          ? 'Native notification delivered.'
          : 'Enable Nexora notifications in System Settings to see OS banners.',
      },
      false
    );
    return ok;
  }, [pairing?.hostLabel, activeWorktreeId, pushNotificationRecord]);

  const handleMarkNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const handleClearAllNotifications = useCallback(() => {
    setNotifications((prev) => {
      const ids = prev.map((n) => n.id);
      if (ids.length > 0) nativeBridge.clearLocalNotifications(ids);
      return [];
    });
    activeWaitingNotifIdsRef.current.clear();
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
      onUpdateChatConfig: handleUpdateChatConfig,
      onRespondApproval: handleRespondApproval,
      onRespondQuestion: handleRespondQuestion,
      onPopOutChatToMain: handlePopOutChatToMain,
      onRefinePrompt: handleRefinePrompt,
      onJumpToItem: handleJumpToItem,
      onAttachSessionInPet: handleAttachSessionInPet,
      onAnswerAttentionItem: handleAnswerAttentionItem,
      onLoadPendingDetail: handleLoadPendingDetail,
      onLaunchView: handleLaunchView,
      onLaunchNewTerminal: handleLaunchNewTerminal,
      onLaunchNewMainChat: handleLaunchNewMainChat,
      onSendTestNotification: handleSendTestNotification,
      onMarkNotificationsRead: handleMarkNotificationsRead,
      onClearAllNotifications: handleClearAllNotifications,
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
      handleUpdateChatConfig,
      handleRespondApproval,
      handleRespondQuestion,
      handlePopOutChatToMain,
      handleRefinePrompt,
      handleJumpToItem,
      handleAttachSessionInPet,
      handleAnswerAttentionItem,
      handleLoadPendingDetail,
      handleLaunchView,
      handleLaunchNewTerminal,
      handleLaunchNewMainChat,
      handleSendTestNotification,
      handleMarkNotificationsRead,
      handleClearAllNotifications,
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
      appearanceSettings,
      terminalSettings,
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
      providers: aiCatalog.providers,
      modelsByProvider: aiCatalog.modelsByProvider,
    }),
    [
      theme,
      surfaceStyle,
      accentColor,
      appearanceSettings,
      terminalSettings,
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
      aiCatalog.providers,
      aiCatalog.modelsByProvider,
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
            case 'updateChatConfig':
              await h.onUpdateChatConfig((action.patch ?? {}) as PetChatConfigPatch);
              reply({ ok: true });
              break;
            case 'attachSession':
              h.onAttachSessionInPet(action.item as PetAttentionItem);
              reply({ ok: true });
              break;
            case 'answerAttention':
              reply(
                (await h.onAnswerAttentionItem(
                  action.item as PetAttentionItem,
                  String(action.answer ?? '')
                )) ?? { ok: true }
              );
              break;
            case 'loadPending':
              reply({
                ok: true,
                detail: await h.onLoadPendingDetail(action.item as PetAttentionItem),
              });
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
            case 'clearAllNotifications':
              h.onClearAllNotifications();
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
