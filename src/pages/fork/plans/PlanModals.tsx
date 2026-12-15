import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  GitBranch,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type { RepoSummary } from '@/rpc';
import { Badge, Button, ErrorBanner, Modal, SegmentedControl, cn } from '@/components/ui';
import { MarkdownEditor } from '@/components/MarkdownEditor';
import { deriveEffortState, getAgentLaunchDefault, useAiCatalog } from '@/state';
import {
  AiEffortSlider,
  AiModeDropdown,
  AiProviderModelPicker,
} from '@/components/AiRunConfigPicker';
import {
  FORK_PLAN_STATUSES,
  FORK_TASK_STATUSES,
  type ForkAgentPreset,
  type ForkPlanDetail,
  type ForkPlanSidecar,
  type ForkPlanStatus,
  type ForkPlanTask,
  type ForkSubAgentSpec,
  type ForkTaskStatus,
} from './types';
import {
  type ForkTaskWorkspaces,
  AGENT_OPTIONS,
  CLAUDE_SAFE_MODELS,
  PLAN_STATUS_LABELS,
  TASK_STATUS_DOT,
  TASK_STATUS_LABELS,
  buildDefaultPlanPrompt,
  buildDefaultTaskPrompt,
  fillPromptTemplate,
  hasStructuredEvidence,
  isModelWithinCeiling,
  isStructuredEvidence,
  makePresetId,
  sanitizeModelForCeiling,
  wouldCreateCycle,
} from './utils';

const INPUT_CLASS =
  'w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40 disabled:opacity-60';
const LABEL_CLASS = 'block text-[11px] font-medium text-muted-foreground mb-1';
const EVIDENCE_HINT =
  'Done needs one structured entry: "<command> -> exit <n>" (e.g. "pnpm test -> exit 0") or "manual: <check you ran>".';

/** The page's error/conflict, shown inside the modal that covers the page banners. */
function ModalAlert({ error }: { error?: string | null }) {
  if (!error) return null;
  return <ErrorBanner message={error} className="mb-3.5" />;
}

/* -------------------------------------------------------------------------- */
/* 1. Create / Edit Plan Modal                                                */
/* -------------------------------------------------------------------------- */

export interface PlanFormSubmit {
  title: string;
  summary: string;
  keywords: string;
  description: string;
  status: ForkPlanStatus;
}

export function PlanFormModal({
  open,
  plan,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  open: boolean;
  plan: ForkPlanDetail | null;
  busy: boolean;
  error?: string | null;
  onClose: () => void;
  onSubmit: (values: PlanFormSubmit) => Promise<boolean>;
}) {
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [keywords, setKeywords] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<ForkPlanStatus>('draft');

  // Reset only when the modal opens or targets another plan: a background reload that replaces
  // the plan object must not wipe what the user is typing.
  const planRef = useRef(plan);
  planRef.current = plan;
  useEffect(() => {
    if (!open) return;
    const p = planRef.current;
    setTitle(p?.title ?? '');
    setSummary(p?.summary ?? '');
    setKeywords(p ? p.keywords.join(', ') : '');
    setDescription(p?.description ?? '');
    setStatus(p?.status ?? 'draft');
  }, [open, plan?.id]);

  const valid = Boolean(title.trim() && summary.trim() && keywords.trim());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    const ok = await onSubmit({
      title: title.trim(),
      summary: summary.trim(),
      keywords: keywords.trim(),
      description,
      status,
    });
    if (ok) onClose();
  };

  const allowedStatuses: ForkPlanStatus[] = plan
    ? [...FORK_PLAN_STATUSES]
    : ['draft', 'approved'];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={plan ? 'Edit Plan' : 'New Plan'}
      subtitle={plan ? `${plan.id} · v${plan.version}` : 'Create a tracked plan in the agent store'}
      maxWidthClass="max-w-xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!valid}
            onClick={() =>
              void (async () => {
                if (!valid || busy) return;
                const ok = await onSubmit({
                  title: title.trim(),
                  summary: summary.trim(),
                  keywords: keywords.trim(),
                  description,
                  status,
                });
                if (ok) onClose();
              })()
            }
          >
            {plan ? 'Save Changes' : 'Create Plan'}
          </Button>
        </>
      }
    >
      <ModalAlert error={error} />
      <form className="space-y-3.5" onSubmit={(e) => void handleSubmit(e)}>
        <div>
          <label className={LABEL_CLASS} htmlFor="plan-form-title">
            Title *
          </label>
          <input
            id="plan-form-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Rebuild iPad Plans & Reports Parity"
            className={INPUT_CLASS}
            maxLength={300}
            required
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-[1fr_160px] gap-3">
          <div>
            <label className={LABEL_CLASS} htmlFor="plan-form-keywords">
              Keywords (comma-separated) *
            </label>
            <input
              id="plan-form-keywords"
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              placeholder="plans, ipad, parity"
              className={INPUT_CLASS}
              maxLength={1500}
              required
            />
          </div>
          <div>
            <label className={LABEL_CLASS} htmlFor="plan-form-status">
              Status
            </label>
            <select
              id="plan-form-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as ForkPlanStatus)}
              className={INPUT_CLASS}
            >
              {allowedStatuses.map((s) => (
                <option key={s} value={s}>
                  {PLAN_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className={LABEL_CLASS} htmlFor="plan-form-summary">
            Summary *
          </label>
          <textarea
            id="plan-form-summary"
            rows={2}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="One or two sentences summarizing the plan objective…"
            className={INPUT_CLASS}
            maxLength={1000}
            required
          />
        </div>

        <div>
          <label className={LABEL_CLASS}>Description (Markdown)</label>
          <MarkdownEditor
            value={description}
            onChange={setDescription}
            minHeightClass="min-h-[190px]"
            placeholder="Detailed scope, architecture notes, acceptance criteria (supports Mermaid & Math)…"
            ariaLabel="Plan description"
          />
        </div>
      </form>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Create / Edit Task Modal                                                */
/* -------------------------------------------------------------------------- */

export interface TaskFormSubmit {
  title: string;
  description: string;
  phase: string;
  priority: number | null;
  labels: string[];
  status: ForkTaskStatus;
  dependsOn: string[];
  repoId: string | null;
  presetId: string | null;
  result: string;
  evidence: string[];
}

export function TaskFormModal({
  open,
  task,
  allTasks,
  sidecar,
  repos,
  presets,
  readOnly,
  busy,
  error,
  onClose,
  onSubmit,
  onDelete,
}: {
  open: boolean;
  task: ForkPlanTask | null;
  allTasks: readonly ForkPlanTask[];
  sidecar: ForkPlanSidecar;
  repos: RepoSummary[];
  presets: ForkAgentPreset[];
  readOnly: boolean;
  busy: boolean;
  error?: string | null;
  onClose: () => void;
  onSubmit: (values: TaskFormSubmit) => Promise<boolean>;
  onDelete?: (task: ForkPlanTask) => Promise<boolean>;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [phase, setPhase] = useState('');
  const [priorityText, setPriorityText] = useState('');
  const [labelsText, setLabelsText] = useState('');
  const [status, setStatus] = useState<ForkTaskStatus>('open');
  const [dependsOn, setDependsOn] = useState<string[]>([]);
  const [repoId, setRepoId] = useState<string>('');
  const [presetId, setPresetId] = useState<string>('');
  const [result, setResult] = useState('');
  const [evidence, setEvidence] = useState<string[]>([]);
  const [newEvidence, setNewEvidence] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Reset only when the modal opens or targets another task: a sidecar or detail reload that
  // lands while the user types must not wipe the form.
  const seedRef = useRef({ task, sidecar });
  seedRef.current = { task, sidecar };
  useEffect(() => {
    if (!open) return;
    const { task: t, sidecar: sc } = seedRef.current;
    setTitle(t?.title ?? '');
    setDescription(t?.description ?? '');
    setPhase(t?.phase ?? '');
    setPriorityText(typeof t?.priority === 'number' ? String(t.priority) : '');
    setLabelsText(t ? t.labels.join(', ') : '');
    setStatus(t?.status ?? 'open');
    setDependsOn(t?.dependsOn ?? []);
    setRepoId(t ? (sc.taskRepoIds[t.id] ?? '') : '');
    setPresetId(t ? (sc.taskPresetIds[t.id] ?? '') : '');
    setResult(t?.result ?? '');
    setEvidence(t?.evidence ?? []);
    setNewEvidence('');
    setConfirmDelete(false);
  }, [open, task?.id]);

  const siblingTasks = useMemo(
    () => allTasks.filter((t) => t.id !== task?.id),
    [allTasks, task?.id],
  );

  // With this form's dependencies, would ticking `id` make the plan unrunnable (a cycle)?
  const cyclicDeps = useMemo(() => {
    const self = task?.id;
    if (!self) return new Set<string>();
    const graph = allTasks.map((t) => (t.id === self ? { ...t, dependsOn } : t));
    return new Set(
      siblingTasks
        .filter((t) => !dependsOn.includes(t.id) && wouldCreateCycle(graph, self, t.id))
        .map((t) => t.id),
    );
  }, [allTasks, siblingTasks, dependsOn, task?.id]);

  const toggleDep = (id: string) => {
    if (readOnly) return;
    if (!dependsOn.includes(id) && cyclicDeps.has(id)) return;
    setDependsOn((prev) => (prev.includes(id) ? prev.filter((d) => d !== id) : [...prev, id]));
  };

  // Stored evidence stays on the host (it only appends); only entries added here can be removed.
  const storedEvidenceCount = task?.evidence.length ?? 0;
  const doneNeedsEvidence =
    status === 'done' &&
    task?.status !== 'done' &&
    !hasStructuredEvidence([...evidence, ...(newEvidence.trim() ? [newEvidence.trim()] : [])]);

  const addEvidenceEntry = () => {
    const trimmed = newEvidence.trim();
    if (!trimmed) return;
    setEvidence((prev) => [...prev, trimmed]);
    setNewEvidence('');
  };

  const parsePayload = (): TaskFormSubmit => {
    const parsedPriority =
      priorityText.trim() !== '' && Number.isFinite(Number(priorityText.trim()))
        ? Math.trunc(Number(priorityText.trim()))
        : null;
    const labels = labelsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const cleanedEvidence = [
      ...evidence.map((e) => e.trim()).filter(Boolean),
      ...(newEvidence.trim() ? [newEvidence.trim()] : []),
    ];
    return {
      title: title.trim(),
      description,
      phase: phase.trim(),
      priority: parsedPriority,
      labels,
      status,
      dependsOn,
      repoId: repoId || null,
      presetId: presetId || null,
      result,
      evidence: cleanedEvidence,
    };
  };

  const valid = Boolean(title.trim()) && !doneNeedsEvidence;

  const handleSave = async () => {
    if (!valid || busy || readOnly) return;
    const ok = await onSubmit(parsePayload());
    if (ok) onClose();
  };

  const handleDelete = async () => {
    if (!task || !onDelete || busy || readOnly) return;
    const ok = await onDelete(task);
    if (ok) onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={readOnly ? 'Task Details' : task ? 'Edit Task' : 'Add Task'}
      subtitle={task ? `${task.id} · v${task.version}` : 'Create a work item in this plan'}
      maxWidthClass="max-w-2xl"
      footer={
        <div className="flex items-center justify-between w-full gap-2">
          <div>
            {task && !readOnly && onDelete && (
              confirmDelete ? (
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="danger"
                    loading={busy}
                    onClick={() => void handleDelete()}
                  >
                    Confirm Delete
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirmDelete(false)}
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button
                  size="sm"
                  variant="danger"
                  disabled={busy}
                  onClick={() => setConfirmDelete(true)}
                  icon={<Trash2 className="w-3.5 h-3.5" />}
                >
                  Delete Task
                </Button>
              )
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              {readOnly ? 'Close' : 'Cancel'}
            </Button>
            {!readOnly && (
              <Button
                variant="primary"
                loading={busy}
                disabled={!valid}
                onClick={() => void handleSave()}
              >
                {task ? 'Save Task' : 'Add Task'}
              </Button>
            )}
          </div>
        </div>
      }
    >
      <ModalAlert error={error} />
      <div className="space-y-3.5">
        <div>
          <label className={LABEL_CLASS} htmlFor="task-form-title">
            Title *
          </label>
          <input
            id="task-form-title"
            disabled={readOnly}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Task title"
            className={INPUT_CLASS}
            maxLength={300}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className={LABEL_CLASS} htmlFor="task-form-status">
              Status
            </label>
            <select
              id="task-form-status"
              disabled={readOnly || !task}
              value={status}
              onChange={(e) => setStatus(e.target.value as ForkTaskStatus)}
              className={INPUT_CLASS}
            >
              {FORK_TASK_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {TASK_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_CLASS} htmlFor="task-form-phase">
              Phase
            </label>
            <input
              id="task-form-phase"
              disabled={readOnly}
              value={phase}
              onChange={(e) => setPhase(e.target.value)}
              placeholder="e.g., Phase 1"
              className={INPUT_CLASS}
              maxLength={100}
            />
          </div>
          <div>
            <label className={LABEL_CLASS} htmlFor="task-form-priority">
              Priority (0 = P0, empty = none)
            </label>
            <input
              id="task-form-priority"
              type="number"
              disabled={readOnly}
              value={priorityText}
              onChange={(e) => setPriorityText(e.target.value)}
              placeholder="0, 1, 2, 3"
              className={INPUT_CLASS}
            />
          </div>
        </div>

        <div>
          <label className={LABEL_CLASS} htmlFor="task-form-labels">
            Labels (comma-separated)
          </label>
          <input
            id="task-form-labels"
            disabled={readOnly}
            value={labelsText}
            onChange={(e) => setLabelsText(e.target.value)}
            placeholder="ui, rpc, verification"
            className={INPUT_CLASS}
          />
        </div>

        <div>
          <label className={LABEL_CLASS}>Description (Markdown)</label>
          <MarkdownEditor
            disabled={readOnly}
            value={description}
            onChange={setDescription}
            minHeightClass="min-h-[140px]"
            placeholder="Implementation steps, constraints, references (supports Mermaid & Math)…"
            ariaLabel="Task description"
          />
        </div>

        {/* Sidecar Overrides: Repo & Preset */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div>
            <label className={LABEL_CLASS} htmlFor="task-form-repo">
              Repository Override
            </label>
            <select
              id="task-form-repo"
              disabled={readOnly}
              value={repoId}
              onChange={(e) => setRepoId(e.target.value)}
              className={INPUT_CLASS}
            >
              <option value="">Inherit plan primary repo</option>
              {repos.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.displayName || r.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_CLASS} htmlFor="task-form-preset">
              Preset Override
            </label>
            <select
              id="task-form-preset"
              disabled={readOnly}
              value={presetId}
              onChange={(e) => setPresetId(e.target.value)}
              className={INPUT_CLASS}
            >
              <option value="">Inherit plan default preset</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.kind} · {p.agent})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Dependencies multi-select */}
        {siblingTasks.length > 0 && (
          <div>
            <span className={LABEL_CLASS}>Depends On ({dependsOn.length} selected)</span>
            <div className="max-h-36 overflow-y-auto orca-scroll rounded-lg border border-border bg-surface/50 p-2 space-y-1">
              {siblingTasks.map((sib) => {
                const checked = dependsOn.includes(sib.id);
                const cyclic = !checked && cyclicDeps.has(sib.id);
                return (
                  <label
                    key={sib.id}
                    title={cyclic ? `${sib.title} already depends on this task` : undefined}
                    className={cn(
                      'flex items-center gap-2 px-2 py-1 rounded-md text-xs hover-surface cursor-pointer',
                      (readOnly || cyclic) && 'cursor-default',
                      cyclic && 'opacity-55',
                    )}
                  >
                    <input
                      type="checkbox"
                      disabled={readOnly || cyclic}
                      checked={checked}
                      onChange={() => toggleDep(sib.id)}
                      className="rounded border-border"
                    />
                    <span className={cn('w-2 h-2 rounded-full shrink-0', TASK_STATUS_DOT[sib.status])} />
                    <span className="truncate flex-1 text-foreground">
                      {sib.title}
                      {cyclic && <span className="text-muted-foreground"> · would form a cycle</span>}
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                      {sib.id}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {/* Result & Evidence (for existing tasks) */}
        {task && (
          <>
            <div>
              <label className={LABEL_CLASS}>Result / Blocker Note (Markdown)</label>
              <MarkdownEditor
                disabled={readOnly}
                value={result}
                onChange={setResult}
                minHeightClass="min-h-[100px]"
                placeholder="Outcome summary or blocker explanation…"
                ariaLabel="Task result"
              />
            </div>

            <div className="space-y-1.5">
              <span className={LABEL_CLASS}>Evidence ({evidence.length})</span>
              {doneNeedsEvidence && (
                <p role="status" className="text-[11px] text-warning-text leading-snug">
                  {EVIDENCE_HINT}
                </p>
              )}
              {evidence.length > 0 && (
                <div className="space-y-1">
                  {evidence.map((ev, idx) => (
                    <div
                      key={`${idx}-${ev.slice(0, 20)}`}
                      className="flex items-center gap-2 rounded-lg border border-border bg-surface/60 px-2.5 py-1.5"
                    >
                      <span className="text-xs font-mono text-foreground flex-1 break-all">
                        {ev}
                      </span>
                      {isStructuredEvidence(ev) && (
                        <Badge variant="success" className="shrink-0">
                          structured
                        </Badge>
                      )}
                      {!readOnly && idx >= storedEvidenceCount && (
                        <button
                          type="button"
                          onClick={() =>
                            setEvidence((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="Remove evidence"
                          className="text-muted-foreground hover:text-destructive cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {!readOnly && (
                <div className="flex items-center gap-2">
                  <input
                    value={newEvidence}
                    onChange={(e) => setNewEvidence(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addEvidenceEntry();
                      }
                    }}
                    placeholder="Add evidence (e.g., pnpm typecheck -> exit 0, or manual: checked on iPad)…"
                    className={INPUT_CLASS}
                    aria-label="New evidence entry"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!newEvidence.trim()}
                    onClick={addEvidenceEntry}
                    icon={<Plus className="w-3.5 h-3.5" />}
                  >
                    Add
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Presets Manager Modal                                                   */
/* -------------------------------------------------------------------------- */

export function PresetsModal({
  open,
  presets,
  busy,
  error,
  onClose,
  onSavePreset,
  onDeletePreset,
}: {
  open: boolean;
  presets: ForkAgentPreset[];
  busy: boolean;
  error?: string | null;
  onClose: () => void;
  onSavePreset: (preset: ForkAgentPreset) => Promise<boolean>;
  onDeletePreset: (presetId: string) => Promise<boolean>;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'task' | 'plan'>('task');
  const [agent, setAgent] = useState('claude');
  const [model, setModel] = useState('claude-sonnet-5-5');
  const [maxParallel, setMaxParallel] = useState('2');
  const [presetSubs, setPresetSubs] = useState<SubAgentDraft[]>([]);
  const [promptTemplate, setPromptTemplate] = useState('');
  const [ceilingWarning, setCeilingWarning] = useState<string | null>(null);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setKind('task');
    setAgent('claude');
    setModel('claude-sonnet-5-5');
    setMaxParallel('2');
    setPresetSubs([]);
    setPromptTemplate('');
    setCeilingWarning(null);
  };

  useEffect(() => {
    if (open) resetForm();
  }, [open]);

  const startEdit = (preset: ForkAgentPreset) => {
    setEditingId(preset.id);
    setName(preset.name);
    setKind(preset.kind);
    setAgent(preset.agent || 'claude');
    setModel(sanitizeModelForCeiling(preset.model ?? ''));
    setMaxParallel(preset.maxParallel ? String(preset.maxParallel) : '2');
    setPresetSubs(draftsFromSubAgents(preset.subAgents));
    setPromptTemplate(preset.promptTemplate ?? '');
    setCeilingWarning(null);
  };

  const handleModelChange = (val: string) => {
    setModel(val);
    if (!isModelWithinCeiling(val)) {
      setCeilingWarning('Opus-class models exceed the binding ceiling (max claude-sonnet-5-5).');
    } else {
      setCeilingWarning(null);
    }
  };

  const handleSave = async () => {
    const trimmedName = name.trim();
    if (!trimmedName || busy) return;
    const safeModel = sanitizeModelForCeiling(model);
    if (!isModelWithinCeiling(model)) {
      setModel(safeModel);
      setCeilingWarning('Clamped model to claude-sonnet-5-5 (binding ceiling).');
    }
    const parsedMax = parseMaxParallel(maxParallel);
    if (kind === 'plan' && parsedMax === null) return;
    const preset: ForkAgentPreset = {
      id: editingId ?? makePresetId(trimmedName),
      name: trimmedName,
      kind,
      agent: agent.trim() || 'claude',
      ...(safeModel ? { model: safeModel } : {}),
      ...(promptTemplate.trim() ? { promptTemplate } : {}),
      ...(kind === 'plan' && parsedMax !== null
        ? { maxParallel: parsedMax, subAgents: subAgentsFromDrafts(presetSubs) }
        : {}),
      updatedAt: Date.now(),
    };
    const ok = await onSavePreset(preset);
    if (ok) resetForm();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Run Presets"
      subtitle="Reusable agent and prompt templates for plans and tasks"
      maxWidthClass="max-w-3xl"
      footer={
        <Button variant="secondary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <ModalAlert error={error} />
      <div className="grid grid-cols-1 md:grid-cols-[240px_1fr] gap-4">
        {/* Preset List */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Saved ({presets.length})
            </span>
            <Button size="xs" variant="outline" onClick={resetForm} icon={<Plus className="w-3 h-3" />}>
              New
            </Button>
          </div>
          {presets.length === 0 ? (
            <p className="text-xs text-muted-foreground py-4 text-center rounded-lg border border-dashed border-border">
              No presets saved yet.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-[360px] overflow-y-auto orca-scroll pr-0.5">
              {presets.map((p) => {
                const selected = p.id === editingId;
                return (
                  <div
                    key={p.id}
                    className={cn(
                      'rounded-lg border p-2.5 flex items-start justify-between gap-2 transition-colors',
                      selected
                        ? 'bg-card border-ring/50'
                        : 'bg-surface/50 border-border hover-surface',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => startEdit(p)}
                      className="text-left min-w-0 flex-1 space-y-0.5 cursor-pointer"
                    >
                      <div className="text-xs font-medium text-foreground truncate">{p.name}</div>
                      <div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                        <Badge variant={p.kind === 'plan' ? 'ai' : 'neutral'}>{p.kind}</Badge>
                        <span className="truncate">{p.agent}</span>
                      </div>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onDeletePreset(p.id)}
                      aria-label={`Delete preset ${p.name}`}
                      className="p-1 rounded text-muted-foreground hover:text-destructive cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Preset Editor */}
        <div className="space-y-3 border-t md:border-t-0 md:border-l border-border pt-3 md:pt-0 md:pl-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground">
              {editingId ? 'Edit Preset' : 'Create Preset'}
            </span>
            <SegmentedControl<'task' | 'plan'>
              size="sm"
              value={kind}
              onChange={setKind}
              options={[
                { value: 'task', label: 'Task' },
                { value: 'plan', label: 'Plan' },
              ]}
            />
          </div>

          <div>
            <label className={LABEL_CLASS} htmlFor="preset-name">
              Preset Name *
            </label>
            <input
              id="preset-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Claude Sonnet Implementer"
              className={INPUT_CLASS}
              maxLength={100}
            />
          </div>

          <div>
            <label className={LABEL_CLASS}>
              AI Provider & Model (max claude-sonnet-5-5)
            </label>
            <AiProviderModelPicker
              variant="field"
              providerId={agent}
              onProviderChange={(next) => {
                setAgent(next);
                handleModelChange('');
              }}
              model={model}
              onModelChange={handleModelChange}
              allowHostDefaultModel={true}
              modelFilter={(m) => isModelWithinCeiling(m.id)}
            />
          </div>

          {ceilingWarning && (
            <p className="text-[11px] text-warning">{ceilingWarning}</p>
          )}

          {kind === 'plan' && (
            <SubAgentsEditor
              subs={presetSubs}
              onSubsChange={setPresetSubs}
              maxParallel={maxParallel}
              onMaxParallelChange={setMaxParallel}
              defaultAgent={agent}
            />
          )}

          <div>
            <label className={LABEL_CLASS} htmlFor="preset-template">
              Prompt Template
            </label>
            <textarea
              id="preset-template"
              rows={5}
              value={promptTemplate}
              onChange={(e) => setPromptTemplate(e.target.value)}
              placeholder="Supports {{plan.title}}, {{plan.summary}}, {{task.title}}, {{task.description}}, {{task.id}}"
              className={cn(INPUT_CLASS, 'font-mono text-[11.5px] leading-relaxed')}
            />
            <p className="text-[10.5px] text-muted-foreground mt-1">
              Variables: <code>{'{{plan.title}}'}</code>, <code>{'{{plan.summary}}'}</code>,{' '}
              <code>{'{{task.title}}'}</code>, <code>{'{{task.description}}'}</code>,{' '}
              <code>{'{{task.id}}'}</code>
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            {editingId && (
              <Button size="sm" variant="ghost" onClick={resetForm}>
                Cancel Edit
              </Button>
            )}
            <Button
              size="sm"
              variant="primary"
              loading={busy}
              disabled={!name.trim() || !isModelWithinCeiling(model)}
              onClick={() => void handleSave()}
            >
              {editingId ? 'Update Preset' : 'Save Preset'}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Run Plan / Run Task Modal                                               */
/* -------------------------------------------------------------------------- */

export type RunSurface = 'agent-session' | 'terminal';

export interface SubAgentDraft {
  key: string;
  role: string;
  agent: string;
  model: string;
}

const MAX_PARALLEL_LIMIT = 20;

export const newSubAgentDraft = (agent = 'claude'): SubAgentDraft => ({
  key: `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
  role: '',
  agent,
  model: sanitizeModelForCeiling(getAgentLaunchDefault(agent).model || '') || '',
});

export const draftsFromSubAgents = (subs: ForkSubAgentSpec[] | undefined): SubAgentDraft[] =>
  (subs ?? []).map((s) => ({
    ...newSubAgentDraft(s.agent),
    role: s.role,
    model: sanitizeModelForCeiling(s.model ?? '') || '',
  }));

export const subAgentsFromDrafts = (drafts: SubAgentDraft[]): ForkSubAgentSpec[] =>
  drafts
    .filter((d) => d.agent.trim())
    .map((d) => ({
      role: d.role.trim() || 'general',
      agent: d.agent.trim(),
      ...(d.model.trim() ? { model: sanitizeModelForCeiling(d.model) } : {}),
    }));

export const parseMaxParallel = (value: string): number | null => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n >= 1 && n <= MAX_PARALLEL_LIMIT ? n : null;
};

/** The sub-agents a plan run may start (role, provider, model) and how many run at once. */
function SubAgentsEditor({
  subs,
  onSubsChange,
  maxParallel,
  onMaxParallelChange,
  defaultAgent,
}: {
  subs: SubAgentDraft[];
  onSubsChange: (next: SubAgentDraft[]) => void;
  maxParallel: string;
  onMaxParallelChange: (next: string) => void;
  defaultAgent: string;
}) {
  const update = (key: string, change: Partial<SubAgentDraft>) =>
    onSubsChange(subs.map((s) => (s.key === key ? { ...s, ...change } : s)));
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className={LABEL_CLASS}>Sub-agents allowed</span>
        <Button
          size="xs"
          variant="ghost"
          icon={<Plus className="w-3 h-3" />}
          onClick={() => onSubsChange([...subs, newSubAgentDraft(defaultAgent)])}
        >
          Add sub-agent
        </Button>
      </div>
      {subs.length === 0 && (
        <p className="text-[10.5px] text-muted-foreground">
          No sub-agents: the main agent implements the tasks itself.
        </p>
      )}
      {subs.map((s) => (
        <div
          key={s.key}
          className="grid grid-cols-1 sm:grid-cols-[120px_1fr_auto] items-start gap-2 rounded-lg border border-border bg-surface/50 p-2"
        >
          <input
            value={s.role}
            onChange={(e) => update(s.key, { role: e.target.value })}
            placeholder="Role, e.g. backend"
            aria-label="Sub-agent role"
            className={INPUT_CLASS}
          />
          <AiProviderModelPicker
            variant="field"
            providerId={s.agent}
            onProviderChange={(next) =>
              update(s.key, {
                agent: next,
                model: sanitizeModelForCeiling(getAgentLaunchDefault(next).model || '') || '',
              })
            }
            model={s.model}
            onModelChange={(m) => update(s.key, { model: m })}
            allowHostDefaultModel={true}
            modelFilter={(m) => isModelWithinCeiling(m.id)}
          />
          <button
            type="button"
            onClick={() => onSubsChange(subs.filter((x) => x.key !== s.key))}
            aria-label="Remove sub-agent"
            className="p-1.5 rounded text-muted-foreground hover:text-destructive cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
      <div className="flex items-center gap-2">
        <label className={cn(LABEL_CLASS, 'mb-0')} htmlFor="sub-max-parallel">
          Workers at once (1–{MAX_PARALLEL_LIMIT})
        </label>
        <input
          id="sub-max-parallel"
          type="number"
          min={1}
          max={MAX_PARALLEL_LIMIT}
          value={maxParallel}
          aria-invalid={parseMaxParallel(maxParallel) === null}
          onChange={(e) => onMaxParallelChange(e.target.value)}
          className={cn(INPUT_CLASS, 'max-w-[90px]')}
        />
      </div>
    </div>
  );
}

export interface RunLaunchPayload {
  agent: string;
  model: string;
  effort?: string;
  mode?: string;
  presetId: string | null;
  prompt: string;
  surface: RunSurface;
  task: ForkPlanTask | null;
}

export function RunPlanModal({
  open,
  plan,
  task,
  sidecar,
  presets,
  initialPresetId,
  initialAgent,
  taskWorkspaces,
  worktreeWarning,
  busy,
  error,
  onClose,
  onLaunch,
}: {
  open: boolean;
  plan: ForkPlanDetail | null;
  task: ForkPlanTask | null;
  sidecar: ForkPlanSidecar;
  presets: ForkAgentPreset[];
  initialPresetId?: string | null;
  initialAgent?: string | null;
  /** Each task's repo workspace for a multi-repo plan, named in the plan prompt. */
  taskWorkspaces?: ForkTaskWorkspaces;
  /** Shown when the plan has no worktree and the run falls back to another one. */
  worktreeWarning?: string | null;
  busy: boolean;
  error?: string | null;
  onClose: () => void;
  onLaunch: (payload: RunLaunchPayload) => Promise<void>;
}) {
  const kind: 'plan' | 'task' = task ? 'task' : 'plan';
  const matchingPresets = useMemo(
    () => presets.filter((p) => p.kind === kind),
    [presets, kind],
  );

  const [presetId, setPresetId] = useState<string>('');
  const [agent, setAgent] = useState<string>('claude');
  const [model, setModel] = useState<string>('claude-sonnet-5-5');
  const [effort, setEffort] = useState<string>('medium');
  const [mode, setMode] = useState<string>('');
  const [surface, setSurface] = useState<RunSurface>('agent-session');
  const [prompt, setPrompt] = useState<string>('');
  const [promptEdited, setPromptEdited] = useState(false);
  const [subs, setSubs] = useState<SubAgentDraft[]>([]);
  const [maxParallel, setMaxParallel] = useState('2');
  const parallelValue = parseMaxParallel(maxParallel);

  const runCatalog = useAiCatalog({ activeProvider: agent, selectedModel: model || undefined });
  const runModels = runCatalog.modelsByProvider[agent];
  const runEffort = useMemo(() => {
    const m = (runModels ?? []).find((x) => x.id === model) ?? (runModels ?? []).find((x) => x.isDefault);
    return deriveEffortState(m, surface === 'terminal' ? 'terminal' : 'chat');
  }, [runModels, model, surface]);

  const interpolateFor = useCallback(
    (selectedPreset: ForkAgentPreset | undefined): string => {
      if (!plan) return '';
      const filled = selectedPreset?.promptTemplate?.trim()
        ? fillPromptTemplate(selectedPreset.promptTemplate, {
            'plan.title': plan.title,
            'plan.summary': plan.summary,
            'task.title': task?.title ?? '',
            'task.description': task?.description ?? '',
            'task.id': task?.id ?? '',
          })
        : '';
      if (task) return filled || buildDefaultTaskPrompt(plan, task);
      // A whole-plan run is an orchestrator: the template only adds instructions to it.
      return buildDefaultPlanPrompt(plan, {
        subAgents: subAgentsFromDrafts(subs),
        maxParallel: parallelValue ?? 2,
        instructions: filled,
        taskWorkspaces,
      });
    },
    [plan, task, subs, parallelValue, taskWorkspaces],
  );

  // The prompt follows the preset and sub-agent list until the user edits the text by hand.
  useEffect(() => {
    if (!open || !plan || promptEdited) return;
    setPrompt(interpolateFor(presets.find((p) => p.id === presetId)));
  }, [open, plan, promptEdited, interpolateFor, presets, presetId]);

  useEffect(() => {
    if (!open || !plan) return;
    const defaultId =
      initialPresetId ??
      (task ? sidecar.taskPresetIds[task.id] : undefined) ??
      sidecar.defaultPresetId ??
      '';
    const found = presets.find((p) => p.id === defaultId);
    setPresetId(found ? found.id : '');
    const nextAgent = initialAgent || found?.agent || 'claude';
    setAgent(nextAgent);
    // Preset model wins; otherwise the agent's saved default, then the ceiling model.
    setModel(
      sanitizeModelForCeiling(
        found?.model || getAgentLaunchDefault(nextAgent).model || 'claude-sonnet-5-5'
      ) || 'claude-sonnet-5-5'
    );
    setSurface('agent-session');
    setPromptEdited(false);
    // Sub-agents default to a single worker on the main agent's provider.
    setSubs(
      found?.subAgents?.length ? draftsFromSubAgents(found.subAgents) : [newSubAgentDraft(nextAgent)],
    );
    setMaxParallel(String(found?.maxParallel ?? 2));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, plan?.id, task?.id]);

  const handlePresetChange = (nextId: string) => {
    setPresetId(nextId);
    setPromptEdited(false);
    const found = presets.find((p) => p.id === nextId);
    if (found) {
      setAgent(found.agent || 'claude');
      setModel(sanitizeModelForCeiling(found.model || 'claude-sonnet-5-5') || 'claude-sonnet-5-5');
      if (found.kind === 'plan') {
        setSubs(
          found.subAgents?.length
            ? draftsFromSubAgents(found.subAgents)
            : [newSubAgentDraft(found.agent || 'claude')],
        );
        setMaxParallel(String(found.maxParallel ?? 2));
      }
    }
  };

  const ceilingInvalid = !isModelWithinCeiling(model);
  const subsInvalid = !task && (parallelValue === null || subs.some((s) => !s.agent.trim()));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={task ? `Run Task: ${task.title}` : `Run Plan: ${plan?.title ?? ''}`}
      subtitle={task ? `Task ${task.id}` : plan ? `Plan ${plan.id}` : undefined}
      maxWidthClass="max-w-2xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!prompt.trim() || ceilingInvalid || subsInvalid}
            icon={<Play className="w-3.5 h-3.5" />}
            onClick={() =>
              void onLaunch({
                agent: agent.trim() || 'claude',
                model: sanitizeModelForCeiling(model),
                ...(effort && runEffort.choices.some((c) => c.id === effort) ? { effort } : {}),
                ...(mode ? { mode } : {}),
                presetId: presetId || null,
                prompt: prompt.trim(),
                surface,
                task,
              })
            }
          >
            Launch in Workbench
          </Button>
        </>
      }
    >
      <ModalAlert error={error} />
      <div className="space-y-3.5">
        {worktreeWarning && (
          <div
            role="alert"
            className="text-[11.5px] text-warning bg-warning/10 border border-warning/25 rounded-[10px] px-3 py-2"
          >
            {worktreeWarning}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className={LABEL_CLASS} htmlFor="run-preset">
              Preset
            </label>
            <select
              id="run-preset"
              value={presetId}
              onChange={(e) => handlePresetChange(e.target.value)}
              className={INPUT_CLASS}
            >
              <option value="">Default template</option>
              {matchingPresets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.agent})
                </option>
              ))}
              {presets
                .filter((p) => p.kind !== kind)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.kind} · {p.agent})
                  </option>
                ))}
            </select>
          </div>

        {/* Launch Mode: Chat vs CLI Terminal (prominent at top) */}
        <div className="space-y-1.5">
          <span className={LABEL_CLASS}>Launch Mode</span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setSurface('agent-session')}
              className={cn(
                'flex items-center gap-2.5 p-2.5 rounded-[10px] border text-left transition-all cursor-pointer',
                surface === 'agent-session'
                  ? 'border-ai-action bg-ai-action/12 ring-1 ring-ai-action/35 text-foreground'
                  : 'border-border bg-surface/50 text-muted-foreground hover:text-foreground hover:bg-surface'
              )}
            >
              <Sparkles className="w-4 h-4 text-ai-action shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">Agent Chat</div>
                <div className="text-[10.5px] text-muted-foreground truncate">
                  Structured turns &amp; auto-send
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setSurface('terminal')}
              className={cn(
                'flex items-center gap-2.5 p-2.5 rounded-[10px] border text-left transition-all cursor-pointer',
                surface === 'terminal'
                  ? 'border-ai-action bg-ai-action/12 ring-1 ring-ai-action/35 text-foreground'
                  : 'border-border bg-surface/50 text-muted-foreground hover:text-foreground hover:bg-surface'
              )}
            >
              <Terminal className="w-4 h-4 text-foreground shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">Agent CLI (Terminal)</div>
                <div className="text-[10.5px] text-muted-foreground truncate">
                  Interactive TUI in remote PTY
                </div>
              </div>
            </button>
          </div>
        </div>

        <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={LABEL_CLASS}>AI Provider &amp; Model (Remote Host)</label>
            <AiProviderModelPicker
              variant="field"
              providerId={agent}
              onProviderChange={(next) => {
                setAgent(next);
                setModel(sanitizeModelForCeiling(getAgentLaunchDefault(next).model));
              }}
              model={model}
              onModelChange={setModel}
              allowHostDefaultModel={true}
            />
          </div>

          <div>
            <label className={LABEL_CLASS}>Mode &amp; Permissions</label>
            <AiModeDropdown
              variant="field"
              providerId={agent}
              surface={surface === 'terminal' ? 'terminal' : 'chat'}
              mode={mode}
              onModeChange={setMode}
            />
          </div>
        </div>
        </div>

        {runEffort.choices.length > 0 && (
          <AiEffortSlider
            variant="inline"
            value={effort}
            onChange={setEffort}
            choices={runEffort.choices}
            defaultValue={runEffort.defaultEffort}
          />
        )}

        {!task && (
          <SubAgentsEditor
            subs={subs}
            onSubsChange={setSubs}
            maxParallel={maxParallel}
            onMaxParallelChange={setMaxParallel}
            defaultAgent={agent}
          />
        )}

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-medium text-muted-foreground" htmlFor="run-prompt">
              Interpolated Prompt
            </label>
            <Button
              size="xs"
              variant="ghost"
              icon={<RotateCcw className="w-3 h-3" />}
              onClick={() => {
                setPromptEdited(false);
                setPrompt(interpolateFor(presets.find((p) => p.id === presetId)));
              }}
            >
              Reset
            </Button>
          </div>
          <textarea
            id="run-prompt"
            rows={10}
            value={prompt}
            onChange={(e) => {
              setPromptEdited(true);
              setPrompt(e.target.value);
            }}
            className={cn(INPUT_CLASS, 'font-mono text-[11.5px] leading-relaxed')}
          />
        </div>
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. Create Worktree Modal                                                   */
/* -------------------------------------------------------------------------- */

const BRANCH_TYPES = ['feat', 'fix', 'chore', 'refactor', 'docs'] as const;

export function CreateWorktreeModal({
  open,
  plan,
  repos,
  defaultRepoId,
  missingRepoIds = [],
  busy,
  error,
  onClose,
  onCreate,
}: {
  open: boolean;
  error?: string | null;
  plan: ForkPlanDetail | null;
  repos: RepoSummary[];
  defaultRepoId: string | null;
  /** Plan repos that still lack a plan worktree; offered for creation alongside the chosen repo. */
  missingRepoIds?: string[];
  busy: boolean;
  onClose: () => void;
  onCreate: (args: {
    repoId: string;
    branch: string;
    baseBranch?: string;
    alsoRepoIds?: string[];
  }) => Promise<boolean>;
}) {
  const [branchType, setBranchType] = useState<(typeof BRANCH_TYPES)[number]>('feat');
  const [branch, setBranch] = useState('');
  const [repoId, setRepoId] = useState('');
  const [baseBranch, setBaseBranch] = useState('');
  const [alsoOthers, setAlsoOthers] = useState(true);

  useEffect(() => {
    if (!open || !plan) return;
    setBranchType('feat');
    setBranch(`feat/${plan.id}`);
    setRepoId(defaultRepoId || repos[0]?.id || '');
    setBaseBranch('');
    setAlsoOthers(true);
  }, [open, plan, defaultRepoId, repos]);

  const otherMissingRepoIds = missingRepoIds.filter((id) => id !== repoId);
  const otherMissingLabels = otherMissingRepoIds.map((id) => {
    const r = repos.find((x) => x.id === id);
    return r?.displayName || r?.name || id;
  });

  const handleTypeChange = (nextType: (typeof BRANCH_TYPES)[number]) => {
    setBranchType(nextType);
    if (plan) {
      setBranch(`${nextType}/${plan.id}`);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create Plan Worktree"
      subtitle={plan ? `Branch and worktree linked to ${plan.id}` : undefined}
      maxWidthClass="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!repoId || !branch.trim()}
            icon={<GitBranch className="w-3.5 h-3.5" />}
            onClick={() =>
              void (async () => {
                const ok = await onCreate({
                  repoId,
                  branch: branch.trim(),
                  ...(baseBranch.trim() ? { baseBranch: baseBranch.trim() } : {}),
                  ...(alsoOthers && otherMissingRepoIds.length > 0
                    ? { alsoRepoIds: otherMissingRepoIds }
                    : {}),
                });
                if (ok) onClose();
              })()
            }
          >
            {alsoOthers && otherMissingRepoIds.length > 0
              ? `Create ${otherMissingRepoIds.length + 1} Worktrees`
              : 'Create Worktree'}
          </Button>
        </>
      }
    >
      <ModalAlert error={error} />
      <div className="space-y-3.5">
        <div>
          <label className={LABEL_CLASS} htmlFor="wt-repo">
            Repository *
          </label>
          <select
            id="wt-repo"
            value={repoId}
            onChange={(e) => setRepoId(e.target.value)}
            className={INPUT_CLASS}
          >
            {repos.length === 0 && <option value="">No repositories available</option>}
            {repos.map((r) => (
              <option key={r.id} value={r.id}>
                {r.displayName || r.name}
              </option>
            ))}
          </select>
          {otherMissingRepoIds.length > 0 && (
            <label className="mt-2 flex items-start gap-2 text-[11.5px] text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={alsoOthers}
                onChange={(e) => setAlsoOthers(e.target.checked)}
                className="mt-0.5 rounded border-border"
              />
              <span>
                Also create this branch in the other plan repos without a worktree:{' '}
                <span className="text-foreground">{otherMissingLabels.join(', ')}</span>
              </span>
            </label>
          )}
        </div>

        <div>
          <span className={LABEL_CLASS}>Branch Prefix</span>
          <div className="flex flex-wrap gap-1.5">
            {BRANCH_TYPES.map((bt) => (
              <button
                key={bt}
                type="button"
                onClick={() => handleTypeChange(bt)}
                className={cn(
                  'px-2.5 py-1 rounded-md border text-xs font-mono transition-colors cursor-pointer',
                  branchType === bt
                    ? 'bg-card border-ring/50 text-foreground font-medium'
                    : 'bg-surface/60 border-border text-muted-foreground hover-surface',
                )}
              >
                {bt}/
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className={LABEL_CLASS} htmlFor="wt-branch">
            Branch Name *
          </label>
          <input
            id="wt-branch"
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            placeholder="feat/my-plan-id"
            className={cn(INPUT_CLASS, 'font-mono')}
          />
        </div>

        <div>
          <label className={LABEL_CLASS} htmlFor="wt-base">
            Base Branch (optional)
          </label>
          <input
            id="wt-base"
            value={baseBranch}
            onChange={(e) => setBaseBranch(e.target.value)}
            placeholder="Inherit repository default"
            className={cn(INPUT_CLASS, 'font-mono')}
          />
          {alsoOthers && otherMissingRepoIds.length > 0 && (
            <p className="mt-1 text-[11px] text-muted-foreground">
              Applies to the selected repository; the other repos use their default base.
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* 6. Archive Plan Confirm Modal                                              */
/* -------------------------------------------------------------------------- */

export function ArchivePlanModal({
  open,
  plan,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  open: boolean;
  plan: ForkPlanDetail | null;
  busy: boolean;
  error?: string | null;
  onClose: () => void;
  onConfirm: () => Promise<boolean>;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Archive Plan"
      subtitle={plan?.title}
      maxWidthClass="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={busy}
            icon={<Archive className="w-3.5 h-3.5" />}
            onClick={() =>
              void (async () => {
                const ok = await onConfirm();
                if (ok) onClose();
              })()
            }
          >
            Archive Plan
          </Button>
        </>
      }
    >
      <ModalAlert error={error} />
      <p className="text-xs text-muted-foreground leading-relaxed">
        Archive <span className="font-semibold text-foreground">{plan?.title}</span>? Archived plans
        are hidden from the default list until <span className="text-foreground">Show archived</span>{' '}
        is enabled.
      </p>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* 7. Evidence Prompt (move to Done)                                          */
/* -------------------------------------------------------------------------- */

/**
 * Asks for the structured evidence the host requires to close a work item (orca-util's
 * completion gate) when a board drop or status change moves a task to Done without any.
 */
export function EvidencePromptModal({
  task,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  task: ForkPlanTask | null;
  busy: boolean;
  error?: string | null;
  onClose: () => void;
  onSubmit: (entry: string) => Promise<boolean>;
}) {
  const [entry, setEntry] = useState('');
  useEffect(() => {
    if (task) setEntry('');
  }, [task?.id]);

  const trimmed = entry.trim();
  const valid = isStructuredEvidence(trimmed);
  const submit = async () => {
    if (!valid || busy) return;
    if (await onSubmit(trimmed)) onClose();
  };

  return (
    <Modal
      open={task !== null}
      onClose={onClose}
      blockClose={busy}
      title="Mark task done"
      subtitle={task?.title}
      maxWidthClass="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={!valid} onClick={() => void submit()}>
            Mark Done
          </Button>
        </>
      }
    >
      <ModalAlert error={error} />
      <label className={LABEL_CLASS} htmlFor="evidence-prompt-entry">
        Evidence
      </label>
      <input
        id="evidence-prompt-entry"
        autoFocus
        value={entry}
        onChange={(e) => setEntry(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void submit();
          }
        }}
        placeholder="pnpm test -> exit 0"
        className={INPUT_CLASS}
      />
      <p className="mt-2 text-[11px] text-muted-foreground leading-snug">{EVIDENCE_HINT}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button size="xs" variant="outline" onClick={() => setEntry('manual: ')}>
          manual: …
        </Button>
      </div>
    </Modal>
  );
}
