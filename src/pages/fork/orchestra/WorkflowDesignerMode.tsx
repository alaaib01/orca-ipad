import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  CopyPlus,
  Download,
  ExternalLink,
  FolderGit2,
  History,
  LayoutGrid,
  Link2,
  Maximize2,
  Play,
  Plus,
  Redo2,
  Save,
  Search,
  Sparkles,
  Trash2,
  Undo2,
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
  formatDuration,
  stepDisplayName,
  type ForkStepType,
  type ForkWorkflowEdge,
  type ForkWorkflowNode,
  type ForkWorkflowRun,
  type ForkWorkflowTemplate,
  type OrchestraTerminal,
} from './types';
import {
  filterTemplates,
  problemNodeIds,
  problemTarget,
  recordEdit,
  redoDraft,
  snap,
  templateStats,
  undoDraft,
  type DraftHistory,
  type TemplateSort,
} from './workflowInsights';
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
  /** Workflow runs, for per-workflow statistics and the open workflow's recent runs. */
  runs?: ForkWorkflowRun[];
  /** Opens a workflow run in Runs mode. */
  onOpenRun?: (runId: string) => void;
  /** A workflow to open (from a run's "Edit workflow"); `onFocusHandled` clears it. */
  focusTemplateId?: string | null;
  onFocusHandled?: () => void;
}

const RUN_STATUS_DOT: Record<string, string> = {
  completed: 'bg-success',
  failed: 'bg-destructive',
  cancelled: 'bg-muted-foreground',
  running: 'bg-warning',
  starting: 'bg-warning',
};

function timeAgo(ms: number): string {
  const min = Math.round((Date.now() - ms) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

const NODE_W = 210;
const NODE_H = 74;

export function WorkflowDesignerMode({
  templates,
  terminals,
  coordinator,
  onTemplatesChanged,
  onRunStarted,
  runs = [],
  onOpenRun,
  focusTemplateId,
  onFocusHandled,
}: WorkflowDesignerModeProps) {
  const repos = useWorkspaceStore((s) => s.repos);
  const [listQuery, setListQuery] = useState('');
  const [listSort, setListSort] = useState<TemplateSort>('recent');
  const [history, setHistory] = useState<DraftHistory<ForkWorkflowTemplate>>({ past: [], future: [] });
  const lastRecordAt = useRef(0);
  /** A switch away from unsaved edits waits here until the user saves, discards or cancels. */
  const [pendingSwitch, setPendingSwitch] = useState<{ label: string; run: () => void } | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    id: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const suppressClick = useRef(false);
  const [frozenBounds, setFrozenBounds] = useState<{
    width: number;
    height: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const stats = useMemo(() => templateStats(runs), [runs]);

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
  const scale = zoom / 100;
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

  /** Every edit goes through here; edits within 700 ms (typing) share one undo step. */
  const updateDraft = (next: ForkWorkflowTemplate, opts: { record?: boolean } = {}) => {
    const now = Date.now();
    if (draft && opts.record !== false && now - lastRecordAt.current > 700) {
      setHistory((h) => recordEdit(h, draft));
    }
    if (opts.record !== false) lastRecordAt.current = now;
    setDraft(next);
    setIsDirty(true);
    setStatusMsg(null);
  };

  const resetHistory = () => {
    setHistory({ past: [], future: [] });
    lastRecordAt.current = 0;
  };

  const stepHistory = (direction: 'undo' | 'redo') => {
    if (!draft) return;
    const r = direction === 'undo' ? undoDraft(history, draft) : redoDraft(history, draft);
    if (!r) return;
    setHistory(r.history);
    setDraft(r.draft);
    setIsDirty(true);
    lastRecordAt.current = 0;
    if (selectedNodeId && !r.draft.nodes.some((n) => n.id === selectedNodeId)) setSelectedNodeId(null);
    if (selectedEdgeId && !r.draft.edges.some((e) => e.id === selectedEdgeId)) setSelectedEdgeId(null);
  };

  /** Runs `action` now, or after the user decides what happens to unsaved edits. */
  const guardSwitch = (label: string, action: () => void) => {
    if (isDirty && draft) setPendingSwitch({ label, run: action });
    else action();
  };

  const loadIntoEditor = (tpl: ForkWorkflowTemplate, dirty: boolean, msg?: string) => {
    setDraft(tpl);
    setIsDirty(dirty);
    resetHistory();
    setSelectedNodeId(tpl.nodes[0]?.id ?? null);
    setSelectedEdgeId(null);
    setConnectSourceId(null);
    setConfirmDelete(false);
    setStatusMsg(msg ? { kind: 'ok', text: msg } : null);
  };

  // A run's "Edit workflow" opens its template here; the ref sees the latest draft and dirty state.
  const openFocusRef = useRef<(id: string) => void>(() => undefined);
  openFocusRef.current = (id: string) => {
    const tpl = templates.find((t) => t.id === id);
    if (tpl && tpl.id !== draft?.id) guardSwitch(`open "${tpl.name}"`, () => loadIntoEditor(tpl, false));
  };
  useEffect(() => {
    if (!focusTemplateId) return;
    openFocusRef.current(focusTemplateId);
    onFocusHandled?.();
  }, [focusTemplateId, onFocusHandled]);

  const selectSavedTemplate = (tpl: ForkWorkflowTemplate) => {
    if (tpl.id === draft?.id) return;
    guardSwitch(`open "${tpl.name}"`, () => loadIntoEditor(tpl, false));
  };

  const handleDuplicateWorkflow = () => {
    if (!draft) return;
    const copy: ForkWorkflowTemplate = {
      ...draft,
      id: generateUniqueId(
        draft.id,
        templates.map((t) => t.id),
      ),
      name: `${draft.name} (copy)`,
      schedule: draft.schedule ? { ...draft.schedule, enabled: false } : draft.schedule,
      updatedAt: Date.now(),
    };
    guardSwitch('duplicate this workflow', () =>
      loadIntoEditor(copy, true, `Duplicated as "${copy.name}" with its schedule off. Save to keep it.`),
    );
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
    guardSwitch('start a new workflow', () => loadIntoEditor(next, true));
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
    guardSwitch(`load "${copy.name}"`, () =>
      loadIntoEditor(copy, true, `Loaded "${copy.name}". Save to persist.`),
    );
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

  const handleDeleteEdge = (edgeId: string) => {
    if (!draft) return;
    updateDraft({ ...draft, edges: draft.edges.filter((e) => e.id !== edgeId), updatedAt: Date.now() });
    if (selectedEdgeId === edgeId) setSelectedEdgeId(null);
  };

  // Dragging a step: the first move records one undo step; the canvas size holds still meanwhile.
  const startNodeDrag = (node: ForkWorkflowNode, e: React.PointerEvent<SVGGElement>) => {
    if (connectSourceId || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      id: node.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: node.position.x,
      origY: node.position.y,
      moved: false,
    };
  };

  const moveNodeDrag = (e: React.PointerEvent<SVGGElement>) => {
    const d = drag.current;
    if (!d || !draft) return;
    const dx = (e.clientX - d.startX) / scale;
    const dy = (e.clientY - d.startY) / scale;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 6) return;
    if (!d.moved) {
      d.moved = true;
      setFrozenBounds(canvasBounds);
      setHistory((h) => recordEdit(h, draft));
    }
    const x = snap(d.origX + dx);
    const y = snap(d.origY + dy);
    updateDraft(
      {
        ...draft,
        nodes: draft.nodes.map((n) => (n.id === d.id ? { ...n, position: { x, y } } : n)),
        updatedAt: Date.now(),
      },
      { record: false },
    );
  };

  const endNodeDrag = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) {
      suppressClick.current = true;
      setFrozenBounds(null);
      lastRecordAt.current = 0;
    }
  };

  const fitToView = () => {
    const width = canvasWrapRef.current?.clientWidth;
    if (!width) return;
    const fit = Math.floor(((width - 24) / canvasBounds.width) * 100);
    setZoom(Math.max(60, Math.min(140, fit)));
  };

  // Hardware keyboard: ⌘Z / ⇧⌘Z undo and redo, ⌘S save, ⌘D duplicate, Delete removes, Esc cancels.
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyHandlerRef.current = (e: KeyboardEvent) => {
    if (!draft || pendingSwitch) return;
    const target = e.target as HTMLElement | null;
    const typing =
      !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    if (mod && key === 's') {
      e.preventDefault();
      void handleSave();
      return;
    }
    if (typing) return;
    if (mod && key === 'z') {
      e.preventDefault();
      stepHistory(e.shiftKey ? 'redo' : 'undo');
    } else if (mod && key === 'y') {
      e.preventDefault();
      stepHistory('redo');
    } else if (mod && key === 'd' && selectedNodeId) {
      e.preventDefault();
      handleDuplicateNode(selectedNodeId);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && (selectedNodeId || selectedEdgeId)) {
      e.preventDefault();
      if (selectedNodeId) handleDeleteNode(selectedNodeId);
      else if (selectedEdgeId) handleDeleteEdge(selectedEdgeId);
    } else if (e.key === 'Escape') {
      setConnectSourceId(null);
      setSelectedEdgeId(null);
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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

  const handleSave = async (): Promise<boolean> => {
    if (!draft) return false;
    if (!draft.name.trim()) {
      setStatusMsg({ kind: 'err', text: 'Enter a workflow name before saving.' });
      return false;
    }
    if (!draft.projectIds || draft.projectIds.length === 0) {
      setStatusMsg({ kind: 'err', text: 'Bind at least one project before saving.' });
      setProjectsOpen(true);
      return false;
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
      return true;
    } catch (err) {
      setStatusMsg({ kind: 'err', text: extractErrorMessage(err, 'Failed to save workflow') });
      return false;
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
      resetHistory();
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

  // Compute SVG bounds for designer canvas (held still while a step is dragged)
  const computedBounds = useMemo(() => {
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

  const canvasBounds = frozenBounds ?? computedBounds;

  const nodeMap = useMemo(
    () => new Map<string, ForkWorkflowNode>((draft?.nodes ?? []).map((n) => [n.id, n])),
    [draft]
  );

  const issueNodeIds = useMemo(
    () => (draft ? problemNodeIds(problems, draft.nodes) : new Set<string>()),
    [draft, problems],
  );
  const shownTemplates = useMemo(
    () => filterTemplates(templates, listQuery, listSort, stats),
    [templates, listQuery, listSort, stats],
  );
  const draftRuns = useMemo(
    () =>
      draft
        ? runs
            .filter((r) => r.templateId === draft.id)
            .sort((a, b) => b.startedAt - a.startedAt)
            .slice(0, 5)
        : [],
    [draft, runs],
  );

  const toggleProjectBinding = (repoId: string) => {
    if (!draft) return;
    const current = draft.projectIds ?? [];
    const next = current.includes(repoId)
      ? current.filter((id) => id !== repoId)
      : [...current, repoId];
    updateDraft({ ...draft, projectIds: next, updatedAt: Date.now() });
  };

  /** Links into or out of the selected step, highlighted on the canvas. */
  const isEdgeOfSelected = (edge: ForkWorkflowEdge) =>
    !!selectedNodeId && (edge.source === selectedNodeId || edge.target === selectedNodeId);

  const continuePendingSwitch = async (save: boolean) => {
    const pending = pendingSwitch;
    if (!pending) return;
    if (save && !(await handleSave())) return;
    setPendingSwitch(null);
    pending.run();
  };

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
          {templates.length > 0 && (
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3 h-3 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                <input
                  value={listQuery}
                  onChange={(e) => setListQuery(e.target.value)}
                  placeholder="Search workflows or steps…"
                  aria-label="Search workflows"
                  className="w-full rounded-lg bg-input border border-border pl-6 pr-2 py-1 text-[11px] text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                />
              </div>
              <select
                value={listSort}
                onChange={(e) => setListSort(e.target.value as TemplateSort)}
                aria-label="Sort workflows"
                className="rounded-lg bg-input border border-border px-1.5 py-1 text-[11px] text-foreground focus:outline-none"
              >
                <option value="recent">Recent</option>
                <option value="name">Name</option>
                <option value="runs">Most runs</option>
              </select>
            </div>
          )}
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
          ) : shownTemplates.length === 0 && templates.length > 0 ? (
            <p className="px-1 py-3 text-center text-[11px] text-muted-foreground">
              No workflow matches "{listQuery.trim()}".
            </p>
          ) : (
            shownTemplates.map((tpl) => {
              const selected = draft?.id === tpl.id;
              const s = stats.get(tpl.id);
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
                  {s && (
                    <div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                      {s.lastRun && (
                        <span
                          className={cn('w-1.5 h-1.5 rounded-full shrink-0', RUN_STATUS_DOT[s.lastRun.status] ?? 'bg-muted-foreground')}
                          title={`Last run ${s.lastRun.status}`}
                        />
                      )}
                      <span className="truncate">
                        {s.runs} run{s.runs === 1 ? '' : 's'}
                        {s.successRate !== null && ` · ${Math.round(s.successRate * 100)}% ok`}
                        {s.active > 0 && ` · ${s.active} active`}
                        {s.lastRun && ` · ${timeAgo(s.lastRun.at)}`}
                      </span>
                    </div>
                  )}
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
                  <IconButton
                    size="xs"
                    label="Undo (⌘Z)"
                    disabled={history.past.length === 0}
                    onClick={() => stepHistory('undo')}
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </IconButton>
                  <IconButton
                    size="xs"
                    label="Redo (⇧⌘Z)"
                    disabled={history.future.length === 0}
                    onClick={() => stepHistory('redo')}
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                  </IconButton>
                  <IconButton size="xs" label="Duplicate workflow" onClick={handleDuplicateWorkflow}>
                    <CopyPlus className="w-3.5 h-3.5" />
                  </IconButton>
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

              {pendingSwitch && (
                <div
                  role="alertdialog"
                  aria-label="Unsaved changes"
                  className="rounded-xl border border-warning/35 bg-warning/10 px-3 py-2 flex flex-wrap items-center gap-2 text-xs"
                >
                  <AlertCircle className="w-3.5 h-3.5 text-warning shrink-0" />
                  <span className="flex-1 min-w-[160px] text-foreground">
                    "{draft.name || draft.id}" has unsaved changes. Save them before you {pendingSwitch.label}?
                  </span>
                  <Button size="xs" variant="primary" loading={busy} onClick={() => void continuePendingSwitch(true)}>
                    Save & continue
                  </Button>
                  <Button size="xs" variant="danger" disabled={busy} onClick={() => void continuePendingSwitch(false)}>
                    Discard
                  </Button>
                  <Button size="xs" variant="ghost" disabled={busy} onClick={() => setPendingSwitch(null)}>
                    Cancel
                  </Button>
                </div>
              )}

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
                  <IconButton size="xs" label="Fit to view" onClick={fitToView}>
                    <Maximize2 className="w-3.5 h-3.5" />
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
                      {problems.map((p, idx) => {
                        const target = problemTarget(p, draft.nodes);
                        return (
                          <li key={idx}>
                            {target ? (
                              <button
                                type="button"
                                className="text-left underline decoration-dotted underline-offset-2 hover:decoration-solid cursor-pointer"
                                title="Select this step"
                                onClick={() => {
                                  setSelectedNodeId(target);
                                  setSelectedEdgeId(null);
                                }}
                              >
                                {p}
                              </button>
                            ) : (
                              p
                            )}
                          </li>
                        );
                      })}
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
            <div ref={canvasWrapRef} className="flex-1 min-h-0 overflow-auto orca-scroll bg-background/60 p-3">
              {draftRuns.length > 0 && (
                <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="font-semibold text-muted-foreground">Recent runs</span>
                  {draftRuns.map((run) => (
                    <button
                      key={run.id}
                      type="button"
                      disabled={!onOpenRun}
                      onClick={() => onOpenRun?.(run.id)}
                      title={`${run.status}${run.error ? `: ${run.error}` : ''} · open in Runs`}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/70 px-2 py-0.5 text-foreground hover:bg-muted cursor-pointer disabled:cursor-default"
                    >
                      <span className={cn('w-1.5 h-1.5 rounded-full', RUN_STATUS_DOT[run.status] ?? 'bg-muted-foreground')} />
                      <span>{timeAgo(run.startedAt)}</span>
                      <span className="text-muted-foreground orca-tabular">
                        {formatDuration(run.startedAt, run.finishedAt)}
                      </span>
                      {onOpenRun && <ExternalLink className="w-2.5 h-2.5 text-muted-foreground" />}
                    </button>
                  ))}
                </div>
              )}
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
                  const linked = isEdgeOfSelected(edge);
                  const color = active || linked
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
                        strokeOpacity={active || linked ? 1 : 0.7}
                        strokeWidth={active ? 2.5 : linked ? 2.1 : 1.7}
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
                  const hasIssue = issueNodeIds.has(node.id);
                  return (
                    <g
                      key={node.id}
                      onPointerDown={(e) => startNodeDrag(node, e)}
                      onPointerMove={moveNodeDrag}
                      onPointerUp={endNodeDrag}
                      onPointerCancel={endNodeDrag}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (suppressClick.current) {
                          suppressClick.current = false;
                          return;
                        }
                        handleCanvasNodeClick(node);
                      }}
                      className={connectSourceId ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'}
                      style={{ touchAction: 'none' }}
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
                      {hasIssue && (
                        <g>
                          <title>This step has a validation problem</title>
                          <circle cx={x + NODE_W - 4} cy={y + 4} r={7} fill="var(--destructive)" stroke="var(--card)" strokeWidth={2} />
                          <text x={x + NODE_W - 4} y={y + 7.5} textAnchor="middle" fontSize={9} fontWeight={800} fill="#fff">
                            !
                          </text>
                        </g>
                      )}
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
        onImport={(tpl) =>
          guardSwitch(`import "${tpl.name}"`, () =>
            loadIntoEditor(tpl, true, `Imported "${tpl.name}". Save to persist.`),
          )
        }
      />

      <VersionHistoryModal
        open={historyOpen}
        templateId={draft?.id ?? null}
        templateName={draft?.name ?? ''}
        onClose={() => setHistoryOpen(false)}
        onRestore={(restored) => {
          // Undoable: the edit history keeps the version that was open.
          updateDraft(restored);
          lastRecordAt.current = 0;
          setSelectedNodeId(restored.nodes[0]?.id ?? null);
          setSelectedEdgeId(null);
          setStatusMsg({ kind: 'ok', text: 'Restored snapshot into editor (Undo brings back the previous one). Save to persist.' });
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
