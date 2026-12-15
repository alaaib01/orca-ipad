import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  Check,
  Columns3,
  Copy,
  Edit3,
  Eye,
  GitBranch,
  LayoutDashboard,
  ListChecks,
  ListTodo,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Sliders,
  X,
} from 'lucide-react';
import { ForkRpcError, forkApi, workspacesApi } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { useConnectionStore, useUiStore, useWorkbenchStore, useWorkspaceStore } from '@/state';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  SegmentedControl,
  cn,
} from '@/components/ui';
import { PageFrame } from '../PageShell';
import {
  DEFAULT_TASK_FILTERS,
  FORK_PLAN_RUN_KEY,
  FORK_PLAN_STATUSES,
  consumeRequestedPlan,
  normalizePlanDetail,
  normalizePlanSummary,
  normalizePreset,
  normalizeSidecar,
  type ForkAgentPreset,
  type ForkPlanDetail,
  type ForkPlanDetailTab,
  type ForkPlanRun,
  type ForkPlanSidecar,
  type ForkPlanStatus,
  type ForkPlanStatusFilter,
  type ForkPlanSummary,
  type ForkPlanTask,
  type ForkPlanTaskFilters,
  type ForkPlansProject,
  type ForkTaskStatus,
  type ForkVersionConflict,
} from './plans/types';
import {
  type ForkTaskWorkspaces,
  PLAN_STATUS_BADGE,
  PLAN_STATUS_DOT,
  PLAN_STATUS_LABELS,
  cleanLabels,
  diffPlanUpdate,
  diffTaskUpdate,
  formatUpdatedAt,
  hasStructuredEvidence,
  makeRunId,
  planTaskTotal,
  planToMarkdown,
} from './plans/utils';
import { PlanOverviewTab } from './plans/PlanOverviewTab';
import { bindPlanWorktree, findPlanWorktree } from './plans/planWorktreeBindings';
import { PLAN_RUN_ENDED_EVENT, type PlanRunEndedDetail } from './plans/usePlanRunWatcher';
import { RUN_COMPLETION_REASON } from './plans/runLiveState';
import { PlanBoardTab } from './plans/PlanBoardTab';
import { PlanTasksTab } from './plans/PlanTasksTab';
import {
  ArchivePlanModal,
  CreateWorktreeModal,
  EvidencePromptModal,
  PlanFormModal,
  PresetsModal,
  RunPlanModal,
  TaskFormModal,
  type PlanFormSubmit,
  type RunLaunchPayload,
  type TaskFormSubmit,
} from './plans/PlanModals';

/** Background refresh interval for the open Plans page (agents change plans through orca-util). */
const PLANS_POLL_MS = 30_000;

const EMPTY_SIDECAR: ForkPlanSidecar = {
  taskPresetIds: {},
  repoIds: [],
  taskRepoIds: {},
  runs: {},
};

function extractRawList(res: unknown): unknown[] {
  if (Array.isArray(res)) return res;
  if (res && typeof res === 'object') {
    const obj = res as Record<string, unknown>;
    if (Array.isArray(obj.items)) return obj.items;
    if (Array.isArray(obj.plans)) return obj.plans;
  }
  return [];
}

function isVersionConflict(err: unknown): err is ForkRpcError {
  return err instanceof ForkRpcError && err.code === 'agent_store_version_conflict';
}

export function PlansPage() {
  const connStatus = useConnectionStore((s) => s.status);
  const workspaceCwd = useWorkspaceStore((s) => s.activeWorktreePath);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeRepoId = useWorkspaceStore((s) => s.activeRepoId);
  const repos = useWorkspaceStore((s) => s.repos);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const refreshWorkspaces = useWorkspaceStore((s) => s.refresh);
  const openTab = useWorkbenchStore((s) => s.openTab);
  const setActiveView = useUiStore((s) => s.setActiveView);

  // Project / scope selection
  const [localProjects, setLocalProjects] = useState<ForkPlansProject[]>([]);
  const [sharedProjects, setSharedProjects] = useState<ForkPlansProject[]>([]);
  const [selectedLocalCwd, setSelectedLocalCwd] = useState<string>('');
  const [sharedProjectPath, setSharedProjectPath] = useState<string>('');

  const effectiveCwd = selectedLocalCwd || workspaceCwd || '';
  const isReadOnly = Boolean(sharedProjectPath);

  const initialPendingPlan = useMemo(() => consumeRequestedPlan(), []);

  // List state & filters
  const [plans, setPlans] = useState<ForkPlanSummary[]>([]);
  const [statusFilter, setStatusFilter] = useState<ForkPlanStatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [includeArchived, setIncludeArchived] = useState(
    () => Boolean(initialPendingPlan?.includeArchived),
  );

  // Selection & detail state
  const [selectedId, setSelectedId] = useState<string | null>(
    () => initialPendingPlan?.planId ?? null,
  );
  const [mobileShowDetail, setMobileShowDetail] = useState(
    () => Boolean(initialPendingPlan?.planId),
  );
  const [detail, setDetail] = useState<ForkPlanDetail | null>(null);
  const [sidecar, setSidecar] = useState<ForkPlanSidecar>(EMPTY_SIDECAR);
  const [presets, setPresets] = useState<ForkAgentPreset[]>([]);
  const [detailTab, setDetailTab] = useState<ForkPlanDetailTab>('overview');
  const [taskFilters, setTaskFilters] = useState<ForkPlanTaskFilters>(DEFAULT_TASK_FILTERS);

  // Loading / feedback
  const [loadingList, setLoadingList] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ForkVersionConflict | null>(null);
  const [copiedMd, setCopiedMd] = useState(false);

  // Modals
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<ForkPlanDetail | null>(null);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<ForkPlanTask | null>(null);
  const [presetsModalOpen, setPresetsModalOpen] = useState(false);
  const [runModalOpen, setRunModalOpen] = useState(false);
  const [runTargetTask, setRunTargetTask] = useState<ForkPlanTask | null>(null);
  const [runInitPresetId, setRunInitPresetId] = useState<string | null>(null);
  const [runInitAgent, setRunInitAgent] = useState<string | null>(null);
  const [worktreeModalOpen, setWorktreeModalOpen] = useState(false);
  const [pendingRunAfterWorktree, setPendingRunAfterWorktree] = useState<{
    task: ForkPlanTask | null;
    initPresetId: string | null;
    initAgent: string | null;
  } | null>(null);
  const [archiveModalOpen, setArchiveModalOpen] = useState(false);
  const [evidencePromptTask, setEvidencePromptTask] = useState<ForkPlanTask | null>(null);

  const anyModalOpen =
    planModalOpen ||
    taskModalOpen ||
    presetsModalOpen ||
    runModalOpen ||
    worktreeModalOpen ||
    archiveModalOpen ||
    evidencePromptTask !== null;
  // A modal covers the page banners, so it shows the failure itself; start each modal clean.
  useEffect(() => {
    if (!anyModalOpen) return;
    setError(null);
    setConflict(null);
  }, [anyModalOpen]);

  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  const detailReqSeq = useRef(0);
  const listReqSeq = useRef(0);

  const flashNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  // Reset shared project when active workspace changes
  useEffect(() => {
    setSharedProjectPath('');
    setSelectedLocalCwd('');
  }, [workspaceCwd]);

  // Load projects (listProjects + sharedProjects)
  const loadProjects = useCallback(async () => {
    if (connStatus !== 'connected') return;
    try {
      const [localRes, sharedRes] = await Promise.allSettled([
        forkApi.plans.listProjects(),
        effectiveCwd ? forkApi.plans.sharedProjects(effectiveCwd) : Promise.resolve({ items: [] }),
      ]);
      if (localRes.status === 'fulfilled' && Array.isArray(localRes.value?.items)) {
        setLocalProjects(
          localRes.value.items.filter(
            (p): p is ForkPlansProject =>
              Boolean(p && typeof p.path === 'string' && typeof p.name === 'string'),
          ),
        );
      }
      if (sharedRes.status === 'fulfilled' && Array.isArray(sharedRes.value?.items)) {
        setSharedProjects(
          sharedRes.value.items.filter(
            (p): p is ForkPlansProject =>
              Boolean(p && typeof p.path === 'string' && typeof p.name === 'string'),
          ),
        );
      } else {
        setSharedProjects([]);
      }
    } catch {
      // Non-blocking
    }
  }, [connStatus, effectiveCwd]);

  const loadPresets = useCallback(async () => {
    if (connStatus !== 'connected') return;
    try {
      const res = await forkApi.plans.presetsList();
      const rawItems = Array.isArray(res?.items) ? res.items : [];
      setPresets(
        rawItems
          .map(normalizePreset)
          .filter((p): p is ForkAgentPreset => p !== null),
      );
    } catch {
      // Non-blocking
    }
  }, [connStatus]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  const loadDetail = useCallback(
    async (planId: string, opts?: { quiet?: boolean }): Promise<ForkPlanDetail | null> => {
      if (connStatus !== 'connected' || !effectiveCwd) return null;
      const quiet = Boolean(opts?.quiet);
      const seq = ++detailReqSeq.current;
      if (!quiet) setLoadingDetail(true);
      try {
        const [showRes, sidecarRes] = await Promise.allSettled([
          forkApi.plans.show(effectiveCwd, planId, sharedProjectPath || undefined),
          sharedProjectPath ? Promise.resolve(EMPTY_SIDECAR) : forkApi.plans.sidecarGet(planId),
        ]);
        if (seq !== detailReqSeq.current) return null;

        if (showRes.status === 'rejected') {
          throw showRes.reason;
        }
        const normalized = normalizePlanDetail(showRes.value);
        setDetail(normalized);
        if (sidecarRes.status === 'fulfilled') {
          setSidecar(normalizeSidecar(sidecarRes.value));
        } else {
          setSidecar(EMPTY_SIDECAR);
        }
        return normalized;
      } catch (err) {
        // A background refresh keeps what is shown and stays silent; the next one retries.
        if (seq === detailReqSeq.current && !quiet) {
          setError(err instanceof Error ? err.message : 'Failed to load plan details');
          // Never leave another plan's detail (and its actions) under this selection.
          setDetail((prev) => (prev?.id === planId ? prev : null));
        }
        return null;
      } finally {
        if (seq === detailReqSeq.current) {
          setLoadingDetail(false);
        }
      }
    },
    [connStatus, effectiveCwd, sharedProjectPath],
  );

  // NOTE: selectedId is intentionally NOT in loadList deps (uses selectedIdRef) to avoid refetch loops.
  const loadList = useCallback(async (opts?: { quiet?: boolean }) => {
    if (connStatus !== 'connected' || !effectiveCwd) return;
    const quiet = Boolean(opts?.quiet);
    const seq = ++listReqSeq.current;
    // A detail load still in flight for the previous scope must not land after this list.
    detailReqSeq.current += 1;
    if (!quiet) {
      setLoadingList(true);
      setError(null);
    }
    try {
      const res = await forkApi.plans.list(effectiveCwd, {
        includeArchived,
        ...(sharedProjectPath ? { project: sharedProjectPath } : {}),
      });
      if (seq !== listReqSeq.current) return;
      const list = extractRawList(res)
        .map(normalizePlanSummary)
        .filter((p): p is ForkPlanSummary => p !== null)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      setPlans(list);

      const currentId = selectedIdRef.current;
      const nextId =
        currentId && list.some((p) => p.id === currentId) ? currentId : (list[0]?.id ?? null);
      setSelectedId(nextId);
      if (nextId) {
        await loadDetail(nextId, { quiet });
      } else {
        setDetail(null);
        setSidecar(EMPTY_SIDECAR);
        setLoadingDetail(false);
      }
    } catch (err) {
      if (seq === listReqSeq.current) {
        if (!quiet) setError(err instanceof Error ? err.message : 'Failed to load plans');
        setLoadingDetail(false);
      }
    } finally {
      if (seq === listReqSeq.current) {
        setLoadingList(false);
      }
    }
  }, [connStatus, effectiveCwd, includeArchived, sharedProjectPath, loadDetail]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  // Pick up changes agents make through orca-util while the page is open: a quiet reload every
  // PLANS_POLL_MS and on returning to the app. Skipped while a modal is open, a write is in flight
  // or a load is already running, so it never replaces what the user is editing.
  const pollGateRef = useRef(false);
  pollGateRef.current = anyModalOpen || busy || loadingList || loadingDetail;
  useEffect(() => {
    if (connStatus !== 'connected' || !effectiveCwd) return;
    const tick = () => {
      if (document.visibilityState !== 'visible' || pollGateRef.current) return;
      void loadList({ quiet: true });
    };
    const timer = window.setInterval(tick, PLANS_POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [connStatus, effectiveCwd, loadList]);

  const handleSelectPlan = (id: string) => {
    setSelectedId(id);
    setMobileShowDetail(true);
    setConflict(null);
    setTaskFilters(DEFAULT_TASK_FILTERS);
    void loadDetail(id);
  };

  // Status tab counts + filtered plan list
  const statusCounts = useMemo(() => {
    const counts: Record<ForkPlanStatusFilter, number> = {
      all: plans.length,
      draft: 0,
      approved: 0,
      done: 0,
      abandoned: 0,
    };
    for (const p of plans) {
      counts[p.status] += 1;
    }
    return counts;
  }, [plans]);

  const filteredPlans = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    return plans.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!needle) return true;
      return [p.title, p.summary, p.id, ...p.keywords].some((s) =>
        s.toLowerCase().includes(needle),
      );
    });
  }, [plans, statusFilter, searchQuery]);

  /* ------------------------------------------------------------------------ */
  /* Mutations with Optimistic Conflict Handling                              */
  /* ------------------------------------------------------------------------ */

  const runMutation = async <T,>(
    fn: () => Promise<T>,
    opts: {
      retryLabel: string;
      retryOnFresh?: (fresh: ForkPlanDetail) => Promise<void>;
      reloadAfter?: boolean;
    },
  ): Promise<T | null> => {
    if (!effectiveCwd || isReadOnly) return null;
    setBusy(true);
    setError(null);
    try {
      const result = await fn();
      setConflict(null);
      if (opts.reloadAfter !== false) {
        await loadList();
      }
      return result;
    } catch (err) {
      if (isVersionConflict(err)) {
        setConflict({
          message:
            err.message ||
            'This plan or task was modified elsewhere before your change was saved.',
          retryLabel: opts.retryLabel,
          retryAction: opts.retryOnFresh,
        });
      } else {
        setError(err instanceof Error ? err.message : 'Operation failed');
      }
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleReloadConflict = async () => {
    const id = selectedIdRef.current;
    setConflict(null);
    if (id) await loadDetail(id);
    await loadList();
  };

  const handleRetryConflict = async () => {
    const currentConflict = conflict;
    const id = selectedIdRef.current;
    if (!currentConflict?.retryAction || !id) {
      await handleReloadConflict();
      return;
    }
    const fresh = await loadDetail(id);
    if (!fresh) return;
    setConflict(null);
    await currentConflict.retryAction(fresh);
  };

  const handleInlineStatusChange = async (nextStatus: ForkPlanStatus) => {
    if (!detail || isReadOnly || nextStatus === detail.status) return;
    const planId = detail.id;
    const exec = async (expectVersion: number) => {
      await forkApi.plans.update({
        cwd: effectiveCwd,
        planId,
        expectVersion,
        status: nextStatus,
      });
    };
    await runMutation(() => exec(detail.version), {
      retryLabel: `Set status to ${PLAN_STATUS_LABELS[nextStatus]}`,
      retryOnFresh: async (fresh) => {
        await runMutation(() => exec(fresh.version), {
          retryLabel: `Set status to ${PLAN_STATUS_LABELS[nextStatus]}`,
        });
      },
    });
  };

  const handleSavePlanModal = async (values: PlanFormSubmit): Promise<boolean> => {
    if (!effectiveCwd || isReadOnly) return false;
    const title = values.title.trim();
    const summary = values.summary.trim();
    const keywords = values.keywords.trim();
    if (editingPlan) {
      const planId = editingPlan.id;
      // Only what the user changed: a retry on a newer version keeps everyone else's edits.
      const fields = diffPlanUpdate(editingPlan, values);
      if (Object.keys(fields).length === 0) {
        flashNotice('No changes to save');
        return true;
      }
      const exec = (expectVersion: number) =>
        forkApi.plans.update({ cwd: effectiveCwd, planId, expectVersion, ...fields });
      const res = await runMutation(
        () =>
          withFreshRetry(planId, (fresh) => exec(fresh ? fresh.version : editingPlan.version)),
        { retryLabel: 'Save plan edits' },
      );
      if (res !== null) {
        flashNotice('Plan saved');
        return true;
      }
      return false;
    }
    const createStatus: 'draft' | 'approved' =
      values.status === 'approved' ? 'approved' : 'draft';
    const res = await runMutation(
      () =>
        forkApi.plans.create({
          cwd: effectiveCwd,
          title,
          summary: summary || title,
          keywords: keywords || title.toLowerCase(),
          ...(values.description ? { description: values.description } : {}),
          status: createStatus,
        }),
      { retryLabel: 'Create plan', reloadAfter: false },
    );
    if (res !== null) {
      const created = normalizePlanSummary(res);
      if (created?.id) {
        // loadList keeps the ref's selection; the ref only syncs on render, so set it now.
        selectedIdRef.current = created.id;
        setSelectedId(created.id);
        setMobileShowDetail(true);
      }
      await loadList();
      flashNotice('Plan created');
      return true;
    }
    return false;
  };

  const handleArchivePlan = async (): Promise<boolean> => {
    if (!detail || !effectiveCwd || isReadOnly) return false;
    const planId = detail.id;
    const exec = (expectVersion: number) =>
      forkApi.plans.archive(effectiveCwd, planId, expectVersion);
    const res = await runMutation(() => exec(detail.version), {
      retryLabel: 'Archive plan',
      retryOnFresh: async (fresh) => {
        await runMutation(() => exec(fresh.version), { retryLabel: 'Archive plan' });
      },
    });
    if (res !== null) {
      flashNotice('Plan archived');
      return true;
    }
    return false;
  };

  const handleQuickAddTask = async (title: string): Promise<boolean> => {
    if (!detail || !effectiveCwd || isReadOnly) return false;
    const res = await runMutation(() => forkApi.plans.addTask(effectiveCwd, detail.id, title), {
      retryLabel: 'Add task',
    });
    return res !== null;
  };

  /** Moves a task; Done without structured evidence asks for an evidence line first. */
  const handleMoveTaskStatus = async (
    task: ForkPlanTask,
    nextStatus: ForkTaskStatus,
    evidenceEntry?: string,
  ): Promise<boolean> => {
    if (!detail || !effectiveCwd || isReadOnly || task.status === nextStatus) return false;
    if (nextStatus === 'done' && !evidenceEntry && !hasStructuredEvidence(task.evidence)) {
      setEvidencePromptTask(task);
      return false;
    }
    const planId = detail.id;
    const taskId = task.id;
    const exec = (expectVersion: number) =>
      forkApi.plans.updateTask({
        cwd: effectiveCwd,
        planId,
        taskId,
        expectVersion,
        status: nextStatus,
        ...(evidenceEntry ? { evidence: [evidenceEntry] } : {}),
      });
    const res = await runMutation(
      () => withFreshRetry(planId, (fresh) => exec(freshTaskVersion(fresh, task))),
      { retryLabel: `Move "${task.title}" to ${nextStatus}` },
    );
    return res !== null;
  };

  const handleSaveTaskModal = async (values: TaskFormSubmit): Promise<boolean> => {
    if (!detail || !effectiveCwd || isReadOnly) return false;
    const planId = detail.id;

    if (editingTask) {
      const original = editingTask;
      const taskId = original.id;
      // Only what the user changed: evidence is appended by the host, so only new entries go.
      const fields = diffTaskUpdate(original, values);
      if (
        fields.status === 'done' &&
        !hasStructuredEvidence([...original.evidence, ...(fields.evidence ?? [])])
      ) {
        setError(
          'Done needs structured evidence: add an entry like "pnpm test -> exit 0" or "manual: <check you ran>".',
        );
        return false;
      }
      const repoChanged = (sidecar.taskRepoIds[taskId] ?? null) !== values.repoId;
      const presetChanged = (sidecar.taskPresetIds[taskId] ?? null) !== values.presetId;
      if (Object.keys(fields).length === 0 && !repoChanged && !presetChanged) {
        flashNotice('No changes to save');
        return true;
      }
      const res = await runMutation(
        async () => {
          if (Object.keys(fields).length > 0) {
            await withFreshRetry(planId, (fresh) => {
              const current = freshTask(fresh, original);
              // Evidence already on the host (an earlier save) must not be appended twice.
              const evidence = fields.evidence?.filter((e) => !current.evidence.includes(e));
              const payload = {
                ...fields,
                evidence: evidence && evidence.length > 0 ? evidence : undefined,
              };
              if (Object.values(payload).every((v) => v === undefined)) {
                return Promise.resolve(null);
              }
              return forkApi.plans.updateTask({
                cwd: effectiveCwd,
                planId,
                taskId,
                expectVersion: current.version,
                ...payload,
              });
            });
          }
          await saveTaskBindings(planId, taskId, {
            ...(repoChanged ? { repoId: values.repoId } : {}),
            ...(presetChanged ? { presetId: values.presetId } : {}),
          });
          return true;
        },
        { retryLabel: `Save task "${values.title}"` },
      );
      if (res !== null) {
        flashNotice('Task saved');
        return true;
      }
      return false;
    }

    const labels = cleanLabels(values.labels);
    const res = await runMutation(
      async () => {
        const created = await forkApi.plans.addTask(effectiveCwd, planId, values.title.trim(), {
          ...(values.description ? { description: values.description } : {}),
          ...(values.phase ? { phase: values.phase } : {}),
          ...(values.priority !== null ? { priority: values.priority } : {}),
          ...(labels.length > 0 ? { labels } : {}),
          ...(values.dependsOn.length > 0 ? { dependsOn: values.dependsOn } : {}),
        });
        const createdTask =
          created && typeof created === 'object' && 'id' in created
            ? String((created as Record<string, unknown>).id)
            : null;
        if (createdTask) {
          await saveTaskBindings(planId, createdTask, {
            ...(values.repoId ? { repoId: values.repoId } : {}),
            ...(values.presetId ? { presetId: values.presetId } : {}),
          });
        }
        return created;
      },
      { retryLabel: `Add task "${values.title}"` },
    );
    return res !== null;
  };

  /**
   * Runs a store write; on a version conflict it reloads the plan once and runs again with the
   * fresh detail (callers send only changed fields, so the retry keeps other people's edits).
   */
  const withFreshRetry = async <T,>(
    planId: string,
    run: (fresh: ForkPlanDetail | null) => Promise<T>,
  ): Promise<T> => {
    try {
      return await run(null);
    } catch (err) {
      if (!isVersionConflict(err)) throw err;
      const fresh = await loadDetail(planId);
      if (!fresh) throw err;
      return run(fresh);
    }
  };

  const freshTask = (fresh: ForkPlanDetail | null, task: ForkPlanTask): ForkPlanTask => {
    if (!fresh) return task;
    const found = fresh.workItems.find((t) => t.id === task.id);
    if (!found) throw new Error(`Task "${task.title}" was deleted elsewhere.`);
    return found;
  };
  const freshTaskVersion = (fresh: ForkPlanDetail | null, task: ForkPlanTask): number =>
    freshTask(fresh, task).version;

  /** Repo/preset bindings live in the sidecar; a failed one is reported, not swallowed. */
  const saveTaskBindings = async (
    planId: string,
    taskId: string,
    change: { repoId?: string | null; presetId?: string | null },
  ) => {
    const results = await Promise.allSettled([
      'repoId' in change ? forkApi.plans.taskRepoSet(planId, taskId, change.repoId ?? null) : null,
      'presetId' in change
        ? forkApi.plans.taskPresetSet(planId, taskId, change.presetId ?? null)
        : null,
    ]);
    const failed = results.filter((r) => r.status === 'rejected');
    if (failed.length > 0) {
      const reason = (failed[0] as PromiseRejectedResult).reason;
      throw new Error(
        `Task saved, but its repository/preset binding failed: ${reason instanceof Error ? reason.message : String(reason)}`,
      );
    }
  };

  const handleDeleteTask = async (task: ForkPlanTask): Promise<boolean> => {
    if (!detail || !effectiveCwd || isReadOnly) return false;
    const planId = detail.id;
    const taskId = task.id;
    const exec = (expectVersion: number) =>
      forkApi.plans.deleteTask(effectiveCwd, planId, taskId, expectVersion);
    const res = await runMutation(() => exec(task.version), {
      retryLabel: `Delete task "${task.title}"`,
      retryOnFresh: async (fresh) => {
        const freshTask = fresh.workItems.find((t) => t.id === taskId);
        if (!freshTask) return;
        await runMutation(() => exec(freshTask.version), {
          retryLabel: `Delete task "${task.title}"`,
        });
      },
    });
    return res !== null;
  };

  /* ------------------------------------------------------------------------ */
  /* Sidecar, Presets, Export, Worktree & Launch                              */
  /* ------------------------------------------------------------------------ */

  /** Applies a sidecar reply only while its plan is still the selected one. */
  const applySidecarFor = (planId: string, raw: unknown) => {
    if (selectedIdRef.current === planId) setSidecar(normalizeSidecar(raw));
  };

  const handleSetPlanRepos = async (repoIds: string[]) => {
    if (!detail || isReadOnly) return;
    const planId = detail.id;
    setBusy(true);
    try {
      const updated = await forkApi.plans.planReposSet(planId, repoIds);
      applySidecarFor(planId, updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update linked repos');
    } finally {
      setBusy(false);
    }
  };

  // usePlanRunWatcher recorded a run's outcome: show it without waiting for the next refresh.
  useEffect(() => {
    const onEnded = (event: Event) => {
      const { planId } = (event as CustomEvent<PlanRunEndedDetail>).detail ?? {};
      if (!planId || planId !== selectedIdRef.current || sharedProjectPath) return;
      void forkApi.plans
        .sidecarGet(planId)
        .then((raw) => {
          if (selectedIdRef.current === planId) setSidecar(normalizeSidecar(raw));
        })
        .catch(() => undefined);
    };
    window.addEventListener(PLAN_RUN_ENDED_EVENT, onEnded);
    return () => window.removeEventListener(PLAN_RUN_ENDED_EVENT, onEnded);
  }, [sharedProjectPath]);

  /**
   * Records how a run ended, for runs the watcher cannot follow (launched on another device, or a
   * turn that ended without a clear verdict); the host keeps an ended run from being reopened.
   */
  const handleEndRun = async (run: ForkPlanRun, outcome: 'done' | 'failed' | 'stopped') => {
    if (!detail || isReadOnly) return;
    const planId = detail.id;
    setBusy(true);
    try {
      await forkApi.plans.runUpdate(
        planId,
        run.runId,
        {
          outcome,
          endedAt: Date.now(),
          completionReason: RUN_COMPLETION_REASON[outcome],
        },
        run.attempt,
      );
      applySidecarFor(planId, await forkApi.plans.sidecarGet(planId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record the run outcome');
    } finally {
      setBusy(false);
    }
  };

  const handleSetDefaultPreset = async (presetId: string | null) => {
    if (!detail || isReadOnly) return;
    const planId = detail.id;
    setBusy(true);
    try {
      const updated = await forkApi.plans.planPresetSet(planId, presetId);
      applySidecarFor(planId, updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update default preset');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePreset = async (preset: ForkAgentPreset): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await forkApi.plans.presetSave(preset as unknown as Record<string, unknown>);
      await loadPresets();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save preset');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePreset = async (presetId: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await forkApi.plans.presetDelete(presetId);
      await loadPresets();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete preset');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleCopyMarkdown = async () => {
    if (!detail) return;
    const md = planToMarkdown(detail);
    const ok = await nativeBridge.copyText(md);
    if (ok) {
      nativeBridge.haptic('success');
      setCopiedMd(true);
      window.setTimeout(() => setCopiedMd(false), 1800);
    }
  };

  const handleShareMarkdown = async () => {
    if (!detail) return;
    const md = planToMarkdown(detail);
    try {
      await nativeBridge.shareText(md, detail.title);
    } catch {
      // User dismissed share sheet
    }
  };

  const resolveRequiredRepoIds = (): string[] => {
    const ids: string[] = [...sidecar.repoIds];
    for (const raw of detail?.repos ?? []) {
      const key = raw.trim().toLowerCase();
      if (!key) continue;
      const matched = repos.find(
        (r) =>
          r.id.toLowerCase() === key ||
          (r.name || '').toLowerCase() === key ||
          (r.displayName || '').toLowerCase() === key ||
          ((r.path || '').split('/').pop()?.toLowerCase() ?? '') === key
      );
      if (matched && !ids.includes(matched.id)) {
        ids.push(matched.id);
      }
    }
    return ids;
  };

  const findPlanWorktreeForRepo = (repoId: string | null | undefined) => {
    if (!repoId || !detail) return null;
    return findPlanWorktree(detail, repoId, useWorkspaceStore.getState().worktrees);
  };

  /** The repo a run starts in: the task's own repository override, else the plan's primary repo. */
  const runRepoIdFor = (task: ForkPlanTask | null): string | null => {
    const override = task ? sidecar.taskRepoIds[task.id] : undefined;
    if (override && repos.some((r) => r.id === override)) return override;
    return resolveRequiredRepoIds()[0] ?? activeRepoId ?? null;
  };

  /** Required repos (or the active repo when none are linked) lacking a plan worktree. */
  const missingPlanWorktreeRepoIds = (task: ForkPlanTask | null = null): string[] => {
    const required = resolveRequiredRepoIds();
    const base = required.length > 0 ? required : activeRepoId ? [activeRepoId] : [];
    const taskRepo = task ? runRepoIdFor(task) : null;
    const ids = taskRepo && !base.includes(taskRepo) ? [taskRepo, ...base] : base;
    return ids.filter(
      (id) => repos.some((r) => r.id === id) && !findPlanWorktreeForRepo(id),
    );
  };

  const repoLabel = (repoId: string) => {
    const r = repos.find((x) => x.id === repoId);
    return r?.displayName || r?.name || repoId;
  };

  const handleCreateWorktree = async (args: {
    repoId: string;
    branch: string;
    baseBranch?: string;
    alsoRepoIds?: string[];
  }): Promise<boolean> => {
    if (!detail) return false;
    setBusy(true);
    setError(null);
    const created: string[] = [];
    const failed: string[] = [];
    try {
      const targets = [args.repoId, ...(args.alsoRepoIds ?? []).filter((id) => id !== args.repoId)];
      for (const [index, repoId] of targets.entries()) {
        try {
          const wt = await workspacesApi.createWorktree({
            repoId,
            branch: args.branch,
            // Base branch names are per repo; apply the typed one to the chosen repo only.
            ...(index === 0 && args.baseBranch ? { baseBranch: args.baseBranch } : {}),
          });
          if (wt?.id) bindPlanWorktree(detail.id, repoId, wt.id);
          created.push(repoId);
        } catch (err) {
          if (index === 0) throw err;
          failed.push(`${repoLabel(repoId)}: ${err instanceof Error ? err.message : 'failed'}`);
        }
      }
      await refreshWorkspaces();
      flashNotice(
        created.length > 1
          ? `Created ${args.branch} worktrees in ${created.map(repoLabel).join(', ')}`
          : `Created worktree for ${args.branch}`,
      );
      if (failed.length > 0) {
        setError(`Some plan worktrees were not created — ${failed.join('; ')}`);
      }
      if (pendingRunAfterWorktree) {
        const next = pendingRunAfterWorktree;
        setPendingRunAfterWorktree(null);
        setWorktreeModalOpen(false);
        setRunTargetTask(next.task);
        setRunInitPresetId(next.initPresetId);
        setRunInitAgent(next.initAgent);
        setRunModalOpen(true);
      }
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create worktree');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const openRunModal = (
    task: ForkPlanTask | null,
    initPresetId?: string | null,
    initAgent?: string | null,
  ) => {
    if (repos.length > 0 && missingPlanWorktreeRepoIds(task).length > 0) {
      setPendingRunAfterWorktree({
        task,
        initPresetId: initPresetId ?? null,
        initAgent: initAgent ?? null,
      });
      setWorktreeModalOpen(true);
      return;
    }
    setRunTargetTask(task);
    setRunInitPresetId(initPresetId ?? null);
    setRunInitAgent(initAgent ?? null);
    setRunModalOpen(true);
  };

  const handleLaunchRun = async (payload: RunLaunchPayload) => {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      // The run starts on its repo's plan worktree (task override, else the plan's primary repo).
      const mainPlanWt = findPlanWorktreeForRepo(runRepoIdFor(payload.task));
      // Without one, worktree id and cwd come from the same place: the sidebar worktree only
      // when the page shows its project, never paired with another picked project's path.
      const targetWorktreeId =
        mainPlanWt?.id ??
        (!selectedLocalCwd || selectedLocalCwd === workspaceCwd ? activeWorktreeId : null) ??
        undefined;
      const targetCwd = mainPlanWt?.path ?? (effectiveCwd || undefined);

      const tabTitle = payload.task
        ? `Task: ${payload.task.title}`
        : `Plan: ${detail.title}`;
      // The tab carries the run id so usePlanRunWatcher can record how it ends; a read-only
      // (shared) project records no run, so its tabs are not followed.
      const runId = makeRunId();
      const startedAt = Date.now();
      const runMeta = isReadOnly ? {} : { planRunId: runId, planRunStartedAt: startedAt };
      const tabId = openTab(
        payload.surface === 'terminal'
          ? {
              kind: 'terminal',
              title: tabTitle,
              worktreeId: targetWorktreeId,
              cwd: targetCwd,
              agentId: payload.agent,
              metadata: {
                initialPrompt: payload.prompt,
                planId: detail.id,
                taskId: payload.task?.id,
                ...runMeta,
              },
            }
          : {
              kind: 'agent-session',
              title: tabTitle,
              worktreeId: targetWorktreeId,
              cwd: targetCwd,
              agentId: payload.agent,
              metadata: {
                initialPrompt: payload.prompt,
                autoSubmitPrompt: true,
                model: payload.model || undefined,
                effort: payload.effort || 'medium',
                ...(payload.mode ? { permissionMode: payload.mode } : {}),
                planId: detail.id,
                taskId: payload.task?.id,
                ...runMeta,
              },
            },
      );

      // Record run in sidecar (best-effort when not read-only)
      if (!isReadOnly) {
        const runRecord: ForkPlanRun = {
          runId,
          ...(payload.task ? { taskId: payload.task.id } : {}),
          tabId,
          worktreeId: targetWorktreeId,
          agent: payload.agent || 'claude',
          ...(payload.model ? { model: payload.model } : {}),
          ...(payload.presetId ? { presetId: payload.presetId } : {}),
          startedAt,
          outcome: 'running',
        };
        try {
          const updatedSidecar = await forkApi.plans.runAdd(
            detail.id,
            runRecord as unknown as Record<string, unknown>,
          );
          applySidecarFor(detail.id, updatedSidecar);
        } catch {
          // Non-blocking: still open workbench
        }
      }

      setRunModalOpen(false);
      setActiveView('workbench');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to launch run');
    } finally {
      setBusy(false);
    }
  };

  /* ------------------------------------------------------------------------ */
  /* Project Picker Value Encoding                                            */
  /* ------------------------------------------------------------------------ */

  const pickerValue = sharedProjectPath
    ? `shared:${sharedProjectPath}`
    : selectedLocalCwd
      ? `local:${selectedLocalCwd}`
      : 'workspace';

  const handlePickerChange = (val: string) => {
    // Drop replies still in flight for the previous project.
    detailReqSeq.current += 1;
    listReqSeq.current += 1;
    setConflict(null);
    setSelectedId(null);
    setDetail(null);
    setSidecar(EMPTY_SIDECAR);
    if (val === 'workspace') {
      setSharedProjectPath('');
      setSelectedLocalCwd('');
    } else if (val.startsWith('shared:')) {
      setSharedProjectPath(val.slice('shared:'.length));
    } else if (val.startsWith('local:')) {
      setSharedProjectPath('');
      setSelectedLocalCwd(val.slice('local:'.length));
    }
  };

  const activeScopeLabel = useMemo(() => {
    if (sharedProjectPath) {
      const match = sharedProjects.find((p) => p.path === sharedProjectPath);
      return match ? `${match.name} (Shared · Read-only)` : `${sharedProjectPath} (Read-only)`;
    }
    if (selectedLocalCwd) {
      const match = localProjects.find((p) => p.path === selectedLocalCwd);
      return match ? match.name : selectedLocalCwd;
    }
    return workspaceCwd || 'Select a workspace or project';
  }, [sharedProjectPath, sharedProjects, selectedLocalCwd, localProjects, workspaceCwd]);

  // Plan-worktree state for the run/create modals (re-derived when worktrees change).
  const modalAlert = anyModalOpen ? (error ?? conflict?.message ?? null) : null;
  const worktreeModalRepoIds =
    worktreeModalOpen && detail
      ? missingPlanWorktreeRepoIds(pendingRunAfterWorktree?.task ?? null)
      : [];
  // Tasks bound to their own repo run in that repo's plan worktree; the plan prompt names it.
  const runTaskWorkspaces: ForkTaskWorkspaces = (() => {
    const out: ForkTaskWorkspaces = {};
    if (!runModalOpen || !detail) return out;
    for (const item of detail.workItems) {
      const repoId = sidecar.taskRepoIds[item.id];
      if (!repoId) continue;
      const wt = findPlanWorktree(detail, repoId, worktrees);
      if (wt) out[item.id] = { repo: repoLabel(repoId), worktreeId: wt.id, path: wt.path };
    }
    return out;
  })();
  const runWorktreeWarning = (() => {
    if (!runModalOpen || !detail) return null;
    const primaryRepoId = runRepoIdFor(runTargetTask);
    if (!primaryRepoId || findPlanWorktree(detail, primaryRepoId, worktrees)) return null;
    const active = worktrees.find((w) => w.id === activeWorktreeId);
    const where = active
      ? active.displayName || active.branch || active.name
      : effectiveCwd || 'the active workspace';
    return `No plan worktree for ${repoLabel(primaryRepoId)} — this run will start in ${where}.`;
  })();

  return (
    <PageFrame
      title="Plans"
      subtitle={activeScopeLabel}
      icon={<ListTodo className="w-4 h-4" />}
      loading={loadingList || loadingDetail}
      error={error}
      onRefresh={() => void loadList()}
      onClearError={() => setError(null)}
      actions={
        <div className="flex items-center gap-1.5">
          {isReadOnly && (
            <Badge variant="warning">
              <Lock className="w-3 h-3" />
              Read-only
            </Badge>
          )}
          <Button
            size="xs"
            variant="outline"
            onClick={() => setPresetsModalOpen(true)}
            icon={<Sliders className="w-3.5 h-3.5" />}
          >
            Presets
          </Button>
          {!isReadOnly && effectiveCwd && (
            <Button
              size="xs"
              variant="primary"
              onClick={() => {
                setEditingPlan(null);
                setPlanModalOpen(true);
              }}
              icon={<Plus className="w-3.5 h-3.5" />}
            >
              New Plan
            </Button>
          )}
        </div>
      }
      toolbar={
        <div className="flex flex-wrap items-center gap-2">
          {/* Project / Scope Picker */}
          <select
            aria-label="Project scope"
            value={pickerValue}
            onChange={(e) => handlePickerChange(e.target.value)}
            className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 max-w-[240px]"
          >
            <option value="workspace">
              {workspaceCwd ? 'Current Workspace' : 'No Active Workspace'}
            </option>
            {localProjects.length > 0 && (
              <optgroup label="Local Projects">
                {localProjects.map((p) => (
                  <option key={p.path} value={`local:${p.path}`}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            )}
            {sharedProjects.length > 0 && (
              <optgroup label="Shared Projects (Read-only)">
                {sharedProjects.map((p) => (
                  <option key={p.path} value={`shared:${p.path}`}>
                    {p.name} (read-only)
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          {/* Status Filter Tabs with Live Counts */}
          <SegmentedControl<ForkPlanStatusFilter>
            size="sm"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: 'all', label: 'All', badge: statusCounts.all },
              { value: 'draft', label: 'Draft', badge: statusCounts.draft },
              { value: 'approved', label: 'Approved', badge: statusCounts.approved },
              { value: 'done', label: 'Done', badge: statusCounts.done },
              { value: 'abandoned', label: 'Abandoned', badge: statusCounts.abandoned },
            ]}
          />

          {/* Show Archived Toggle */}
          <label className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg border border-border bg-surface/60 text-xs text-muted-foreground hover-text-fg cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
              className="rounded border-border"
            />
            <span>Show archived</span>
          </label>
        </div>
      }
    >
      {/* Notice Toast Banner */}
      {notice && (
        <div className="px-4 pt-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-success/12 border border-success/25 text-success text-xs">
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="p-0.5 hover:opacity-75 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Version Conflict Banner */}
      {conflict && (
        <div className="px-4 pt-2.5 shrink-0">
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2.5 p-3 rounded-xl bg-warning/12 border border-warning/30 text-xs"
          >
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-semibold text-foreground">Version conflict detected</p>
                <p className="text-muted-foreground break-words">{conflict.message}</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                size="xs"
                variant="outline"
                onClick={() => void handleReloadConflict()}
                icon={<RefreshCw className="w-3 h-3" />}
              >
                Reload latest
              </Button>
              {conflict.retryAction && (
                <Button
                  size="xs"
                  variant="primary"
                  loading={busy}
                  onClick={() => void handleRetryConflict()}
                >
                  Retry: {conflict.retryLabel}
                </Button>
              )}
              <button
                type="button"
                onClick={() => setConflict(null)}
                aria-label="Dismiss conflict"
                className="p-1 text-muted-foreground hover-text-fg cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {!effectiveCwd ? (
        <EmptyState
          icon={<ListTodo className="w-7 h-7" />}
          title="No active worktree or project selected"
          description="Select a workspace from the sidebar or pick a local project above to browse and run plans."
        />
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[320px_1fr] divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
          {/* Left: Plan List */}
          <div
            className={cn(
              'flex flex-col min-h-0 bg-sidebar/25 overflow-hidden',
              mobileShowDetail && detail ? 'hidden lg:flex' : 'flex',
            )}
          >
            {/* Search Input */}
            <div className="p-3 border-b border-border shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search title, summary, ID, keywords…"
                  className="w-full h-8 pl-8 pr-7 rounded-lg border border-border bg-surface text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover-text-fg cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-3 space-y-2">
              {loadingList && plans.length === 0 ? (
                <LoadingState compact label="Loading plans…" />
              ) : filteredPlans.length === 0 ? (
                <EmptyState
                  compact
                  icon={<ListTodo className="w-5 h-5" />}
                  title={plans.length === 0 ? 'No plans yet' : 'No matching plans'}
                  description={
                    plans.length === 0
                      ? 'Create a plan here or via orca-util to coordinate tracked work items.'
                      : 'Try clearing the search query or status filter.'
                  }
                  action={
                    !isReadOnly && plans.length === 0 ? (
                      <Button
                        size="xs"
                        variant="primary"
                        onClick={() => {
                          setEditingPlan(null);
                          setPlanModalOpen(true);
                        }}
                        icon={<Plus className="w-3.5 h-3.5" />}
                      >
                        New Plan
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                filteredPlans.map((p) => {
                  const active = p.id === selectedId;
                  const total = planTaskTotal(p);
                  const pct = total > 0 ? Math.round((p.counts.done / total) * 100) : 0;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleSelectPlan(p.id)}
                      className={cn(
                        'w-full text-left rounded-xl border p-3.5 transition-all space-y-2 cursor-pointer',
                        active
                          ? 'orca-card border-ring/50'
                          : 'bg-card/55 border-border hover:bg-card',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-foreground line-clamp-2 leading-snug">
                          {p.title}
                        </span>
                        <Badge variant={PLAN_STATUS_BADGE[p.status]} className="shrink-0">
                          <span className={cn('w-1.5 h-1.5 rounded-full', PLAN_STATUS_DOT[p.status])} />
                          {PLAN_STATUS_LABELS[p.status]}
                        </Badge>
                      </div>

                      {p.summary && (
                        <p className="text-[11px] text-muted-foreground line-clamp-2 leading-relaxed">
                          {p.summary}
                        </p>
                      )}

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10.5px] text-muted-foreground orca-tabular">
                          <span>
                            {p.counts.done}/{total} done · {pct}%
                          </span>
                          <div className="flex items-center gap-1.5">
                            {p.counts.blocked > 0 && (
                              <span className="text-destructive font-medium">
                                {p.counts.blocked} blocked
                              </span>
                            )}
                            {p.archived && <Badge variant="outline">Archived</Badge>}
                          </div>
                        </div>
                        <div className="h-1 rounded-full bg-muted overflow-hidden">
                          <div
                            className="h-full bg-success transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Plan Detail */}
          <div
            className={cn(
              'flex-1 min-h-0 flex flex-col overflow-hidden',
              mobileShowDetail && detail ? 'flex' : 'hidden lg:flex',
            )}
          >
            {!detail ? (
              loadingDetail ? (
                <LoadingState label="Loading plan…" />
              ) : (
                <EmptyState
                  icon={<ListTodo className="w-6 h-6" />}
                  title="Select a plan"
                  description="Choose a plan from the list to view its overview, board, dependencies, and tasks."
                />
              )
            ) : (
              <>
                {/* Detail Header & Actions */}
                <div className="border-b border-border bg-sidebar/35 px-4 sm:px-5 py-3.5 space-y-3 shrink-0">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setMobileShowDetail(false)}
                          className="lg:hidden inline-flex items-center gap-1 text-xs text-muted-foreground hover-text-fg cursor-pointer mr-1"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          <span>Plans</span>
                        </button>
                        <h2 className="text-base font-semibold tracking-tight text-foreground break-words">
                          {detail.title}
                        </h2>
                        {detail.archived && <Badge variant="outline">Archived</Badge>}
                        {isReadOnly && (
                          <Badge variant="warning">
                            <Eye className="w-3 h-3" />
                            Read-only
                          </Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                        <span className="font-mono">{detail.id}</span>
                        <span className="orca-tabular">v{detail.version}</span>
                        {detail.updatedAt > 0 && (
                          <span className="orca-tabular">
                            Updated {formatUpdatedAt(detail.updatedAt)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Inline Status Select */}
                    <div className="flex items-center gap-2 shrink-0">
                      {isReadOnly ? (
                        <Badge variant={PLAN_STATUS_BADGE[detail.status]}>
                          <span
                            className={cn('w-1.5 h-1.5 rounded-full', PLAN_STATUS_DOT[detail.status])}
                          />
                          {PLAN_STATUS_LABELS[detail.status]}
                        </Badge>
                      ) : (
                        <select
                          aria-label="Plan status"
                          disabled={busy}
                          value={detail.status}
                          onChange={(e) =>
                            void handleInlineStatusChange(e.target.value as ForkPlanStatus)
                          }
                          className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                        >
                          {FORK_PLAN_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {PLAN_STATUS_LABELS[st]}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>

                  {/* Action Buttons Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <SegmentedControl<ForkPlanDetailTab>
                      size="sm"
                      value={detailTab}
                      onChange={setDetailTab}
                      options={[
                        {
                          value: 'overview',
                          label: 'Overview',
                          icon: <LayoutDashboard className="w-3.5 h-3.5" />,
                        },
                        {
                          value: 'board',
                          label: 'Board',
                          icon: <Columns3 className="w-3.5 h-3.5" />,
                        },
                        {
                          value: 'tasks',
                          label: 'Tasks',
                          badge: detail.workItems.length,
                          icon: <ListChecks className="w-3.5 h-3.5" />,
                        },
                      ]}
                    />

                    <div className="flex flex-wrap items-center gap-1.5">
                      {!isReadOnly && (
                        <>
                          <Button
                            size="xs"
                            variant="primary"
                            onClick={() => openRunModal(null)}
                            icon={<Play className="w-3.5 h-3.5" />}
                          >
                            Run Plan
                          </Button>
                          <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => {
                              setEditingTask(null);
                              setTaskModalOpen(true);
                            }}
                            icon={<Plus className="w-3.5 h-3.5" />}
                          >
                            Add Task
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => {
                              setEditingPlan(detail);
                              setPlanModalOpen(true);
                            }}
                            icon={<Edit3 className="w-3.5 h-3.5" />}
                          >
                            Edit
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => setWorktreeModalOpen(true)}
                            icon={<GitBranch className="w-3.5 h-3.5" />}
                          >
                            Worktree
                          </Button>
                        </>
                      )}

                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => void handleCopyMarkdown()}
                        icon={
                          copiedMd ? (
                            <Check className="w-3.5 h-3.5 text-success" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )
                        }
                      >
                        {copiedMd ? 'Copied' : 'Copy MD'}
                      </Button>

                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => void handleShareMarkdown()}
                        icon={<Share2 className="w-3.5 h-3.5" />}
                      >
                        Share
                      </Button>

                      {!isReadOnly && !detail.archived && (
                        <Button
                          size="xs"
                          variant="ghost"
                          className="ml-3 text-destructive hover:text-destructive"
                          onClick={() => setArchiveModalOpen(true)}
                          icon={<Archive className="w-3.5 h-3.5" />}
                        >
                          Archive
                        </Button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Tab Body */}
                <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 sm:p-5">
                  {detailTab === 'overview' && (
                    <PlanOverviewTab
                      plan={detail}
                      sidecar={sidecar}
                      presets={presets}
                      repos={repos}
                      readOnly={isReadOnly}
                      busy={busy}
                      onFilterByStatus={(status) => {
                        setTaskFilters((prev) => ({ ...prev, status }));
                        setDetailTab('tasks');
                      }}
                      onOpenTask={(task) => {
                        setEditingTask(task);
                        setTaskModalOpen(true);
                      }}
                      onSetPlanRepos={handleSetPlanRepos}
                      onSetDefaultPreset={handleSetDefaultPreset}
                      onRerun={(run: ForkPlanRun) => {
                        const targetTask =
                          run.taskId && run.taskId !== FORK_PLAN_RUN_KEY
                            ? (detail.workItems.find((t) => t.id === run.taskId) ?? null)
                            : null;
                        openRunModal(targetTask, run.presetId ?? null, run.agent);
                      }}
                      onEndRun={handleEndRun}
                      onRunTask={(task) => openRunModal(task)}
                      onCloseTask={(task) => void handleMoveTaskStatus(task, 'done')}
                    />
                  )}

                  {detailTab === 'board' && (
                    <PlanBoardTab
                      tasks={detail.workItems}
                      readOnly={isReadOnly}
                      busy={busy}
                      onMoveStatus={handleMoveTaskStatus}
                      onOpenTask={(task) => {
                        setEditingTask(task);
                        setTaskModalOpen(true);
                      }}
                      onRunTask={(task) => openRunModal(task)}
                    />
                  )}

                  {detailTab === 'tasks' && (
                    <PlanTasksTab
                      tasks={detail.workItems}
                      filters={taskFilters}
                      onFiltersChange={(patch) =>
                        setTaskFilters((prev) => ({ ...prev, ...patch }))
                      }
                      readOnly={isReadOnly}
                      busy={busy}
                      onQuickAddTask={handleQuickAddTask}
                      onChangeStatus={handleMoveTaskStatus}
                      onEditTask={(task) => {
                        setEditingTask(task);
                        setTaskModalOpen(true);
                      }}
                      onRunTask={(task) => openRunModal(task)}
                      onDeleteTask={async (task) => {
                        await handleDeleteTask(task);
                      }}
                    />
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Modals */}
      <PlanFormModal
        open={planModalOpen}
        plan={editingPlan}
        busy={busy}
        error={modalAlert}
        onClose={() => setPlanModalOpen(false)}
        onSubmit={handleSavePlanModal}
      />

      <TaskFormModal
        open={taskModalOpen}
        task={editingTask}
        allTasks={detail?.workItems ?? []}
        sidecar={sidecar}
        repos={repos}
        presets={presets}
        readOnly={isReadOnly}
        busy={busy}
        error={modalAlert}
        onClose={() => setTaskModalOpen(false)}
        onSubmit={handleSaveTaskModal}
        onDelete={handleDeleteTask}
      />

      <EvidencePromptModal
        task={evidencePromptTask}
        busy={busy}
        error={modalAlert}
        onClose={() => setEvidencePromptTask(null)}
        onSubmit={async (entry) => {
          const task = evidencePromptTask;
          if (!task) return false;
          const ok = await handleMoveTaskStatus(task, 'done', entry);
          if (ok) flashNotice(`"${task.title}" marked done`);
          return ok;
        }}
      />

      <PresetsModal
        open={presetsModalOpen}
        presets={presets}
        busy={busy}
        error={modalAlert}
        onClose={() => setPresetsModalOpen(false)}
        onSavePreset={handleSavePreset}
        onDeletePreset={handleDeletePreset}
      />

      <RunPlanModal
        open={runModalOpen}
        plan={detail}
        task={runTargetTask}
        sidecar={sidecar}
        presets={presets}
        initialPresetId={runInitPresetId}
        initialAgent={runInitAgent}
        taskWorkspaces={runTaskWorkspaces}
        worktreeWarning={runWorktreeWarning}
        busy={busy}
        error={modalAlert}
        onClose={() => setRunModalOpen(false)}
        onLaunch={handleLaunchRun}
      />

      <CreateWorktreeModal
        open={worktreeModalOpen}
        plan={detail}
        repos={repos}
        defaultRepoId={worktreeModalRepoIds[0] ?? resolveRequiredRepoIds()[0] ?? activeRepoId}
        missingRepoIds={worktreeModalRepoIds}
        busy={busy}
        error={modalAlert}
        onClose={() => {
          setWorktreeModalOpen(false);
          if (pendingRunAfterWorktree) {
            const next = pendingRunAfterWorktree;
            setPendingRunAfterWorktree(null);
            setRunTargetTask(next.task);
            setRunInitPresetId(next.initPresetId);
            setRunInitAgent(next.initAgent);
            setRunModalOpen(true);
          }
        }}
        onCreate={handleCreateWorktree}
      />

      <ArchivePlanModal
        open={archiveModalOpen}
        plan={detail}
        busy={busy}
        error={modalAlert}
        onClose={() => setArchiveModalOpen(false)}
        onConfirm={handleArchivePlan}
      />
    </PageFrame>
  );
}
