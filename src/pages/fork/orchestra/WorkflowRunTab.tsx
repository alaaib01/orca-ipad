import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ClipboardCopy,
  ExternalLink,
  PencilRuler,
  Play,
  RotateCcw,
  ShieldAlert,
  Square,
  XCircle,
} from 'lucide-react';
import { Badge, Button, cn } from '@/components/ui';
import { MarkdownView } from '@/components/MarkdownView';
import {
  edgeLabel,
  formatDuration,
  isWorkflowRunActive,
  stepDisplayName,
  type ForkNodeRunStatus,
  type ForkWorkflowNode,
  type ForkWorkflowRun,
} from './types';
import { STEP_META_BY_TYPE, autoLayoutNodes } from './workflowTemplates';
import { runReportMarkdown } from './workflowInsights';
import { nativeBridge } from '@/native/bridge';

export interface WorkflowRunTabProps {
  run: ForkWorkflowRun;
  busy: boolean;
  onCancel: (runId: string) => Promise<void>;
  onDecide: (
    runId: string,
    nodeId: string,
    decision: 'approve' | 'reject',
    answer?: string
  ) => Promise<void>;
  onRestart: (run: ForkWorkflowRun, mode: 'resume' | 'rerun') => Promise<void>;
  onOpenChildRun?: (childRunId: string) => void;
  /** Opens the run's workflow in the designer. */
  onEditWorkflow?: (templateId: string) => void;
}

const NODE_STATUS_STYLE: Record<
  ForkNodeRunStatus,
  { fill: string; stroke: string; badge: 'neutral' | 'success' | 'warning' | 'danger' | 'ai' }
> = {
  waiting: { fill: 'rgba(148,163,184,0.10)', stroke: '#64748b', badge: 'neutral' },
  running: { fill: 'rgba(245,158,11,0.18)', stroke: '#f59e0b', badge: 'warning' },
  awaiting: { fill: 'rgba(234,179,8,0.20)', stroke: '#eab308', badge: 'warning' },
  completed: { fill: 'rgba(34,197,94,0.16)', stroke: '#22c55e', badge: 'success' },
  failed: { fill: 'rgba(239,68,68,0.18)', stroke: '#ef4444', badge: 'danger' },
  skipped: { fill: 'rgba(148,163,184,0.06)', stroke: '#475569', badge: 'neutral' },
};

export function WorkflowRunTab({
  run,
  busy,
  onCancel,
  onDecide,
  onRestart,
  onOpenChildRun,
  onEditWorkflow,
}: WorkflowRunTabProps) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [reportCopied, setReportCopied] = useState<boolean | null>(null);

  const copyReport = async () => {
    const ok = await nativeBridge.copyText(runReportMarkdown(run));
    setReportCopied(ok);
    window.setTimeout(() => setReportCopied(null), 2000);
  };
  const [answers, setAnswers] = useState<Record<string, string>>({});
  // Failed steps start open so the error is visible without a tap.
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      Object.entries(run.nodes)
        .filter(([, s]) => s.status === 'failed' || s.status === 'awaiting')
        .map(([id]) => [id, true]),
    ),
  );
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);

  const stepCardId = (nodeId: string) => `wf-step-${run.id}-${nodeId}`;
  const focusStep = (nodeId: string) => {
    setSelectedStepId(nodeId);
    setExpandedSteps((prev) => ({ ...prev, [nodeId]: true }));
    window.requestAnimationFrame(() =>
      document.getElementById(stepCardId(nodeId))?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }),
    );
  };

  const active = isWorkflowRunActive(run);

  const laidNodes = useMemo(() => {
    const raw = run.template.nodes;
    const allZero = raw.length > 1 && raw.every((n) => n.position.x === 0 && n.position.y === 0);
    return allZero ? autoLayoutNodes(raw, run.template.edges) : raw;
  }, [run.template.nodes, run.template.edges]);

  const nodeMap = useMemo(
    () => new Map<string, ForkWorkflowNode>(laidNodes.map((n) => [n.id, n])),
    [laidNodes]
  );

  const progress = useMemo(() => {
    const total = laidNodes.length;
    let done = 0;
    let failed = 0;
    let awaiting = 0;
    for (const n of laidNodes) {
      const st = run.nodes[n.id]?.status ?? 'waiting';
      if (st === 'completed' || st === 'skipped') done++;
      if (st === 'failed') failed++;
      if (st === 'awaiting') awaiting++;
    }
    return {
      total,
      done,
      failed,
      awaiting,
      pct: total > 0 ? Math.round((done / total) * 100) : 0,
    };
  }, [laidNodes, run.nodes]);

  const pendingApprovals = useMemo(
    () =>
      laidNodes.filter(
        (n) => n.type === 'approval' && run.nodes[n.id]?.status === 'awaiting'
      ),
    [laidNodes, run.nodes]
  );

  const handleCancelTap = () => {
    if (!confirmCancel) {
      setConfirmCancel(true);
      window.setTimeout(() => setConfirmCancel(false), 3500);
      return;
    }
    setConfirmCancel(false);
    void onCancel(run.id);
  };

  // Compute SVG bounds
  const svgBounds = useMemo(() => {
    const NODE_W = 196;
    const NODE_H = 68;
    const PAD = 32;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of laidNodes) {
      minX = Math.min(minX, n.position.x);
      minY = Math.min(minY, n.position.y);
      maxX = Math.max(maxX, n.position.x + NODE_W);
      maxY = Math.max(maxY, n.position.y + NODE_H);
    }
    if (!Number.isFinite(minX)) {
      return { width: 520, height: 180, offsetX: 0, offsetY: 0, nodeW: NODE_W, nodeH: NODE_H };
    }
    return {
      width: Math.max(540, maxX - minX + PAD * 2),
      height: Math.max(190, maxY - minY + PAD * 2),
      offsetX: PAD - minX,
      offsetY: PAD - minY,
      nodeW: NODE_W,
      nodeH: NODE_H,
    };
  }, [laidNodes]);

  return (
    <div className="space-y-4">
      {/* Workflow Run Metadata + Controls */}
      <div className="orca-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="ai" className="capitalize">
              Trigger: {run.trigger}
            </Badge>
            <Badge
              variant={
                run.status === 'completed'
                  ? 'success'
                  : run.status === 'failed'
                    ? 'danger'
                    : run.status === 'cancelled'
                      ? 'neutral'
                      : 'warning'
              }
            >
              {run.status}
            </Badge>
            <span className="inline-flex items-center gap-1 text-muted-foreground orca-tabular">
              <Clock className="w-3.5 h-3.5" />
              Started {new Date(run.startedAt).toLocaleTimeString()} · Duration{' '}
              {formatDuration(run.startedAt, run.finishedAt)}
            </span>
            <span className="font-mono text-[11px] text-muted-foreground">id: {run.id}</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="xs"
              variant="ghost"
              onClick={() => void copyReport()}
              icon={<ClipboardCopy className="w-3 h-3" />}
              title="Copy a Markdown report of this run: status, inputs, steps and outputs"
            >
              {reportCopied === null ? 'Report' : reportCopied ? 'Copied' : 'Copy failed'}
            </Button>
            {onEditWorkflow && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => onEditWorkflow(run.templateId)}
                icon={<PencilRuler className="w-3 h-3" />}
              >
                Edit workflow
              </Button>
            )}
            {active ? (
              <Button
                size="xs"
                variant="danger"
                disabled={busy}
                onClick={handleCancelTap}
                icon={<Square className="w-3 h-3" />}
              >
                {confirmCancel ? 'Tap again to Cancel' : 'Cancel Run'}
              </Button>
            ) : (
              <>
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void onRestart(run, 'resume')}
                  icon={<Play className="w-3 h-3" />}
                >
                  Resume
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void onRestart(run, 'rerun')}
                  icon={<RotateCcw className="w-3 h-3" />}
                >
                  Re-run
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Step progress bar */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>
              Step Progress: <strong className="text-foreground orca-tabular">{progress.done}</strong> /{' '}
              <span className="orca-tabular">{progress.total}</span>
              {progress.failed > 0 && (
                <span className="text-destructive ml-2">({progress.failed} failed)</span>
              )}
              {progress.awaiting > 0 && (
                <span className="text-warning ml-2">({progress.awaiting} awaiting approval)</span>
              )}
            </span>
            <span className="orca-tabular font-medium text-foreground">{progress.pct}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-surface overflow-hidden">
            <div
              className={cn(
                'h-full rounded-full transition-all duration-300',
                run.status === 'failed'
                  ? 'bg-destructive'
                  : run.status === 'completed'
                    ? 'bg-success'
                    : 'bg-ai-action'
              )}
              style={{ width: `${progress.pct}%` }}
            />
          </div>
        </div>

        {/* Run inputs summary */}
        {run.inputs && Object.keys(run.inputs).length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {Object.entries(run.inputs).map(([k, v]) => (
              <span
                key={k}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surface border border-border text-[11px]"
              >
                <span className="font-mono text-muted-foreground">{k}:</span>
                <span className="text-foreground truncate max-w-[200px]">{v}</span>
              </span>
            ))}
          </div>
        )}

        {run.error && (
          <div className="flex items-start gap-2 rounded-lg bg-destructive/10 border border-destructive/25 p-3 text-xs text-destructive">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="break-words">{run.error}</span>
          </div>
        )}
      </div>

      {/* Pending Approval Cards */}
      {pendingApprovals.length > 0 && (
        <div className="space-y-2.5">
          {pendingApprovals.map((node) => {
            if (node.type !== 'approval') return null;
            const val = answers[node.id] ?? '';
            return (
              <div
                key={node.id}
                className="rounded-xl border border-warning/45 bg-warning/8 p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-warning" />
                    <span className="text-xs font-semibold text-foreground">{node.title}</span>
                  </div>
                  <Badge variant="warning">Awaiting Approval</Badge>
                </div>
                {node.instructions && (
                  <p className="text-xs text-muted-foreground whitespace-pre-wrap leading-relaxed">
                    {node.instructions}
                  </p>
                )}
                <div className="space-y-1">
                  <textarea
                    rows={2}
                    value={val}
                    onChange={(e) =>
                      setAnswers((prev) => ({ ...prev, [node.id]: e.target.value }))
                    }
                    placeholder={
                      node.answerName
                        ? `Enter answer (stored as {{values.${node.answerName}}})…`
                        : 'Optional note or guidance…'
                    }
                    className="w-full rounded-lg bg-input border border-border px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy}
                    onClick={() => void onDecide(run.id, node.id, 'approve', val.trim() || undefined)}
                    icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                  >
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busy}
                    onClick={() => void onDecide(run.id, node.id, 'reject', val.trim() || undefined)}
                    icon={<XCircle className="w-3.5 h-3.5" />}
                  >
                    Reject
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Visual SVG Step Graph */}
      <div className="orca-card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-border bg-sidebar/40">
          <span className="text-xs font-semibold text-foreground">Live Step Graph</span>
          <div className="flex items-center gap-3 text-[10.5px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-success" /> Completed
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-warning" /> Running / Waiting
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-destructive" /> Failed
            </span>
          </div>
        </div>
        <div className="overflow-auto orca-scroll p-2 bg-background/40">
          {/* Scales down to the card width (never up), so the whole run fits on an iPad. */}
          <svg
            width="100%"
            viewBox={`0 0 ${svgBounds.width} ${svgBounds.height}`}
            style={{ maxWidth: svgBounds.width, minWidth: Math.min(svgBounds.width, 480) }}
            className="block h-auto"
          >
            <defs>
              <marker
                id="wf-arrow"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="currentColor" className="text-muted-foreground" />
              </marker>
            </defs>

            {run.template.edges.map((edge) => {
              const src = nodeMap.get(edge.source);
              const dst = nodeMap.get(edge.target);
              if (!src || !dst) return null;
              const x1 = src.position.x + svgBounds.offsetX + svgBounds.nodeW;
              const y1 = src.position.y + svgBounds.offsetY + svgBounds.nodeH / 2;
              const x2 = dst.position.x + svgBounds.offsetX;
              const y2 = dst.position.y + svgBounds.offsetY + svgBounds.nodeH / 2;
              const dx = Math.max(36, Math.abs(x2 - x1) * 0.45);
              const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
              const lbl = edgeLabel(edge, src);
              const mx = (x1 + x2) / 2;
              const my = (y1 + y2) / 2;
              const srcState = run.nodes[src.id];
              const taken =
                srcState?.status === 'completed' &&
                (!edge.branch || srcState.branch === edge.branch);
              return (
                <g key={edge.id}>
                  <path
                    d={d}
                    fill="none"
                    stroke={taken ? '#22c55e' : '#64748b'}
                    strokeOpacity={taken ? 0.85 : 0.45}
                    strokeWidth={taken ? 2 : 1.5}
                    markerEnd="url(#wf-arrow)"
                  />
                  {lbl && (
                    <g transform={`translate(${mx}, ${my - 8})`}>
                      <rect
                        x={-lbl.length * 3.4 - 6}
                        y={-9}
                        width={lbl.length * 6.8 + 12}
                        height={16}
                        rx={8}
                        fill="var(--card)"
                        stroke="var(--border)"
                        strokeWidth={1}
                      />
                      <text
                        textAnchor="middle"
                        y={3}
                        fontSize={9.5}
                        fill="var(--muted-foreground)"
                      >
                        {lbl}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {laidNodes.map((node) => {
              const state = run.nodes[node.id];
              const status: ForkNodeRunStatus = state?.status ?? 'waiting';
              const style = NODE_STATUS_STYLE[status];
              const x = node.position.x + svgBounds.offsetX;
              const y = node.position.y + svgBounds.offsetY;
              const meta = STEP_META_BY_TYPE[node.type];
              const isSelected = selectedStepId === node.id;
              const title = stepDisplayName(node);
              return (
                <g key={node.id} onClick={() => focusStep(node.id)} className="cursor-pointer">
                  <title>{`${title} · ${status}${state?.error ? ` · ${state.error}` : ''}`}</title>
                  <rect
                    x={x}
                    y={y}
                    width={svgBounds.nodeW}
                    height={svgBounds.nodeH}
                    rx={12}
                    fill={style.fill}
                    stroke={isSelected ? '#3b82f6' : style.stroke}
                    strokeWidth={isSelected ? 2.2 : 1.5}
                  />
                  <text x={x + 12} y={y + 21} fontSize={9.5} fill={meta.accent} fontWeight={600}>
                    {meta.shortLabel.toUpperCase()}
                  </text>
                  <text
                    x={x + svgBounds.nodeW - 10}
                    y={y + 21}
                    textAnchor="end"
                    fontSize={9.5}
                    fill={style.stroke}
                    fontWeight={600}
                  >
                    {status}
                  </text>
                  <text
                    x={x + 12}
                    y={y + 42}
                    fontSize={12}
                    fontWeight={600}
                    fill="var(--foreground)"
                  >
                    {title.length > 22 ? `${title.slice(0, 21)}…` : title}
                  </text>
                  <text x={x + 12} y={y + 58} fontSize={9.5} fill="var(--muted-foreground)">
                    {state?.items
                      ? `${state.items.filter((i) => i.status === 'completed').length}/${state.items.length} items`
                      : state?.branch
                        ? `branch: ${state.branch}`
                        : node.id}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Linear Step Execution List */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <h3 className="text-xs font-semibold text-foreground">Steps ({laidNodes.length})</h3>
          <div className="flex items-center gap-1">
            {(() => {
              const firstFailed = laidNodes.find((n) => run.nodes[n.id]?.status === 'failed');
              return firstFailed ? (
                <Button
                  size="xs"
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => focusStep(firstFailed.id)}
                  icon={<AlertCircle className="w-3 h-3" />}
                >
                  Jump to failure
                </Button>
              ) : null;
            })()}
            <Button
              size="xs"
              variant="ghost"
              onClick={() => setExpandedSteps(Object.fromEntries(laidNodes.map((n) => [n.id, true])))}
            >
              Expand all
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setExpandedSteps({})}>
              Collapse all
            </Button>
          </div>
        </div>
        {laidNodes.map((node) => {
          const state = run.nodes[node.id];
          const status: ForkNodeRunStatus = state?.status ?? 'waiting';
          const style = NODE_STATUS_STYLE[status];
          const meta = STEP_META_BY_TYPE[node.type];
          const expanded = Boolean(expandedSteps[node.id]);
          const hasDetails = Boolean(
            state?.result || state?.error || (state?.items && state.items.length > 0) || state?.childRunId
          );
          return (
            <div
              key={node.id}
              id={stepCardId(node.id)}
              className={cn(
                'orca-card overflow-hidden transition-colors scroll-mt-4',
                selectedStepId === node.id && 'border-ring/60'
              )}
            >
              <button
                type="button"
                onClick={() =>
                  setExpandedSteps((prev) => ({ ...prev, [node.id]: !prev[node.id] }))
                }
                className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover-surface cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {expanded ? (
                    <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  )}
                  <span
                    className={cn(
                      'px-1.5 py-0.5 rounded text-[10px] font-semibold border shrink-0',
                      meta.badgeBg
                    )}
                  >
                    {meta.shortLabel}
                  </span>
                  <span className="text-xs font-semibold text-foreground truncate">
                    {stepDisplayName(node)}
                  </span>
                  <span className="text-[10.5px] font-mono text-muted-foreground hidden sm:inline">
                    {node.id}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {state?.branch && (
                    <Badge variant="outline" className="font-mono">
                      → {state.branch}
                    </Badge>
                  )}
                  {state?.taskId && (
                    <span className="text-[10.5px] font-mono text-muted-foreground hidden md:inline">
                      task: {state.taskId.slice(0, 8)}
                    </span>
                  )}
                  <Badge variant={style.badge}>{status}</Badge>
                </div>
              </button>

              {expanded && (
                <div className="px-4 pb-3.5 pt-2 border-t border-border/60 space-y-2.5 text-xs bg-surface/25">
                  {state?.childRunId && (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-card border border-border px-3 py-2">
                      <span className="text-muted-foreground">
                        Child sub-workflow run:{' '}
                        <span className="font-mono text-foreground">{state.childRunId}</span>
                      </span>
                      {onOpenChildRun && (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => onOpenChildRun(state.childRunId!)}
                          icon={<ExternalLink className="w-3 h-3" />}
                        >
                          Open Child Run
                        </Button>
                      )}
                    </div>
                  )}

                  {state?.error && (
                    <div className="rounded-lg bg-destructive/10 border border-destructive/25 p-2.5 text-destructive">
                      {state.error}
                    </div>
                  )}

                  {/* Retry / ForEach items */}
                  {state?.items && state.items.length > 0 && (
                    <div className="space-y-1.5">
                      <span className="text-[11px] font-semibold text-muted-foreground">
                        {node.type === 'retry' ? 'Retry Attempts' : 'For-Each Items'} (
                        {state.items.length})
                      </span>
                      <div className="space-y-1.5">
                        {state.items.map((item, idx) => (
                          <div
                            key={`${idx}-${item.taskId ?? item.text}`}
                            className="rounded-lg bg-card border border-border p-2.5 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-foreground truncate">
                                {item.attempt !== undefined ? `Attempt #${item.attempt}: ` : ''}
                                {item.text}
                              </span>
                              <Badge
                                variant={
                                  item.status === 'completed'
                                    ? 'success'
                                    : item.status === 'failed'
                                      ? 'danger'
                                      : item.status === 'running'
                                        ? 'warning'
                                        : 'neutral'
                                }
                              >
                                {item.status}
                              </Badge>
                            </div>
                            {item.error && (
                              <p className="text-[11px] text-destructive">{item.error}</p>
                            )}
                            {item.result && (
                              <pre className="text-[11px] font-mono text-muted-foreground whitespace-pre-wrap bg-background/60 rounded p-2 max-h-36 overflow-y-auto orca-scroll">
                                {item.result}
                              </pre>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {state?.result ? (
                    <div className="space-y-1">
                      <span className="text-[11px] font-semibold text-muted-foreground">
                        Step Result
                      </span>
                      <div className="rounded-lg bg-background/70 border border-border p-3 max-h-64 overflow-y-auto orca-scroll">
                        <MarkdownView content={state.result} />
                      </div>
                    </div>
                  ) : !hasDetails ? (
                    <p className="text-[11px] text-muted-foreground">
                      No output recorded for this step yet.
                    </p>
                  ) : null}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
