import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  Folder,
  FolderGit2,
  FolderPlus,
  GitBranch,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { useWorkspaceStore } from '@/state';
import { workspacesApi, type RepoSummary } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  IconButton,
  Modal,
  SegmentedControl,
  cn,
} from '@/components/ui';
import { SectionHeader, SettingCard, type HostSettingsController } from './types';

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

function ProjectEditorCard({
  repo,
  groups,
  worktreeCount,
  onUpdated,
  onError,
}: {
  repo: RepoSummary;
  groups: Array<{ id: string; name: string }>;
  worktreeCount: number;
  onUpdated: (msg: string) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const raw = repo as unknown as Record<string, unknown>;
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const [displayName, setDisplayName] = useState(repo.displayName || repo.name || '');
  const [badgeColor, setBadgeColor] = useState(repo.badgeColor || '');
  const [baseRef, setBaseRef] = useState(
    String(raw.worktreeBaseRef ?? repo.defaultBranch ?? '')
  );
  const [worktreeBasePath, setWorktreeBasePath] = useState(
    String(raw.worktreeBasePath ?? '')
  );
  const [forkSyncMode, setForkSyncMode] = useState<string>(
    String(raw.forkSyncMode ?? 'ask')
  );
  const [agentTrust, setAgentTrust] = useState<string>(
    String(raw.agentWorkspaceTrust ?? 'agent-asks')
  );
  const [setupPolicy, setSetupPolicy] = useState<string>(
    String(raw.setupAgentStartupPolicy ?? 'wait-for-setup')
  );
  const [groupId, setGroupId] = useState<string>(repo.projectGroupId ?? '');
  const isHidden = Boolean(raw.hiddenAt);

  const handleSave = async () => {
    setBusy(true);
    try {
      const updates: Record<string, unknown> = {
        displayName: displayName.trim() || undefined,
        ...(badgeColor ? { badgeColor } : {}),
        ...(worktreeBasePath.trim() ? { worktreeBasePath: worktreeBasePath.trim() } : {}),
        forkSyncMode,
        agentWorkspaceTrust: agentTrust,
        setupAgentStartupPolicy: setupPolicy,
      };
      await workspacesApi.updateRepo(repo.id, updates);

      const currentBase = String(raw.worktreeBaseRef ?? repo.defaultBranch ?? '');
      if (baseRef.trim() && baseRef.trim() !== currentBase && repo.kind !== 'folder') {
        await workspacesApi.setRepoBaseRef(repo.id, baseRef.trim());
      }

      const prevGroup = repo.projectGroupId ?? '';
      if (groupId !== prevGroup) {
        await workspacesApi.moveProjectToGroup(repo.id, groupId || null);
      }

      nativeBridge.haptic('success');
      await onUpdated(`Updated ${displayName.trim() || repo.name}`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update project');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleHidden = async () => {
    setBusy(true);
    try {
      await workspacesApi.setRepoHidden(repo.id, !isHidden);
      nativeBridge.haptic('light');
      await onUpdated(isHidden ? `Shown ${repo.displayName || repo.name}` : `Hidden ${repo.displayName || repo.name}`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update project visibility');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    setBusy(true);
    try {
      await workspacesApi.removeRepo(repo.id);
      setConfirmRemove(false);
      nativeBridge.haptic('warning');
      await onUpdated(`Removed ${repo.displayName || repo.name} from host`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to remove project');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cn('transition-colors', isHidden && 'opacity-65')}>
      <div className="flex items-center gap-2 px-4 py-3">
        <button
          type="button"
          onClick={() => {
            nativeBridge.haptic('light');
            setExpanded((v) => !v);
          }}
          aria-expanded={expanded}
          className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          )}
          <span
            className="w-7 h-7 rounded-[8px] border border-border bg-surface flex items-center justify-center shrink-0"
            style={
              badgeColor
                ? { borderColor: `${badgeColor}55`, backgroundColor: `${badgeColor}18`, color: badgeColor }
                : undefined
            }
          >
            {repo.kind === 'folder' ? (
              <Folder className="w-3.5 h-3.5" />
            ) : (
              <FolderGit2 className="w-3.5 h-3.5" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-foreground truncate">
                {repo.displayName || repo.name}
              </span>
              {isHidden && <Badge variant="neutral">Hidden</Badge>}
              {repo.kind === 'folder' && <Badge variant="outline">Folder</Badge>}
            </div>
            <div className="text-[11px] font-mono text-muted-foreground truncate">{repo.path}</div>
          </div>
          <div className="hidden sm:flex items-center gap-1.5 shrink-0">
            {baseRef && (
              <Badge variant="outline" className="font-mono text-[10px]">
                <GitBranch className="w-2.5 h-2.5" />
                {baseRef}
              </Badge>
            )}
            <Badge variant="neutral" className="orca-tabular text-[10px]">
              {worktreeCount} wt
            </Badge>
          </div>
        </button>

        <IconButton
          label={isHidden ? 'Show project in sidebar' : 'Hide project from sidebar'}
          size="xs"
          disabled={busy}
          onClick={() => void handleToggleHidden()}
        >
          {isHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
        </IconButton>
      </div>

      {expanded && (
        <div className="px-4 pb-4 pt-2 bg-sidebar/30 border-t border-border/60 space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">Display Name</label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full h-8 px-2.5 rounded-[8px] bg-card border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">Project Group</label>
              <select
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
                className="w-full h-8 px-2.5 rounded-[8px] bg-card border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
              >
                <option value="">Ungrouped</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>

            {repo.kind !== 'folder' && (
              <>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    Default Base Branch
                  </label>
                  <input
                    type="text"
                    value={baseRef}
                    onChange={(e) => setBaseRef(e.target.value)}
                    placeholder="main"
                    className="w-full h-8 px-2.5 rounded-[8px] bg-card border border-border text-xs font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    Worktree Base Path (optional)
                  </label>
                  <input
                    type="text"
                    value={worktreeBasePath}
                    onChange={(e) => setWorktreeBasePath(e.target.value)}
                    placeholder="Host default worktree directory"
                    className="w-full h-8 px-2.5 rounded-[8px] bg-card border border-border text-xs font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                  />
                </div>
              </>
            )}
          </div>

          {/* Color Swatches */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-muted-foreground">Badge Color</div>
            <div className="flex flex-wrap items-center gap-1.5">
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
          </div>

          {/* Per-Project Agent & Sync Policies */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Agent Workspace Trust
              </label>
              <select
                value={agentTrust}
                onChange={(e) => setAgentTrust(e.target.value)}
                className="w-full h-8 px-2.5 rounded-[8px] bg-card border border-border text-xs text-foreground"
              >
                <option value="pre-trust">Pre-trust worktrees</option>
                <option value="agent-asks">Agent asks on first run</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Setup Hook Startup
              </label>
              <select
                value={setupPolicy}
                onChange={(e) => setSetupPolicy(e.target.value)}
                className="w-full h-8 px-2.5 rounded-[8px] bg-card border border-border text-xs text-foreground"
              >
                <option value="wait-for-setup">Wait for setup</option>
                <option value="start-immediately">Start agent immediately</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">Fork Sync</label>
              <select
                value={forkSyncMode}
                onChange={(e) => setForkSyncMode(e.target.value)}
                className="w-full h-8 px-2.5 rounded-[8px] bg-card border border-border text-xs text-foreground"
              >
                <option value="ask">Ask before syncing</option>
                <option value="safe-auto">Safe auto-sync</option>
                <option value="off">Off</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/70">
            <Button
              size="xs"
              variant="danger"
              icon={<Trash2 className="w-3 h-3" />}
              disabled={busy}
              onClick={() => setConfirmRemove(true)}
            >
              Remove From Orca
            </Button>
            <Button
              size="xs"
              variant="primary"
              loading={busy}
              icon={<Check className="w-3 h-3" />}
              onClick={() => void handleSave()}
            >
              Save Project Changes
            </Button>
          </div>
        </div>
      )}

      <Modal
        open={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title="Remove Project From Orca?"
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setConfirmRemove(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="danger" loading={busy} onClick={() => void handleRemove()}>
              Remove Project
            </Button>
          </>
        }
      >
        <p className="text-xs text-muted-foreground leading-relaxed">
          Removes <strong className="text-foreground">{repo.displayName || repo.name}</strong> from
          your remote Orca host workspace list. Files on disk at{' '}
          <code className="font-mono text-foreground">{repo.path}</code> are not deleted.
        </p>
      </Modal>
    </div>
  );
}

export function ProjectsSection({ ctrl }: { ctrl: HostSettingsController }) {
  const repos = useWorkspaceStore((s) => s.repos);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const projectGroups = useWorkspaceStore((s) => s.projectGroups);
  const refreshWorkspaces = useWorkspaceStore((s) => s.refresh);
  const loadingWorkspaces = useWorkspaceStore((s) => s.loading);

  const [query, setQuery] = useState('');
  const [showHidden, setShowHidden] = useState(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Add / Clone project modal
  const [addOpen, setAddOpen] = useState(false);
  const [addMode, setAddMode] = useState<'existing' | 'clone'>('existing');
  const [addPath, setAddPath] = useState('');
  const [addKind, setAddKind] = useState<'git' | 'folder'>('git');
  const [addDisplayName, setAddDisplayName] = useState('');
  const [cloneUrl, setCloneUrl] = useState('');
  const [cloneDest, setCloneDest] = useState('');
  const [cloneFolder, setCloneFolder] = useState('');
  const [addBusy, setAddBusy] = useState(false);

  // Create group modal
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupBusy, setGroupBusy] = useState(false);

  const worktreeCountByRepo = useMemo(() => {
    const counts = new Map<string, number>();
    for (const wt of worktrees) {
      if (wt.repoId) counts.set(wt.repoId, (counts.get(wt.repoId) ?? 0) + 1);
    }
    return counts;
  }, [worktrees]);

  const filteredRepos = useMemo(() => {
    const q = query.trim().toLowerCase();
    return repos.filter((r) => {
      const hidden = Boolean((r as unknown as Record<string, unknown>).hiddenAt);
      if (!showHidden && hidden) return false;
      if (!q) return true;
      return `${r.displayName ?? ''} ${r.name} ${r.path}`.toLowerCase().includes(q);
    });
  }, [repos, query, showHidden]);

  const notifyUpdated = async (msg: string) => {
    setActionError(null);
    setActionNotice(msg);
    await refreshWorkspaces();
  };

  const handleAddOrClone = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddBusy(true);
    setActionError(null);
    try {
      if (addMode === 'existing') {
        if (!addPath.trim()) throw new Error('Enter an absolute path on the remote host.');
        await workspacesApi.addRepo(addPath.trim(), addKind, addDisplayName.trim() || undefined);
        await notifyUpdated(`Added project ${addDisplayName.trim() || addPath.trim()}`);
      } else {
        if (!cloneUrl.trim() || !cloneDest.trim()) {
          throw new Error('Enter both a Git URL and destination directory on the remote host.');
        }
        await workspacesApi.cloneRepo({
          url: cloneUrl.trim(),
          destination: cloneDest.trim(),
          folderName: cloneFolder.trim() || undefined,
        });
        await notifyUpdated(`Cloned ${cloneUrl.trim()}`);
      }
      setAddOpen(false);
      setAddPath('');
      setAddDisplayName('');
      setCloneUrl('');
      setCloneDest('');
      setCloneFolder('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to add project');
    } finally {
      setAddBusy(false);
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim()) return;
    setGroupBusy(true);
    setActionError(null);
    try {
      await workspacesApi.createProjectGroup({ name: groupName.trim() });
      setGroupName('');
      setGroupOpen(false);
      await notifyUpdated(`Created group "${groupName.trim()}"`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create group');
    } finally {
      setGroupBusy(false);
    }
  };

  const handleDeleteGroup = async (id: string, name: string) => {
    setActionError(null);
    try {
      await workspacesApi.deleteProjectGroup(id);
      await notifyUpdated(`Deleted group "${name}"`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete group');
    }
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Projects & Groups"
        description="Add or clone repositories on your remote host, organize project groups, and configure per-project colors, branches, and trust policies."
        scope="host"
        hostLabel={ctrl.hostLabel}
        actions={
          <>
            <Button
              size="xs"
              variant="secondary"
              icon={<FolderPlus className="w-3.5 h-3.5" />}
              onClick={() => setGroupOpen(true)}
            >
              New Group
            </Button>
            <Button
              size="xs"
              variant="primary"
              icon={<Plus className="w-3.5 h-3.5" />}
              onClick={() => setAddOpen(true)}
            >
              Add Project
            </Button>
          </>
        }
      />

      {actionError && (
        <ErrorBanner message={actionError} onDismiss={() => setActionError(null)} />
      )}
      {actionNotice && (
        <div className="rounded-xl border border-success/30 bg-success/10 px-3.5 py-2 text-xs text-success flex items-center justify-between gap-2">
          <span>{actionNotice}</span>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            className="text-[11px] opacity-80 hover:opacity-100 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Project Groups */}
      {projectGroups.length > 0 && (
        <SettingCard
          title={`Project Groups (${projectGroups.length})`}
          description="Assign projects to groups inside any project row below."
        >
          <div className="flex flex-wrap items-center gap-2 p-3.5">
            {projectGroups.map((g) => (
              <div
                key={g.id}
                className="inline-flex items-center gap-2 px-2.5 py-1 rounded-[9px] bg-surface border border-border text-xs"
              >
                <span className="font-medium text-foreground">{g.name}</span>
                <button
                  type="button"
                  aria-label={`Delete group ${g.name}`}
                  onClick={() => void handleDeleteGroup(g.id, g.name)}
                  className="text-muted-foreground hover:text-destructive cursor-pointer transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </SettingCard>
      )}

      {/* Projects List */}
      <SettingCard
        title={`Remote Projects (${filteredRepos.length}/${repos.length})`}
        description="Click any project to edit its display name, badge color, group, base branch, or policies."
        actions={
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowHidden((v) => !v)}
              className={cn(
                'h-7 px-2 rounded-[7px] text-[11px] font-medium border cursor-pointer transition-colors',
                showHidden
                  ? 'bg-surface border-border text-foreground'
                  : 'bg-transparent border-transparent text-muted-foreground hover-surface'
              )}
            >
              {showHidden ? 'Showing Hidden' : 'Hidden Filtered'}
            </button>
            <IconButton
              label="Refresh projects"
              size="xs"
              onClick={() => void refreshWorkspaces()}
            >
              <RefreshCw className={cn('w-3.5 h-3.5', loadingWorkspaces && 'animate-spin')} />
            </IconButton>
          </div>
        }
      >
        <div className="p-3 bg-sidebar/25">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter projects by name or path…"
              className="w-full h-8 pl-8 pr-3 rounded-[8px] bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            />
          </div>
        </div>

        {filteredRepos.length === 0 ? (
          <EmptyState
            compact
            icon={<FolderGit2 className="w-4 h-4" />}
            title={query ? 'No matching projects' : 'No projects configured on host'}
            description={
              query
                ? 'Try a different filter term.'
                : 'Add an existing folder/repository on your remote host or clone a Git URL.'
            }
            action={
              !query ? (
                <Button size="xs" variant="primary" onClick={() => setAddOpen(true)}>
                  Add Project
                </Button>
              ) : undefined
            }
          />
        ) : (
          filteredRepos.map((repo) => (
            <ProjectEditorCard
              key={repo.id}
              repo={repo}
              groups={projectGroups}
              worktreeCount={worktreeCountByRepo.get(repo.id) ?? 0}
              onUpdated={notifyUpdated}
              onError={setActionError}
            />
          ))
        )}
      </SettingCard>

      {/* Add / Clone Project Modal */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Project on Remote Host"
        subtitle="Registers a local path or clones a repository directly onto your remote Orca host."
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={addBusy}
              onClick={(e) => void handleAddOrClone(e)}
            >
              {addMode === 'existing' ? 'Add Project' : 'Clone Repository'}
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleAddOrClone(e)} className="space-y-4">
          <SegmentedControl
            fullWidth
            value={addMode}
            onChange={(v) => setAddMode(v)}
            options={[
              { value: 'existing', label: 'Existing Path', icon: <FolderGit2 className="w-3.5 h-3.5" /> },
              { value: 'clone', label: 'Clone Git URL', icon: <Download className="w-3.5 h-3.5" /> },
            ]}
          />

          {addMode === 'existing' ? (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Remote Host Path</label>
                <input
                  type="text"
                  value={addPath}
                  onChange={(e) => setAddPath(e.target.value)}
                  placeholder="/Volumes/dev/my-project"
                  className="w-full h-9 px-3 rounded-[9px] bg-surface border border-border text-xs font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                  autoFocus
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground">Type</label>
                  <select
                    value={addKind}
                    onChange={(e) => setAddKind(e.target.value as 'git' | 'folder')}
                    className="w-full h-9 px-2.5 rounded-[9px] bg-surface border border-border text-xs text-foreground"
                  >
                    <option value="git">Git Repository</option>
                    <option value="folder">Plain Folder</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground">
                    Display Name <span className="text-muted-foreground font-normal">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={addDisplayName}
                    onChange={(e) => setAddDisplayName(e.target.value)}
                    placeholder="My Project"
                    className="w-full h-9 px-3 rounded-[9px] bg-surface border border-border text-xs text-foreground"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Repository URL</label>
                <input
                  type="text"
                  value={cloneUrl}
                  onChange={(e) => setCloneUrl(e.target.value)}
                  placeholder="https://github.com/org/repo.git"
                  className="w-full h-9 px-3 rounded-[9px] bg-surface border border-border text-xs font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                  autoFocus
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Destination Parent Directory</label>
                <input
                  type="text"
                  value={cloneDest}
                  onChange={(e) => setCloneDest(e.target.value)}
                  placeholder="/Volumes/dev"
                  className="w-full h-9 px-3 rounded-[9px] bg-surface border border-border text-xs font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">
                  Folder Name <span className="text-muted-foreground font-normal">(optional)</span>
                </label>
                <input
                  type="text"
                  value={cloneFolder}
                  onChange={(e) => setCloneFolder(e.target.value)}
                  placeholder="Derived from URL if empty"
                  className="w-full h-9 px-3 rounded-[9px] bg-surface border border-border text-xs font-mono text-foreground"
                />
              </div>
            </div>
          )}
        </form>
      </Modal>

      {/* Create Group Modal */}
      <Modal
        open={groupOpen}
        onClose={() => setGroupOpen(false)}
        title="New Project Group"
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setGroupOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={groupBusy}
              onClick={(e) => void handleCreateGroup(e)}
            >
              Create Group
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleCreateGroup(e)} className="space-y-2">
          <label className="text-xs font-medium text-foreground">Group Name</label>
          <input
            type="text"
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            placeholder="Core Platform"
            className="w-full h-9 px-3 rounded-[9px] bg-surface border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            autoFocus
          />
        </form>
      </Modal>
    </div>
  );
}
