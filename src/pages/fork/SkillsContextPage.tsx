import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FolderCog,
  Layers,
  Play,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { forkApi, ForkRpcError } from '@/rpc';
import { useConnectionStore, useWorkspaceStore } from '@/state';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  Modal,
  SegmentedControl,
} from '@/components/ui';
import { PageFrame } from '../PageShell';

type SkillsContextTab = 'config' | 'catalog' | 'status' | 'sources';

export function SkillsContextPage() {
  const connStatus = useConnectionStore((s) => s.status);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);

  const [tab, setTab] = useState<SkillsContextTab>('config');
  const [scope, setScope] = useState<'global' | 'worktree'>('global');
  const [configData, setConfigData] = useState<unknown>(null);
  const [catalogData, setCatalogData] = useState<unknown>(null);
  const [statusData, setStatusData] = useState<unknown>(null);
  const [sourcesData, setSourcesData] = useState<unknown>(null);
  const [previewData, setPreviewData] = useState<unknown>(null);

  const [confirmState, setConfirmState] = useState<{
    token: string;
    message: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [applySuccess, setApplySuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const buildTarget = useCallback((): { kind: 'global' } | { kind: 'worktree'; id: string } => {
    if (scope === 'worktree' && activeWorktreeId) {
      return { kind: 'worktree', id: activeWorktreeId };
    }
    return { kind: 'global' };
  }, [scope, activeWorktreeId]);

  const load = useCallback(async () => {
    if (connStatus !== 'connected') return;
    setLoading(true);
    setError(null);
    try {
      const target = buildTarget();
      if (tab === 'config') {
        setConfigData(await forkApi.skillsContext.showConfig());
      } else if (tab === 'catalog') {
        setCatalogData(await forkApi.skillsContext.catalog());
      } else if (tab === 'status') {
        setStatusData(await forkApi.skillsContext.status(target));
      } else {
        setSourcesData(await forkApi.skillsContext.sources());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Skills & Agent Context');
    } finally {
      setLoading(false);
    }
  }, [connStatus, tab, buildTarget]);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePreview = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await forkApi.skillsContext.preview(buildTarget());
      setPreviewData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed');
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async (confirmToken?: string) => {
    setBusy(true);
    setError(null);
    setApplySuccess(null);
    try {
      await forkApi.skillsContext.apply(buildTarget(), confirmToken);
      setConfirmState(null);
      setApplySuccess('Skills & agent context applied cleanly.');
      await load();
    } catch (err) {
      if (err instanceof ForkRpcError && err.code === 'confirm_required' && err.confirmToken) {
        setConfirmState({ token: err.confirmToken, message: err.message });
      } else {
        setError(err instanceof Error ? err.message : 'Apply failed');
      }
    } finally {
      setBusy(false);
    }
  };

  const activePayload =
    tab === 'config'
      ? configData
      : tab === 'catalog'
        ? catalogData
        : tab === 'status'
          ? statusData
          : sourcesData;

  return (
    <PageFrame
      title="Skills & Agent Context"
      subtitle="Declarative agent instructions, skill groups, and host sync"
      icon={<Layers className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      actions={
        <div className="flex items-center gap-1.5">
          <SegmentedControl<'global' | 'worktree'>
            size="sm"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'global', label: 'Global' },
              { value: 'worktree', label: 'Worktree' },
            ]}
          />
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void handlePreview()}>
            <Eye className="w-3.5 h-3.5" />
            Preview
          </Button>
          <Button size="xs" variant="primary" disabled={busy} onClick={() => void handleApply()}>
            <Play className="w-3.5 h-3.5" />
            Apply
          </Button>
        </div>
      }
      toolbar={
        <SegmentedControl<SkillsContextTab>
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'config', label: 'Config' },
            { value: 'catalog', label: 'Catalog & Groups' },
            { value: 'status', label: 'Status' },
            { value: 'sources', label: 'Sources' },
          ]}
        />
      }
    >
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-5 space-y-4">
        {applySuccess && (
          <div className="flex items-center gap-2 bg-success/10 border border-success/30 rounded-xl px-4 py-3 text-xs text-foreground">
            <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
            <span>{applySuccess}</span>
          </div>
        )}

        {previewData !== null && (
          <div className="bg-card border border-ring/40 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 text-ai" />
                Apply Preview ({scope})
              </span>
              <Button size="xs" variant="ghost" onClick={() => setPreviewData(null)}>
                Dismiss
              </Button>
            </div>
            <pre className="text-[11px] font-mono text-muted-foreground bg-background/70 rounded-lg p-3 border border-border overflow-x-auto max-h-64">
              {JSON.stringify(previewData, null, 2)}
            </pre>
          </div>
        )}

        {loading ? (
          <LoadingState label={`Loading ${tab}…`} />
        ) : !activePayload ? (
          <EmptyState icon={<FolderCog className="w-6 h-6" />} title={`No ${tab} data`} />
        ) : (
          <div className="bg-card border border-border rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {tab}
              </span>
              <Badge variant="outline">{scope}</Badge>
            </div>
            <pre className="text-xs font-mono text-foreground/90 bg-background/70 rounded-lg p-4 border border-border overflow-x-auto max-h-[65vh]">
              {JSON.stringify(activePayload, null, 2)}
            </pre>
          </div>
        )}
      </div>

      <Modal
        open={confirmState !== null}
        onClose={() => setConfirmState(null)}
        title="Confirm Context Apply"
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setConfirmState(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={busy}
              onClick={() => confirmState && void handleApply(confirmState.token)}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Confirm & Apply
            </Button>
          </div>
        }
      >
        <div className="space-y-2 text-xs text-muted-foreground">
          <p>The host requires explicit confirmation before applying these changes.</p>
          {confirmState?.message && <p className="text-foreground">{confirmState.message}</p>}
        </div>
      </Modal>
    </PageFrame>
  );
}
