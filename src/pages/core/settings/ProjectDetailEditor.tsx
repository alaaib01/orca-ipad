import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Bot,
  Check,
  Eye,
  EyeOff,
  Folder,
  FolderGit2,
  GitBranch,
  Play,
  Plus,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  Webhook,
  X,
} from 'lucide-react';
import { useUiStore, useWorkspaceStore } from '@/state';
import { forkApi, ForkRpcError, workspacesApi, type RepoSummary } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  LoadingState,
  Modal,
  SegmentedControl,
  cn,
} from '@/components/ui';
import {
  IconPickerInput,
  extractRepoIconName,
  toHostRepoIcon,
} from '@/components/IconPicker';
import {
  OVERRIDE_MODES,
  allSkillGroups,
  buildEffectiveSkillRows,
  configFromSaved,
  countSkillModes,
  disableProject,
  enableProject,
  normalizeConfig,
  parseCatalog,
  parseResolve,
  parseSavedConfig,
  setProjectGroup,
  setProjectSkillMode,
  trimTrailingSlash,
  type OverrideMode,
  type SkillsCatalog,
  type SkillsConfig,
  type SkillsResolve,
} from '@/pages/fork/skills-context/types';
import { SettingCard, SettingRow, ToggleSwitch } from './types';

type ProjectTab = 'general' | 'git' | 'hooks' | 'agents' | 'ai-setup';

const BADGE_COLORS = [
  '#3b82f6',
  '#22c55e',
  '#f59e0b',
  '#a855f7',
  '#ec4899',
  '#06b6d4',
  '#f97316',
  '#6366f1',
  '#64748b',
];

const MODE_LABELS: Record<OverrideMode, string> = {
  auto: 'Auto',
  'name-only': 'Name',
  'explicit-only': 'Explicit',
  off: 'Off',
};

interface SparsePreset {
  id: string;
  name: string;
  directories: string[];
}

function extractSparsePresets(raw: unknown): SparsePreset[] {
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).presets)
      ? ((raw as Record<string, unknown>).presets as unknown[])
      : [];
  return arr
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const o = item as Record<string, unknown>;
      return {
        id: String(o.id ?? idx),
        name: String(o.name ?? `Preset ${idx + 1}`),
        directories: Array.isArray(o.directories)
          ? o.directories.filter((d): d is string => typeof d === 'string')
          : [],
      };
    })
    .filter((p): p is SparsePreset => p !== null);
}

export interface ProjectDetailEditorProps {
  repo: RepoSummary;
  allRepos: RepoSummary[];
  groups: Array<{ id: string; name: string }>;
  onSelectRepo: (repoId: string) => void;
  onBack: () => void;
  onUpdated: (msg: string) => Promise<void>;
}

export function ProjectDetailEditor({
  repo,
  allRepos,
  groups,
  onSelectRepo,
  onBack,
  onUpdated,
}: ProjectDetailEditorProps) {
  const setActiveView = useUiStore((s) => s.setActiveView);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const raw = repo as unknown as Record<string, unknown>;
  const isFolder = repo.kind === 'folder';

  const [tab, setTab] = useState<ProjectTab>('general');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  // General & Identity
  const [displayName, setDisplayName] = useState(repo.displayName || repo.name || '');
  const [badgeColor, setBadgeColor] = useState(repo.badgeColor || '');
  const [repoIcon, setRepoIcon] = useState(extractRepoIconName(raw.repoIcon));
  const [groupId, setGroupId] = useState(repo.projectGroupId ?? '');
  const [editorFormatter, setEditorFormatter] = useState(
    typeof raw.editorFormatter === 'string' ? raw.editorFormatter : 'auto'
  );
  const isHidden = Boolean(raw.hiddenAt);

  // Git & Worktrees
  const [baseRef, setBaseRef] = useState(String(raw.worktreeBaseRef ?? repo.defaultBranch ?? ''));
  const [worktreeBasePath, setWorktreeBasePath] = useState(String(raw.worktreeBasePath ?? ''));
  const [symlinkPaths, setSymlinkPaths] = useState<string[]>(
    Array.isArray(raw.symlinkPaths)
      ? raw.symlinkPaths.filter((s): s is string => typeof s === 'string')
      : []
  );
  const [newSymlink, setNewSymlink] = useState('');
  const [forkSyncMode, setForkSyncMode] = useState(String(raw.forkSyncMode ?? 'ask'));
  const [issueSourcePref, setIssueSourcePref] = useState(String(raw.issueSourcePreference ?? 'auto'));
  const rawUpstream = raw.upstream && typeof raw.upstream === 'object' ? (raw.upstream as Record<string, unknown>) : null;
  const [upstreamOwner, setUpstreamOwner] = useState(String(rawUpstream?.owner ?? ''));
  const [upstreamRepo, setUpstreamRepo] = useState(String(rawUpstream?.repo ?? ''));
  const [extWtVis, setExtWtVis] = useState<string>(
    raw.externalWorktreeVisibility === 'show' || raw.externalWorktreeVisibility === 'hide'
      ? raw.externalWorktreeVisibility
      : 'default'
  );
  const [agentWtVis, setAgentWtVis] = useState<string>(
    raw.agentWorktreeVisibility === 'show' || raw.agentWorktreeVisibility === 'hide'
      ? raw.agentWorktreeVisibility
      : 'default'
  );
  const [sparsePresets, setSparsePresets] = useState<SparsePreset[]>([]);
  const [newPresetName, setNewPresetName] = useState('');
  const [newPresetDirs, setNewPresetDirs] = useState('');

  // Hooks & Automation
  const rawHooks = raw.hookSettings && typeof raw.hookSettings === 'object'
    ? (raw.hookSettings as Record<string, unknown>)
    : {};
  const rawScripts = rawHooks.scripts && typeof rawHooks.scripts === 'object'
    ? (rawHooks.scripts as Record<string, unknown>)
    : {};
  const [hookMode, setHookMode] = useState<'auto' | 'override'>(
    rawHooks.mode === 'override' ? 'override' : 'auto'
  );
  const [setupRunPolicy, setSetupRunPolicy] = useState(
    String(rawHooks.setupRunPolicy ?? 'ask')
  );
  const [setupAgentPolicy, setSetupAgentPolicy] = useState(
    String(rawHooks.setupAgentStartupPolicy ?? raw.setupAgentStartupPolicy ?? 'wait-for-setup')
  );
  const [commandSourcePolicy, setCommandSourcePolicy] = useState(
    String(rawHooks.commandSourcePolicy ?? 'run-both')
  );
  const [setupScript, setSetupScript] = useState(String(rawScripts.setup ?? ''));
  const [archiveScript, setArchiveScript] = useState(String(rawScripts.archive ?? ''));
  const [detectedYamlHooks, setDetectedYamlHooks] = useState<string | null>(null);
  const [issueCommand, setIssueCommand] = useState('');
  const [issueCommandLoaded, setIssueCommandLoaded] = useState(false);

  // Agents & Cleanup
  const [agentTrust, setAgentTrust] = useState(String(raw.agentWorkspaceTrust ?? 'agent-asks'));
  const [dictationTerms, setDictationTerms] = useState<string[]>(
    Array.isArray(raw.dictationTerms)
      ? raw.dictationTerms.filter((s): s is string => typeof s === 'string')
      : []
  );
  const [newDictationTerm, setNewDictationTerm] = useState('');
  const rawCleanup =
    raw.workspaceCleanupPolicy && typeof raw.workspaceCleanupPolicy === 'object'
      ? (raw.workspaceCleanupPolicy as Record<string, unknown>)
      : null;
  const [cleanupEnabled, setCleanupEnabled] = useState(Boolean(rawCleanup?.enabled));
  const [cleanupDays, setCleanupDays] = useState(String(rawCleanup?.idleDays ?? 14));

  // AI Setup (Skills & Context)
  const [aiSetupLoading, setAiSetupLoading] = useState(false);
  const [aiSetupError, setAiSetupError] = useState<string | null>(null);
  const [skillsCatalog, setSkillsCatalog] = useState<SkillsCatalog | null>(null);
  const [skillsDraft, setSkillsDraft] = useState<SkillsConfig | null>(null);
  const [skillsResolve, setSkillsResolve] = useState<SkillsResolve | null>(null);
  const [skillFilter, setSkillFilter] = useState('');
  const [aiSetupSaving, setAiSetupSaving] = useState(false);
  const [confirmApply, setConfirmApply] = useState<{
    action: 'save' | 'apply';
    token: string;
    message: string;
  } | null>(null);

  const normalizedRepoPath = trimTrailingSlash(repo.path);
  const repoWorktree = useMemo(
    () => worktrees.find((w) => w.repoId === repo.id && !w.archived) ?? worktrees.find((w) => w.repoId === repo.id),
    [worktrees, repo.id]
  );

  // Reset form state when switching selected repo
  useEffect(() => {
    const r = repo as unknown as Record<string, unknown>;
    setDisplayName(repo.displayName || repo.name || '');
    setBadgeColor(repo.badgeColor || '');
    setRepoIcon(extractRepoIconName(r.repoIcon));
    setGroupId(repo.projectGroupId ?? '');
    setEditorFormatter(typeof r.editorFormatter === 'string' ? r.editorFormatter : 'auto');
    setBaseRef(String(r.worktreeBaseRef ?? repo.defaultBranch ?? ''));
    setWorktreeBasePath(String(r.worktreeBasePath ?? ''));
    setSymlinkPaths(
      Array.isArray(r.symlinkPaths)
        ? r.symlinkPaths.filter((s): s is string => typeof s === 'string')
        : []
    );
    setForkSyncMode(String(r.forkSyncMode ?? 'ask'));
    setIssueSourcePref(String(r.issueSourcePreference ?? 'auto'));
    const up = r.upstream && typeof r.upstream === 'object' ? (r.upstream as Record<string, unknown>) : null;
    setUpstreamOwner(String(up?.owner ?? ''));
    setUpstreamRepo(String(up?.repo ?? ''));
    setExtWtVis(
      r.externalWorktreeVisibility === 'show' || r.externalWorktreeVisibility === 'hide'
        ? r.externalWorktreeVisibility
        : 'default'
    );
    setAgentWtVis(
      r.agentWorktreeVisibility === 'show' || r.agentWorktreeVisibility === 'hide'
        ? r.agentWorktreeVisibility
        : 'default'
    );
    const hk = r.hookSettings && typeof r.hookSettings === 'object' ? (r.hookSettings as Record<string, unknown>) : {};
    const sc = hk.scripts && typeof hk.scripts === 'object' ? (hk.scripts as Record<string, unknown>) : {};
    setHookMode(hk.mode === 'override' ? 'override' : 'auto');
    setSetupRunPolicy(String(hk.setupRunPolicy ?? 'ask'));
    setSetupAgentPolicy(String(hk.setupAgentStartupPolicy ?? r.setupAgentStartupPolicy ?? 'wait-for-setup'));
    setCommandSourcePolicy(String(hk.commandSourcePolicy ?? 'run-both'));
    setSetupScript(String(sc.setup ?? ''));
    setArchiveScript(String(sc.archive ?? ''));
    setAgentTrust(String(r.agentWorkspaceTrust ?? 'agent-asks'));
    setDictationTerms(
      Array.isArray(r.dictationTerms)
        ? r.dictationTerms.filter((s): s is string => typeof s === 'string')
        : []
    );
    const cl = r.workspaceCleanupPolicy && typeof r.workspaceCleanupPolicy === 'object'
      ? (r.workspaceCleanupPolicy as Record<string, unknown>)
      : null;
    setCleanupEnabled(Boolean(cl?.enabled));
    setCleanupDays(String(cl?.idleDays ?? 14));
    setError(null);
    setNotice(null);
    setIssueCommandLoaded(false);
  }, [repo]);

  // Lazy-load sparse presets on Git tab
  useEffect(() => {
    if (tab !== 'git' || isFolder) return;
    void workspacesApi
      .listSparsePresets(repo.id)
      .then((res) => setSparsePresets(extractSparsePresets(res)))
      .catch(() => setSparsePresets([]));
  }, [tab, repo.id, isFolder]);

  // Lazy-load repo hooks & issue command on Hooks tab
  useEffect(() => {
    if (tab !== 'hooks') return;
    void workspacesApi
      .getRepoHooks(repo.id)
      .then((res) => {
        if (res && typeof res === 'object') {
          const obj = res as Record<string, unknown>;
          const hooks = obj.hooks ?? obj.yamlHooks;
          setDetectedYamlHooks(hooks ? JSON.stringify(hooks, null, 2) : null);
        } else {
          setDetectedYamlHooks(null);
        }
      })
      .catch(() => setDetectedYamlHooks(null));

    if (!issueCommandLoaded) {
      void workspacesApi
        .readIssueCommand(repo.id)
        .then((res) => {
          const content =
            typeof res === 'string'
              ? res
              : res && typeof res === 'object' && typeof (res as Record<string, unknown>).content === 'string'
                ? String((res as Record<string, unknown>).content)
                : '';
          setIssueCommand(content);
          setIssueCommandLoaded(true);
        })
        .catch(() => setIssueCommandLoaded(true));
    }
  }, [tab, repo.id, issueCommandLoaded]);

  // Lazy-load ai-setup (skills-context) on AI Setup tab
  const loadAiSetup = useCallback(async () => {
    setAiSetupLoading(true);
    setAiSetupError(null);
    try {
      const [catRaw, savedRaw] = await Promise.all([
        forkApi.skillsContext.catalog(),
        forkApi.skillsContext.showConfig(),
      ]);
      const cat = parseCatalog(catRaw);
      const saved = parseSavedConfig(savedRaw);
      const cfg = configFromSaved(saved.config);
      setSkillsCatalog(cat);
      setSkillsDraft(cfg);
      const resRaw = await forkApi.skillsContext.resolve(normalizeConfig(cfg)).catch(() => null);
      if (resRaw) setSkillsResolve(parseResolve(resRaw));
    } catch (err) {
      setAiSetupError(err instanceof Error ? err.message : 'Unable to load AI Setup skills config');
    } finally {
      setAiSetupLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'ai-setup' && !skillsCatalog) {
      void loadAiSetup();
    }
  }, [tab, skillsCatalog, loadAiSetup]);

  const saveRepoPatch = async (
    updates: Record<string, unknown>,
    label: string,
    extra?: () => Promise<void>
  ) => {
    setSaving(true);
    setError(null);
    try {
      if (Object.keys(updates).length > 0) {
        await workspacesApi.updateRepo(repo.id, updates);
      }
      if (extra) await extra();
      nativeBridge.haptic('success');
      setNotice(`Saved ${label}`);
      await onUpdated(`Updated ${repo.displayName || repo.name} (${label})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to save ${label}`);
      nativeBridge.haptic('warning');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveGeneral = () =>
    saveRepoPatch(
      {
        displayName: displayName.trim() || undefined,
        ...(badgeColor ? { badgeColor } : {}),
        repoIcon: toHostRepoIcon(repoIcon),
        ...(editorFormatter !== 'auto' ? { editorFormatter } : {}),
      },
      'General & Identity',
      async () => {
        const prevGroup = repo.projectGroupId ?? '';
        if (groupId !== prevGroup) {
          await workspacesApi.moveProjectToGroup(repo.id, groupId || null);
        }
      }
    );

  const handleSaveGit = () =>
    saveRepoPatch(
      {
        ...(worktreeBasePath.trim() ? { worktreeBasePath: worktreeBasePath.trim() } : {}),
        symlinkPaths,
        forkSyncMode,
        issueSourcePreference: issueSourcePref,
        upstream:
          upstreamOwner.trim() && upstreamRepo.trim()
            ? { owner: upstreamOwner.trim(), repo: upstreamRepo.trim() }
            : null,
        externalWorktreeVisibility: extWtVis === 'default' ? null : extWtVis,
        agentWorktreeVisibility: agentWtVis === 'default' ? null : agentWtVis,
      },
      'Git & Worktrees',
      async () => {
        const prevBase = String(raw.worktreeBaseRef ?? repo.defaultBranch ?? '');
        if (!isFolder && baseRef.trim() && baseRef.trim() !== prevBase) {
          await workspacesApi.setRepoBaseRef(repo.id, baseRef.trim());
        }
      }
    );

  const handleSaveHooks = () =>
    saveRepoPatch(
      {
        setupAgentStartupPolicy: setupAgentPolicy,
        hookSettings: {
          mode: hookMode,
          setupRunPolicy,
          setupAgentStartupPolicy: setupAgentPolicy,
          commandSourcePolicy,
          scripts: { setup: setupScript, archive: archiveScript },
        },
      },
      'Hooks & Scripts',
      async () => {
        if (issueCommandLoaded) {
          await workspacesApi.writeIssueCommand(repo.id, issueCommand).catch(() => {});
        }
      }
    );

  const handleSaveAgents = () =>
    saveRepoPatch(
      {
        agentWorkspaceTrust: agentTrust,
        dictationTerms,
        ...(cleanupEnabled
          ? {
              workspaceCleanupPolicy: {
                enabled: true,
                idleDays: Math.max(1, Number(cleanupDays) || 14),
              },
            }
          : {}),
      },
      'Agents & Cleanup'
    );

  const handleAddSparsePreset = async () => {
    const dirs = newPresetDirs
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!newPresetName.trim() || dirs.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      await workspacesApi.saveSparsePreset({
        repo: repo.id,
        name: newPresetName.trim(),
        directories: dirs,
      });
      setNewPresetName('');
      setNewPresetDirs('');
      const res = await workspacesApi.listSparsePresets(repo.id);
      setSparsePresets(extractSparsePresets(res));
      setNotice('Saved sparse checkout preset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save sparse preset');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSparsePreset = async (presetId: string) => {
    setSaving(true);
    try {
      await workspacesApi.removeSparsePreset(repo.id, presetId);
      setSparsePresets((prev) => prev.filter((p) => p.id !== presetId));
      setNotice('Removed sparse preset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove sparse preset');
    } finally {
      setSaving(false);
    }
  };

  const runAiSetupSave = async (token?: string) => {
    if (!skillsDraft) return;
    setAiSetupSaving(true);
    setAiSetupError(null);
    try {
      const normalized = normalizeConfig(skillsDraft);
      await forkApi.skillsContext.saveConfig(normalized, token);
      setConfirmApply(null);
      setNotice('Saved AI Setup config on remote host');
      nativeBridge.haptic('success');
      const resRaw = await forkApi.skillsContext.resolve(normalized).catch(() => null);
      if (resRaw) setSkillsResolve(parseResolve(resRaw));
    } catch (err) {
      if (err instanceof ForkRpcError && err.code === 'confirm_required' && err.confirmToken) {
        setConfirmApply({
          action: 'save',
          token: err.confirmToken,
          message: err.message || 'Confirm saving AI Setup skills config on the remote host.',
        });
      } else {
        setAiSetupError(err instanceof Error ? err.message : 'Failed to save AI Setup config');
      }
    } finally {
      setAiSetupSaving(false);
    }
  };

  const runAiSetupApply = async (token?: string) => {
    if (!repoWorktree) {
      setAiSetupError('No active worktree found for this project to apply AI Setup.');
      return;
    }
    setAiSetupSaving(true);
    setAiSetupError(null);
    try {
      await forkApi.skillsContext.apply({ kind: 'worktree', id: repoWorktree.id }, token);
      setConfirmApply(null);
      setNotice(`Applied AI Setup to ${repo.displayName || repo.name}`);
      nativeBridge.haptic('success');
    } catch (err) {
      if (err instanceof ForkRpcError && err.code === 'confirm_required' && err.confirmToken) {
        setConfirmApply({
          action: 'apply',
          token: err.confirmToken,
          message: err.message || 'Confirm applying AI Setup skills & rules to this project.',
        });
      } else {
        setAiSetupError(err instanceof Error ? err.message : 'Failed to apply AI Setup');
      }
    } finally {
      setAiSetupSaving(false);
    }
  };

  // Derived AI Setup state for this project
  const skillGroups = useMemo(
    () => (skillsCatalog && skillsDraft ? allSkillGroups(skillsCatalog, skillsDraft) : {}),
    [skillsCatalog, skillsDraft]
  );
  const projectSkillsEntry = skillsDraft?.projects?.[normalizedRepoPath];
  const isCustomSkills = Boolean(projectSkillsEntry);
  const resolvedProjectSkills = skillsResolve?.projects.find(
    (p) => trimTrailingSlash(p.project) === normalizedRepoPath
  );
  const effectiveSkillRows = useMemo(() => {
    if (!skillsCatalog || !skillsDraft || !isCustomSkills) return [];
    return buildEffectiveSkillRows(skillsCatalog, skillsDraft, normalizedRepoPath, resolvedProjectSkills);
  }, [skillsCatalog, skillsDraft, isCustomSkills, normalizedRepoPath, resolvedProjectSkills]);
  const skillModeCounts = useMemo(() => countSkillModes(effectiveSkillRows), [effectiveSkillRows]);
  const filteredSkillRows = useMemo(() => {
    const q = skillFilter.trim().toLowerCase();
    if (!q) return effectiveSkillRows;
    return effectiveSkillRows.filter((r) => r.skill.toLowerCase().includes(q));
  }, [effectiveSkillRows, skillFilter]);

  return (
    <div className="space-y-4">
      {/* Top Bar: Back + Quick Project Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Button
            size="xs"
            variant="ghost"
            icon={<ArrowLeft className="w-3.5 h-3.5" />}
            onClick={onBack}
          >
            All Projects
          </Button>
          <span className="text-border">/</span>
          <select
            aria-label="Switch project"
            value={repo.id}
            onChange={(e) => onSelectRepo(e.target.value)}
            className="h-8 px-2.5 rounded-[8px] bg-card border border-border text-xs font-semibold text-foreground max-w-[220px]"
          >
            {allRepos.map((r) => (
              <option key={r.id} value={r.id}>
                {r.displayName || r.name}
              </option>
            ))}
          </select>
          {isFolder && <Badge variant="outline">Folder</Badge>}
          {isHidden && <Badge variant="neutral">Hidden</Badge>}
        </div>

        <Button
          size="xs"
          variant="secondary"
          disabled={saving}
          icon={isHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          onClick={() =>
            void saveRepoPatch({}, isHidden ? 'Shown in sidebar' : 'Hidden from sidebar', async () => {
              await workspacesApi.setRepoHidden(repo.id, !isHidden);
            })
          }
        >
          {isHidden ? 'Show in Sidebar' : 'Hide from Sidebar'}
        </Button>
      </div>

      <div className="text-[11px] font-mono text-muted-foreground px-1 truncate">{repo.path}</div>

      {/* 5-Tab Project Settings Navigation */}
      <div className="overflow-x-auto orca-scroll pb-0.5">
        <SegmentedControl<ProjectTab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'general', label: 'General', icon: <Settings2 className="w-3.5 h-3.5" /> },
            { value: 'git', label: 'Git & Worktrees', icon: <GitBranch className="w-3.5 h-3.5" /> },
            { value: 'hooks', label: 'Hooks & Scripts', icon: <Webhook className="w-3.5 h-3.5" /> },
            { value: 'agents', label: 'Agents & Cleanup', icon: <Bot className="w-3.5 h-3.5" /> },
            { value: 'ai-setup', label: 'AI Setup', icon: <Sparkles className="w-3.5 h-3.5" /> },
          ]}
        />
      </div>

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      {notice && (
        <div className="rounded-xl border border-success/30 bg-success/10 px-3.5 py-2 text-xs text-success flex items-center justify-between gap-2">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-[11px] opacity-80 cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: GENERAL & IDENTITY */}
      {tab === 'general' && (
        <div className="space-y-4">
          <SettingCard
            title="Identity & Organization"
            actions={
              <Button size="xs" variant="primary" loading={saving} icon={<Check className="w-3 h-3" />} onClick={() => void handleSaveGeneral()}>
                Save General
              </Button>
            }
          >
            <SettingRow
              title="Display Name"
              description="Custom name shown in the sidebar, breadcrumbs, and pickers."
              control={
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="h-8 w-52 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground"
                />
              }
            />
            <SettingRow
              title="Project Group"
              description="Organize related repositories under a shared sidebar group."
              control={
                <select
                  value={groupId}
                  onChange={(e) => setGroupId(e.target.value)}
                  className="h-8 w-52 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground"
                >
                  <option value="">Ungrouped</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              }
            />
            <SettingRow
              title="Project Icon"
              description="Vector icon shown beside this project in the sidebar and settings."
              control={
                <IconPickerInput
                  value={repoIcon}
                  onChange={setRepoIcon}
                  placeholder="Pick project icon…"
                  fallbackIcon={repo.kind === 'folder' ? Folder : FolderGit2}
                  accentColor={badgeColor || null}
                  className="w-56"
                />
              }
            />
            <SettingRow title="Badge Color" description="Accent color dot in sidebar and top bar.">
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => setBadgeColor('')}
                  className={cn(
                    'h-6 px-2 rounded-md text-[10.5px] border cursor-pointer',
                    !badgeColor
                      ? 'bg-card border-foreground text-foreground font-medium'
                      : 'bg-surface border-border text-muted-foreground'
                  )}
                >
                  Auto
                </button>
                {BADGE_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Color ${hex}`}
                    onClick={() => setBadgeColor(hex)}
                    className={cn(
                      'w-6 h-6 rounded-full flex items-center justify-center cursor-pointer border-2 transition-transform',
                      badgeColor === hex ? 'border-foreground scale-110' : 'border-transparent'
                    )}
                    style={{ backgroundColor: hex }}
                  >
                    {badgeColor === hex && <Check className="w-3 h-3 text-white" />}
                  </button>
                ))}
              </div>
            </SettingRow>
            <SettingRow
              title="Code Editor Formatter"
              description="Formatter used when formatting files in this project."
              control={
                <select
                  value={editorFormatter}
                  onChange={(e) => setEditorFormatter(e.target.value)}
                  className="h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground"
                >
                  <option value="auto">Auto-detect</option>
                  <option value="prettier">Prettier</option>
                  <option value="biome">Biome</option>
                  <option value="oxfmt">oxfmt</option>
                  <option value="off">Off</option>
                </select>
              }
            />
          </SettingCard>

          <SettingCard title="Danger Zone">
            <SettingRow
              title="Remove Project From Nexora"
              description="Unregisters this repository from your remote Nexora host without deleting files on disk."
              control={
                <Button
                  size="xs"
                  variant="danger"
                  icon={<Trash2 className="w-3 h-3" />}
                  onClick={() => setConfirmRemove(true)}
                >
                  Remove Project
                </Button>
              }
            />
          </SettingCard>
        </div>
      )}

      {/* TAB 2: GIT & WORKTREES */}
      {tab === 'git' && (
        <div className="space-y-4">
          <SettingCard
            title="Branches, Paths & Source Control"
            actions={
              <Button size="xs" variant="primary" loading={saving} icon={<Check className="w-3 h-3" />} onClick={() => void handleSaveGit()}>
                Save Git Settings
              </Button>
            }
          >
            {!isFolder && (
              <SettingRow
                title="Default Base Branch"
                description="Branch that new worktrees branch from by default."
                control={
                  <input
                    type="text"
                    value={baseRef}
                    onChange={(e) => setBaseRef(e.target.value)}
                    placeholder="main"
                    className="h-8 w-44 px-2.5 rounded-[8px] bg-surface border border-border text-xs font-mono text-foreground"
                  />
                }
              />
            )}
            <SettingRow
              title="Worktree Base Path"
              description="Optional directory on the remote host where new worktrees are created."
              control={
                <input
                  type="text"
                  value={worktreeBasePath}
                  onChange={(e) => setWorktreeBasePath(e.target.value)}
                  placeholder="Host default"
                  className="h-8 w-56 px-2.5 rounded-[8px] bg-surface border border-border text-xs font-mono text-foreground"
                />
              }
            />
            <SettingRow
              title="Fork Sync Mode"
              description="How Nexora keeps this repo synced with an upstream fork."
              control={
                <select
                  value={forkSyncMode}
                  onChange={(e) => setForkSyncMode(e.target.value)}
                  className="h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground"
                >
                  <option value="ask">Ask before syncing</option>
                  <option value="safe-auto">Safe auto-sync</option>
                  <option value="off">Off</option>
                </select>
              }
            />
            <SettingRow
              title="Issue Source Preference"
              description="Which remote hosts issues/PRs for this repository."
              control={
                <SegmentedControl
                  size="sm"
                  value={issueSourcePref}
                  onChange={setIssueSourcePref}
                  options={[
                    { value: 'auto', label: 'Auto' },
                    { value: 'origin', label: 'Origin' },
                    { value: 'upstream', label: 'Upstream' },
                  ]}
                />
              }
            />
            <SettingRow
              title="Upstream Repository (optional)"
              description="Explicit owner/repo for fork PRs and upstream sync."
              control={
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={upstreamOwner}
                    onChange={(e) => setUpstreamOwner(e.target.value)}
                    placeholder="owner"
                    className="h-8 w-28 px-2 rounded-[8px] bg-surface border border-border text-xs font-mono text-foreground"
                  />
                  <span className="text-muted-foreground">/</span>
                  <input
                    type="text"
                    value={upstreamRepo}
                    onChange={(e) => setUpstreamRepo(e.target.value)}
                    placeholder="repo"
                    className="h-8 w-32 px-2 rounded-[8px] bg-surface border border-border text-xs font-mono text-foreground"
                  />
                </div>
              }
            />
            <SettingRow
              title="Worktree Visibility Overrides"
              description="Control whether external or agent-created worktrees appear in the sidebar."
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">External Worktrees</label>
                  <select
                    value={extWtVis}
                    onChange={(e) => setExtWtVis(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground"
                  >
                    <option value="default">Follow Host Default</option>
                    <option value="show">Always Show</option>
                    <option value="hide">Always Hide</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">Agent Worktrees</label>
                  <select
                    value={agentWtVis}
                    onChange={(e) => setAgentWtVis(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground"
                  >
                    <option value="default">Follow Host Default</option>
                    <option value="show">Always Show</option>
                    <option value="hide">Always Hide</option>
                  </select>
                </div>
              </div>
            </SettingRow>
            <SettingRow
              title="Worktree Symlink Paths"
              description="Relative files/folders (e.g. .env, .env.local) symlinked automatically into new worktrees."
            >
              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap gap-1.5">
                  {symlinkPaths.map((p) => (
                    <span
                      key={p}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-surface border border-border font-mono text-[11px] text-foreground"
                    >
                      {p}
                      <button
                        type="button"
                        onClick={() => setSymlinkPaths((prev) => prev.filter((x) => x !== p))}
                        className="text-muted-foreground hover:text-destructive cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  {symlinkPaths.length === 0 && (
                    <span className="text-[11px] text-muted-foreground">No symlink paths configured</span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={newSymlink}
                    onChange={(e) => setNewSymlink(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newSymlink.trim()) {
                        e.preventDefault();
                        if (!symlinkPaths.includes(newSymlink.trim())) {
                          setSymlinkPaths((prev) => [...prev, newSymlink.trim()]);
                        }
                        setNewSymlink('');
                      }
                    }}
                    placeholder=".env.local"
                    className="h-8 flex-1 max-w-xs px-2.5 rounded-[8px] bg-surface border border-border text-xs font-mono text-foreground"
                  />
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={<Plus className="w-3 h-3" />}
                    onClick={() => {
                      if (newSymlink.trim() && !symlinkPaths.includes(newSymlink.trim())) {
                        setSymlinkPaths((prev) => [...prev, newSymlink.trim()]);
                      }
                      setNewSymlink('');
                    }}
                  >
                    Add Path
                  </Button>
                </div>
              </div>
            </SettingRow>
          </SettingCard>

          {!isFolder && (
            <SettingCard
              title={`Sparse Checkout Presets (${sparsePresets.length})`}
              description="Define partial-checkout directory sets for large monorepos."
            >
              {sparsePresets.map((preset) => (
                <div key={preset.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-foreground">{preset.name}</div>
                    <div className="text-[11px] font-mono text-muted-foreground truncate">
                      {preset.directories.join(', ')}
                    </div>
                  </div>
                  <Button
                    size="xs"
                    variant="danger"
                    icon={<Trash2 className="w-3 h-3" />}
                    onClick={() => void handleDeleteSparsePreset(preset.id)}
                  >
                    Remove
                  </Button>
                </div>
              ))}
              <div className="p-4 space-y-2">
                <div className="text-[11px] font-medium text-muted-foreground">Add Sparse Preset</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    placeholder="Preset name (e.g. Frontend)"
                    className="h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground"
                  />
                  <input
                    type="text"
                    value={newPresetDirs}
                    onChange={(e) => setNewPresetDirs(e.target.value)}
                    placeholder="Directories comma-separated (apps/web, packages/ui)"
                    className="h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs font-mono text-foreground"
                  />
                </div>
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={saving || !newPresetName.trim() || !newPresetDirs.trim()}
                  icon={<Plus className="w-3 h-3" />}
                  onClick={() => void handleAddSparsePreset()}
                >
                  Save Preset
                </Button>
              </div>
            </SettingCard>
          )}
        </div>
      )}

      {/* TAB 3: HOOKS & SCRIPTS */}
      {tab === 'hooks' && (
        <div className="space-y-4">
          <SettingCard
            title="Worktree Setup & Archive Hooks"
            description="Configure how setup and teardown scripts run when creating or archiving worktrees."
            actions={
              <Button size="xs" variant="primary" loading={saving} icon={<Check className="w-3 h-3" />} onClick={() => void handleSaveHooks()}>
                Save Hooks
              </Button>
            }
          >
            <SettingRow
              title="Hook Source Mode"
              description="Auto uses repository orca.yaml; Override uses the custom scripts below."
              control={
                <SegmentedControl
                  size="sm"
                  value={hookMode}
                  onChange={setHookMode}
                  options={[
                    { value: 'auto', label: 'Auto (orca.yaml)' },
                    { value: 'override', label: 'Custom Override' },
                  ]}
                />
              }
            />
            <SettingRow
              title="Setup Run Policy"
              control={
                <select
                  value={setupRunPolicy}
                  onChange={(e) => setSetupRunPolicy(e.target.value)}
                  className="h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground"
                >
                  <option value="ask">Ask before running</option>
                  <option value="run-by-default">Run automatically</option>
                  <option value="skip-by-default">Skip by default</option>
                </select>
              }
            />
            <SettingRow
              title="Agent Startup Timing"
              control={
                <select
                  value={setupAgentPolicy}
                  onChange={(e) => setSetupAgentPolicy(e.target.value)}
                  className="h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground"
                >
                  <option value="wait-for-setup">Wait for setup script</option>
                  <option value="start-immediately">Start agent immediately</option>
                </select>
              }
            />
            <SettingRow
              title="Command Source Policy"
              control={
                <select
                  value={commandSourcePolicy}
                  onChange={(e) => setCommandSourcePolicy(e.target.value)}
                  className="h-8 px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground"
                >
                  <option value="run-both">Run shared &amp; local</option>
                  <option value="shared-only">Shared (orca.yaml) only</option>
                  <option value="local-only">Local overrides only</option>
                </select>
              }
            />
            <SettingRow title="Setup Script (runs on new worktree)">
              <textarea
                rows={3}
                value={setupScript}
                onChange={(e) => setSetupScript(e.target.value)}
                placeholder="pnpm install"
                className="w-full px-3 py-2 rounded-[9px] bg-surface border border-border text-xs font-mono text-foreground resize-y"
              />
            </SettingRow>
            <SettingRow title="Archive Script (runs before removing worktree)">
              <textarea
                rows={2}
                value={archiveScript}
                onChange={(e) => setArchiveScript(e.target.value)}
                placeholder="Optional cleanup shell command"
                className="w-full px-3 py-2 rounded-[9px] bg-surface border border-border text-xs font-mono text-foreground resize-y"
              />
            </SettingRow>
            <SettingRow
              title="Issue / Task Launch Command Template"
              description="Custom prompt or command template used when starting an agent from an issue."
            >
              <textarea
                rows={3}
                value={issueCommand}
                onChange={(e) => setIssueCommand(e.target.value)}
                placeholder="Optional per-project issue prompt template"
                className="w-full px-3 py-2 rounded-[9px] bg-surface border border-border text-xs font-mono text-foreground resize-y"
              />
            </SettingRow>
          </SettingCard>

          {detectedYamlHooks && (
            <SettingCard title="Detected orca.yaml Hooks (Read-only)">
              <pre className="p-3.5 text-[11px] font-mono text-muted-foreground overflow-x-auto">
                {detectedYamlHooks}
              </pre>
            </SettingCard>
          )}
        </div>
      )}

      {/* TAB 4: AGENTS & CLEANUP */}
      {tab === 'agents' && (
        <SettingCard
          title="Agent Trust, Dictation & Cleanup"
          actions={
            <Button size="xs" variant="primary" loading={saving} icon={<Check className="w-3 h-3" />} onClick={() => void handleSaveAgents()}>
              Save Agent Settings
            </Button>
          }
        >
          <SettingRow
            title="Agent Workspace Trust"
            description="Pre-trust new worktrees of this project for Claude/Codex or let the agent prompt."
            control={
              <SegmentedControl
                size="sm"
                value={agentTrust}
                onChange={setAgentTrust}
                options={[
                  { value: 'pre-trust', label: 'Pre-Trust' },
                  { value: 'agent-asks', label: 'Agent Asks' },
                ]}
              />
            }
          />
          <SettingRow
            title="Dictation Dictionary Terms"
            description="Project-specific jargon, acronyms, or symbol names to improve voice transcription."
          >
            <div className="space-y-2 pt-1">
              <div className="flex flex-wrap gap-1.5">
                {dictationTerms.map((term) => (
                  <span
                    key={term}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-surface border border-border text-[11px] text-foreground"
                  >
                    {term}
                    <button
                      type="button"
                      onClick={() => setDictationTerms((prev) => prev.filter((t) => t !== term))}
                      className="text-muted-foreground hover:text-destructive cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
                {dictationTerms.length === 0 && (
                  <span className="text-[11px] text-muted-foreground">No custom terms yet</span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newDictationTerm}
                  onChange={(e) => setNewDictationTerm(e.target.value)}
                  placeholder="e.g. orcad, xterm, E2EE"
                  className="h-8 flex-1 max-w-xs px-2.5 rounded-[8px] bg-surface border border-border text-xs text-foreground"
                />
                <Button
                  size="xs"
                  variant="secondary"
                  icon={<Plus className="w-3 h-3" />}
                  onClick={() => {
                    if (newDictationTerm.trim() && !dictationTerms.includes(newDictationTerm.trim())) {
                      setDictationTerms((prev) => [...prev, newDictationTerm.trim()]);
                    }
                    setNewDictationTerm('');
                  }}
                >
                  Add Term
                </Button>
              </div>
            </div>
          </SettingRow>
          <SettingRow
            title="Per-Project Idle Workspace Cleanup"
            description="Automatically flag/clean idle worktrees for this project after N days."
            control={
              <ToggleSwitch
                checked={cleanupEnabled}
                onChange={setCleanupEnabled}
                label="Per-project idle workspace cleanup"
              />
            }
          >
            {cleanupEnabled && (
              <div className="flex items-center gap-2 pt-1 text-xs">
                <span className="text-muted-foreground">Idle threshold (days):</span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={cleanupDays}
                  onChange={(e) => setCleanupDays(e.target.value)}
                  className="h-8 w-20 px-2 rounded-[8px] bg-surface border border-border text-xs font-mono text-foreground"
                />
              </div>
            )}
          </SettingRow>
        </SettingCard>
      )}

      {/* TAB 5: AI SETUP (SKILLS & CONTEXT) */}
      {tab === 'ai-setup' && (
        <div className="space-y-4">
          {aiSetupError && <ErrorBanner message={aiSetupError} onRetry={() => void loadAiSetup()} />}
          {aiSetupLoading || !skillsCatalog || !skillsDraft ? (
            <LoadingState compact label="Loading ai-setup skills & context config…" />
          ) : (
            <SettingCard
              title="AI Setup — Project Skills & Context"
              description="Configure which ai-setup skill groups and individual skill loading modes apply to this project."
              actions={
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={<ArrowUpRight className="w-3 h-3" />}
                    onClick={() => setActiveView('fork:skills-context')}
                  >
                    Full View
                  </Button>
                  <Button
                    size="xs"
                    variant="secondary"
                    loading={aiSetupSaving}
                    icon={<Check className="w-3 h-3" />}
                    onClick={() => void runAiSetupSave()}
                  >
                    Save
                  </Button>
                  <Button
                    size="xs"
                    variant="primary"
                    loading={aiSetupSaving}
                    disabled={!repoWorktree}
                    icon={<Play className="w-3 h-3" />}
                    onClick={() => void runAiSetupApply()}
                  >
                    Apply
                  </Button>
                </div>
              }
            >
              <SettingRow
                title="Custom Project Skill Selection"
                description={
                  isCustomSkills
                    ? `Active: ${skillModeCounts.auto} auto · ${skillModeCounts['name-only']} name-only · ${skillModeCounts['explicit-only']} explicit · ${skillModeCounts.off} off`
                    : 'Currently inheriting global/legacy ai-setup plan.'
                }
                control={
                  <ToggleSwitch
                    checked={isCustomSkills}
                    onChange={(enabled) => {
                      setSkillsDraft((prev) =>
                        prev
                          ? enabled
                            ? enableProject(prev, normalizedRepoPath)
                            : disableProject(prev, normalizedRepoPath)
                          : prev
                      );
                    }}
                    label="Enable custom ai-setup selection for this project"
                  />
                }
              />

              {isCustomSkills && (
                <>
                  <SettingRow
                    title="Skill Groups"
                    description="Toggle curated skill bundles from ai-setup for this project."
                  >
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {Object.keys(skillGroups)
                        .sort()
                        .map((groupName) => {
                          const active = (projectSkillsEntry?.groups ?? []).includes(groupName);
                          return (
                            <button
                              key={groupName}
                              type="button"
                              onClick={() => {
                                nativeBridge.haptic('light');
                                setSkillsDraft((prev) =>
                                  prev
                                    ? setProjectGroup(prev, normalizedRepoPath, groupName, !active)
                                    : prev
                                );
                              }}
                              className={cn(
                                'px-2.5 py-1 rounded-[8px] text-xs font-medium border cursor-pointer transition-colors',
                                active
                                  ? 'bg-ai-action/15 text-ai-action border-ai-action/35'
                                  : 'bg-surface text-muted-foreground border-border hover-surface'
                              )}
                            >
                              {groupName}
                            </button>
                          );
                        })}
                    </div>
                  </SettingRow>

                  <div className="p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        Effective Skills ({effectiveSkillRows.length})
                      </span>
                      <div className="relative w-48">
                        <Search className="w-3 h-3 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={skillFilter}
                          onChange={(e) => setSkillFilter(e.target.value)}
                          placeholder="Filter skills…"
                          className="w-full h-7 pl-7 pr-2 rounded-[7px] bg-surface border border-border text-[11px] text-foreground"
                        />
                      </div>
                    </div>

                    <div className="max-h-72 overflow-y-auto orca-scroll divide-y divide-border/70 border border-border rounded-[11px]">
                      {filteredSkillRows.length === 0 ? (
                        <EmptyState compact title="No matching skills" />
                      ) : (
                        filteredSkillRows.map((row) => (
                          <div
                            key={row.skill}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs bg-card/50"
                          >
                            <div className="min-w-0">
                              <div className="font-mono font-medium text-foreground truncate">
                                {row.skill}
                              </div>
                              {row.via.length > 0 && (
                                <div className="text-[10px] text-muted-foreground truncate">
                                  via {row.via.join(', ')}
                                </div>
                              )}
                            </div>
                            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-[7px] bg-surface border border-border shrink-0">
                              {OVERRIDE_MODES.map((m) => (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() =>
                                    setSkillsDraft((prev) =>
                                      prev
                                        ? setProjectSkillMode(
                                            prev,
                                            normalizedRepoPath,
                                            row.skill,
                                            m,
                                            row.defaultMode
                                          )
                                        : prev
                                    )
                                  }
                                  className={cn(
                                    'px-1.5 py-0.5 rounded-[5px] text-[10px] font-medium cursor-pointer transition-colors',
                                    row.mode === m
                                      ? 'bg-card text-foreground shadow-xs'
                                      : 'text-muted-foreground hover-text-fg'
                                  )}
                                >
                                  {MODE_LABELS[m]}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </>
              )}
            </SettingCard>
          )}
        </div>
      )}

      {/* Confirm AI Setup Write/Apply Modal */}
      <Modal
        open={Boolean(confirmApply)}
        onClose={() => setConfirmApply(null)}
        title={confirmApply?.action === 'apply' ? 'Apply AI Setup to Project?' : 'Save AI Setup Config?'}
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setConfirmApply(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={aiSetupSaving}
              onClick={() => {
                if (!confirmApply) return;
                if (confirmApply.action === 'apply') void runAiSetupApply(confirmApply.token);
                else void runAiSetupSave(confirmApply.token);
              }}
            >
              Confirm
            </Button>
          </>
        }
      >
        <p className="text-xs text-muted-foreground leading-relaxed">{confirmApply?.message}</p>
      </Modal>

      {/* Confirm Remove Project Modal */}
      <Modal
        open={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title="Remove Project From Nexora?"
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setConfirmRemove(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              loading={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await workspacesApi.removeRepo(repo.id);
                  setConfirmRemove(false);
                  await onUpdated(`Removed ${repo.displayName || repo.name}`);
                  onBack();
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Failed to remove project');
                } finally {
                  setSaving(false);
                }
              }}
            >
              Remove Project
            </Button>
          </>
        }
      >
        <p className="text-xs text-muted-foreground leading-relaxed">
          Unregisters <strong className="text-foreground">{repo.displayName || repo.name}</strong> from
          your remote Nexora host. Files at <code className="font-mono text-foreground">{repo.path}</code> are
          not deleted.
        </p>
      </Modal>
    </div>
  );
}
