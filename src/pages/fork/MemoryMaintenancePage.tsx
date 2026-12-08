import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Brain,
  CircleCheck,
  FolderGit2,
  GitBranch,
  History,
  Terminal,
} from 'lucide-react';
import { agentApi, forkApi } from '@/rpc';
import { useAgentLaunchDefaults, useConnectionStore, useWorkspaceStore } from '@/state';
import { Badge, SegmentedControl } from '@/components/ui';
import { PageFrame } from '../PageShell';
import { ReviewSection } from './memory-maintenance/ReviewSection';
import { MemorySection } from './memory-maintenance/MemorySection';
import { SessionsSection } from './memory-maintenance/SessionsSection';
import { ActivitySection } from './memory-maintenance/ActivitySection';
import {
  HANDOFF_MAX_SESSIONS_MEASURED,
  computeAttentionItems,
  extractModelIds,
  filterAllowedModels,
  normalizeVaultSessions,
  parseBrowseResult,
  parseCleanupPreview,
  parseMaintenanceRuns,
  parseRunStats,
  parseTriggerView,
  pickDefaultModel,
  type ActivitySubTab,
  type BrowseMemoryResult,
  type CleanupClass,
  type CleanupPreview,
  type CleanupSession,
  type MaintenanceAgent,
  type MaintenanceJumpTarget,
  type MaintenanceRun,
  type MemorySubTab,
  type OccupancyMeasurement,
  type ReviewSubTab,
  type RunStats,
  type ScopeKind,
  type SessionsSubTab,
  type TopSection,
  type TriggerView,
} from './memory-maintenance/types';

export function MemoryMaintenancePage() {
  const connStatus = useConnectionStore((s) => s.status);
  const repos = useWorkspaceStore((s) => s.repos);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const activeRepoId = useWorkspaceStore((s) => s.activeRepoId);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);

  // Scope state
  const [scopeKind, setScopeKind] = useState<ScopeKind>('project');
  const [pickedRepoId, setPickedRepoId] = useState<string | null>(null);
  const [pickedWorktreeId, setPickedWorktreeId] = useState<string | null>(null);
  const [agent, setAgent] = useState<MaintenanceAgent>('claude');

  // Navigation state (4 top-level sections + per-section sub-tabs)
  const [section, setSection] = useState<TopSection>('review');
  const [reviewSubTab, setReviewSubTab] = useState<ReviewSubTab>('overview');
  const [memorySubTab, setMemorySubTab] = useState<MemorySubTab>('browser');
  const [sessionsSubTab, setSessionsSubTab] = useState<SessionsSubTab>('list');
  const [activitySubTab, setActivitySubTab] = useState<ActivitySubTab>('history');

  // Models (enforcing claude-sonnet-5-5 ceiling)
  const [rawCatalogByAgent, setRawCatalogByAgent] = useState<Record<MaintenanceAgent, string[]>>({
    claude: [],
    codex: [],
  });
  const [selectedModelByAgent, setSelectedModelByAgent] = useState<
    Record<MaintenanceAgent, string>
  >({
    claude: '',
    codex: '',
  });

  // Data state
  const [sessions, setSessions] = useState<CleanupSession[]>([]);
  const [occupancy, setOccupancy] = useState<Record<string, OccupancyMeasurement | null>>({});
  const [cleanupPreview, setCleanupPreview] = useState<CleanupPreview | null>(null);
  const [browseData, setBrowseData] = useState<BrowseMemoryResult | null>(null);
  const [runs, setRuns] = useState<MaintenanceRun[]>([]);
  const [stats, setStats] = useState<RunStats | null>(null);
  const [triggerView, setTriggerView] = useState<TriggerView | null>(null);

  // Loading & error state
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [loadingCleanup, setLoadingCleanup] = useState(false);
  const [loadingBrowse, setLoadingBrowse] = useState(false);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scopeLoadSeqRef = useRef(0);

  // Resolve effective repo & worktree from store + picks
  const effectiveRepoId = useMemo(() => {
    if (pickedRepoId && repos.some((r) => r.id === pickedRepoId)) return pickedRepoId;
    if (activeRepoId && repos.some((r) => r.id === activeRepoId)) return activeRepoId;
    return repos[0]?.id ?? null;
  }, [pickedRepoId, activeRepoId, repos]);

  const repoWorktrees = useMemo(() => {
    if (!effectiveRepoId) return worktrees;
    const matched = worktrees.filter((w) => w.repoId === effectiveRepoId);
    return matched.length > 0 ? matched : worktrees;
  }, [effectiveRepoId, worktrees]);

  const effectiveWorktreeId = useMemo(() => {
    if (pickedWorktreeId && repoWorktrees.some((w) => w.id === pickedWorktreeId)) {
      return pickedWorktreeId;
    }
    if (activeWorktreeId && repoWorktrees.some((w) => w.id === activeWorktreeId)) {
      return activeWorktreeId;
    }
    return repoWorktrees[0]?.id ?? null;
  }, [pickedWorktreeId, activeWorktreeId, repoWorktrees]);

  // Compute scopePaths: in Whole Project mode, parent repo path leads followed by all its worktrees
  const scopePaths = useMemo(() => {
    if (scopeKind === 'workspace') {
      const wt = repoWorktrees.find((w) => w.id === effectiveWorktreeId);
      return wt?.path ? [wt.path] : [];
    }
    const repo = repos.find((r) => r.id === effectiveRepoId);
    const out: string[] = [];
    const seen = new Set<string>();
    const add = (p?: string | null) => {
      if (p && !seen.has(p)) {
        seen.add(p);
        out.push(p);
      }
    };
    add(repo?.path);
    for (const wt of repoWorktrees) add(wt.path);
    return out;
  }, [scopeKind, repos, effectiveRepoId, repoWorktrees, effectiveWorktreeId]);

  const scopeKey = useMemo(() => JSON.stringify(scopePaths), [scopePaths]);

  const workspaceDescriptors = useMemo(() => {
    const folderRepoIds = new Set(repos.filter((r) => r.kind === 'folder').map((r) => r.id));
    return worktrees
      .filter((w) => Boolean(w.path))
      .map((w) => ({
        path: w.path,
        folder: w.workspaceKind === 'folder-workspace' || folderRepoIds.has(w.repoId ?? ''),
      }));
  }, [repos, worktrees]);

  const workspaceDescRef = useRef(workspaceDescriptors);
  useEffect(() => {
    workspaceDescRef.current = workspaceDescriptors;
  }, [workspaceDescriptors]);

  // Allowed models per agent (strictly enforcing claude-sonnet-5-5 ceiling)
  const allowedModelsByAgent = useMemo<Record<MaintenanceAgent, string[]>>(
    () => ({
      claude: filterAllowedModels('claude', rawCatalogByAgent.claude),
      codex: filterAllowedModels('codex', rawCatalogByAgent.codex),
    }),
    [rawCatalogByAgent],
  );

  // Saved per-agent default model (host `agentChoices.defaults`) wins over the built-in pick.
  const agentDefault = useAgentLaunchDefaults(agent, 'chat');
  const selectedModel = useMemo(() => {
    const allowed = allowedModelsByAgent[agent];
    const current = selectedModelByAgent[agent];
    if (current && allowed.includes(current) && current !== pickDefaultModel(agent, allowed)) {
      return current;
    }
    if (agentDefault.model && allowed.includes(agentDefault.model)) return agentDefault.model;
    return current && allowed.includes(current) ? current : pickDefaultModel(agent, allowed);
  }, [agent, allowedModelsByAgent, selectedModelByAgent, agentDefault.model]);

  // Load model catalogs for both Claude and Codex once connected / scope changes
  useEffect(() => {
    if (connStatus !== 'connected') return;
    let cancelled = false;
    const worktreePath = scopePaths[0];
    void Promise.all([
      agentApi.modelCatalog('claude', undefined, worktreePath).catch(() => null),
      agentApi.modelCatalog('codex', undefined, worktreePath).catch(() => null),
    ]).then(([claudeRaw, codexRaw]) => {
      if (cancelled) return;
      const claudeIds = extractModelIds(claudeRaw);
      const codexIds = extractModelIds(codexRaw);
      setRawCatalogByAgent({ claude: claudeIds, codex: codexIds });
      setSelectedModelByAgent((prev) => ({
        claude:
          prev.claude && filterAllowedModels('claude', claudeIds).includes(prev.claude)
            ? prev.claude
            : pickDefaultModel('claude', filterAllowedModels('claude', claudeIds)),
        codex:
          prev.codex && filterAllowedModels('codex', codexIds).includes(prev.codex)
            ? prev.codex
            : pickDefaultModel('codex', filterAllowedModels('codex', codexIds)),
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [connStatus, scopeKey]);

  // Load history + triggers
  const loadMeta = useCallback(async () => {
    if (connStatus !== 'connected') return;
    setLoadingMeta(true);
    try {
      const [histRes, trigRes] = await Promise.all([
        forkApi.memoryMaintenance.history().catch(() => ({ runs: [], stats: null })),
        forkApi.memoryMaintenance.triggers({ op: 'get', hostId: 'local' }).catch(() => null),
      ]);
      setRuns(parseMaintenanceRuns(histRes.runs));
      setStats(parseRunStats(histRes.stats));
      if (trigRes) {
        setTriggerView(parseTriggerView(trigRes));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load maintenance history');
    } finally {
      setLoadingMeta(false);
    }
  }, [connStatus]);

  // Browse memory store + provider files
  const loadBrowse = useCallback(
    async (query?: string) => {
      if (connStatus !== 'connected') return;
      const paths: string[] = JSON.parse(scopeKey);
      if (paths.length === 0) {
        setBrowseData(null);
        return;
      }
      setLoadingBrowse(true);
      try {
        const raw = await forkApi.memoryMaintenance.browse(
          agent,
          paths,
          query ? { query } : undefined,
        );
        setBrowseData(parseBrowseResult(raw));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to browse memory store');
      } finally {
        setLoadingBrowse(false);
      }
    },
    [connStatus, agent, scopeKey],
  );

  // Classify cleanup helper
  const classifySessions = useCallback(
    async (sessionList: CleanupSession[], paths: string[]) => {
      if (connStatus !== 'connected' || paths.length === 0) {
        setCleanupPreview(null);
        return;
      }
      setLoadingCleanup(true);
      try {
        const raw = await forkApi.memoryMaintenance.cleanup('classify', {
          agent,
          scopePaths: paths,
          sessions: sessionList,
          live: [],
        });
        setCleanupPreview(parseCleanupPreview(raw));
      } catch {
        setCleanupPreview(null);
      } finally {
        setLoadingCleanup(false);
      }
    },
    [connStatus, agent],
  );

  // Load vault sessions -> classify + measure context occupancy
  const loadScopeSessions = useCallback(async () => {
    if (connStatus !== 'connected') return;
    const paths: string[] = JSON.parse(scopeKey);
    const seq = ++scopeLoadSeqRef.current;

    if (paths.length === 0) {
      setSessions([]);
      setOccupancy({});
      setCleanupPreview(null);
      return;
    }

    setLoadingSessions(true);
    setError(null);
    try {
      const rawVault = await agentApi.listVaultSessions(paths, 100);
      if (scopeLoadSeqRef.current !== seq) return;
      const normalized = normalizeVaultSessions(rawVault, agent, workspaceDescRef.current);
      setSessions(normalized);

      const measurePromise = (async () => {
        if (normalized.length === 0) {
          setOccupancy({});
          return;
        }
        const batch = normalized.slice(0, HANDOFF_MAX_SESSIONS_MEASURED);
        const rawMeasure = (await forkApi.memoryMaintenance
          .handoff('measure', {
            agent,
            sessions: batch.map((s) => ({ sessionId: s.sessionId, filePath: s.filePath })),
          })
          .catch(() => null)) as Record<string, OccupancyMeasurement | null> | null;

        if (scopeLoadSeqRef.current !== seq) return;
        const nextOcc: Record<string, OccupancyMeasurement | null> = {};
        for (const s of batch) {
          nextOcc[s.sessionId] = rawMeasure?.[s.sessionId] ?? null;
        }
        setOccupancy(nextOcc);
      })();

      await Promise.all([classifySessions(normalized, paths), measurePromise]);
    } catch (err) {
      if (scopeLoadSeqRef.current === seq) {
        setError(err instanceof Error ? err.message : 'Failed to load sessions for scope');
      }
    } finally {
      if (scopeLoadSeqRef.current === seq) {
        setLoadingSessions(false);
      }
    }
  }, [connStatus, agent, scopeKey, classifySessions]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadMeta(), loadScopeSessions(), loadBrowse()]);
  }, [loadMeta, loadScopeSessions, loadBrowse]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    void loadScopeSessions();
    void loadBrowse();
  }, [loadScopeSessions, loadBrowse]);

  const classesMap = useMemo<Record<string, CleanupClass>>(() => {
    const map: Record<string, CleanupClass> = {};
    for (const t of cleanupPreview?.targets ?? []) {
      map[t.sessionId] = t.classification;
    }
    return map;
  }, [cleanupPreview]);

  const memoryEntryCount = useMemo(() => {
    if (!browseData || browseData.status !== 'ready') return null;
    return (browseData.records?.length ?? 0) + (browseData.files?.length ?? 0);
  }, [browseData]);

  const attention = useMemo(
    () =>
      computeAttentionItems({
        runs,
        sessions,
        occupancy,
        classes: classesMap,
        memoryEntryCount,
        triggers: triggerView?.settings ?? null,
      }),
    [runs, sessions, occupancy, classesMap, memoryEntryCount, triggerView],
  );

  const handleJump = useCallback((target: MaintenanceJumpTarget) => {
    setSection(target.section);
    if (target.section === 'review') {
      setReviewSubTab(target.subTab as ReviewSubTab);
    } else if (target.section === 'memory') {
      setMemorySubTab(target.subTab as MemorySubTab);
    } else if (target.section === 'sessions') {
      setSessionsSubTab(target.subTab as SessionsSubTab);
    } else if (target.section === 'activity') {
      setActivitySubTab(target.subTab as ActivitySubTab);
    }
  }, []);

  const handleReclassify = useCallback(async () => {
    await classifySessions(sessions, scopePaths);
  }, [classifySessions, sessions, scopePaths]);

  const isLoading = loadingMeta || loadingSessions || loadingBrowse || loadingCleanup;

  return (
    <PageFrame
      title="AI Memory Maintenance"
      subtitle="Consolidate transcripts, audit rules, hand off long sessions, and schedule cleanup"
      icon={<Brain className="w-4 h-4" />}
      loading={isLoading}
      error={error}
      onRefresh={() => void refreshAll()}
      onClearError={() => setError(null)}
      actions={
        <SegmentedControl<MaintenanceAgent>
          size="sm"
          value={agent}
          onChange={setAgent}
          options={[
            { value: 'claude', label: 'Claude' },
            { value: 'codex', label: 'Codex' },
          ]}
        />
      }
      toolbar={
        <div className="flex flex-col gap-2">
          {/* Row 1: Persistent Scope Bar */}
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl<ScopeKind>
              size="sm"
              value={scopeKind}
              onChange={setScopeKind}
              options={[
                { value: 'project', label: 'Whole Project' },
                { value: 'workspace', label: 'One Workspace' },
              ]}
            />

            {/* Project Picker */}
            <div className="relative flex items-center">
              <FolderGit2 className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 pointer-events-none" />
              <select
                aria-label="Select project"
                value={effectiveRepoId ?? ''}
                onChange={(e) => {
                  setPickedRepoId(e.target.value || null);
                  setPickedWorktreeId(null);
                }}
                className="h-8 pl-8 pr-3 rounded-[9px] bg-card border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 cursor-pointer max-w-[220px]"
              >
                {repos.length === 0 ? (
                  <option value="">No projects</option>
                ) : (
                  repos.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.displayName || r.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            {/* Worktree Picker when One Workspace */}
            {scopeKind === 'workspace' && (
              <div className="relative flex items-center">
                <GitBranch className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 pointer-events-none" />
                <select
                  aria-label="Select workspace"
                  value={effectiveWorktreeId ?? ''}
                  onChange={(e) => setPickedWorktreeId(e.target.value || null)}
                  className="h-8 pl-8 pr-3 rounded-[9px] bg-card border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 cursor-pointer max-w-[220px]"
                >
                  {repoWorktrees.length === 0 ? (
                    <option value="">No workspaces</option>
                  ) : (
                    repoWorktrees.map((wt) => (
                      <option key={wt.id} value={wt.id}>
                        {wt.displayName || wt.branch || wt.name}
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}

            <Badge variant="neutral" className="orca-tabular hidden sm:inline-flex">
              {scopePaths.length} folder{scopePaths.length === 1 ? '' : 's'}
            </Badge>
          </div>

          {/* Row 2: 4 Top-Level Sections */}
          <SegmentedControl<TopSection>
            size="sm"
            value={section}
            onChange={setSection}
            options={[
              {
                value: 'review',
                label: 'Review',
                icon: <CircleCheck className="w-3.5 h-3.5" />,
                badge: attention.length > 0 ? attention.length : undefined,
              },
              {
                value: 'memory',
                label: 'Memory',
                icon: <BookOpen className="w-3.5 h-3.5" />,
                badge: memoryEntryCount ?? undefined,
              },
              {
                value: 'sessions',
                label: 'Sessions',
                icon: <Terminal className="w-3.5 h-3.5" />,
                badge: sessions.length || undefined,
              },
              {
                value: 'activity',
                label: 'Activity',
                icon: <History className="w-3.5 h-3.5" />,
                badge: runs.length || undefined,
              },
            ]}
          />
        </div>
      }
    >
      {section === 'review' ? (
        <ReviewSection
          subTab={reviewSubTab}
          onSubTabChange={setReviewSubTab}
          agent={agent}
          scopePaths={scopePaths}
          sessions={sessions}
          occupancy={occupancy}
          classes={classesMap}
          memoryEntryCount={memoryEntryCount}
          triggers={triggerView?.settings ?? null}
          attention={attention}
          allowedModels={allowedModelsByAgent[agent]}
          catalogModelIds={rawCatalogByAgent[agent]}
          selectedModel={selectedModel}
          onSelectModel={(m) =>
            setSelectedModelByAgent((prev) => ({ ...prev, [agent]: m }))
          }
          onJump={handleJump}
          onDataMutated={() => {
            void loadMeta();
            void loadBrowse();
          }}
        />
      ) : section === 'memory' ? (
        <MemorySection
          subTab={memorySubTab}
          onSubTabChange={setMemorySubTab}
          agent={agent}
          scopePaths={scopePaths}
          browseData={browseData}
          loadingBrowse={loadingBrowse}
          onSearchBrowse={loadBrowse}
        />
      ) : section === 'sessions' ? (
        <SessionsSection
          subTab={sessionsSubTab}
          onSubTabChange={setSessionsSubTab}
          agent={agent}
          scopePaths={scopePaths}
          sessions={sessions}
          loadingSessions={loadingSessions}
          occupancy={occupancy}
          cleanupPreview={cleanupPreview}
          loadingCleanup={loadingCleanup}
          allowedModels={allowedModelsByAgent[agent]}
          catalogModelIds={rawCatalogByAgent[agent]}
          selectedModel={selectedModel}
          onSelectModel={(m) =>
            setSelectedModelByAgent((prev) => ({ ...prev, [agent]: m }))
          }
          onReclassify={handleReclassify}
          onDataMutated={() => {
            void loadMeta();
            void loadScopeSessions();
          }}
        />
      ) : (
        <ActivitySection
          subTab={activitySubTab}
          onSubTabChange={setActivitySubTab}
          runs={runs}
          stats={stats}
          scopePaths={scopePaths}
          triggerView={triggerView}
          allowedModelsByAgent={allowedModelsByAgent}
          onTriggerViewUpdated={setTriggerView}
          onDataMutated={() => {
            void loadMeta();
            void loadBrowse();
          }}
        />
      )}
    </PageFrame>
  );
}
