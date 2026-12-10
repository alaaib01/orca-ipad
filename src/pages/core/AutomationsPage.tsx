import React, { useCallback, useEffect, useState } from 'react';
import { Play, Plus, Square, Zap } from 'lucide-react';
import { automationsApi, type AutomationSummary } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  Modal,
  cn,
} from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';
import { humanizeRrule } from './automations/rrule';
import {
  AiEffortSlider,
  AiModeDropdown,
  AiProviderModelPicker,
} from '@/components/AiRunConfigPicker';
import {
  deriveEffortState,
  getEffortsForModel,
  useAiCatalog,
  useSeedAgentDefaults,
} from '@/state';

function PromptBlock({ prompt }: { prompt: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = prompt.length > 280 || prompt.split('\n').length > 6;
  return (
    <div className="rounded-[10px] bg-surface/80 border border-border p-3 space-y-1.5">
      <div
        className={cn(
          'text-xs text-foreground/90 whitespace-pre-wrap leading-relaxed',
          !expanded && 'max-h-40 overflow-hidden',
          expanded && 'max-h-[60vh] overflow-auto orca-scroll'
        )}
      >
        {prompt}
      </div>
      {long && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-[11px] font-medium text-muted-foreground hover:text-foreground cursor-pointer"
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  );
}

export function AutomationsPage() {
  const [items, setItems] = useState<AutomationSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [runs, setRuns] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newAgentId, setNewAgentId] = useState('claude');
  const [newModel, setNewModel] = useState('');
  const [newEffort, setNewEffort] = useState('');
  const seedDefaults = useSeedAgentDefaults(newAgentId, 'chat', (d) => {
    setNewModel(d.model);
    setNewEffort(d.effort);
  });
  const [newMode, setNewMode] = useState('');
  const [newRrule, setNewRrule] = useState('FREQ=DAILY;BYHOUR=9;BYMINUTE=0');
  const [newPrompt, setNewPrompt] = useState('');

  const catalog = useAiCatalog({
    activeProvider: newAgentId,
    enabled: createOpen,
  });
  const selectedAutomationModel = (catalog.modelsByProvider[newAgentId] ?? []).find(
    (m) => m.id === newModel
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await automationsApi.list();
      const list = extractList<AutomationSummary>(res, ['automations', 'items']);
      setItems(list);
      setSelectedId((prev) => prev ?? list[0]?.id ?? null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load automations'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = items.find((i) => i.id === selectedId) ?? items[0] ?? null;

  useEffect(() => {
    if (!selected) {
      setRuns([]);
      return;
    }
    void automationsApi
      .runs(selected.id)
      .then((res) => setRuns(extractList<Record<string, unknown>>(res, ['runs', 'items'])))
      .catch(() => setRuns([]));
  }, [selected]);

  const handleToggle = async (item: AutomationSummary) => {
    setBusyId(item.id);
    try {
      await automationsApi.update(item.id, { enabled: !item.enabled });
      nativeBridge.haptic('light');
      await load();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to toggle automation'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleRunNow = async (item: AutomationSummary) => {
    setBusyId(item.id);
    try {
      await automationsApi.runNow(item.id);
      nativeBridge.haptic('success');
      const r = await automationsApi.runs(item.id);
      setRuns(extractList<Record<string, unknown>>(r, ['runs', 'items']));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run automation');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newPrompt.trim()) {
      setError('Both automation name and prompt instructions are required.');
      return;
    }
    setBusyId('__create__');
    setError(null);
    try {
      await automationsApi.create({
        name: newName.trim(),
        prompt: newPrompt.trim(),
        agentId: newAgentId,
        ...(newModel ? { model: newModel } : {}),
        ...(newEffort ? { effort: newEffort } : {}),
        ...(newMode ? { permissionMode: newMode } : {}),
        rrule: newRrule.trim() || undefined,
        dtstart: new Date().toISOString(),
        enabled: true,
      });
      setCreateOpen(false);
      setNewName('');
      seedDefaults.reseed();
      setNewMode('');
      setNewPrompt('');
      await load();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to create automation'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <PageFrame
      title="Automations"
      subtitle="Scheduled & event-driven host workflows"
      icon={<Zap className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      actions={
        <Button
          size="xs"
          variant="primary"
          icon={<Plus className="w-3.5 h-3.5" />}
          onClick={() => setCreateOpen(true)}
        >
          New Automation
        </Button>
      }
    >
      <div className="h-full flex flex-col md:flex-row overflow-hidden">
        <div className="w-full md:w-[348px] border-b md:border-b-0 md:border-r border-border overflow-y-auto orca-scroll overscroll-contain p-2.5 space-y-1.5 shrink-0">
          {loading && items.length === 0 ? (
            <LoadingState compact label="Loading automations…" />
          ) : items.length === 0 ? (
            <EmptyState
              compact
              icon={<Zap className="w-4 h-4" />}
              title="No automations yet"
              description="Create scheduled agent runs that execute on your remote Nexora host."
            />
          ) : (
            items.map((item) => {
              const active = selected?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={cn(
                    'relative w-full text-left p-3 rounded-[12px] border transition-all cursor-pointer space-y-1.5',
                    active
                      ? 'orca-card border-foreground/25'
                      : 'bg-card/45 border-transparent hover-surface'
                  )}
                >
                  {active && (
                    <span className="absolute left-1 top-3 bottom-3 w-[2.5px] rounded-full bg-foreground" />
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground truncate">
                      {item.name}
                    </span>
                    <Badge variant={item.enabled ? 'success' : 'neutral'}>
                      {item.enabled ? 'Enabled' : 'Paused'}
                    </Badge>
                  </div>
                  {(item.rrule || item.schedule) && (
                    <div
                      className="text-[10.5px] text-muted-foreground truncate"
                      title={item.rrule || item.schedule}
                    >
                      {humanizeRrule(item.rrule || item.schedule)}
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="flex-1 min-w-0 overflow-y-auto orca-scroll overscroll-contain p-5 sm:p-7">
          {selected ? (
            <div className="max-w-2xl space-y-5">
              <div className="orca-card rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold tracking-tight text-foreground truncate">
                        {selected.name}
                      </h2>
                      {selected.agentId && (
                        <Badge variant="ai">{selected.agentId}</Badge>
                      )}
                    </div>
                    {(selected.rrule || selected.schedule) && (
                      <p
                        className="text-xs text-muted-foreground"
                        title={selected.rrule || selected.schedule}
                      >
                        Schedule: {humanizeRrule(selected.rrule || selected.schedule)}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="secondary"
                      loading={busyId === selected.id}
                      onClick={() => void handleToggle(selected)}
                    >
                      {selected.enabled ? 'Pause' : 'Enable'}
                    </Button>
                    <Button
                      size="xs"
                      variant="primary"
                      icon={<Play className="w-3.5 h-3.5" />}
                      loading={busyId === selected.id}
                      onClick={() => void handleRunNow(selected)}
                    >
                      Run Now
                    </Button>
                  </div>
                </div>

                {selected.prompt && (
                  <PromptBlock key={selected.id} prompt={selected.prompt} />
                )}
              </div>

              <div className="space-y-2.5">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground orca-tabular">
                  Recent Runs ({runs.length})
                </h3>
                {runs.length === 0 ? (
                  <EmptyState compact title="No runs recorded yet" />
                ) : (
                  <div className="space-y-1.5">
                    {runs.map((run, idx) => {
                      const runId = String(run.id ?? idx);
                      const status = String(run.status ?? 'completed');
                      // Host AutomationRun: `title`, and epoch-ms `startedAt` / `scheduledFor`.
                      const runTitle =
                        typeof run.title === 'string' && run.title.trim() ? run.title : runId;
                      const rawTime = run.startedAt ?? run.scheduledFor;
                      const runTime =
                        typeof rawTime === 'number' || typeof rawTime === 'string'
                          ? new Date(rawTime)
                          : null;
                      const runTimeLabel =
                        runTime && !Number.isNaN(runTime.getTime()) ? runTime.toLocaleString() : null;
                      return (
                        <div
                          key={runId}
                          className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-[12px] orca-card text-xs"
                        >
                          <div className="min-w-0">
                            <div className="text-[11.5px] font-medium text-foreground truncate" title={runId}>
                              {runTitle}
                            </div>
                            {runTimeLabel && (
                              <div className="text-[10.5px] text-muted-foreground orca-tabular">
                                {runTimeLabel}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Badge
                              variant={
                                status === 'running'
                                  ? 'warning'
                                  : status === 'failed'
                                    ? 'danger'
                                    : 'success'
                              }
                            >
                              {status}
                            </Badge>
                            {status === 'running' && (
                              <Button
                                size="xs"
                                variant="danger"
                                icon={<Square className="w-3 h-3" />}
                                onClick={() =>
                                  void automationsApi
                                    .cancelRun(runId)
                                    .then(() => load())
                                }
                              >
                                Cancel
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <EmptyState
              icon={<Zap className="w-5 h-5" />}
              title="Select an automation"
            />
          )}
        </div>
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Automation"
        subtitle="Runs on your remote Nexora host on schedule or on demand."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busyId === '__create__'}
              disabled={!newName.trim() || !newPrompt.trim()}
              onClick={(e) => void handleCreate(e)}
            >
              Create Automation
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-3.5">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground">Name</label>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Nightly test & triage"
              className="w-full h-10 px-3 rounded-[10px] bg-surface border border-border text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                AI Provider & Model
              </label>
              <AiProviderModelPicker
                variant="field"
                providerId={newAgentId}
                onProviderChange={(next) => {
                  setNewAgentId(next);
                  setNewModel('');
                }}
                model={newModel}
                onModelChange={(next) => {
                  seedDefaults.markTouched();
                  setNewModel(next);
                }}
                allowHostDefaultModel={true}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                Mode & Permissions
              </label>
              <AiModeDropdown
                variant="field"
                providerId={newAgentId}
                surface="chat"
                supportsAutoMode={selectedAutomationModel?.supportsAutoMode}
                mode={newMode}
                onModeChange={setNewMode}
              />
            </div>
          </div>
          <AiEffortSlider
            variant="inline"
            value={newEffort}
            onChange={(next) => {
              seedDefaults.markTouched();
              setNewEffort(next);
            }}
            includeDefault={true}
            choices={getEffortsForModel(selectedAutomationModel, 'chat')}
            defaultValue={deriveEffortState(selectedAutomationModel, 'chat').defaultEffort}
          />
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground">
              RRULE Schedule
            </label>
            <input
              value={newRrule}
              onChange={(e) => setNewRrule(e.target.value)}
              placeholder="FREQ=DAILY;BYHOUR=9;BYMINUTE=0"
              className="w-full h-10 px-3 rounded-[10px] bg-surface border border-border text-xs font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground">
              Instructions / Prompt
            </label>
            <textarea
              rows={3}
              value={newPrompt}
              onChange={(e) => setNewPrompt(e.target.value)}
              placeholder="Run test suite and summarize regressions…"
              className="w-full p-3 rounded-[10px] bg-surface border border-border text-xs text-foreground resize-none focus:outline-none focus:ring-2 focus:ring-ring/40"
            />
          </div>
        </form>
      </Modal>
    </PageFrame>
  );
}
