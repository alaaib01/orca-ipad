import React, { useEffect, useState } from 'react';
import { Download, FolderGit2, FolderOpen, FolderPlus } from 'lucide-react';
import type { ProjectGroupSummary, RepoSummary, WorktreeSummary } from '@/rpc';
import { Button, ErrorBanner, Modal, SegmentedControl, cn } from '@/components/ui';
import { IconPickerInput } from '@/components/IconPicker';

export const SIDEBAR_GROUP_COLORS = [
  '#3b82f6',
  '#8b5cf6',
  '#10b981',
  '#f59e0b',
  '#f43f5e',
  '#06b6d4',
  '#ec4899',
];

/* ------------------------- Create / Edit Group Modal ------------------------- */

export function SidebarGroupModal({
  open,
  editingGroup,
  initialIcon = '',
  initialRepoId,
  repos,
  onClose,
  onSave,
}: {
  open: boolean;
  editingGroup: ProjectGroupSummary | null;
  initialIcon?: string;
  initialRepoId?: string | null;
  repos: RepoSummary[];
  onClose: () => void;
  onSave: (params: {
    groupId?: string;
    name: string;
    color: string | null;
    icon: string;
    parentPath?: string;
    initialRepoId?: string;
  }) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [color, setColor] = useState<string | null>('#3b82f6');
  const [icon, setIcon] = useState('');
  const [parentPath, setParentPath] = useState('');
  const [pickedRepoId, setPickedRepoId] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(editingGroup?.name ?? '');
    setColor(editingGroup ? (editingGroup.color ?? null) : '#3b82f6');
    setIcon(initialIcon || '');
    setParentPath(editingGroup?.parentPath ?? '');
    setPickedRepoId(initialRepoId ?? '');
    setErr(null);
  }, [open, editingGroup, initialIcon, initialRepoId]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      await onSave({
        groupId: editingGroup?.id,
        name: name.trim(),
        color,
        icon: icon.trim(),
        parentPath: parentPath.trim() || undefined,
        initialRepoId: !editingGroup && pickedRepoId ? pickedRepoId : undefined,
      });
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to save group');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingGroup ? 'Edit Project Group' : 'New Project Group'}
      subtitle={
        editingGroup
          ? 'Rename or recolor this project group on your remote Nexora host.'
          : 'Group related repositories and folder workspaces together in the sidebar.'
      }
      maxWidthClass="max-w-sm"
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            loading={busy}
            disabled={!name.trim()}
            icon={<FolderPlus className="w-3.5 h-3.5" />}
            onClick={(e) => void submit(e)}
          >
            {editingGroup ? 'Save Group' : 'Create Group'}
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => void submit(e)} className="space-y-3.5">
        {err && <ErrorBanner message={err} />}
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-foreground">Group Name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Core Platform, Mobile Apps"
            autoFocus
            className="w-full h-9 px-3 rounded-[9px] bg-surface border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-foreground">Group Icon</label>
          <IconPickerInput
            value={icon}
            onChange={setIcon}
            placeholder="Pick group icon…"
            fallbackIcon={FolderOpen}
            accentColor={color}
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-foreground">Group Color</label>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setColor(null)}
              className={cn(
                'h-6 px-2 rounded-md border text-[10.5px] cursor-pointer',
                color === null
                  ? 'bg-card border-foreground/50 text-foreground'
                  : 'bg-surface border-border text-muted-foreground'
              )}
            >
              None
            </button>
            {SIDEBAR_GROUP_COLORS.map((hex) => (
              <button
                key={hex}
                type="button"
                aria-label={`Select color ${hex}`}
                onClick={() => setColor(hex)}
                className={cn(
                  'w-6 h-6 rounded-full border cursor-pointer transition-transform',
                  color === hex
                    ? 'scale-110 ring-2 ring-foreground/60 ring-offset-2 ring-offset-card border-white/40'
                    : 'border-white/20 hover:scale-105'
                )}
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
        </div>

        {!editingGroup && (
          <>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-foreground">
                Add Initial Project{' '}
                <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <select
                value={pickedRepoId}
                onChange={(e) => setPickedRepoId(e.target.value)}
                className="w-full h-9 px-2.5 rounded-[9px] bg-surface border border-border text-xs text-foreground"
              >
                <option value="">None (create empty group)</option>
                {repos.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.displayName || r.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-foreground">
                Parent Folder Path{' '}
                <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <input
                type="text"
                value={parentPath}
                onChange={(e) => setParentPath(e.target.value)}
                placeholder="/Volumes/dev/my-suite"
                className="w-full h-9 px-3 rounded-[9px] bg-surface border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
              />
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}

/* ------------------------- Add / Clone Project Modal ------------------------- */

export function SidebarAddProjectModal({
  open,
  initialMode = 'existing',
  onClose,
  onAddExisting,
  onClone,
}: {
  open: boolean;
  initialMode?: 'existing' | 'clone';
  onClose: () => void;
  onAddExisting: (path: string, kind: 'git' | 'folder', displayName?: string) => Promise<void>;
  onClone: (url: string, destination: string, folderName?: string) => Promise<void>;
}) {
  const [mode, setMode] = useState<'existing' | 'clone'>(initialMode);
  const [path, setPath] = useState('');
  const [kind, setKind] = useState<'git' | 'folder'>('git');
  const [displayName, setDisplayName] = useState('');
  const [url, setUrl] = useState('');
  const [destination, setDestination] = useState('');
  const [folderName, setFolderName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setErr(null);
  }, [open, initialMode]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      if (mode === 'existing') {
        if (!path.trim()) throw new Error('Enter an absolute path on the remote host.');
        await onAddExisting(path.trim(), kind, displayName.trim() || undefined);
      } else {
        if (!url.trim() || !destination.trim()) {
          throw new Error('Enter both a Git URL and destination directory on the remote host.');
        }
        await onClone(url.trim(), destination.trim(), folderName.trim() || undefined);
      }
      setPath('');
      setDisplayName('');
      setUrl('');
      setDestination('');
      setFolderName('');
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to add project');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'clone' ? 'Clone Git Repository' : 'Add Remote Project'}
      subtitle="Registers or clones a repository on your paired Nexora host."
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            loading={busy}
            icon={mode === 'clone' ? <Download className="w-3.5 h-3.5" /> : <FolderGit2 className="w-3.5 h-3.5" />}
            onClick={(e) => void submit(e)}
          >
            {mode === 'clone' ? 'Clone Repository' : 'Add Project'}
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => void submit(e)} className="space-y-3.5">
        {err && <ErrorBanner message={err} />}
        <SegmentedControl
          value={mode}
          onChange={setMode}
          options={[
            { value: 'existing', label: 'Existing Path' },
            { value: 'clone', label: 'Clone Git URL' },
          ]}
        />
        {mode === 'existing' ? (
          <>
            <div className="space-y-1">
              <label className="text-xs font-medium text-foreground">Remote Host Path</label>
              <input
                type="text"
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder="/Volumes/dev/my-repo"
                autoFocus
                className="w-full h-9 px-3 rounded-[9px] bg-surface border border-border text-xs font-mono text-foreground"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Type</label>
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as 'git' | 'folder')}
                  className="w-full h-9 px-2.5 rounded-[9px] bg-surface border border-border text-xs text-foreground"
                >
                  <option value="git">Git Repository</option>
                  <option value="folder">Plain Folder</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Display Name</label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Optional"
                  className="w-full h-9 px-3 rounded-[9px] bg-surface border border-border text-xs text-foreground"
                />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="space-y-1">
              <label className="text-xs font-medium text-foreground">Git URL</label>
              <input
                type="text"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://github.com/org/repo.git"
                autoFocus
                className="w-full h-9 px-3 rounded-[9px] bg-surface border border-border text-xs font-mono text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-foreground">Destination Parent Dir</label>
              <input
                type="text"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="/Volumes/dev"
                className="w-full h-9 px-3 rounded-[9px] bg-surface border border-border text-xs font-mono text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-foreground">
                Folder Name <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <input
                type="text"
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                placeholder="Derived from URL if empty"
                className="w-full h-9 px-3 rounded-[9px] bg-surface border border-border text-xs font-mono text-foreground"
              />
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}

/* ---------------------- Rename / Edit Worktree Modal ---------------------- */

export function SidebarEditWorktreeModal({
  worktree,
  onClose,
  onSave,
}: {
  worktree: WorktreeSummary | null;
  onClose: () => void;
  onSave: (worktreeId: string, displayName: string, comment: string) => Promise<void>;
}) {
  const [displayName, setDisplayName] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!worktree) return;
    setDisplayName(worktree.displayName || worktree.name || '');
    setComment(typeof (worktree as Record<string, unknown>).comment === 'string'
      ? ((worktree as Record<string, unknown>).comment as string)
      : '');
    setErr(null);
  }, [worktree]);

  if (!worktree) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await onSave(worktree.id, displayName.trim(), comment);
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to update worktree');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={Boolean(worktree)}
      onClose={onClose}
      title="Edit Worktree Details"
      subtitle={worktree.branch || worktree.path}
      maxWidthClass="max-w-sm"
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" loading={busy} onClick={(e) => void submit(e)}>
            Save
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        {err && <ErrorBanner message={err} />}
        <div className="space-y-1">
          <label className="text-xs font-medium text-foreground">
            Display Name <span className="text-muted-foreground font-normal">(blank resets to branch)</span>
          </label>
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            autoFocus
            className="w-full h-9 px-3 rounded-[9px] bg-surface border border-border text-xs text-foreground"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-foreground">Workspace Note</label>
          <textarea
            rows={3}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Quick reminder or context for this branch…"
            className="w-full px-3 py-2 rounded-[9px] bg-surface border border-border text-xs text-foreground resize-none"
          />
        </div>
      </form>
    </Modal>
  );
}
