import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  Check,
  PackageOpen,
  Plus,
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
import { DiffViewer } from '@/components/DiffViewer';
import { normalizeStashes, type GitStashEntry } from './types';

export interface StashesTabProps {
  cwd: string;
  refreshTick: number;
  onMutated: () => void;
  onError: (msg: string | null) => void;
}

export function StashesTab({ cwd, refreshTick, onMutated, onError }: StashesTabProps) {
  const [stashes, setStashes] = useState<GitStashEntry[]>([]);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [stashDiff, setStashDiff] = useState('');
  const [message, setMessage] = useState('');
  const [includeUntracked, setIncludeUntracked] = useState(true);

  const [loading, setLoading] = useState(false);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<GitStashEntry | null>(null);

  const selectedIdxRef = useRef(selectedIndex);
  selectedIdxRef.current = selectedIndex;

  const loadDiff = useCallback(
    async (index: number) => {
      if (!cwd) return;
      setLoadingDiff(true);
      try {
        const res = await forkApi.gitControl.stashShow(cwd, index);
        setStashDiff(res && typeof res.diff === 'string' ? res.diff : '');
      } catch (err) {
        setStashDiff('');
        onError(err instanceof Error ? err.message : 'Failed to preview stash diff');
      } finally {
        setLoadingDiff(false);
      }
    },
    [cwd, onError],
  );

  const loadStashes = useCallback(async () => {
    if (!cwd) return;
    setLoading(true);
    try {
      const res = await forkApi.gitControl.stashList(cwd);
      const list = normalizeStashes(res);
      setStashes(list);
      const cur = selectedIdxRef.current;
      const stillExists = cur !== null && list.some((s) => s.index === cur);
      const target = stillExists ? cur : list[0]?.index ?? null;
      setSelectedIndex(target);
      if (target !== null) {
        void loadDiff(target);
      } else {
        setStashDiff('');
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to list stashes');
    } finally {
      setLoading(false);
    }
  }, [cwd, loadDiff, onError]);

  useEffect(() => {
    void loadStashes();
  }, [loadStashes, refreshTick]);

  const handlePush = async () => {
    setBusyKey('push');
    onError(null);
    try {
      await forkApi.gitControl.stashPush(cwd, message.trim() || undefined, includeUntracked);
      setMessage('');
      await loadStashes();
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to stash changes');
    } finally {
      setBusyKey(null);
    }
  };

  const handleOp = async (action: 'apply' | 'pop' | 'drop', index: number) => {
    setBusyKey(`${action}:${index}`);
    onError(null);
    try {
      await forkApi.gitControl.stashOp(cwd, action, index);
      setDropTarget(null);
      await loadStashes();
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : `Failed to ${action} stash`);
    } finally {
      setBusyKey(null);
    }
  };

  const activeStash = stashes.find((s) => s.index === selectedIndex) ?? null;

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Quick Stash Push Bar */}
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-border bg-card/55 shrink-0">
        <input
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handlePush();
          }}
          placeholder="Optional stash message (e.g. WIP auth refactor)…"
          className="flex-1 min-w-[200px] h-8 px-3 rounded-lg bg-surface border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
        />
        <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none">
          <input
            type="checkbox"
            checked={includeUntracked}
            onChange={(e) => setIncludeUntracked(e.target.checked)}
            className="rounded accent-primary"
          />
          <span>Include untracked</span>
        </label>
        <Button
          size="sm"
          variant="primary"
          loading={busyKey === 'push'}
          disabled={busyKey !== null}
          icon={<Plus className="w-3.5 h-3.5" />}
          onClick={() => void handlePush()}
        >
          Stash Changes
        </Button>
      </div>

      {/* Master-Detail */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[360px_1fr] divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
        {/* Left List */}
        <div className="flex flex-col min-h-0 overflow-hidden bg-sidebar/25">
          <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-2.5 space-y-1.5">
            {loading && stashes.length === 0 ? (
              <LoadingState compact label="Loading stashes…" />
            ) : stashes.length === 0 ? (
              <EmptyState
                compact
                icon={<Archive className="w-5 h-5" />}
                title="No stashes"
                description="Your stash stack is empty. Save uncommitted edits above."
              />
            ) : (
              stashes.map((stash) => {
                const active = stash.index === selectedIndex;
                return (
                  <button
                    key={`${stash.ref}-${stash.index}`}
                    type="button"
                    onClick={() => {
                      setSelectedIndex(stash.index);
                      void loadDiff(stash.index);
                    }}
                    className={cn(
                      'w-full text-left rounded-xl px-3 py-2.5 space-y-1 transition-colors cursor-pointer',
                      active
                        ? 'bg-surface border border-border [box-shadow:var(--highlight-rim)]'
                        : 'border border-transparent hover-surface',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Badge variant="ai" className="font-mono">
                        {stash.ref}
                      </Badge>
                      <span className="text-[11px] text-muted-foreground orca-tabular">
                        {stash.date}
                      </span>
                    </div>
                    <div className="text-xs font-medium text-foreground line-clamp-2">
                      {stash.message}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Preview */}
        <div className="flex flex-col min-h-0 overflow-hidden bg-background">
          {!activeStash ? (
            <EmptyState
              icon={<Archive className="w-6 h-6" />}
              title="Select a stash to preview"
              description="Inspect the saved patch, apply it non-destructively, pop it, or drop it."
            />
          ) : (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-border bg-card/60 shrink-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-foreground">
                      {activeStash.ref}
                    </span>
                    <span className="text-[11px] text-muted-foreground">{activeStash.date}</span>
                  </div>
                  <p className="text-xs text-muted-foreground truncate mt-0.5">
                    {activeStash.message}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    size="xs"
                    variant="secondary"
                    loading={busyKey === `apply:${activeStash.index}`}
                    disabled={busyKey !== null}
                    icon={<Check className="w-3.5 h-3.5" />}
                    onClick={() => void handleOp('apply', activeStash.index)}
                  >
                    Apply
                  </Button>
                  <Button
                    size="xs"
                    variant="primary"
                    loading={busyKey === `pop:${activeStash.index}`}
                    disabled={busyKey !== null}
                    icon={<PackageOpen className="w-3.5 h-3.5" />}
                    onClick={() => void handleOp('pop', activeStash.index)}
                  >
                    Pop
                  </Button>
                  <Button
                    size="xs"
                    variant="danger"
                    disabled={busyKey !== null}
                    icon={<Trash2 className="w-3.5 h-3.5" />}
                    onClick={() => setDropTarget(activeStash)}
                  >
                    Drop
                  </Button>
                </div>
              </div>

              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                {loadingDiff ? (
                  <LoadingState compact label="Loading stash diff…" />
                ) : (
                  <DiffViewer diff={stashDiff} filePath={activeStash.ref} />
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Confirm Drop Modal */}
      <Modal
        open={dropTarget !== null}
        onClose={() => setDropTarget(null)}
        title="Drop stash?"
        subtitle={dropTarget?.ref}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setDropTarget(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              loading={busyKey === `drop:${dropTarget?.index}`}
              onClick={() => dropTarget && void handleOp('drop', dropTarget.index)}
            >
              Drop Stash
            </Button>
          </>
        }
      >
        <p className="text-xs text-muted-foreground leading-relaxed">
          Permanently drop <span className="font-mono text-foreground">{dropTarget?.ref}</span> (
          {dropTarget?.message})? This cannot be easily undone.
        </p>
      </Modal>
    </div>
  );
}
