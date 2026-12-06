import React, { useEffect, useState } from 'react';
import {
  Clock,
  FileJson,
  History,
  Play,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { RepoSummary } from '@/rpc';
import { forkApi } from '@/rpc';
import { Badge, Button, EmptyState, LoadingState, Modal } from '@/components/ui';
import {
  extractErrorMessage,
  parseWorkflowTemplate,
  type ForkWorkflowTemplate,
  type ForkWorkflowVersion,
  type OrchestraTerminal,
} from './types';
import { WORKFLOW_GALLERY_TEMPLATES } from './workflowTemplates';

/* ------------------------- From Template Gallery ------------------------- */

export interface TemplateGalleryModalProps {
  open: boolean;
  onClose: () => void;
  defaultProjectIds: string[];
  onPickTemplate: (template: ForkWorkflowTemplate) => void;
}

export function TemplateGalleryModal({
  open,
  onClose,
  defaultProjectIds,
  onPickTemplate,
}: TemplateGalleryModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Starter Workflow Templates"
      subtitle="Choose a desktop blueprint to customize and save"
      maxWidthClass="max-w-2xl"
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {WORKFLOW_GALLERY_TEMPLATES.map((entry) => {
          const preview = entry.build(defaultProjectIds);
          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => {
                onPickTemplate(preview);
                onClose();
              }}
              className="text-left rounded-xl border border-border bg-card/70 hover:bg-card hover:border-ring/50 p-4 space-y-2 transition-all cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Sparkles className="w-3.5 h-3.5 text-ai-action shrink-0" />
                  <span className="text-xs font-semibold text-foreground truncate">
                    {entry.name}
                  </span>
                </div>
                <Badge variant="outline" className="orca-tabular shrink-0">
                  {preview.nodes.length} steps
                </Badge>
              </div>
              <p className="text-[11px] font-medium text-ai-action/90">{entry.tagline}</p>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                {entry.description}
              </p>
              {preview.inputs && preview.inputs.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-1">
                  {preview.inputs.map((inp) => (
                    <Badge key={inp.name} variant="neutral" className="font-mono text-[10px]">
                      input.{inp.name}
                    </Badge>
                  ))}
                </div>
              )}
            </button>
          );
        })}
      </div>
    </Modal>
  );
}

/* --------------------------- Run Workflow Modal --------------------------- */

export interface RunWorkflowModalProps {
  open: boolean;
  template: ForkWorkflowTemplate | null;
  repos: RepoSummary[];
  terminals: OrchestraTerminal[];
  defaultCoordinator: string;
  busy: boolean;
  onClose: () => void;
  onStart: (params: {
    templateId: string;
    coordinator: string;
    projectId?: string;
    objective?: string;
    inputs: Record<string, string>;
  }) => Promise<void>;
}

export function RunWorkflowModal({
  open,
  template,
  repos,
  terminals,
  defaultCoordinator,
  busy,
  onClose,
  onStart,
}: RunWorkflowModalProps) {
  const [coordinator, setCoordinator] = useState(defaultCoordinator);
  const [projectId, setProjectId] = useState('');
  const [objective, setObjective] = useState('');
  const [inputs, setInputs] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open || !template) return;
    setCoordinator(defaultCoordinator);
    setProjectId(template.projectIds?.[0] ?? repos[0]?.id ?? '');
    setObjective('');
    const init: Record<string, string> = {};
    for (const inp of template.inputs ?? []) {
      init[inp.name] = inp.default ?? '';
    }
    setInputs(init);
  }, [open, template, defaultCoordinator, repos]);

  if (!template) return null;

  const boundRepos =
    template.projectIds && template.projectIds.length > 0
      ? repos.filter((r) => template.projectIds?.includes(r.id))
      : repos;
  const projectOptions = boundRepos.length > 0 ? boundRepos : repos;

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={`Run "${template.name}"`}
      subtitle="Configure coordinator, target project, and workflow inputs"
      maxWidthClass="max-w-lg"
      footer={
        <>
          <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            loading={busy}
            onClick={() =>
              void onStart({
                templateId: template.id,
                coordinator,
                projectId: projectId || undefined,
                objective: objective.trim() || undefined,
                inputs,
              })
            }
            icon={<Play className="w-3.5 h-3.5" />}
          >
            Start Run
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {/* Coordinator */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-foreground">Coordinator Terminal</label>
          <select
            value={coordinator}
            onChange={(e) => setCoordinator(e.target.value)}
            className="w-full rounded-lg bg-input border border-border px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
          >
            <option value="">Automatic (hidden terminal)</option>
            {coordinator && !terminals.some((t) => t.handle === coordinator) && (
              <option value={coordinator}>{coordinator}</option>
            )}
            {terminals.map((term) => (
              <option key={term.handle} value={term.handle}>
                {term.title}
                {term.branch ? ` [${term.branch}]` : ''} · {term.handle}
              </option>
            ))}
          </select>
          <p className="text-[11px] text-muted-foreground">
            Leave Automatic to spawn a hidden coordinator terminal in the chosen project workspace.
          </p>
        </div>

        {/* Project */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-foreground">Target Project</label>
          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="w-full rounded-lg bg-input border border-border px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
          >
            {projectOptions.length === 0 && <option value="">Default workspace</option>}
            {projectOptions.map((repo) => (
              <option key={repo.id} value={repo.id}>
                {repo.displayName || repo.name} ({repo.path})
              </option>
            ))}
          </select>
        </div>

        {/* Objective */}
        <div className="space-y-1.5">
          <label className="flex items-center justify-between text-xs font-medium text-foreground">
            <span>Run Objective</span>
            <span className="text-[10.5px] font-normal text-muted-foreground">Optional</span>
          </label>
          <input
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            placeholder={`Default: ${template.name}`}
            className="w-full rounded-lg bg-input border border-border px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
          />
        </div>

        {/* Workflow Inputs */}
        {template.inputs && template.inputs.length > 0 && (
          <div className="space-y-3 pt-2 border-t border-border">
            <span className="text-xs font-semibold text-foreground">Workflow Inputs</span>
            {template.inputs.map((inp) => (
              <div key={inp.name} className="space-y-1">
                <label className="flex items-center justify-between text-xs font-medium text-foreground">
                  <span>{inp.label || inp.name}</span>
                  <span className="font-mono text-[10.5px] text-muted-foreground">
                    {`{{input.${inp.name}}}`}
                  </span>
                </label>
                <input
                  value={inputs[inp.name] ?? ''}
                  onChange={(e) =>
                    setInputs((prev) => ({ ...prev, [inp.name]: e.target.value }))
                  }
                  placeholder={inp.default || `Value for ${inp.name}…`}
                  className="w-full rounded-lg bg-input border border-border px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

/* --------------------------- Import JSON Modal ---------------------------- */

export interface ImportWorkflowModalProps {
  open: boolean;
  onClose: () => void;
  onImport: (template: ForkWorkflowTemplate) => void;
}

export function ImportWorkflowModal({ open, onClose, onImport }: ImportWorkflowModalProps) {
  const [rawJson, setRawJson] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const handleImport = () => {
    try {
      const parsed: unknown = JSON.parse(rawJson);
      const tpl = parseWorkflowTemplate(parsed);
      if (!tpl) {
        setErr('JSON does not contain a valid workflow template (requires id, name, nodes, edges).');
        return;
      }
      setErr(null);
      onImport({ ...tpl, updatedAt: Date.now() });
      setRawJson('');
      onClose();
    } catch (e) {
      setErr(extractErrorMessage(e, 'Invalid JSON syntax'));
    }
  };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setRawJson(text);
      setErr(null);
    } catch (readErr) {
      setErr(extractErrorMessage(readErr, 'Failed to read file'));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import Workflow JSON"
      subtitle="Paste exported workflow JSON or select a .json file"
      maxWidthClass="max-w-xl"
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!rawJson.trim()}
            onClick={handleImport}
            icon={<FileJson className="w-3.5 h-3.5" />}
          >
            Import Workflow
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface border border-border text-xs font-medium text-foreground hover:bg-muted cursor-pointer">
          <Upload className="w-3.5 h-3.5" />
          <span>Load from .json file</span>
          <input type="file" accept=".json,application/json" onChange={handleFile} className="hidden" />
        </label>

        <textarea
          rows={10}
          value={rawJson}
          onChange={(e) => setRawJson(e.target.value)}
          placeholder='{"id": "my-workflow", "name": "My Workflow", "nodes": [...], "edges": [...]}'
          className="w-full rounded-xl bg-input border border-border p-3 text-[11.5px] font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
        />

        {err && (
          <p className="text-xs text-destructive bg-destructive/10 border border-destructive/25 rounded-lg px-3 py-2">
            {err}
          </p>
        )}
      </div>
    </Modal>
  );
}

/* ------------------------- Version History Modal -------------------------- */

export interface VersionHistoryModalProps {
  open: boolean;
  templateId: string | null;
  templateName: string;
  onClose: () => void;
  onRestore: (template: ForkWorkflowTemplate) => void;
}

export function VersionHistoryModal({
  open,
  templateId,
  templateName,
  onClose,
  onRestore,
}: VersionHistoryModalProps) {
  const [versions, setVersions] = useState<ForkWorkflowVersion[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !templateId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void forkApi.orchestra
      .templateVersions(templateId)
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res) ? res : [];
        const parsed: ForkWorkflowVersion[] = [];
        for (const entry of list) {
          const tpl = parseWorkflowTemplate(entry.template);
          if (tpl) {
            parsed.push({ savedAt: Number(entry.savedAt) || 0, template: tpl });
          }
        }
        setVersions(parsed);
      })
      .catch((err) => {
        if (!cancelled) setError(extractErrorMessage(err, 'Failed to load version history'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, templateId]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Version History — ${templateName}`}
      subtitle="Up to 20 saved snapshots; restore loads into the editor (save to persist)"
      maxWidthClass="max-w-lg"
    >
      {loading ? (
        <LoadingState compact label="Loading saved snapshots…" />
      ) : error ? (
        <p className="text-xs text-destructive">{error}</p>
      ) : versions.length === 0 ? (
        <EmptyState
          compact
          icon={<History className="w-5 h-5" />}
          title="No saved versions yet"
          description="Save this workflow to record version snapshots."
        />
      ) : (
        <div className="space-y-2">
          {versions.map((v, idx) => (
            <div
              key={`${v.savedAt}-${idx}`}
              className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card/70 px-3.5 py-2.5"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <Clock className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>{new Date(v.savedAt).toLocaleString()}</span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {v.template.name} · {v.template.nodes.length} steps · {v.template.edges.length}{' '}
                  connections
                </p>
              </div>
              <Button
                size="xs"
                variant="secondary"
                onClick={() => {
                  onRestore({ ...v.template, updatedAt: Date.now() });
                  onClose();
                }}
                icon={<RotateCcw className="w-3 h-3" />}
              >
                Restore
              </Button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
