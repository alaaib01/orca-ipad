import React, { useCallback, useEffect, useState } from 'react';
import {
  Bug,
  GitBranch,
  History,
  RotateCcw,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  Modal,
} from '@/components/ui';
import { normalizeReflog, type GitReflogEntry, type GitSequencerState } from './types';

export interface ReflogTabProps {
  cwd: string;
  sequencer: GitSequencerState;
  refreshTick: number;
  onMutated: () => void;
  onError: (msg: string | null) => void;
}

export function ReflogTab({
  cwd,
  sequencer,
  refreshTick,
  onMutated,
  onError,
}: ReflogTabProps) {
  const [entries, setEntries] = useState<GitReflogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Restore (mixed reset) confirmation modal
  const [resetTarget, setResetTarget] = useState<GitReflogEntry | null>(null);

  // Branch from reflog entry modal
  const [branchTarget, setBranchTarget] = useState<GitReflogEntry | null>(null);
  const [newBranchName, setNewBranchName] = useState('');

  // Bisect helper modal + output
  const [bisectModalOpen, setBisectModalOpen] = useState(false);
  const [bisectBadRef, setBisectBadRef] = useState('HEAD');
  const [bisectGoodRef, setBisectGoodRef] = useState('');
  const [bisectOutput, setBisectOutput] = useState<string | null>(null);

  const loadReflog = useCallback(async () => {
    if (!cwd) return;
    setLoading(true);
    try {
      const res = await forkApi.gitControl.reflogList(cwd, 80);
      setEntries(normalizeReflog(res));
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load reflog');
    } finally {
      setLoading(false);
    }
  }, [cwd, onError]);

  useEffect(() => {
    void loadReflog();
  }, [loadReflog, refreshTick]);

  const handleRestoreConfirm = async () => {
    if (!resetTarget) return;
    setBusyKey(`reset:${resetTarget.hash}`);
    onError(null);
    try {
      await forkApi.gitControl.reset(cwd, resetTarget.hash, 'mixed');
      setResetTarget(null);
      await loadReflog();
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to reset to reflog entry');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCheckout = async (entry: GitReflogEntry) => {
    setBusyKey(`co:${entry.selector}`);
    onError(null);
    try {
      await forkApi.gitControl.checkout(cwd, entry.hash);
      await loadReflog();
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to checkout commit');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateBranch = async () => {
    if (!branchTarget || !newBranchName.trim()) return;
    setBusyKey('branch');
    onError(null);
    try {
      await forkApi.gitControl.branchCreate(cwd, newBranchName.trim(), {
        startPoint: branchTarget.hash,
        checkout: true,
      });
      setBranchTarget(null);
      setNewBranchName('');
      await loadReflog();
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to create branch from reflog');
    } finally {
      setBusyKey(null);
    }
  };

  const handleBisect = async (
    action: 'start' | 'good' | 'bad' | 'skip' | 'reset',
    opts?: { badRef?: string; goodRef?: string },
  ) => {
    setBusyKey(`bisect:${action}`);
    onError(null);
    try {
      const res = await forkApi.gitControl.bisectAction(cwd, action, opts);
      setBisectOutput(res && typeof res.output === 'string' ? res.output : `Bisect ${action} completed.`);
      setBisectModalOpen(false);
      await loadReflog();
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : `Bisect ${action} failed`);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Header Toolbar + Bisect Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-border bg-card/55 shrink-0">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <History className="w-4 h-4 text-ai-action" />
          <span className="font-medium text-foreground orca-tabular">
            Reflog ({entries.length})
          </span>
          <span className="hidden sm:inline">· Recover lost commits or bisect regressions</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {sequencer === 'bisect' ? (
            <>
              <Badge variant="warning">Bisecting</Badge>
              <Button
                size="xs"
                variant="secondary"
                loading={busyKey === 'bisect:good'}
                disabled={busyKey !== null}
                onClick={() => void handleBisect('good')}
              >
                Mark Good
              </Button>
              <Button
                size="xs"
                variant="danger"
                loading={busyKey === 'bisect:bad'}
                disabled={busyKey !== null}
                onClick={() => void handleBisect('bad')}
              >
                Mark Bad
              </Button>
              <Button
                size="xs"
                variant="outline"
                loading={busyKey === 'bisect:skip'}
                disabled={busyKey !== null}
                onClick={() => void handleBisect('skip')}
              >
                Skip
              </Button>
              <Button
                size="xs"
                variant="ghost"
                loading={busyKey === 'bisect:reset'}
                disabled={busyKey !== null}
                onClick={() => void handleBisect('reset')}
              >
                End Bisect
              </Button>
            </>
          ) : (
            <Button
              size="xs"
              variant="secondary"
              icon={<Bug className="w-3.5 h-3.5" />}
              onClick={() => {
                setBisectBadRef('HEAD');
                setBisectGoodRef(entries[Math.min(5, entries.length - 1)]?.shortHash ?? '');
                setBisectModalOpen(true);
              }}
            >
              Start Bisect
            </Button>
          )}
        </div>
      </div>

      {/* Bisect Output Banner */}
      {bisectOutput && (
        <div className="px-4 pt-3 shrink-0">
          <div className="rounded-xl bg-surface border border-border px-3.5 py-2.5 flex items-start justify-between gap-3">
            <pre className="text-[11.5px] font-mono text-foreground whitespace-pre-wrap break-words flex-1 max-h-28 overflow-y-auto orca-scroll">
              {bisectOutput}
            </pre>
            <Button size="xs" variant="ghost" onClick={() => setBisectOutput(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {/* Reflog Entries List */}
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 md:p-5">
        {loading && entries.length === 0 ? (
          <LoadingState label="Loading reflog…" />
        ) : entries.length === 0 ? (
          <EmptyState
            icon={<History className="w-6 h-6" />}
            title="No reflog entries"
            description="HEAD reference history will appear here once commits or branch moves occur."
          />
        ) : (
          <div className="max-w-5xl space-y-2">
            {entries.map((entry, idx) => (
              <div
                key={`${entry.selector}-${entry.hash}-${idx}`}
                className="orca-card rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className="font-mono orca-tabular">
                      {entry.selector || `HEAD@{${idx}}`}
                    </Badge>
                    <Badge variant="neutral" className="font-mono orca-tabular">
                      {entry.shortHash}
                    </Badge>
                    {entry.action && (
                      <Badge variant="ai" className="max-w-[260px] truncate">
                        {entry.action}
                      </Badge>
                    )}
                    <span className="text-[11px] text-muted-foreground orca-tabular ml-auto sm:ml-1">
                      {entry.date}
                    </span>
                  </div>
                  <p className="text-xs font-medium text-foreground truncate">
                    {entry.subject || '(no subject)'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={<RotateCcw className="w-3 h-3" />}
                    disabled={busyKey !== null}
                    onClick={() => setResetTarget(entry)}
                  >
                    Restore
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    loading={busyKey === `co:${entry.selector}`}
                    disabled={busyKey !== null}
                    onClick={() => void handleCheckout(entry)}
                  >
                    Checkout
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busyKey !== null}
                    icon={<GitBranch className="w-3 h-3" />}
                    onClick={() => {
                      setBranchTarget(entry);
                      setNewBranchName(`recover/${entry.shortHash}`);
                    }}
                  >
                    Branch
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Restore Confirmation Modal */}
      <Modal
        open={resetTarget !== null}
        onClose={() => setResetTarget(null)}
        title="Restore to reflog entry?"
        subtitle={resetTarget ? `${resetTarget.selector} (${resetTarget.shortHash})` : undefined}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setResetTarget(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              loading={busyKey === `reset:${resetTarget?.hash}`}
              onClick={() => void handleRestoreConfirm()}
            >
              Mixed Reset
            </Button>
          </>
        }
      >
        <p className="text-xs text-muted-foreground leading-relaxed">
          Move HEAD to <span className="font-mono text-foreground">{resetTarget?.shortHash}</span>{' '}
          using <span className="font-mono">git reset --mixed</span>. Working tree edits are
          preserved as unstaged changes.
        </p>
      </Modal>

      {/* Branch From Here Modal */}
      <Modal
        open={branchTarget !== null}
        onClose={() => setBranchTarget(null)}
        title="Create Branch from Reflog"
        subtitle={branchTarget ? `${branchTarget.shortHash} — ${branchTarget.subject}` : undefined}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setBranchTarget(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={busyKey === 'branch'}
              disabled={!newBranchName.trim()}
              onClick={() => void handleCreateBranch()}
            >
              Create &amp; Checkout
            </Button>
          </>
        }
      >
        <div className="space-y-1">
          <label className="text-xs font-medium text-foreground">New Branch Name</label>
          <input
            value={newBranchName}
            onChange={(e) => setNewBranchName(e.target.value)}
            placeholder="recover/commit"
            className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-ring/35"
          />
        </div>
      </Modal>

      {/* Start Bisect Modal */}
      <Modal
        open={bisectModalOpen}
        onClose={() => setBisectModalOpen(false)}
        title="Start Git Bisect"
        subtitle="Binary search commit history to pinpoint a regression"
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setBisectModalOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={busyKey === 'bisect:start'}
              onClick={() =>
                void handleBisect('start', {
                  badRef: bisectBadRef.trim() || undefined,
                  goodRef: bisectGoodRef.trim() || undefined,
                })
              }
            >
              Start Bisect
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium text-foreground">Bad Ref (broken commit)</label>
            <input
              value={bisectBadRef}
              onChange={(e) => setBisectBadRef(e.target.value)}
              placeholder="HEAD"
              className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs font-mono text-foreground focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-foreground">Good Ref (known working commit)</label>
            <input
              value={bisectGoodRef}
              onChange={(e) => setBisectGoodRef(e.target.value)}
              placeholder="commit hash or tag"
              className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs font-mono text-foreground focus:outline-none"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
