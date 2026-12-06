import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FolderGit2,
  History,
  LayoutGrid,
  Link2,
  Play,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Workflow,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { useWorkspaceStore } from '@/state';
import { Badge, Button, EmptyState, IconButton, cn } from '@/components/ui';
import {
  FORK_SWITCH_OTHERWISE,
  edgeLabel,
  extractErrorMessage,
  stepDisplayName,
  type ForkStepType,
  type ForkWorkflowEdge,
  type ForkWorkflowNode,
  type ForkWorkflowTemplate,
  type OrchestraTerminal,
} from './types';
import {
  STEP_META_BY_TYPE,
  STEP_TYPE_CATALOG,
  autoLayoutNodes,
  createDefaultNode,
  generateUniqueId,
  validateWorkflowTemplate,
} from './workflowTemplates';
import { WorkflowInspector } from './WorkflowInspector';
import {
  ImportWorkflowModal,
  RunWorkflowModal,
  TemplateGalleryModal,
  VersionHistoryModal,
} from './WorkflowModals';

export interface WorkflowDesignerModeProps {
  templates: ForkWorkflowTemplate[];
  terminals: OrchestraTerminal[];
  coordinator: string;
  onTemplatesChanged: () => Promise<void>;
  onRunStarted: (startedRun: unknown) => Promise<void>;
}

const NODE_W = 210;
const NODE_H = 74;

export function WorkflowDesignerMode({
  templates,
  terminals,
  coordinator,
  onTemplatesChanged,
  onRunStarted,
}: WorkflowDesignerModeProps) {
  const repos = useWorkspaceStore((s) => s.repos);

  const [draft, setDraft] = useState<ForkWorkflowTemplate | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [runModalOpen, setRunModalOpen] = useState(false);
  const [showProblems, setShowProblems] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [zoom, setZoom] = useState(100);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const defaultProjectIds = useMemo(() => (repos[0] ? [repos[0].id] : []), [repos]);

  // Select first template on initial load if none active
  useEffect(() => {
    if (!draft && templates.length > 0) {
      setDraft(templates[0]);
      setSelectedNodeId(templates[0].nodes[0]?.id ?? null);
      setIsDirty(false);
    }
  }, [templates, draft]);

  const problems = useMemo(
    () => (draft ? validateWorkflowTemplate(draft, templates) : []),
    [draft, templates]
  );

  const updateDraft = (next: ForkWorkflowTemplate) => {
    setDraft(next);
    setIsDirty(true);
    setStatusMsg(null);
  };

  const selectSavedTemplate = (tpl: ForkWorkflowTemplate) => {
    setDraft(tpl);
    setIsDirty(false);
    setSelectedNodeId(tpl.nodes[0]?.id ?? null);
    setSelectedEdgeId(null);
    setConnectSourceId(null);
    setConfirmDelete(false);
    setStatusMsg(null);
  };

  const handleNewWorkflow = () => {
    const id = generateUniqueId(
      'wf',
      templates.map((t) => t.id)
    );
    const firstStep = createDefaultNode('task', 'step_1', { x: 40, y: 40 });
    const next: ForkWorkflowTemplate = {
      id,
      name: 'New Workflow',
      nodes: [firstStep],
      edges: [],
      projectIds: defaultProjectIds,
      updatedAt: Date.now(),
    };
    setDraft(next);
    setIsDirty(true);
    setSelectedNodeId(firstStep.id);
    setSelectedEdgeId(null);
    setConnectSourceId(null);
    setStatusMsg(null);
  };

  const handlePickGallery = (tpl: ForkWorkflowTemplate) => {
    const id = templates.some((t) => t.id === tpl.id)
      ? generateUniqueId(
          tpl.id,
          templates.map((t) => t.id)
        )
      : tpl.id;
    const copy: ForkWorkflowTemplate = {
      ...tpl,
      id,
      projectIds: tpl.projectIds && tpl.projectIds.length > 0 ? tpl.projectIds : defaultProjectIds,
      updatedAt: Date.now(),
    };
    setDraft(copy);
    setIsDirty(true);
    setSelectedNodeId(copy.nodes[0]?.id ?? null);
    setSelectedEdgeId(null);
    setStatusMsg({ kind: 'ok', text: `Loaded "${copy.name}". Save to persist.` });
  };

  const handleAddStep = (type: ForkStepType) => {
    if (!draft) return;
    const id = generateUniqueId(
      type,
      draft.nodes.map((n) => n.id)
    );
    const maxX = draft.nodes.reduce((acc, n) => Math.max(acc, n.position.x), -240);
    const anchor = draft.nodes.find((n) => n.id === selectedNodeId);
    const pos = anchor
      ? { x: anchor.position.x + 280, y: anchor.position.y }
      : { x: maxX + 280, y: 40 };
    const node = createDefaultNode(type, id, pos);
    const nextEdges = [...draft.edges];

    // If a non-end node was selected, auto-link for smooth editing
    if (anchor && anchor.type !== 'end') {
      const edgeId = generateUniqueId(
        'e',
        nextEdges.map((e) => e.id)
      );
      const isBranching =
        anchor.type === 'condition' ||
        anchor.type === 'judge' ||
        anchor.type === 'gate' ||
        anchor.type === 'switch';
      if (isBranching) {
        const usedBranches = new Set(
          nextEdges.filter((e) => e.source === anchor.id).map((e) => e.branch)
        );
        const branch =
          anchor.type === 'switch'
            ? anchor.cases.find((c) => !usedBranches.has(c.id))?.id ?? FORK_SWITCH_OTHERWISE
            : !usedBranches.has('then')
              ? 'then'
              : 'else';
        nextEdges.push({ id: edgeId, source: anchor.id, target: node.id, branch });
      } else {
        nextEdges.push({ id: edgeId, source: anchor.id, target: node.id });
      }
    }

    updateDraft({
      ...draft,
      nodes: [...draft.nodes, node],
      edges: nextEdges,
      updatedAt: Date.now(),
    });
    setSelectedNodeId(node.id);
    setSelectedEdgeId(null);
    setPaletteOpen(false);
  };

  const handleDuplicateNode = (nodeId: string) => {
    if (!draft) return;
    const orig = draft.nodes.find((n) => n.id === nodeId);
    if (!orig) return;
    const newId = generateUniqueId(
      orig.type,
      draft.nodes.map((n) => n.id)
    );
    const copy: ForkWorkflowNode = {
      ...orig,
      id: newId,
      position: { x: orig.position.x + 40, y: orig.position.y + 110 },
    };
    updateDraft({
      ...draft,
      nodes: [...draft.nodes, copy],
      updatedAt: Date.now(),
    });
    setSelectedNodeId(newId);
    setSelectedEdgeId(null);
  };

  const handleDeleteNode = (nodeId: string) => {
    if (!draft) return;
    updateDraft({
      ...draft,
      nodes: draft.nodes.filter((n) => n.id !== nodeId),
      edges: draft.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
      updatedAt: Date.now(),
    });
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
    if (connectSourceId === nodeId) setConnectSourceId(null);
  };

  const handleAutoLayout = () => {
    if (!draft) return;
    updateDraft({
      ...draft,
      nodes: autoLayoutNodes(draft.nodes, draft.edges),
      updatedAt: Date.now(),
    });
  };

  const handleCanvasNodeClick = (node: ForkWorkflowNode) => {
    if (connectSourceId && draft) {
      if (connectSourceId !== node.id) {
        const src = draft.nodes.find((n) => n.id === connectSourceId);
        if (src && src.type !== 'end') {
          const edgeId = generateUniqueId(
            'e',
            draft.edges.map((e) => e.id)
          );
          const isBranching =
            src.type === 'condition' ||
            src.type === 'judge' ||
            src.type === 'gate' ||
            src.type === 'switch';
          const branch = isBranching
            ? src.type === 'switch'
              ? src.cases[0]?.id ?? FORK_SWITCH_OTHERWISE
              : 'then'
            : undefined;
          const edge: ForkWorkflowEdge = {
            id: edgeId,
            source: src.id,
            target: node.id,
            ...(branch ? { branch } : {}),
          };
          updateDraft({
            ...draft,
            edges: [...draft.edges, edge],
            updatedAt: Date.now(),
          });
          setSelectedNodeId(null);
          setSelectedEdgeId(edgeId);
        }
      }
      setConnectSourceId(null);
      return;
    }
    setSelectedNodeId(node.id);
    setSelectedEdgeId(null);
  };

  const handleSave = async () => {
    if (!draft) return;
    if (!draft.name.trim()) {
      setStatusMsg({ kind: 'err', text: 'Enter a workflow name before saving.' });
      return;
    }
    if (!draft.projectIds || draft.projectIds.length === 0) {
      setStatusMsg({ kind: 'err', text: 'Bind at least one project before saving.' });
      setProjectsOpen(true);
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const payload = { ...draft, updatedAt: Date.now() };
      await forkApi.orchestra.saveTemplate(payload as unknown as Record<string, unknown>);
      setDraft(payload);
      setIsDirty(false);
      await onTemplatesChanged();
      setStatusMsg({ kind: 'ok', text: 'Workflow saved.' });
    } catch (err) {
      setStatusMsg({ kind: 'err', text: extractErrorMessage(err, 'Failed to save workflow') });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteWorkflow = async () => {
    if (!draft) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      window.setTimeout(() => setConfirmDelete(false), 3500);
      return;
    }
    setConfirmDelete(false);
    setBusy(true);
    setStatusMsg(null);
    try {
      const isSaved = templates.some((t) => t.id === draft.id);
      if (isSaved) {
        await forkApi.orchestra.deleteTemplate(draft.id);
        await onTemplatesChanged();
      }
      const remaining = templates.filter((t) => t.id !== draft.id);
      setDraft(remaining[0] ?? null);
      setIsDirty(false);
      setSelectedNodeId(remaining[0]?.nodes[0]?.id ?? null);
      setSelectedEdgeId(null);
    } catch (err) {
      setStatusMsg({ kind: 'err', text: extractErrorMessage(err, 'Failed to delete workflow') });
    } finally {
      setBusy(false);
    }
  };

  const handleExportJson = () => {
    if (!draft) return;
    const json = JSON.stringify(draft, null, 2);
    void navigator.clipboard?.writeText(json).catch(() => {});
    try {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${draft.id || 'workflow'}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      // Clipboard fallback already ran
    }
    setStatusMsg({ kind: 'ok', text: 'Workflow JSON copied & exported.' });
  };

  const handleStartRun = async (params: {
    templateId: string;
    coordinator: string;
    projectId?: string;
    objective?: string;
    inputs: Record<string, string>;
  }) => {
    if (!draft) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      if (isDirty) {
        await forkApi.orchestra.saveTemplate({
          ...draft,
          updatedAt: Date.now(),
        } as unknown as Record<string, unknown>);
        setIsDirty(false);
        await onTemplatesChanged();
      }
      const res = await forkApi.orchestra.startRun({
        templateId: params.templateId,
        coordinator: params.coordinator,
        projectId: params.projectId,
        objective: params.objective,
        inputs: params.inputs,
      });
      setRunModalOpen(false);
      await onRunStarted(res);
    } catch (err) {
      setStatusMsg({ kind: 'err', text: extractErrorMessage(err, 'Failed to start workflow run') });
    } finally {
      setBusy(false);
    }
  };

  // Compute SVG bounds for designer canvas
  const canvasBounds = useMemo(() => {
    if (!draft || draft.nodes.length === 0) {
      return { width: 640, height: 320, offsetX: 40, offsetY: 40 };
    }
    const PAD = 48;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of draft.nodes) {
      minX = Math.min(minX, n.position.x);
      minY = Math.min(minY, n.position.y);
      maxX = Math.max(maxX, n.position.x + NODE_W);
      maxY = Math.max(maxY, n.position.y + NODE_H);
    }
    return {
      width: Math.max(640, maxX - minX + PAD * 2),
      height: Math.max(320, maxY - minY + PAD * 2),
      offsetX: PAD - minX,
      offsetY: PAD - minY,
    };
  }, [draft]);

  const nodeMap = useMemo(
    () => new Map<string, ForkWorkflowNode>((draft?.nodes ?? []).map((n) => [n.id, n])),
    [draft]
  );

  const toggleProjectBinding = (repoId: string) => {
    if (!draft) return;
    const current = draft.projectIds ?? [];
    const next = current.includes(repoId)
      ? current.filter((id) => id !== repoId)
      : [...current, repoId];
    updateDraft({ ...draft, projectIds: next, updatedAt: Date.now() });
  };

  const scale = zoom / 100;

  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[260px_1fr_330px] divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
      {/* LEFT: Saved Workflows List */}
      <aside className="flex flex-col min-h-0 bg-sidebar/30 overflow-hidden">
        <div className="p-3 border-b border-border bg-card/55 space-y-2 shrink-0">
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="primary"
              className="flex-1"
              onClick={handleNewWorkflow}
              icon={<Plus className="w-3.5 h-3.5" />}
            >
              New Workflow
            </Button>
            <Button
              size="xs"
              variant="secondary"
              onClick={() => setGalleryOpen(true)}
              icon={<Sparkles className="w-3.5 h-3.5 text-ai-action" />}
            >
              Templates
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <Button
              size="xs"
              variant="outline"
              onClick={() => setImportOpen(true)}
              icon={<Upload className="w-3 h-3" />}
            >
              Import JSON
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={!draft}
              onClick={handleExportJson}
              icon={<Download className="w-3 h-3" />}
            >
              Export JSON
            </Button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-2.5 space-y-1.5">
          {templates.length === 0 && !draft ? (
            <EmptyState
              compact
              icon={<Workflow className="w-5 h-5" />}
              title="No saved workflows"
              description="Start from a built-in template or create a blank workflow."
              action={
                <Button size="xs" variant="primary" onClick={() => setGalleryOpen(true)}>
                  Browse Templates
                </Button>
              }
            />
          ) : (
            templates.map((tpl) => {
              const selected = draft?.id === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => selectSavedTemplate(tpl)}
                  className={cn(
                    'w-full text-left rounded-xl border p-2.5 transition-all space-y-1 cursor-pointer',
                    selected
                      ? 'bg-card border-ring/55 [box-shadow:var(--shadow-card),var(--highlight-rim)]'
                      : 'bg-card/45 border-border hover:bg-card'
                  )}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-xs font-semibold text-foreground truncate">
                      {tpl.name}
                    </span>
                    {tpl.schedule?.enabled && (
                      <Badge variant="ai" className="text-[9.5px] shrink-0">
                        <Clock className="w-2.5 h-2.5" />
                        scheduled
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center justify-between text-[10.5px] text-muted-foreground">
                    <span>
                      {tpl.nodes.length} steps · {tpl.edges.length} links
                    </span>
                    <span className="font-mono truncate max-w-[90px]">{tpl.id}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* CENTER: Designer Header + Interactive DAG Canvas */}
      <div className="flex flex-col min-h-0 min-w-0 overflow-hidden bg-background">
        {!draft ? (
          <div className="flex-1 flex items-center justify-center p-6">
            <EmptyState
              icon={<Workflow className="w-6 h-6" />}
              title="Select or create a workflow"
              description="Design multi-agent workflows with all 15 step types, schedules, watchers, and run limits."
              action={
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="primary" onClick={() => setGalleryOpen(true)}>
                    From Template
                  </Button>
                  <Button size="sm" variant="secondary" onClick={handleNewWorkflow}>
                    + Blank Workflow
                  </Button>
                </div>
              }
            />
          </div>
        ) : (
          <>
            {/* Designer Header */}
            <div className="px-3.5 py-2.5 border-b border-border bg-card/65 space-y-2 shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <input
                    value={draft.name}
                    onChange={(e) =>
                      updateDraft({ ...draft, name: e.target.value, updatedAt: Date.now() })
                    }
                    placeholder="Workflow name…"
                    className="min-w-[140px] max-w-[260px] rounded-lg bg-input border border-border px-2.5 py-1 text-xs font-semibold text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                  />
                  {isDirty && <Badge variant="warning">Unsaved</Badge>}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => setProjectsOpen((v) => !v)}
                    icon={<FolderGit2 className="w-3.5 h-3.5" />}
                  >
                    Projects ({draft.projectIds?.length ?? 0})
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => setHistoryOpen(true)}
                    icon={<History className="w-3.5 h-3.5" />}
                  >
                    Versions
                  </Button>
                  <Button
                    size="xs"
                    variant="secondary"
                    loading={busy}
                    onClick={() => void handleSave()}
                    icon={<Save className="w-3.5 h-3.5" />}
                  >
                    Save
                  </Button>
                  <Button
                    size="xs"
                    variant="primary"
                    disabled={busy || problems.length > 0}
                    onClick={() => setRunModalOpen(true)}
                    icon={<Play className="w-3.5 h-3.5" />}
                    title={
                      problems.length > 0
                        ? `Fix ${problems.length} validation problem(s) first`
                        : 'Start a workflow run'
                    }
                  >
                    Run
                  </Button>
                  <Button
                    size="xs"
                    variant={confirmDelete ? 'danger' : 'ghost'}
                    disabled={busy}
                    onClick={() => void handleDeleteWorkflow()}
                    icon={<Trash2 className="w-3.5 h-3.5" />}
                  >
                    {confirmDelete ? 'Confirm' : ''}
                  </Button>
                </div>
              </div>

              {/* Project Bindings Multi-Select Strip */}
              {projectsOpen && (
                <div className="rounded-xl border border-border bg-surface/65 p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-foreground">
                      Bound Projects (select at least one)
                    </span>
                    <button
                      type="button"
                      onClick={() => setProjectsOpen(false)}
                      className="text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                  {repos.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground">
                      No workspaces loaded from server.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {repos.map((repo) => {
                        const bound = draft.projectIds?.includes(repo.id) ?? false;
                        return (
                          <button
                            key={repo.id}
                            type="button"
                            onClick={() => toggleProjectBinding(repo.id)}
                            className={cn(
                              'px-2.5 py-1 rounded-full text-[11px] border transition-colors cursor-pointer',
                              bound
                                ? 'bg-primary text-primary-foreground border-transparent'
                                : 'bg-card text-foreground border-border hover:bg-muted'
                            )}
                          >
                            {repo.displayName || repo.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Canvas Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="xs"
                    variant={paletteOpen ? 'primary' : 'secondary'}
                    onClick={() => setPaletteOpen((v) => !v)}
                    icon={<Plus className="w-3.5 h-3.5" />}
                  >
                    Add Step (15)
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={handleAutoLayout}
                    icon={<LayoutGrid className="w-3.5 h-3.5" />}
                  >
                    Auto-layout
                  </Button>
                  {selectedNodeId && (
                    <>
                      <Button
                        size="xs"
                        variant={connectSourceId === selectedNodeId ? 'primary' : 'outline'}
                        onClick={() =>
                          setConnectSourceId((cur) =>
                            cur === selectedNodeId ? null : selectedNodeId
                          )
                        }
                        icon={<Link2 className="w-3.5 h-3.5" />}
                      >
                        {connectSourceId === selectedNodeId ? 'Tap target step…' : 'Connect to…'}
                      </Button>
                      <IconButton
                        size="xs"
                        label="Duplicate selected step"
                        onClick={() => handleDuplicateNode(selectedNodeId)}
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </IconButton>
                      <IconButton
                        size="xs"
                        label="Delete selected step"
                        onClick={() => handleDeleteNode(selectedNodeId)}
                      >
                        <Trash2 className="w-3.5 h-3.5 text-destructive" />
                      </IconButton>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant={problems.length > 0 ? 'danger' : 'ghost'}
                    onClick={() => setShowProblems((v) => !v)}
                    icon={
                      problems.length > 0 ? (
                        <AlertCircle className="w-3.5 h-3.5" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-success" />
                      )
                    }
                  >
                    {problems.length > 0 ? `${problems.length} issue(s)` : 'Valid'}
                  </Button>
                  <IconButton
                    size="xs"
                    label="Zoom out"
                    disabled={zoom <= 60}
                    onClick={() => setZoom((z) => Math.max(60, z - 15))}
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </IconButton>
                  <span className="text-[11px] font-mono text-muted-foreground w-9 text-center orca-tabular">
                    {zoom}%
                  </span>
                  <IconButton
                    size="xs"
                    label="Zoom in"
                    disabled={zoom >= 140}
                    onClick={() => setZoom((z) => Math.min(140, z + 15))}
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </IconButton>
                </div>
              </div>

              {/* Status Banner */}
              {statusMsg && (
                <div
                  className={cn(
                    'rounded-lg px-3 py-1.5 text-xs border',
                    statusMsg.kind === 'err'
                      ? 'bg-destructive/10 border-destructive/25 text-destructive'
                      : 'bg-success/10 border-success/25 text-success'
                  )}
                >
                  {statusMsg.text}
                </div>
              )}

              {/* Validation Problems Drawer */}
              {showProblems && (
                <div className="rounded-xl border border-border bg-surface/70 p-3 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between font-semibold">
                    <span>Workflow Validation</span>
                    <button
                      type="button"
                      onClick={() => setShowProblems(false)}
                      className="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                  {problems.length === 0 ? (
                    <p className="text-success">All checks passed. Ready to save and run.</p>
                  ) : (
                    <ul className="list-disc pl-4 space-y-1 text-destructive">
                      {problems.map((p, idx) => (
                        <li key={idx}>{p}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* 15 Step Types Palette Drawer */}
              {paletteOpen && (
                <div className="rounded-xl border border-border bg-card p-3 space-y-2.5 max-h-64 overflow-y-auto orca-scroll shadow-md">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-foreground">
                      Add Step — 15 Step Types
                    </span>
                    <button
                      type="button"
                      onClick={() => setPaletteOpen(false)}
                      className="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                  {(['Agents', 'Control', 'Human & Notify', 'Data & Subflow'] as const).map(
                    (cat) => (
                      <div key={cat} className="space-y-1.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                          {cat}
                        </span>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                          {STEP_TYPE_CATALOG.filter((i) => i.category === cat).map((item) => (
                            <button
                              key={item.type}
                              type="button"
                              onClick={() => handleAddStep(item.type)}
                              className="text-left rounded-lg border border-border bg-surface/60 hover:bg-muted p-2 transition-colors cursor-pointer space-y-0.5"
                            >
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: item.accent }}
                                />
                                <span className="text-[11.5px] font-semibold text-foreground truncate">
                                  {item.label}
                                </span>
                              </div>
                              <p className="text-[10px] text-muted-foreground line-clamp-2 leading-tight">
                                {item.description}
                              </p>
                            </button>
                          ))}
                        </div>
                      </div>
                    )
                  )}
                </div>
              )}
            </div>

            {/* Interactive SVG DAG Canvas */}
            <div className="flex-1 min-h-0 overflow-auto orca-scroll bg-background/60 p-3">
              {connectSourceId && (
                <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-ai-action/15 border border-ai-action/30 px-3 py-1 text-xs text-ai-action">
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Tap another step on the canvas to connect from "{connectSourceId}"</span>
                  <button
                    type="button"
                    onClick={() => setConnectSourceId(null)}
                    className="underline cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}

              <svg
                width={Math.round(canvasBounds.width * scale)}
                height={Math.round(canvasBounds.height * scale)}
                viewBox={`0 0 ${canvasBounds.width} ${canvasBounds.height}`}
                className="block rounded-2xl border border-border/70 bg-card/35"
                onClick={(e) => {
                  if (e.target === e.currentTarget) {
                    setSelectedNodeId(null);
                    setSelectedEdgeId(null);
                    setConnectSourceId(null);
                  }
                }}
              >
                <defs>
                  <marker
                    id="designer-arrow"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#64748b" />
                  </marker>
                  <pattern id="dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">
                    <circle cx="2" cy="2" r="1" fill="var(--border)" fillOpacity="0.55" />
                  </pattern>
                </defs>

                <rect width={canvasBounds.width} height={canvasBounds.height} fill="url(#dot-grid)" />

                {/* Edges */}
                {draft.edges.map((edge) => {
                  const src = nodeMap.get(edge.source);
                  const dst = nodeMap.get(edge.target);
                  if (!src || !dst) return null;
                  const x1 = src.position.x + canvasBounds.offsetX + NODE_W;
                  const y1 = src.position.y + canvasBounds.offsetY + NODE_H / 2;
                  const x2 = dst.position.x + canvasBounds.offsetX;
                  const y2 = dst.position.y + canvasBounds.offsetY + NODE_H / 2;
                  const dx = Math.max(36, Math.abs(x2 - x1) * 0.45);
                  const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
                  const lbl = edgeLabel(edge, src);
                  const mx = (x1 + x2) / 2;
                  const my = (y1 + y2) / 2;
                  const active = selectedEdgeId === edge.id;
                  const color = active
                    ? '#3b82f6'
                    : edge.when === 'failure' || edge.branch === 'else'
                      ? '#f59e0b'
                      : '#64748b';
                  return (
                    <g
                      key={edge.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedEdgeId(edge.id);
                        setSelectedNodeId(null);
                      }}
                      className="cursor-pointer"
                    >
                      {/* Wide transparent hit path for touch */}
                      <path d={d} fill="none" stroke="transparent" strokeWidth={16} />
                      <path
                        d={d}
                        fill="none"
                        stroke={color}
                        strokeOpacity={active ? 1 : 0.7}
                        strokeWidth={active ? 2.5 : 1.7}
                        markerEnd="url(#designer-arrow)"
                      />
                      {lbl && (
                        <g transform={`translate(${mx}, ${my - 8})`}>
                          <rect
                            x={-lbl.length * 3.5 - 7}
                            y={-9}
                            width={lbl.length * 7 + 14}
                            height={17}
                            rx={8}
                            fill="var(--card)"
                            stroke={active ? '#3b82f6' : 'var(--border)'}
                            strokeWidth={1}
                          />
                          <text
                            textAnchor="middle"
                            y={3}
                            fontSize={9.5}
                            fontWeight={600}
                            fill="var(--foreground)"
                          >
                            {lbl}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Nodes */}
                {draft.nodes.map((node) => {
                  const meta = STEP_META_BY_TYPE[node.type];
                  const x = node.position.x + canvasBounds.offsetX;
                  const y = node.position.y + canvasBounds.offsetY;
                  const isSelected = selectedNodeId === node.id;
                  const isSource = connectSourceId === node.id;
                  const title = stepDisplayName(node);
                  const subtitle =
                    node.type === 'task'
                      ? `${node.role ?? 'build'} · ${node.model ?? 'sonnet-5-5'}`
                      : node.type === 'delay'
                        ? `${node.minutes} min`
                        : node.type === 'foreach'
                          ? `max ${node.maxConcurrent ?? 2} parallel`
                          : node.type === 'retry'
                            ? `≤${node.maxIterations} tries`
                            : node.id;
                  return (
                    <g
                      key={node.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCanvasNodeClick(node);
                      }}
                      className="cursor-pointer"
                    >
                      <rect
                        x={x}
                        y={y}
                        width={NODE_W}
                        height={NODE_H}
                        rx={13}
                        fill="var(--card)"
                        stroke={isSource ? '#8b5cf6' : isSelected ? '#3b82f6' : 'var(--border)'}
                        strokeWidth={isSelected || isSource ? 2.4 : 1.4}
                      />
                      {/* Left color accent bar */}
                      <rect
                        x={x}
                        y={y + 10}
                        width={4}
                        height={NODE_H - 20}
                        rx={2}
                        fill={meta.accent}
                      />
                      <text
                        x={x + 14}
                        y={y + 22}
                        fontSize={9.5}
                        fontWeight={700}
                        fill={meta.accent}
                      >
                        {meta.shortLabel.toUpperCase()}
                      </text>
                      <text
                        x={x + NODE_W - 10}
                        y={y + 22}
                        textAnchor="end"
                        fontSize={9}
                        fill="var(--muted-foreground)"
                      >
                        {node.id}
                      </text>
                      <text
                        x={x + 14}
                        y={y + 44}
                        fontSize={12}
                        fontWeight={600}
                        fill="var(--foreground)"
                      >
                        {title.length > 23 ? `${title.slice(0, 22)}…` : title}
                      </text>
                      <text
                        x={x + 14}
                        y={y + 62}
                        fontSize={9.5}
                        fill="var(--muted-foreground)"
                      >
                        {subtitle.length > 28 ? `${subtitle.slice(0, 27)}…` : subtitle}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </>
        )}
      </div>

      {/* RIGHT: 5-Tab Workflow Inspector */}
      {draft ? (
        <WorkflowInspector
          template={draft}
          allTemplates={templates}
          selectedNodeId={selectedNodeId}
          selectedEdgeId={selectedEdgeId}
          repos={repos}
          terminals={terminals}
          onChangeTemplate={updateDraft}
          onSelectNode={setSelectedNodeId}
          onSelectEdge={setSelectedEdgeId}
          onDuplicateNode={handleDuplicateNode}
          onDeleteNode={handleDeleteNode}
        />
      ) : (
        <aside className="bg-sidebar/25 border-l border-border p-4 flex items-center justify-center text-xs text-muted-foreground">
          No workflow open
        </aside>
      )}

      {/* Modals */}
      <TemplateGalleryModal
        open={galleryOpen}
        onClose={() => setGalleryOpen(false)}
        defaultProjectIds={defaultProjectIds}
        onPickTemplate={handlePickGallery}
      />

      <ImportWorkflowModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImport={(tpl) => {
          setDraft(tpl);
          setIsDirty(true);
          setSelectedNodeId(tpl.nodes[0]?.id ?? null);
          setSelectedEdgeId(null);
          setStatusMsg({ kind: 'ok', text: `Imported "${tpl.name}". Save to persist.` });
        }}
      />

      <VersionHistoryModal
        open={historyOpen}
        templateId={draft?.id ?? null}
        templateName={draft?.name ?? ''}
        onClose={() => setHistoryOpen(false)}
        onRestore={(restored) => {
          setDraft(restored);
          setIsDirty(true);
          setSelectedNodeId(restored.nodes[0]?.id ?? null);
          setSelectedEdgeId(null);
          setStatusMsg({ kind: 'ok', text: 'Restored snapshot into editor. Save to persist.' });
        }}
      />

      <RunWorkflowModal
        open={runModalOpen}
        template={draft}
        repos={repos}
        terminals={terminals}
        defaultCoordinator={coordinator}
        busy={busy}
        onClose={() => setRunModalOpen(false)}
        onStart={handleStartRun}
      />
    </div>
  );
}
