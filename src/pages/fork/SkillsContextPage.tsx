import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Eye,
  FolderCog,
  GitBranch,
  Layers,
  Play,
  RotateCcw,
} from 'lucide-react';
import { forkApi, ForkRpcError } from '@/rpc';
import { useConnectionStore, useWorkspaceStore } from '@/state';
import {
  Badge,
  Button,
  LoadingState,
  SegmentedControl,
  cn,
} from '@/components/ui';
import { PageFrame } from '../PageShell';
import { ProjectsTab } from './skills-context/ProjectsTab';
import { CatalogGroupsTab } from './skills-context/CatalogGroupsTab';
import { SourcesTab, StatusTab } from './skills-context/StatusSourcesTabs';
import { ConfirmMutationModal, PreviewApplyModal } from './skills-context/PreviewApplyModal';
import {
  configFromSaved,
  countDraftChanges,
  emptySkillsConfig,
  isDraftDirty,
  normalizeConfig,
  parseApply,
  parseCatalog,
  parsePreview,
  parseResolve,
  parseSavedConfig,
  parseSources,
  parseStatus,
  trimTrailingSlash,
  type SkillsApply,
  type SkillsCatalog,
  type SkillsConfig,
  type SkillsContextTarget,
  type SkillsPreview,
  type SkillsProjectItem,
  type SkillsResolve,
  type SkillsSavedConfig,
  type SkillsSources,
  type SkillsStatus,
} from './skills-context/types';

type SkillsContextTab = 'projects' | 'catalog' | 'status' | 'sources';

interface PendingConfirm {
  title: string;
  message: string;
  summary?: string;
  token: string;
  onConfirm: (token: string) => Promise<void>;
  onCancel: () => void;
}

interface PreviewDialogState {
  open: boolean;
  target: SkillsContextTarget | null;
  label: string;
  path?: string;
  loading: boolean;
  preview: SkillsPreview | null;
  error: string | null;
  applyingStep: 'idle' | 'saving' | 'applying';
  applyResult: SkillsApply | null;
  applyError: string | null;
}

const EMPTY_PREVIEW_STATE: PreviewDialogState = {
  open: false,
  target: null,
  label: '',
  path: undefined,
  loading: false,
  preview: null,
  error: null,
  applyingStep: 'idle',
  applyResult: null,
  applyError: null,
};

export function SkillsContextPage() {
  const connStatus = useConnectionStore((s) => s.status);
  const repos = useWorkspaceStore((s) => s.repos);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);

  const [tab, setTab] = useState<SkillsContextTab>('projects');
  const [selectedKey, setSelectedKey] = useState<string>('global');

  const [catalog, setCatalog] = useState<SkillsCatalog>(() => parseCatalog(null));
  const [savedMeta, setSavedMeta] = useState<SkillsSavedConfig | null>(null);
  const [savedConfig, setSavedConfig] = useState<SkillsConfig>(() => emptySkillsConfig());
  const [draft, setDraft] = useState<SkillsConfig>(() => emptySkillsConfig());
  const [resolved, setResolved] = useState<SkillsResolve | null>(null);
  const [statusData, setStatusData] = useState<SkillsStatus | null>(null);
  const [sourcesData, setSourcesData] = useState<SkillsSources | null>(null);

  const [loadingBase, setLoadingBase] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [loadingSources, setLoadingSources] = useState(false);
  const [savingGroup, setSavingGroup] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [previewDialog, setPreviewDialog] = useState<PreviewDialogState>(EMPTY_PREVIEW_STATE);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const resolveSeqRef = useRef(0);
  const hasInitializedSelectionRef = useRef(false);

  // Build unified project list: Global + repos (matched to main worktree) + any configured extra paths
  const projects = useMemo<SkillsProjectItem[]>(() => {
    const items: SkillsProjectItem[] = [
      {
        key: 'global',
        kind: 'global',
        label: 'Global',
        path: 'global',
        target: { kind: 'global' },
      },
    ];
    const seenPaths = new Set<string>();

    for (const repo of repos) {
      const repoPath = trimTrailingSlash(repo.path || '');
      if (!repoPath || seenPaths.has(repoPath)) continue;
      seenPaths.add(repoPath);

      const repoWts = worktrees.filter((w) => w.repoId === repo.id);
      const mainWt =
        repoWts.find((w) => trimTrailingSlash(w.path || '') === repoPath) ??
        repoWts.find((w) => w.isMain || w.isMainWorktree) ??
        repoWts[0] ??
        null;

      const isFolder = repo.kind === 'folder';
      items.push({
        key: `project:${repoPath}`,
        kind: 'project',
        label: repo.displayName || repo.name || repoPath.split('/').pop() || repo.id,
        path: repoPath,
        target: !isFolder && mainWt ? { kind: 'worktree', id: mainWt.id } : null,
        unsupportedReason: isFolder ? 'Folder workspace' : mainWt ? null : 'No checkout',
      });
    }

    // Include standalone worktrees whose path is not already represented
    for (const wt of worktrees) {
      const wtPath = trimTrailingSlash(wt.path || '');
      if (!wtPath || seenPaths.has(wtPath)) continue;
      // Only include main worktrees or folder workspaces here so list stays clean
      if (!wt.isMain && !wt.isMainWorktree && wt.workspaceKind !== 'folder-workspace') continue;
      seenPaths.add(wtPath);
      const isFolder = wt.workspaceKind === 'folder-workspace';
      items.push({
        key: `project:${wtPath}`,
        kind: 'project',
        label: wt.displayName || wt.name || wtPath.split('/').pop() || wt.id,
        path: wtPath,
        target: isFolder ? null : { kind: 'worktree', id: wt.id },
        unsupportedReason: isFolder ? 'Folder workspace' : null,
      });
    }

    // Include any projects already present in draft.projects even if not open in workspace store
    for (const cfgPath of Object.keys(draft.projects ?? {})) {
      const trimmed = trimTrailingSlash(cfgPath);
      if (!trimmed || seenPaths.has(trimmed)) continue;
      seenPaths.add(trimmed);
      items.push({
        key: `project:${trimmed}`,
        kind: 'project',
        label: trimmed.split('/').filter(Boolean).pop() || trimmed,
        path: trimmed,
        target: null,
        unsupportedReason: 'Not in local workspaces',
      });
    }

    return items;
  }, [repos, worktrees, draft.projects]);

  // Select active project once on initial load if available
  useEffect(() => {
    if (hasInitializedSelectionRef.current || projects.length <= 1) return;
    hasInitializedSelectionRef.current = true;
    const activeTrimmed = activeWorktreePath ? trimTrailingSlash(activeWorktreePath) : '';
    const matched =
      (activeTrimmed &&
        projects.find((p) => p.kind === 'project' && p.path === activeTrimmed)) ||
      projects.find((p) => p.kind === 'project' && Boolean(draft.projects?.[p.path])) ||
      projects[1];
    if (matched) {
      setSelectedKey(matched.key);
    }
  }, [projects, activeWorktreePath, draft.projects]);

  const dirty = useMemo(() => isDraftDirty(savedConfig, draft), [savedConfig, draft]);
  const changeCount = useMemo(
    () => (dirty ? countDraftChanges(savedConfig, draft) : 0),
    [dirty, savedConfig, draft],
  );

  const selectedProject = useMemo(
    () => projects.find((p) => p.key === selectedKey) ?? projects[0] ?? null,
    [projects, selectedKey],
  );

  // Load catalog + config
  const loadBase = useCallback(async () => {
    if (connStatus !== 'connected') return;
    setLoadingBase(true);
    setError(null);
    try {
      const [catRaw, cfgRaw] = await Promise.all([
        forkApi.skillsContext.catalog(),
        forkApi.skillsContext.showConfig(),
      ]);
      const parsedCat = parseCatalog(catRaw);
      const parsedCfg = parseSavedConfig(cfgRaw);
      const nextBase = configFromSaved(parsedCfg.config);
      setCatalog(parsedCat);
      setSavedMeta(parsedCfg);
      setSavedConfig(nextBase);
      setDraft(nextBase);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Skills & Agent Context');
    } finally {
      setLoadingBase(false);
    }
  }, [connStatus]);

  const loadStatus = useCallback(async () => {
    if (connStatus !== 'connected') return;
    setLoadingStatus(true);
    setError(null);
    try {
      const raw = await forkApi.skillsContext.status();
      setStatusData(parseStatus(raw));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to check host status');
    } finally {
      setLoadingStatus(false);
    }
  }, [connStatus]);

  const loadSources = useCallback(async () => {
    if (connStatus !== 'connected') return;
    setLoadingSources(true);
    setError(null);
    try {
      const raw = await forkApi.skillsContext.sources();
      setSourcesData(parseSources(raw));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to read upstream sources');
    } finally {
      setLoadingSources(false);
    }
  }, [connStatus]);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  useEffect(() => {
    if (connStatus !== 'connected') return;
    if (tab === 'status' && !statusData) {
      void loadStatus();
    } else if (tab === 'sources' && !sourcesData) {
      void loadSources();
    }
  }, [connStatus, tab, statusData, sourcesData, loadStatus, loadSources]);

  // Debounced resolve whenever draft changes
  useEffect(() => {
    if (connStatus !== 'connected') return;
    const seq = ++resolveSeqRef.current;
    const timer = window.setTimeout(() => {
      setResolving(true);
      void forkApi.skillsContext
        .resolve(normalizeConfig(draft))
        .then((raw) => {
          if (resolveSeqRef.current === seq) {
            setResolved(parseResolve(raw));
          }
        })
        .catch(() => {
          // Local fallback computation handles offline/transient resolve issues cleanly
        })
        .finally(() => {
          if (resolveSeqRef.current === seq) {
            setResolving(false);
          }
        });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [connStatus, draft]);

  // Two-step confirmed saveConfig helper (used by Preview/Apply)
  const saveConfigConfirmed = useCallback(async (config: SkillsConfig): Promise<void> => {
    const normalized = normalizeConfig(config);
    try {
      await forkApi.skillsContext.saveConfig(normalized);
    } catch (err) {
      if (err instanceof ForkRpcError && err.code === 'confirm_required' && err.confirmToken) {
        await forkApi.skillsContext.saveConfig(normalized, err.confirmToken);
      } else {
        throw err;
      }
    }
  }, []);

  // Two-step confirmed apply helper (used after explicit Preview & Apply confirmation)
  const applyTargetConfirmed = useCallback(
    async (target: SkillsContextTarget): Promise<SkillsApply> => {
      try {
        const raw = await forkApi.skillsContext.apply(target);
        return parseApply(raw);
      } catch (err) {
        if (err instanceof ForkRpcError && err.code === 'confirm_required' && err.confirmToken) {
          const raw = await forkApi.skillsContext.apply(target, err.confirmToken);
          return parseApply(raw);
        }
        throw err;
      }
    },
    [],
  );

  // Open Preview & Apply modal for a target
  const openPreview = useCallback(
    (target: SkillsContextTarget, label: string, path?: string) => {
      setPreviewDialog({
        open: true,
        target,
        label,
        path,
        loading: true,
        preview: null,
        error: null,
        applyingStep: 'idle',
        applyResult: null,
        applyError: null,
      });

      const cfgToPreview = dirty ? normalizeConfig(draft) : undefined;
      void forkApi.skillsContext
        .preview(target, cfgToPreview)
        .then((raw) => {
          setPreviewDialog((prev) => ({
            ...prev,
            loading: false,
            preview: parsePreview(raw),
          }));
        })
        .catch((err) => {
          setPreviewDialog((prev) => ({
            ...prev,
            loading: false,
            error: err instanceof Error ? err.message : 'Preview request failed',
          }));
        });
    },
    [dirty, draft],
  );

  const handleConfirmPreviewApply = useCallback(async () => {
    const target = previewDialog.target;
    if (!target) return;
    setPreviewDialog((prev) => ({ ...prev, applyError: null }));

    try {
      if (dirty) {
        setPreviewDialog((prev) => ({ ...prev, applyingStep: 'saving' }));
        await saveConfigConfirmed(draft);
        const committed = normalizeConfig(draft);
        setSavedConfig(committed);
        setDraft(committed);
      }
      setPreviewDialog((prev) => ({ ...prev, applyingStep: 'applying' }));
      const applied = await applyTargetConfirmed(target);
      setPreviewDialog((prev) => ({
        ...prev,
        applyingStep: 'idle',
        applyResult: applied,
      }));
      setBanner(
        applied.ok
          ? `Applied context to ${previewDialog.label}${applied.pendingAfter === 0 ? ' (in sync)' : ''}.`
          : null,
      );
      if (statusData) {
        void loadStatus();
      }
    } catch (err) {
      setPreviewDialog((prev) => ({
        ...prev,
        applyingStep: 'idle',
        applyError: err instanceof Error ? err.message : 'Apply failed',
      }));
    }
  }, [
    previewDialog.target,
    previewDialog.label,
    dirty,
    draft,
    saveConfigConfirmed,
    applyTargetConfirmed,
    statusData,
    loadStatus,
  ]);

  // Immediate saveConfig for Group Editor (shows ConfirmMutationModal if confirm_required)
  const handleSaveConfigImmediate = useCallback(
    async (nextConfig: SkillsConfig, summary: string): Promise<boolean> => {
      const normalized = normalizeConfig(nextConfig);
      setSavingGroup(true);
      setError(null);
      try {
        await forkApi.skillsContext.saveConfig(normalized);
        setSavedConfig(normalized);
        setDraft(normalized);
        setBanner(`Saved: ${summary}`);
        return true;
      } catch (err) {
        if (err instanceof ForkRpcError && err.code === 'confirm_required' && err.confirmToken) {
          const confirmToken = err.confirmToken;
          return await new Promise<boolean>((resolvePromise) => {
            setPendingConfirm({
              title: 'Confirm Configuration Update',
              message: err.message || 'The host requires confirmation to save projects.json.',
              summary,
              token: confirmToken,
              onConfirm: async (token: string) => {
                await forkApi.skillsContext.saveConfig(normalized, token);
                setSavedConfig(normalized);
                setDraft(normalized);
                setBanner(`Saved: ${summary}`);
                resolvePromise(true);
              },
              onCancel: () => resolvePromise(false),
            });
          });
        }
        setError(err instanceof Error ? err.message : 'Failed to save configuration');
        return false;
      } finally {
        setSavingGroup(false);
      }
    },
    [],
  );

  const handleRefresh = useCallback(() => {
    if (tab === 'status') {
      void loadStatus();
    } else if (tab === 'sources') {
      void loadSources();
    } else {
      void loadBase();
    }
  }, [tab, loadStatus, loadSources, loadBase]);

  const activeTarget = selectedProject?.target ?? { kind: 'global' as const };
  const activeTargetLabel = selectedProject?.label ?? 'Global';
  const activeTargetPath =
    selectedProject?.kind === 'project' ? selectedProject.path : undefined;

  const statusPendingCount = useMemo(() => {
    if (!statusData) return undefined;
    const total = statusData.targets.reduce((acc, t) => acc + t.pending, 0);
    return total > 0 ? total : undefined;
  }, [statusData]);

  return (
    <PageFrame
      title="Skills & Agent Context"
      subtitle="Declarative skill groups, per-project activation modes, and host sync"
      icon={<Layers className="w-4 h-4" />}
      loading={loadingBase || loadingStatus || loadingSources}
      error={error}
      onRefresh={handleRefresh}
      onClearError={() => setError(null)}
      actions={
        <div className="flex items-center gap-1.5 flex-wrap">
          {dirty && (
            <>
              <Badge variant="ai" className="orca-tabular">
                {changeCount} unsaved
              </Badge>
              <Button
                size="xs"
                variant="ghost"
                icon={<RotateCcw className="w-3.5 h-3.5" />}
                onClick={() => setDraft(savedConfig)}
              >
                Reset
              </Button>
            </>
          )}
          <Button
            size="xs"
            variant="outline"
            icon={<Eye className="w-3.5 h-3.5" />}
            onClick={() => openPreview(activeTarget, activeTargetLabel, activeTargetPath)}
          >
            Preview
          </Button>
          <Button
            size="xs"
            variant="primary"
            icon={<Play className="w-3.5 h-3.5" />}
            onClick={() => openPreview(activeTarget, activeTargetLabel, activeTargetPath)}
          >
            {dirty ? 'Save & Apply' : 'Apply'}
          </Button>
        </div>
      }
      toolbar={
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <SegmentedControl<SkillsContextTab>
            size="sm"
            value={tab}
            onChange={setTab}
            options={[
              {
                value: 'projects',
                label: 'Projects',
                icon: <FolderCog className="w-3.5 h-3.5" />,
                badge: projects.length > 1 ? projects.length - 1 : undefined,
              },
              {
                value: 'catalog',
                label: 'Catalog & Groups',
                icon: <Layers className="w-3.5 h-3.5" />,
                badge: Object.keys(catalog.skills).length || undefined,
              },
              {
                value: 'status',
                label: 'Status',
                icon: <Activity className="w-3.5 h-3.5" />,
                badge: statusPendingCount,
              },
              {
                value: 'sources',
                label: 'Sources',
                icon: <GitBranch className="w-3.5 h-3.5" />,
                badge: sourcesData?.skills.total || undefined,
              },
            ]}
          />

          {savedMeta?.legacyMode && (
            <Badge variant="warning">Host in Legacy Mode</Badge>
          )}
        </div>
      }
    >
      {/* Persistent Draft Action Bar when dirty */}
      {dirty && (
        <div className="px-4 py-2 border-b border-ai-action/25 bg-ai-action/10 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 text-xs text-foreground">
            <span className="w-2 h-2 rounded-full bg-ai-action animate-orca-pulse shrink-0" />
            <span className="font-medium">
              {changeCount} unsaved configuration change{changeCount === 1 ? '' : 's'}
            </span>
            <span className="text-muted-foreground hidden sm:inline">
              — preview planned file updates before writing to the host.
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button size="xs" variant="ghost" onClick={() => setDraft(savedConfig)}>
              Reset Draft
            </Button>
            <Button
              size="xs"
              variant="secondary"
              icon={<Eye className="w-3.5 h-3.5" />}
              onClick={() => openPreview(activeTarget, activeTargetLabel, activeTargetPath)}
            >
              Preview
            </Button>
            <Button
              size="xs"
              variant="primary"
              icon={<Play className="w-3.5 h-3.5" />}
              onClick={() => openPreview(activeTarget, activeTargetLabel, activeTargetPath)}
            >
              Save & Apply
            </Button>
          </div>
        </div>
      )}

      {/* Config Problems or Success Banner */}
      {banner && (
        <div className="px-4 pt-3 shrink-0">
          <div className="flex items-center justify-between gap-2 rounded-xl bg-success/10 border border-success/30 px-3.5 py-2 text-xs text-foreground">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
              {banner}
            </span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-muted-foreground hover-text-fg text-[11px] cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {savedMeta && savedMeta.problems.items.length > 0 && (
        <div className="px-4 pt-3 shrink-0">
          <div className="rounded-xl border border-warning/35 bg-warning/10 px-3.5 py-2.5 text-xs space-y-1">
            <div className="font-semibold text-warning">
              Configuration Warnings ({savedMeta.problems.total})
            </div>
            <ul className="list-disc pl-4 text-foreground/90 space-y-0.5">
              {savedMeta.problems.items.map((p, idx) => (
                <li key={idx}>{p}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Tab Content */}
      <div className={cn('flex-1 min-h-0 flex flex-col overflow-hidden')}>
        {loadingBase && Object.keys(catalog.skills).length === 0 ? (
          <div className="flex-1 flex items-center justify-center">
            <LoadingState label="Loading Skills & Agent Context catalog…" />
          </div>
        ) : tab === 'projects' ? (
          <ProjectsTab
            projects={projects}
            selectedKey={selectedKey}
            onSelectKey={setSelectedKey}
            catalog={catalog}
            draft={draft}
            resolved={resolved}
            resolving={resolving}
            onChangeDraft={setDraft}
            onOpenPreview={openPreview}
          />
        ) : tab === 'catalog' ? (
          <CatalogGroupsTab
            catalog={catalog}
            draft={draft}
            savingGroup={savingGroup}
            onSaveConfigImmediate={handleSaveConfigImmediate}
          />
        ) : tab === 'status' ? (
          <StatusTab
            status={statusData}
            resolved={resolved}
            projects={projects}
            loading={loadingStatus}
            onRecheck={() => void loadStatus()}
            onOpenPreview={openPreview}
          />
        ) : (
          <SourcesTab
            sources={sourcesData}
            loading={loadingSources}
            onReread={() => void loadSources()}
          />
        )}
      </div>

      {/* Preview & Apply Modal */}
      <PreviewApplyModal
        open={previewDialog.open}
        onClose={() => setPreviewDialog(EMPTY_PREVIEW_STATE)}
        target={previewDialog.target}
        targetLabel={previewDialog.label}
        targetPath={previewDialog.path}
        dirty={dirty}
        loading={previewDialog.loading}
        preview={previewDialog.preview}
        error={previewDialog.error}
        applyingStep={previewDialog.applyingStep}
        applyResult={previewDialog.applyResult}
        applyError={previewDialog.applyError}
        onConfirmApply={handleConfirmPreviewApply}
        onRetryPreview={() => {
          if (previewDialog.target) {
            openPreview(previewDialog.target, previewDialog.label, previewDialog.path);
          }
        }}
      />

      {/* Two-Step Confirm Modal (for direct Group mutations) */}
      <ConfirmMutationModal
        open={pendingConfirm !== null}
        title={pendingConfirm?.title ?? 'Confirm Change'}
        message={pendingConfirm?.message ?? ''}
        summary={pendingConfirm?.summary}
        busy={confirmBusy}
        onCancel={() => {
          pendingConfirm?.onCancel();
          setPendingConfirm(null);
        }}
        onConfirm={() => {
          if (!pendingConfirm) return;
          const active = pendingConfirm;
          setConfirmBusy(true);
          void active
            .onConfirm(active.token)
            .then(() => {
              setPendingConfirm(null);
            })
            .catch((err) => {
              setError(err instanceof Error ? err.message : 'Confirmed update failed');
              active.onCancel();
              setPendingConfirm(null);
            })
            .finally(() => setConfirmBusy(false));
        }}
      />
    </PageFrame>
  );
}
