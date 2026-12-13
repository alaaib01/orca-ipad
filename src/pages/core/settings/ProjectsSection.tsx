import React, { useMemo, useState } from 'react';
import {
  ChevronRight,
  Download,
  Folder,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { useUiStore, useWorkspaceStore } from '@/state';
import { workspacesApi } from '@/rpc';
import { syncProjectScopes } from '@/pages/core/agent-setup/syncScopes';
import { nativeBridge } from '@/native/bridge';
import { DynamicIcon, IconPickerInput } from '@/components/IconPicker';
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
import { ProjectDetailEditor } from './ProjectDetailEditor';

const GROUP_COLOR_SWATCHES = [
  '#3b82f6',
  '#8b5cf6',
  '#10b981',
  '#f59e0b',
  '#f43f5e',
  '#06b6d4',
  '#ec4899',
];

export function ProjectsSection({ ctrl }: { ctrl: HostSettingsController }) {
  const visibleRepos = useWorkspaceStore((s) => s.repos);
  const hiddenRepos = useWorkspaceStore((s) => s.hiddenRepos);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const projectGroups = useWorkspaceStore((s) => s.projectGroups);
  const projectGroupsError = useWorkspaceStore((s) => s.projectGroupsError);
  const activeRepoId = useWorkspaceStore((s) => s.activeRepoId);
  const refreshWorkspaces = useWorkspaceStore((s) => s.refresh);
  const loadingWorkspaces = useWorkspaceStore((s) => s.loading);
  const createProjectGroupStore = useWorkspaceStore((s) => s.createProjectGroup);
  const updateProjectGroupStore = useWorkspaceStore((s) => s.updateProjectGroup);
  const deleteProjectGroupStore = useWorkspaceStore((s) => s.deleteProjectGroup);
  const groupIcons = useUiStore((s) => s.groupIcons);
  const setGroupIcon = useUiStore((s) => s.setGroupIcon);

  const repos = useMemo(() => [...visibleRepos, ...hiddenRepos], [visibleRepos, hiddenRepos]);

  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(null);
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

  // Create / Rename group modal
  const [groupOpen, setGroupOpen] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupColor, setGroupColor] = useState<string | null>('#3b82f6');
  const [groupIcon, setGroupIconDraft] = useState('');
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

  const selectedRepo = useMemo(
    () => (selectedRepoId ? repos.find((r) => r.id === selectedRepoId) ?? null : null),
    [repos, selectedRepoId]
  );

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
        void syncProjectScopes();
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
        void syncProjectScopes();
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
      if (editingGroupId) {
        await updateProjectGroupStore(editingGroupId, {
          name: groupName.trim(),
          color: groupColor,
        });
        setGroupIcon(editingGroupId, groupIcon);
        await notifyUpdated(`Updated group "${groupName.trim()}"`);
      } else {
        const created = await createProjectGroupStore({
          name: groupName.trim(),
          color: groupColor,
        });
        if (created?.id && groupIcon.trim()) {
          setGroupIcon(created.id, groupIcon);
        }
        await notifyUpdated(`Created group "${groupName.trim()}"`);
      }
      setGroupName('');
      setGroupIconDraft('');
      setEditingGroupId(null);
      setGroupOpen(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to save group');
    } finally {
      setGroupBusy(false);
    }
  };

  const handleDeleteGroup = async (id: string, name: string) => {
    setActionError(null);
    try {
      await deleteProjectGroupStore(id);
      await notifyUpdated(`Deleted group "${name}"`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete group');
    }
  };

  // Dedicated Single-Project Settings Studio view
  if (selectedRepo) {
    return (
      <div className="space-y-4">
        <SectionHeader
          title={`Project · ${selectedRepo.displayName || selectedRepo.name}`}
          description="Configure every Nexora & ai-setup setting for this project — identity, git, worktrees, hooks, trust, cleanup, and skills."
          scope="host"
          hostLabel={ctrl.hostLabel}
        />
        <ProjectDetailEditor
          repo={selectedRepo}
          allRepos={repos}
          groups={projectGroups}
          onSelectRepo={setSelectedRepoId}
          onBack={() => setSelectedRepoId(null)}
          onUpdated={notifyUpdated}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Projects & Groups"
        description="Select any project to configure all its Nexora & ai-setup settings (branches, symlinks, sparse presets, hooks, trust, cleanup & skills)."
        scope="host"
        hostLabel={ctrl.hostLabel}
        actions={
          <>
            {activeRepoId && repos.some((r) => r.id === activeRepoId) && (
              <Button
                size="xs"
                variant="secondary"
                onClick={() => setSelectedRepoId(activeRepoId)}
              >
                Edit Active Project
              </Button>
            )}
            <Button
              size="xs"
              variant="secondary"
              icon={<FolderPlus className="w-3.5 h-3.5" />}
              onClick={() => {
                setEditingGroupId(null);
                setGroupName('');
                setGroupColor('#3b82f6');
                setGroupOpen(true);
              }}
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

      {/* Project Groups (always visible so users can list, create, rename, recolor & delete groups) */}
      <SettingCard
        title={`Project Groups (${projectGroups.length})`}
        description="Organize projects into collapsible groups in the left sidebar. Assign projects from the sidebar ⋯ menu or inside Project Settings."
        actions={
          <Button
            size="xs"
            variant="secondary"
            icon={<FolderPlus className="w-3.5 h-3.5" />}
            onClick={() => {
              setEditingGroupId(null);
              setGroupName('');
              setGroupColor('#3b82f6');
              setGroupOpen(true);
            }}
          >
            New Group
          </Button>
        }
      >
        {projectGroupsError && (
          <div className="p-3">
            <ErrorBanner message={`Failed to load groups: ${projectGroupsError}`} onRetry={() => void refreshWorkspaces()} />
          </div>
        )}
        {projectGroups.length === 0 ? (
          <div className="px-4 py-4 flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <span>No project groups yet. Create a group to organize related repositories together.</span>
            <Button
              size="xs"
              variant="primary"
              onClick={() => {
                setEditingGroupId(null);
                setGroupName('');
                setGroupColor('#3b82f6');
                setGroupOpen(true);
              }}
            >
              Create First Group
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 p-3.5">
            {projectGroups.map((g) => {
              const memberCount = repos.filter((r) => r.projectGroupId === g.id).length;
              const chosenIcon = groupIcons[g.id];
              return (
                <div
                  key={g.id}
                  className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-[10px] bg-surface border border-border text-xs"
                >
                  {chosenIcon ? (
                    <DynamicIcon
                      name={chosenIcon}
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: g.color || undefined }}
                      fallback={FolderOpen}
                    />
                  ) : (
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: g.color || '#71717a' }}
                    />
                  )}
                  <span className="font-medium text-foreground">{g.name}</span>
                  <span className="text-[10px] font-mono text-muted-foreground orca-tabular">
                    {memberCount}
                  </span>
                  <button
                    type="button"
                    aria-label={`Edit group ${g.name}`}
                    onClick={() => {
                      setEditingGroupId(g.id);
                      setGroupName(g.name);
                      setGroupColor(g.color ?? null);
                      setGroupIconDraft(groupIcons[g.id] ?? '');
                      setGroupOpen(true);
                    }}
                    className="text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete group ${g.name}`}
                    onClick={() => void handleDeleteGroup(g.id, g.name)}
                    className="text-muted-foreground hover:text-destructive cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </SettingCard>

      {/* Projects List */}
      <SettingCard
        title={`Remote Projects (${filteredRepos.length}/${repos.length})`}
        description="Tap any project to open its full 5-tab Project Settings Studio."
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
          filteredRepos.map((repo) => {
            const raw = repo as unknown as Record<string, unknown>;
            const isHidden = Boolean(raw.hiddenAt);
            const baseRef = String(raw.worktreeBaseRef ?? repo.defaultBranch ?? '');
            const wtCount = worktreeCountByRepo.get(repo.id) ?? 0;
            return (
              <button
                key={repo.id}
                type="button"
                onClick={() => {
                  nativeBridge.haptic('light');
                  setSelectedRepoId(repo.id);
                }}
                className={cn(
                  'w-full flex items-center gap-3 px-4 py-3 text-left hover-surface cursor-pointer transition-colors',
                  isHidden && 'opacity-65'
                )}
              >
                <span
                  className="w-8 h-8 rounded-[9px] border border-border bg-surface flex items-center justify-center shrink-0"
                  style={
                    repo.badgeColor
                      ? {
                          borderColor: `${repo.badgeColor}55`,
                          backgroundColor: `${repo.badgeColor}18`,
                          color: repo.badgeColor,
                        }
                      : undefined
                  }
                >
                  <DynamicIcon
                    name={raw.repoIcon}
                    className="w-4 h-4"
                    fallback={repo.kind === 'folder' ? Folder : FolderGit2}
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold text-foreground truncate">
                      {repo.displayName || repo.name}
                    </span>
                    {repo.id === activeRepoId && <Badge variant="ai">Active</Badge>}
                    {isHidden && <Badge variant="neutral">Hidden</Badge>}
                    {repo.kind === 'folder' && <Badge variant="outline">Folder</Badge>}
                  </div>
                  <div className="text-[11px] font-mono text-muted-foreground truncate">
                    {repo.path}
                  </div>
                </div>
                <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                  {baseRef && (
                    <Badge variant="outline" className="font-mono text-[10px]">
                      <GitBranch className="w-2.5 h-2.5" />
                      {baseRef}
                    </Badge>
                  )}
                  <Badge variant="neutral" className="orca-tabular text-[10px]">
                    {wtCount} wt
                  </Badge>
                </div>
                <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
              </button>
            );
          })
        )}
      </SettingCard>

      {/* Add / Clone Project Modal */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Project on Remote Host"
        subtitle="Registers a local path or clones a repository directly onto your remote Nexora host."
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

      {/* Create / Edit Group Modal */}
      <Modal
        open={groupOpen}
        onClose={() => {
          setGroupOpen(false);
          setEditingGroupId(null);
        }}
        title={editingGroupId ? 'Edit Project Group' : 'New Project Group'}
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setGroupOpen(false);
                setEditingGroupId(null);
              }}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={groupBusy}
              disabled={!groupName.trim()}
              onClick={(e) => void handleCreateGroup(e)}
            >
              {editingGroupId ? 'Save Changes' : 'Create Group'}
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleCreateGroup(e)} className="space-y-3.5">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground">Group Name</label>
            <input
              type="text"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="Core Platform"
              className="w-full h-9 px-3 rounded-[9px] bg-surface border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground">Group Icon</label>
            <IconPickerInput
              value={groupIcon}
              onChange={setGroupIconDraft}
              placeholder="Pick group icon…"
              fallbackIcon={FolderOpen}
              accentColor={groupColor}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground">Group Color</label>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setGroupColor(null)}
                className={cn(
                  'h-6 px-2 rounded-md border text-[10.5px] cursor-pointer',
                  groupColor === null
                    ? 'bg-card border-foreground/50 text-foreground'
                    : 'bg-surface border-border text-muted-foreground'
                )}
              >
                None
              </button>
              {GROUP_COLOR_SWATCHES.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Color ${hex}`}
                  onClick={() => setGroupColor(hex)}
                  className={cn(
                    'w-6 h-6 rounded-full border cursor-pointer transition-transform',
                    groupColor === hex
                      ? 'scale-110 ring-2 ring-foreground/60 ring-offset-2 ring-offset-card border-white/40'
                      : 'border-white/20 hover:scale-105'
                  )}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
