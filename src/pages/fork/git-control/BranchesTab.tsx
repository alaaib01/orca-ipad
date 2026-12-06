import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Cloud,
  GitBranch,
  GitMerge,
  Plus,
  Search,
  Tag,
  Trash2,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  Modal,
  cn,
} from '@/components/ui';
import { normalizeRefs, type GitRefEntry } from './types';

export interface BranchesTabProps {
  cwd: string;
  refreshTick: number;
  onMutated: () => void;
  onBranchCount?: (count: number) => void;
  onError: (msg: string | null) => void;
}

export function BranchesTab({
  cwd,
  refreshTick,
  onMutated,
  onBranchCount,
  onError,
}: BranchesTabProps) {
  const [refs, setRefs] = useState<GitRefEntry[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // New Branch modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [startPoint, setStartPoint] = useState('');
  const [checkoutNew, setCheckoutNew] = useState(true);

  // Delete Branch modal
  const [deleteTarget, setDeleteTarget] = useState<GitRefEntry | null>(null);
  const [forceDelete, setForceDelete] = useState(false);

  const loadRefs = useCallback(async () => {
    if (!cwd) return;
    setLoading(true);
    try {
      const res = await forkApi.gitControl.refs(cwd);
      const list = normalizeRefs(res);
      setRefs(list);
      onBranchCount?.(list.filter((r) => r.kind === 'local').length);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load branches & refs');
    } finally {
      setLoading(false);
    }
  }, [cwd, onBranchCount, onError]);

  useEffect(() => {
    void loadRefs();
  }, [loadRefs, refreshTick]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const match = (r: GitRefEntry) =>
      !q || r.name.toLowerCase().includes(q) || r.hash.toLowerCase().includes(q);
    return {
      local: refs.filter((r) => r.kind === 'local' && match(r)),
      remote: refs.filter((r) => r.kind === 'remote' && match(r)),
      tags: refs.filter((r) => r.kind === 'tag' && match(r)),
    };
  }, [refs, search]);

  const runBranchOp = async (key: string, fn: () => Promise<unknown>) => {
    setBusyKey(key);
    onError(null);
    try {
      await fn();
      await loadRefs();
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Branch operation failed');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreate = async () => {
    if (!newName.trim()) return;
    await runBranchOp('create', () =>
      forkApi.gitControl.branchCreate(cwd, newName.trim(), {
        startPoint: startPoint.trim() || undefined,
        checkout: checkoutNew,
      }),
    );
    setCreateOpen(false);
    setNewName('');
    setStartPoint('');
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    await runBranchOp(`delete:${deleteTarget.name}`, () =>
      forkApi.gitControl.branchDelete(cwd, deleteTarget.name, { force: forceDelete }),
    );
    setDeleteTarget(null);
    setForceDelete(false);
  };

  const renderGroup = (
    title: string,
    icon: React.ReactNode,
    items: GitRefEntry[],
    kind: GitRefEntry['kind'],
  ) => (
    <section className="space-y-2.5">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {icon}
        <span>
          {title} ({items.length})
        </span>
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground/80 px-1">No matching {title.toLowerCase()}.</p>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
          {items.map((ref) => (
            <div
              key={ref.fullName}
              className={cn(
                'orca-card rounded-xl px-3.5 py-3 flex flex-wrap items-center justify-between gap-3',
                ref.current && 'border-success/40 bg-success/[0.04]',
              )}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono text-xs font-semibold text-foreground truncate">
                    {ref.name}
                  </span>
                  {ref.current && <Badge variant="success">Current</Badge>}
                  {(ref.ahead ?? 0) > 0 && (
                    <Badge variant="unread" className="font-mono orca-tabular">
                      ↑{ref.ahead}
                    </Badge>
                  )}
                  {(ref.behind ?? 0) > 0 && (
                    <Badge variant="warning" className="font-mono orca-tabular">
                      ↓{ref.behind}
                    </Badge>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground font-mono">
                  <span>{ref.hash}</span>
                  {ref.upstream && <span className="truncate">→ {ref.upstream}</span>}
                  {ref.worktreePath && (
                    <span className="text-ai-action truncate" title={ref.worktreePath}>
                      wt: {ref.worktreePath.split('/').pop()}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {!ref.current && (
                  <Button
                    size="xs"
                    variant="secondary"
                    loading={busyKey === `co:${ref.fullName}`}
                    disabled={busyKey !== null}
                    onClick={() =>
                      void runBranchOp(`co:${ref.fullName}`, () =>
                        forkApi.gitControl.checkout(cwd, ref.name),
                      )
                    }
                  >
                    Checkout
                  </Button>
                )}
                {!ref.current && kind !== 'tag' && (
                  <>
                    <Button
                      size="xs"
                      variant="outline"
                      loading={busyKey === `merge:${ref.fullName}`}
                      disabled={busyKey !== null}
                      icon={<GitMerge className="w-3 h-3" />}
                      onClick={() =>
                        void runBranchOp(`merge:${ref.fullName}`, () =>
                          forkApi.gitControl.merge(cwd, ref.name),
                        )
                      }
                    >
                      Merge
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      loading={busyKey === `rebase:${ref.fullName}`}
                      disabled={busyKey !== null}
                      onClick={() =>
                        void runBranchOp(`rebase:${ref.fullName}`, () =>
                          forkApi.gitControl.rebase(cwd, ref.name),
                        )
                      }
                    >
                      Rebase onto
                    </Button>
                  </>
                )}
                {kind === 'local' && !ref.current && (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busyKey !== null}
                    title="Delete local branch"
                    onClick={() => {
                      setDeleteTarget(ref);
                      setForceDelete(false);
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5 text-destructive/80" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-border bg-card/55 shrink-0">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter branches & tags…"
            className="w-full h-8 pl-8 pr-3 rounded-lg bg-surface border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
          />
        </div>
        <Button
          size="sm"
          variant="primary"
          icon={<Plus className="w-3.5 h-3.5" />}
          onClick={() => setCreateOpen(true)}
        >
          New Branch
        </Button>
      </div>

      {/* Scrollable Sections */}
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 md:p-5 space-y-6">
        {loading && refs.length === 0 ? (
          <LoadingState label="Loading branches & refs…" />
        ) : refs.length === 0 ? (
          <EmptyState
            icon={<GitBranch className="w-6 h-6" />}
            title="No branches found"
            description="Create a branch or make an initial commit to inspect local and remote refs."
          />
        ) : (
          <>
            {renderGroup('Local Branches', <GitBranch className="w-3.5 h-3.5" />, filtered.local, 'local')}
            {renderGroup('Remote Branches', <Cloud className="w-3.5 h-3.5" />, filtered.remote, 'remote')}
            {renderGroup('Tags', <Tag className="w-3.5 h-3.5" />, filtered.tags, 'tag')}
          </>
        )}
      </div>

      {/* Create Branch Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Branch"
        subtitle="Create a new local Git branch"
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={busyKey === 'create'}
              disabled={!newName.trim()}
              onClick={() => void handleCreate()}
            >
              Create Branch
            </Button>
          </>
        }
      >
        <div className="space-y-3.5">
          <div className="space-y-1">
            <label className="text-xs font-medium text-foreground">Branch Name</label>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="feat/my-change"
              className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-foreground">Start Point (optional)</label>
            <input
              value={startPoint}
              onChange={(e) => setStartPoint(e.target.value)}
              placeholder="HEAD (or branch / tag / commit hash)"
              className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={checkoutNew}
              onChange={(e) => setCheckoutNew(e.target.checked)}
              className="rounded accent-primary"
            />
            <span>Checkout new branch immediately</span>
          </label>
        </div>
      </Modal>

      {/* Delete Branch Modal */}
      <Modal
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Delete local branch?"
        subtitle={deleteTarget?.name}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              loading={busyKey === `delete:${deleteTarget?.name}`}
              onClick={() => void handleDeleteConfirm()}
            >
              Delete Branch
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground leading-relaxed">
            Delete local branch <span className="font-mono text-foreground">{deleteTarget?.name}</span>?
          </p>
          <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={forceDelete}
              onChange={(e) => setForceDelete(e.target.checked)}
              className="rounded accent-primary"
            />
            <span>Force delete (-D) even if unmerged</span>
          </label>
        </div>
      </Modal>
    </div>
  );
}
