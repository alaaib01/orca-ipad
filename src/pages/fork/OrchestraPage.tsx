import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Eye,
  EyeOff,
  GitBranch,
  GitFork,
  MessageSquare,
  Network,
  Plus,
  RefreshCw,
  ShieldCheck,
  Workflow,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { useConnectionStore } from '@/state';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  SegmentedControl,
  StatusDot,
  cn,
} from '@/components/ui';
import { PageFrame } from '../PageShell';
import type { OrchestraActionRequest, OrchestraMutationDraft } from './orchestra/actions';
import { DecisionsTab } from './orchestra/DecisionsTab';
import { LiveDagTab } from './orchestra/LiveDagTab';
import { RunListSidebar } from './orchestra/RunListSidebar';
import { TaskBoardTab } from './orchestra/TaskBoardTab';
import {
  asRecord,
  asString,
  buildRunEntries,
  extractErrorMessage,
  extractRequestId,
  parseServerGates,
  parseServerRuns,
  parseServerTasks,
  parseServerWorkers,
  parseTerminals,
  parseWorkflowRuns,
  parseWorkflowTemplates,
  workflowRunKey,
  type ForkWorkflowRun,
  type ForkWorkflowTemplate,
  type OrchestraRun,
  type OrchestraSnapshot,
  type OrchestraTerminal,
} from './orchestra/types';
import { WorkersOutputTab } from './orchestra/WorkersOutputTab';
import { WorkflowDesignerMode } from './orchestra/WorkflowDesignerMode';
import { WorkflowRunTab } from './orchestra/WorkflowRunTab';
import {
  ReceiptInspectorBanner,
  WriteActionModal,
} from './orchestra/WriteConfirmationModal';

type OrchestraMode = 'runs' | 'workflows';
type RunDetailTab = 'workflow' | 'dag' | 'tasks' | 'workers' | 'decisions';

const COORDINATOR_STORAGE_KEY = 'orca.ipad.orchestra.coordinator.v1';

function readRememberedCoordinator(): string {
  try {
    return window.localStorage.getItem(COORDINATOR_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function saveRememberedCoordinator(handle: string): void {
  try {
    if (handle) window.localStorage.setItem(COORDINATOR_STORAGE_KEY, handle);
    else window.localStorage.removeItem(COORDINATOR_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function OrchestraPage() {
  const connStatus = useConnectionStore((s) => s.status);

  const [mode, setMode] = useState<OrchestraMode>('runs');
  const [runTab, setRunTab] = useState<RunDetailTab>('dag');

  // Data collections
  const [serverRuns, setServerRuns] = useState<OrchestraRun[]>([]);
  const [runCursor, setRunCursor] = useState<string | null>(null);
  const [workflowRuns, setWorkflowRuns] = useState<ForkWorkflowRun[]>([]);
  const [templates, setTemplates] = useState<ForkWorkflowTemplate[]>([]);
  const [terminals, setTerminals] = useState<OrchestraTerminal[]>([]);

  // Selection & UI state
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  /** A workflow the designer should open next (set by a run's "Edit workflow"). */
  const [focusTemplateId, setFocusTemplateId] = useState<string | null>(null);
  const [showLegacy, setShowLegacy] = useState(false);
  const [coordinator, setCoordinator] = useState<string>(readRememberedCoordinator);
  const [observing, setObserving] = useState(true);
  const [copiedId, setCopiedId] = useState(false);

  // Selected server run snapshot
  const [snapshot, setSnapshot] = useState<OrchestraSnapshot | null>(null);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);

  // Loading & Mutation state
  const [loading, setLoading] = useState(false);
  const [loadingMoreRuns, setLoadingMoreRuns] = useState(false);
  const [loadingMoreWorkers, setLoadingMoreWorkers] = useState(false);
  const [loadingTerminals, setLoadingTerminals] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Two-step write confirmation + receipt recovery
  const [actionRequest, setActionRequest] = useState<OrchestraActionRequest | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [recoveryRequestId, setRecoveryRequestId] = useState('');
  const [recoveryRequired, setRecoveryRequired] = useState(false);

  // Refs to avoid refetch loops on row selection
  const selectedKeyRef = useRef<string | null>(selectedKey);
  selectedKeyRef.current = selectedKey;
  const runCursorRef = useRef<string | null>(runCursor);
  runCursorRef.current = runCursor;
  const showLegacyRef = useRef<boolean>(showLegacy);
  showLegacyRef.current = showLegacy;
  const snapshotGenRef = useRef(0);

  /* ----------------------------- Data Fetchers ----------------------------- */

  const loadTerminals = useCallback(async () => {
    if (connStatus !== 'connected') return;
    setLoadingTerminals(true);
    try {
      const res = await forkApi.orchestra.listTerminals();
      setTerminals(parseTerminals(res));
    } catch {
      // Non-fatal: terminals list may be empty
    } finally {
      setLoadingTerminals(false);
    }
  }, [connStatus]);

  const loadTemplates = useCallback(async () => {
    if (connStatus !== 'connected') return;
    try {
      const res = await forkApi.orchestra.listTemplates();
      setTemplates(parseWorkflowTemplates(res));
    } catch {
      // Handled in main load
    }
  }, [connStatus]);

  const loadSnapshotForRun = useCallback(
    async (serverRunId: string, serverRunObj?: OrchestraRun | null) => {
      if (connStatus !== 'connected' || !serverRunId) return;
      const gen = ++snapshotGenRef.current;
      setSnapshotLoading(true);
      try {
        const [taskRes, gateRes, workerRes] = await Promise.all([
          forkApi.orchestra.rpc('orchestration.taskList', { run: serverRunId }, false),
          forkApi.orchestra.rpc('orchestration.gateList', { run: serverRunId }, false),
          forkApi.orchestra.rpc(
            'orchestration.workerList',
            { run: serverRunId, limit: 100, paginate: true, includeRemote: true },
            false
          ),
        ]);
        if (snapshotGenRef.current !== gen) return;
        const parsedTasks = parseServerTasks(taskRes.result, serverRunId);
        const parsedGates = parseServerGates(gateRes.result, serverRunId);
        const parsedWorkers = parseServerWorkers(workerRes.result);
        setSnapshot({
          runId: serverRunId,
          tasks: parsedTasks.tasks,
          gates: parsedGates,
          workers: parsedWorkers.workers,
          legacyReadOnly: (serverRunObj?.legacy ?? 0) !== 0 || parsedTasks.legacyReadOnly,
          workerTotal: parsedWorkers.total,
          hasMoreWorkers: parsedWorkers.hasMore,
          workerCursor: parsedWorkers.nextCursor,
          warnings: parsedWorkers.warnings,
        });
        setSnapshotError(null);
      } catch (err) {
        if (snapshotGenRef.current !== gen) return;
        setSnapshotError(extractErrorMessage(err, 'Could not read run snapshot'));
      } finally {
        if (snapshotGenRef.current === gen) {
          setSnapshotLoading(false);
        }
      }
    },
    [connStatus]
  );

  const loadAll = useCallback(
    async (silent = false) => {
      if (connStatus !== 'connected') return;
      if (!silent) setLoading(true);
      try {
        const [wfRunsRes, srvRunsRes, tplRes] = await Promise.allSettled([
          forkApi.orchestra.listRuns(),
          forkApi.orchestra.rpc('orchestration.runList', { limit: 100 }, false),
          forkApi.orchestra.listTemplates(),
        ]);

        let nextWf: ForkWorkflowRun[] = [];
        let nextSrv: OrchestraRun[] = [];
        const errors: string[] = [];

        if (wfRunsRes.status === 'fulfilled') {
          nextWf = parseWorkflowRuns(wfRunsRes.value);
          setWorkflowRuns(nextWf);
        } else {
          errors.push(extractErrorMessage(wfRunsRes.reason, 'Failed to load workflow runs'));
        }

        if (srvRunsRes.status === 'fulfilled') {
          const parsed = parseServerRuns(srvRunsRes.value.result);
          nextSrv = parsed.runs;
          setServerRuns(parsed.runs);
          setRunCursor(parsed.nextCursor);
        } else {
          errors.push(extractErrorMessage(srvRunsRes.reason, 'Failed to load server runs'));
        }

        if (tplRes.status === 'fulfilled') {
          setTemplates(parseWorkflowTemplates(tplRes.value));
        }

        setPageError(errors.length > 0 ? errors.join(' · ') : null);

        const merged = buildRunEntries(nextSrv, nextWf, showLegacyRef.current);
        const curKey = selectedKeyRef.current;
        const stillValid = curKey && merged.entries.some((e) => e.key === curKey);
        if (!stillValid) {
          const first = merged.entries[0] ?? null;
          setSelectedKey(first?.key ?? null);
          if (first) {
            setRunTab(first.workflow ? 'workflow' : 'dag');
          }
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [connStatus]
  );

  // Initial load on connection
  useEffect(() => {
    if (connStatus !== 'connected') return;
    void loadAll();
    void loadTerminals();
  }, [connStatus, loadAll, loadTerminals]);

  const { entries, legacyCount } = useMemo(
    () => buildRunEntries(serverRuns, workflowRuns, showLegacy),
    [serverRuns, workflowRuns, showLegacy]
  );

  const selectedEntry = useMemo(
    () => entries.find((e) => e.key === selectedKey) ?? entries[0] ?? null,
    [entries, selectedKey]
  );

  // Load snapshot when selected server run changes
  const activeServerRunId = selectedEntry?.serverRunId ?? null;
  const activeServerRunObj = selectedEntry?.serverRun ?? null;

  useEffect(() => {
    if (!activeServerRunId) {
      setSnapshot(null);
      setSnapshotError(null);
      return;
    }
    void loadSnapshotForRun(activeServerRunId, activeServerRunObj);
  }, [activeServerRunId, activeServerRunObj, loadSnapshotForRun]);

  // Live 3-second observation polling while in Runs mode
  useEffect(() => {
    if (connStatus !== 'connected' || mode !== 'runs' || !observing) return;
    const timer = window.setInterval(() => {
      void loadAll(true);
      if (activeServerRunId) {
        void loadSnapshotForRun(activeServerRunId, activeServerRunObj);
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [connStatus, mode, observing, activeServerRunId, activeServerRunObj, loadAll, loadSnapshotForRun]);

  // In Workflows mode only the workflow runs refresh (every 15 s), for the designer's stats and recent runs.
  useEffect(() => {
    if (connStatus !== 'connected' || mode !== 'workflows') return;
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      forkApi.orchestra
        .listRuns()
        .then((res) => setWorkflowRuns(parseWorkflowRuns(res)))
        .catch(() => undefined);
    };
    refresh();
    const timer = window.setInterval(refresh, 15_000);
    return () => window.clearInterval(timer);
  }, [connStatus, mode]);

  /* ---------------------------- Handlers ----------------------------------- */

  const handleSelectRun = (key: string) => {
    const entry = entries.find((e) => e.key === key);
    setSelectedKey(key);
    setNotice(null);
    if (entry) {
      setRunTab(entry.workflow ? 'workflow' : 'dag');
    }
  };

  /** The designer's "Recent runs" chips open a workflow run here. */
  const handleOpenWorkflowRun = (runId: string) => {
    const target = workflowRuns.find((w) => w.id === runId);
    if (!target) return;
    setMode('runs');
    handleSelectRun(workflowRunKey(target));
  };

  /** A run's "Edit workflow" opens its template in the designer. */
  const handleEditWorkflow = (templateId: string) => {
    if (!templates.some((t) => t.id === templateId)) {
      setNotice(`Workflow "${templateId}" is no longer saved, so there is nothing to edit.`);
      return;
    }
    setFocusTemplateId(templateId);
    setMode('workflows');
  };
  const clearFocusTemplate = useCallback(() => setFocusTemplateId(null), []);

  const handleCoordinatorChange = (handle: string) => {
    setCoordinator(handle);
    saveRememberedCoordinator(handle);
  };

  const handleLoadMoreRuns = async () => {
    const cursor = runCursorRef.current;
    if (!cursor || loadingMoreRuns) return;
    setLoadingMoreRuns(true);
    try {
      const res = await forkApi.orchestra.rpc(
        'orchestration.runList',
        { limit: 100, cursor },
        false
      );
      const page = parseServerRuns(res.result);
      setServerRuns((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        return [...prev, ...page.runs.filter((r) => !seen.has(r.id))];
      });
      setRunCursor(page.nextCursor);
    } catch (err) {
      setPageError(extractErrorMessage(err, 'Failed to load more runs'));
    } finally {
      setLoadingMoreRuns(false);
    }
  };

  const handleLoadMoreWorkers = async () => {
    if (!snapshot?.workerCursor || !activeServerRunId || loadingMoreWorkers) return;
    setLoadingMoreWorkers(true);
    try {
      const res = await forkApi.orchestra.rpc(
        'orchestration.workerList',
        {
          run: activeServerRunId,
          limit: 100,
          paginate: true,
          includeRemote: true,
          cursor: snapshot.workerCursor,
        },
        false
      );
      const page = parseServerWorkers(res.result);
      setSnapshot((prev) => {
        if (!prev || prev.runId !== activeServerRunId) return prev;
        const seen = new Set(prev.workers.map((w) => w.dispatchId));
        return {
          ...prev,
          workers: [...prev.workers, ...page.workers.filter((w) => !seen.has(w.dispatchId))],
          workerTotal: page.total,
          hasMoreWorkers: page.hasMore,
          workerCursor: page.nextCursor,
        };
      });
    } catch (err) {
      setSnapshotError(extractErrorMessage(err, 'Failed to load more workers'));
    } finally {
      setLoadingMoreWorkers(false);
    }
  };

  const handleClearFinished = async () => {
    setBusy(true);
    setPageError(null);
    try {
      await forkApi.orchestra.clearFinishedRuns();
      await loadAll();
    } catch (err) {
      setPageError(extractErrorMessage(err, 'Failed to clear finished runs'));
    } finally {
      setBusy(false);
    }
  };

  const handleCancelWorkflow = async (workflowRunId: string) => {
    setBusy(true);
    setPageError(null);
    try {
      await forkApi.orchestra.cancelRun(workflowRunId);
      await loadAll();
    } catch (err) {
      setPageError(extractErrorMessage(err, 'Failed to cancel workflow run'));
    } finally {
      setBusy(false);
    }
  };

  const handleDecideApproval = async (
    workflowRunId: string,
    nodeId: string,
    decision: 'approve' | 'reject',
    answer?: string
  ) => {
    setBusy(true);
    setPageError(null);
    try {
      await forkApi.orchestra.decide({
        id: workflowRunId,
        nodeId,
        decision,
        ...(answer ? { answer } : {}),
      });
      setNotice(`Approval ${decision === 'approve' ? 'approved' : 'rejected'}.`);
      await loadAll();
    } catch (err) {
      setPageError(extractErrorMessage(err, 'Failed to submit decision'));
    } finally {
      setBusy(false);
    }
  };

  const handleRestartWorkflow = async (run: ForkWorkflowRun, restartMode: 'resume' | 'rerun') => {
    setBusy(true);
    setPageError(null);
    try {
      const started = await forkApi.orchestra.startRun({
        templateId: run.templateId,
        environmentId: run.environmentId,
        coordinator: coordinator || run.coordinator || '',
        objective: run.objective || undefined,
        inputs: run.inputs,
        projectId: run.targetProjectId ?? run.projectIds?.[0],
        ...(restartMode === 'resume' ? { resumeFromRunId: run.id } : {}),
      });
      await handleWorkflowRunStarted(started);
    } catch (err) {
      setPageError(extractErrorMessage(err, `Failed to ${restartMode} workflow run`));
    } finally {
      setBusy(false);
    }
  };

  const handleWorkflowRunStarted = async (startedRaw: unknown) => {
    await loadAll();
    setMode('runs');
    const rec = asRecord(startedRaw);
    const runObj = asRecord(rec?.run) ?? rec;
    const orchId = typeof runObj?.orchestrationRunId === 'string' ? runObj.orchestrationRunId : null;
    const wfId = asString(runObj?.id);
    if (orchId) {
      setSelectedKey(orchId);
      setRunTab('workflow');
    } else if (wfId) {
      setSelectedKey(`workflow:${wfId}`);
      setRunTab('workflow');
    }
    setNotice('Workflow run started.');
  };

  const handleConfirmMutation = async (draft: OrchestraMutationDraft) => {
    setBusy(true);
    setMutationError(null);
    setNotice(null);
    try {
      const res = await forkApi.orchestra.rpc(draft.method, draft.params, true);
      setActionRequest(null);

      // If runCreate succeeded, select newly created server run
      if (draft.method === 'orchestration.runCreate') {
        const resultRec = asRecord(res.result);
        const createdRun = asRecord(resultRec?.run);
        const createdId = asString(createdRun?.id || resultRec?.id);
        if (createdId) {
          setSelectedKey(createdId);
          setRunTab('dag');
        }
      }

      setNotice(`${draft.label} succeeded.`);
      await loadAll();
      if (activeServerRunId) {
        await loadSnapshotForRun(activeServerRunId, activeServerRunObj);
      }
    } catch (err) {
      setActionRequest(null);
      setMutationError(extractErrorMessage(err, 'Write operation failed or unconfirmed.'));
      setRecoveryRequestId(extractRequestId(err));
      setRecoveryRequired(true);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyRunId = () => {
    const id = selectedEntry?.serverRunId || selectedEntry?.workflow?.id;
    if (!id) return;
    void navigator.clipboard?.writeText(id).catch(() => {});
    setCopiedId(true);
    window.setTimeout(() => setCopiedId(false), 1800);
  };

  /* --------------------------- Computed Run Stats -------------------------- */

  const activeSnapshot =
    activeServerRunId && snapshot?.runId === activeServerRunId ? snapshot : null;

  const stats = useMemo(() => {
    const tasks = activeSnapshot?.tasks ?? [];
    const gates = activeSnapshot?.gates ?? [];
    const total = tasks.length;
    const completed = tasks.filter((t) => t.status === 'completed').length;
    const inProgress = tasks.filter((t) => t.status === 'dispatched').length;
    const failed = tasks.filter((t) => t.status === 'failed').length;
    const blocked = tasks.filter((t) => t.status === 'blocked').length;
    const pendingDecisions = gates.filter((g) => g.status === 'pending').length;
    return {
      total,
      completed,
      inProgress,
      failed,
      blocked,
      pendingDecisions,
      pct: total > 0 ? Math.round((completed / total) * 100) : 0,
    };
  }, [activeSnapshot]);

  const finishedWorkflowRunsCount = useMemo(
    () =>
      workflowRuns.filter(
        (r) => r.status === 'completed' || r.status === 'failed' || r.status === 'cancelled'
      ).length,
    [workflowRuns]
  );

  const readOnly = Boolean(selectedEntry?.legacy || activeSnapshot?.legacyReadOnly);
  const writesDisabled =
    busy || recoveryRequired || !coordinator.trim() || readOnly || !activeServerRunId;

  const hasWorkflow = Boolean(selectedEntry?.workflow);
  const effectiveTab: RunDetailTab = !hasWorkflow && runTab === 'workflow' ? 'dag' : runTab;

  /* -------------------------------- Render --------------------------------- */

  return (
    <PageFrame
      title="Orchestra"
      subtitle="Multi-agent runs, live task DAGs, worker streams, decision gates & visual workflow designer"
      icon={<GitFork className="w-4 h-4" />}
      loading={loading || snapshotLoading}
      error={pageError}
      onRefresh={() => {
        void loadAll();
        void loadTerminals();
        if (activeServerRunId) void loadSnapshotForRun(activeServerRunId, activeServerRunObj);
      }}
      onClearError={() => setPageError(null)}
      actions={
        <div className="flex items-center gap-2">
          {mode === 'runs' && (
            <Button
              size="xs"
              variant={observing ? 'secondary' : 'ghost'}
              onClick={() => setObserving((v) => !v)}
              icon={
                observing ? (
                  <Eye className="w-3.5 h-3.5 text-success" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5" />
                )
              }
            >
              {observing ? 'Live Observe' : 'Paused'}
            </Button>
          )}
          <Badge variant="ai" className="font-mono hidden md:inline-flex">
            claude-sonnet-5-5 · medium
          </Badge>
        </div>
      }
      toolbar={
        <div className="flex items-center justify-between gap-3">
          <SegmentedControl<OrchestraMode>
            size="sm"
            value={mode}
            onChange={setMode}
            options={[
              {
                value: 'runs',
                label: 'Runs',
                icon: <Activity className="w-3.5 h-3.5" />,
                badge: entries.length,
              },
              {
                value: 'workflows',
                label: 'Workflows',
                icon: <Workflow className="w-3.5 h-3.5" />,
                badge: templates.length,
              },
            ]}
          />
          {mode === 'runs' && coordinator && (
            <span className="text-[11px] font-mono text-muted-foreground hidden sm:inline truncate">
              coord: {coordinator}
            </span>
          )}
        </div>
      }
    >
      {mode === 'workflows' ? (
        <WorkflowDesignerMode
          templates={templates}
          terminals={terminals}
          coordinator={coordinator}
          onTemplatesChanged={loadTemplates}
          onRunStarted={handleWorkflowRunStarted}
          runs={workflowRuns}
          onOpenRun={handleOpenWorkflowRun}
          focusTemplateId={focusTemplateId}
          onFocusHandled={clearFocusTemplate}
        />
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
          {/* Left Run List Sidebar */}
          <RunListSidebar
            entries={entries}
            selectedKey={selectedEntry?.key ?? null}
            legacyCount={legacyCount}
            showLegacy={showLegacy}
            hasMoreRuns={Boolean(runCursor)}
            loading={loading}
            loadingMore={loadingMoreRuns}
            busy={busy}
            finishedWorkflowRunsCount={finishedWorkflowRunsCount}
            coordinator={coordinator}
            terminals={terminals}
            loadingTerminals={loadingTerminals}
            canCreateRun={Boolean(coordinator.trim()) && !recoveryRequired}
            onSelect={handleSelectRun}
            onToggleLegacy={() => setShowLegacy((v) => !v)}
            onLoadMore={() => void handleLoadMoreRuns()}
            onCreateRun={() => setActionRequest({ kind: 'run' })}
            onClearFinished={() => void handleClearFinished()}
            onCoordinatorChange={handleCoordinatorChange}
            onRefreshTerminals={() => void loadTerminals()}
          />

          {/* Right Run Detail Area */}
          <main className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden orca-scroll p-4 sm:p-5 space-y-4">
            {/* Inline Receipt Inspector Banner on Write Failure */}
            {mutationError && (
              <ReceiptInspectorBanner
                mutationError={mutationError}
                initialRequestId={recoveryRequestId}
                loading={loading || snapshotLoading}
                busy={busy}
                onRefresh={() => {
                  void loadAll();
                  if (activeServerRunId) {
                    void loadSnapshotForRun(activeServerRunId, activeServerRunObj);
                  }
                }}
                onUnlock={() => {
                  setRecoveryRequired(false);
                  setMutationError(null);
                  setRecoveryRequestId('');
                }}
              />
            )}

            {notice && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-success/30 bg-success/10 px-3.5 py-2 text-xs text-success">
                <span>{notice}</span>
                <button
                  type="button"
                  onClick={() => setNotice(null)}
                  className="text-[11px] underline cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {!selectedEntry ? (
              <EmptyState
                icon={<GitFork className="w-6 h-6" />}
                title="Select a run or start a workflow"
                description="Choose any orchestration or workflow run on the left, create a new server run, or open the Workflows tab to design and launch one."
                action={
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => setMode('workflows')}
                      icon={<Workflow className="w-3.5 h-3.5" />}
                    >
                      Open Workflows
                    </Button>
                    {coordinator.trim() && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setActionRequest({ kind: 'run' })}
                        icon={<Plus className="w-3.5 h-3.5" />}
                      >
                        New Server Run
                      </Button>
                    )}
                  </div>
                }
              />
            ) : (
              <>
                {/* Run Header Card */}
                <div className="orca-card p-4 space-y-3">
                  <div className="flex flex-col gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <h2
                          className="text-sm font-semibold text-foreground min-w-0 max-w-full break-words"
                          title={selectedEntry.title}
                        >
                          {selectedEntry.title}
                        </h2>
                        {selectedEntry.workflow && (
                          <Badge
                            variant={
                              selectedEntry.workflow.status === 'completed'
                                ? 'success'
                                : selectedEntry.workflow.status === 'failed'
                                  ? 'danger'
                                  : selectedEntry.workflow.status === 'cancelled'
                                    ? 'neutral'
                                    : 'warning'
                            }
                          >
                            {selectedEntry.workflow.status}
                          </Badge>
                        )}
                        {readOnly && <Badge variant="outline">Legacy Read-Only</Badge>}
                        {observing && (
                          <span className="inline-flex items-center gap-1 text-[10.5px] text-success font-medium whitespace-nowrap">
                            <StatusDot kind="connected" pulse size="xs" /> Live 3s
                          </span>
                        )}
                      </div>
                      {selectedEntry.objective &&
                        selectedEntry.objective !== selectedEntry.title && (
                          <p className="text-xs text-muted-foreground leading-relaxed break-words whitespace-pre-wrap">
                            {selectedEntry.objective}
                          </p>
                        )}
                    </div>

                    {/* Header Actions */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeServerRunId && (
                        <>
                          <Button
                            size="xs"
                            variant="primary"
                            disabled={writesDisabled}
                            onClick={() => setActionRequest({ kind: 'task' })}
                            icon={<Plus className="w-3.5 h-3.5" />}
                            title={
                              coordinator.trim()
                                ? 'Add a task to this run'
                                : 'Pick a coordinator terminal in the sidebar footer'
                            }
                          >
                            Add Task
                          </Button>
                          <Button
                            size="xs"
                            variant="secondary"
                            disabled={writesDisabled}
                            onClick={() => setActionRequest({ kind: 'message' })}
                            icon={<MessageSquare className="w-3.5 h-3.5" />}
                          >
                            Send Intervention
                          </Button>
                        </>
                      )}
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={handleCopyRunId}
                        icon={
                          copiedId ? (
                            <Check className="w-3.5 h-3.5 text-success" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )
                        }
                      >
                        {copiedId ? 'Copied' : 'Copy Run ID'}
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          void loadAll();
                          if (activeServerRunId) {
                            void loadSnapshotForRun(activeServerRunId, activeServerRunObj);
                          }
                        }}
                        icon={
                          <RefreshCw
                            className={cn('w-3.5 h-3.5', snapshotLoading && 'animate-spin')}
                          />
                        }
                      >
                        Refresh
                      </Button>
                    </div>
                  </div>

                  {/* Server Task Completion Progress + Stat Pills */}
                  {activeServerRunId && activeSnapshot && (
                    <div className="space-y-2 pt-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-muted-foreground">
                            Tasks:{' '}
                            <strong className="text-foreground orca-tabular">
                              {stats.completed}/{stats.total}
                            </strong>
                          </span>
                          {stats.inProgress > 0 && (
                            <Badge variant="warning" className="orca-tabular">
                              {stats.inProgress} in progress
                            </Badge>
                          )}
                          {stats.failed > 0 && (
                            <Badge variant="danger" className="orca-tabular">
                              {stats.failed} failed
                            </Badge>
                          )}
                          {stats.blocked > 0 && (
                            <Badge variant="warning" className="orca-tabular">
                              {stats.blocked} blocked
                            </Badge>
                          )}
                          {stats.pendingDecisions > 0 && (
                            <Badge variant="danger" className="orca-tabular">
                              {stats.pendingDecisions} pending decisions
                            </Badge>
                          )}
                        </div>
                        <span className="font-mono text-muted-foreground orca-tabular">
                          {stats.pct}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-surface overflow-hidden">
                        <div
                          className={cn(
                            'h-full rounded-full transition-all duration-300',
                            stats.failed > 0
                              ? 'bg-destructive'
                              : stats.pct === 100 && stats.total > 0
                                ? 'bg-success'
                                : 'bg-primary'
                          )}
                          style={{ width: `${stats.pct}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {activeSnapshot && activeSnapshot.warnings.length > 0 && (
                    <div className="text-[11px] text-warning space-y-0.5">
                      {[...new Set(activeSnapshot.warnings)].map((w) => (
                        <p key={w}>{w}</p>
                      ))}
                    </div>
                  )}

                  {snapshotError && (
                    <div className="rounded-lg bg-destructive/10 border border-destructive/25 px-3 py-2 text-xs text-destructive">
                      {snapshotError}
                    </div>
                  )}
                </div>

                {/* If workflow-only run with no server run yet */}
                {!activeServerRunId && selectedEntry.workflow ? (
                  <WorkflowRunTab
                    key={selectedEntry.workflow.id}
                    run={selectedEntry.workflow}
                    busy={busy}
                    onCancel={handleCancelWorkflow}
                    onDecide={handleDecideApproval}
                    onRestart={handleRestartWorkflow}
                    onEditWorkflow={handleEditWorkflow}
                    onOpenChildRun={(childId) => {
                      const target = workflowRuns.find((w) => w.id === childId);
                      if (target) handleSelectRun(workflowRunKey(target));
                    }}
                  />
                ) : (
                  <>
                    {/* 5 Run Detail Tabs */}
                    <div className="overflow-x-auto orca-scroll pb-0.5">
                      <SegmentedControl<RunDetailTab>
                        size="sm"
                        value={effectiveTab}
                        onChange={setRunTab}
                        options={[
                          ...(hasWorkflow
                            ? [
                                {
                                  value: 'workflow' as const,
                                  label: 'Workflow',
                                  icon: <Workflow className="w-3.5 h-3.5" />,
                                },
                              ]
                            : []),
                          {
                            value: 'dag',
                            label: 'Live DAG',
                            icon: <Network className="w-3.5 h-3.5" />,
                          },
                          {
                            value: 'tasks',
                            label: 'Tasks',
                            icon: <GitBranch className="w-3.5 h-3.5" />,
                            badge: stats.total,
                          },
                          {
                            value: 'workers',
                            label: 'Workers & Output',
                            icon: <Activity className="w-3.5 h-3.5" />,
                            badge: activeSnapshot?.workers.length ?? 0,
                          },
                          {
                            value: 'decisions',
                            label: 'Decisions',
                            icon: <ShieldCheck className="w-3.5 h-3.5" />,
                            badge: stats.pendingDecisions > 0 ? stats.pendingDecisions : undefined,
                          },
                        ]}
                      />
                    </div>

                    {/* Active Tab Content */}
                    {effectiveTab === 'workflow' && selectedEntry.workflow ? (
                      <WorkflowRunTab
                        key={selectedEntry.workflow.id}
                        run={selectedEntry.workflow}
                        busy={busy}
                        onCancel={handleCancelWorkflow}
                        onDecide={handleDecideApproval}
                        onRestart={handleRestartWorkflow}
                        onEditWorkflow={handleEditWorkflow}
                        onOpenChildRun={(childId) => {
                          const target = workflowRuns.find((w) => w.id === childId);
                          if (target) handleSelectRun(workflowRunKey(target));
                        }}
                      />
                    ) : !activeSnapshot ? (
                      snapshotLoading ? (
                        <LoadingState label="Reading tasks, workers, and decision gates…" />
                      ) : (
                        <EmptyState
                          icon={<Network className="w-6 h-6" />}
                          title="No server snapshot loaded"
                          description="Tap Refresh to fetch live tasks, workers, and decisions for this run."
                          action={
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                activeServerRunId &&
                                void loadSnapshotForRun(activeServerRunId, activeServerRunObj)
                              }
                            >
                              Refresh Snapshot
                            </Button>
                          }
                        />
                      )
                    ) : effectiveTab === 'dag' ? (
                      <LiveDagTab
                        snapshot={activeSnapshot}
                        observing={observing}
                        disabled={writesDisabled}
                        onAction={setActionRequest}
                      />
                    ) : effectiveTab === 'tasks' ? (
                      <TaskBoardTab
                        tasks={activeSnapshot.tasks}
                        disabled={writesDisabled}
                        onAction={setActionRequest}
                      />
                    ) : effectiveTab === 'workers' ? (
                      <WorkersOutputTab
                        workers={activeSnapshot.workers}
                        total={activeSnapshot.workerTotal}
                        hasMore={activeSnapshot.hasMoreWorkers}
                        live={observing && !snapshotError}
                        disabled={writesDisabled}
                        loadingMore={loadingMoreWorkers}
                        onLoadMore={() => void handleLoadMoreWorkers()}
                        onAction={setActionRequest}
                      />
                    ) : (
                      <DecisionsTab
                        gates={activeSnapshot.gates}
                        tasks={activeSnapshot.tasks}
                        disabled={writesDisabled}
                        onAction={setActionRequest}
                      />
                    )}
                  </>
                )}
              </>
            )}
          </main>
        </div>
      )}

      {/* Two-Step Confirmed Server Write Modal */}
      <WriteActionModal
        request={actionRequest}
        runId={activeServerRunId}
        coordinator={coordinator}
        terminals={terminals}
        busy={busy}
        onClose={() => setActionRequest(null)}
        onConfirm={handleConfirmMutation}
      />
    </PageFrame>
  );
}
