import React, { useState } from 'react';
import {
  AlertTriangle,
  Copy,
  Link2,
  Plus,
  Trash2,
} from 'lucide-react';
import type { RepoSummary } from '@/rpc';
import { Badge, Button, IconButton, cn } from '@/components/ui';
import {
  ALLOWED_CLAUDE_MODELS,
  ALLOWED_EFFORTS,
  DEFAULT_AGENT,
  DEFAULT_EFFORT,
  DEFAULT_MODEL,
  FORK_EDGE_WHEN,
  FORK_LOCAL_HOST_ENVIRONMENT_ID,
  FORK_NOTIFY_CHANNELS,
  FORK_PR_EVENTS,
  FORK_SWITCH_OTHERWISE,
  FORK_TASK_ROLES,
  edgeLabel,
  modelCeilingProblem,
  stepDisplayName,
  type ForkEdgeWhen,
  type ForkNotifyChannel,
  type ForkPlanItemReadyTrigger,
  type ForkPrEvent,
  type ForkPrStateTrigger,
  type ForkTaskRole,
  type ForkWorkflowEdge,
  type ForkWorkflowInput,
  type ForkWorkflowNode,
  type ForkWorkflowTemplate,
  type OrchestraTerminal,
} from './types';
import { STEP_META_BY_TYPE, generateUniqueId } from './workflowTemplates';

export type InspectorTab = 'selected' | 'schedule' | 'triggers' | 'inputs' | 'limits';

export interface WorkflowInspectorProps {
  template: ForkWorkflowTemplate;
  allTemplates: ForkWorkflowTemplate[];
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  repos: RepoSummary[];
  terminals: OrchestraTerminal[];
  onChangeTemplate: (next: ForkWorkflowTemplate) => void;
  onSelectNode: (nodeId: string | null) => void;
  onSelectEdge: (edgeId: string | null) => void;
  onDuplicateNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
}

const CRON_PRESETS: Array<{ label: string; cron: string }> = [
  { label: 'Every hour', cron: '0 * * * *' },
  { label: 'Daily 09:00', cron: '0 9 * * *' },
  { label: 'Weekdays 09:00', cron: '0 9 * * 1-5' },
  { label: 'Mondays 09:00', cron: '0 9 * * 1' },
];

const INPUT_CLS =
  'w-full rounded-lg bg-input border border-border px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35';

const LABEL_CLS = 'block text-[11px] font-medium text-muted-foreground mb-1';

export function WorkflowInspector({
  template,
  allTemplates,
  selectedNodeId,
  selectedEdgeId,
  repos,
  terminals,
  onChangeTemplate,
  onSelectNode,
  onSelectEdge,
  onDuplicateNode,
  onDeleteNode,
}: WorkflowInspectorProps) {
  const [tab, setTab] = useState<InspectorTab>('selected');
  const [newEdgeTarget, setNewEdgeTarget] = useState('');
  const [newEdgeBranch, setNewEdgeBranch] = useState('');
  const [newEdgeWhen, setNewEdgeWhen] = useState<ForkEdgeWhen>('success');

  const selectedNode = template.nodes.find((n) => n.id === selectedNodeId) ?? null;
  const selectedEdge = template.edges.find((e) => e.id === selectedEdgeId) ?? null;

  const updateNode = (nodeId: string, updater: (node: ForkWorkflowNode) => ForkWorkflowNode) => {
    onChangeTemplate({
      ...template,
      nodes: template.nodes.map((n) => (n.id === nodeId ? updater(n) : n)),
      updatedAt: Date.now(),
    });
  };

  const updateEdge = (edgeId: string, patch: Partial<ForkWorkflowEdge>) => {
    onChangeTemplate({
      ...template,
      edges: template.edges.map((e) => (e.id === edgeId ? { ...e, ...patch } : e)),
      updatedAt: Date.now(),
    });
  };

  const removeEdge = (edgeId: string) => {
    onChangeTemplate({
      ...template,
      edges: template.edges.filter((e) => e.id !== edgeId),
      updatedAt: Date.now(),
    });
    if (selectedEdgeId === edgeId) onSelectEdge(null);
  };

  const addOutgoingEdge = (sourceNode: ForkWorkflowNode) => {
    if (!newEdgeTarget || newEdgeTarget === sourceNode.id) return;
    const isBranching =
      sourceNode.type === 'condition' ||
      sourceNode.type === 'judge' ||
      sourceNode.type === 'gate' ||
      sourceNode.type === 'switch';
    const id = generateUniqueId(
      'e',
      template.edges.map((e) => e.id)
    );
    const branch = isBranching
      ? newEdgeBranch ||
        (sourceNode.type === 'switch'
          ? sourceNode.cases[0]?.id ?? FORK_SWITCH_OTHERWISE
          : 'then')
      : undefined;
    const edge: ForkWorkflowEdge = {
      id,
      source: sourceNode.id,
      target: newEdgeTarget,
      ...(branch ? { branch } : { when: newEdgeWhen }),
    };
    onChangeTemplate({
      ...template,
      edges: [...template.edges, edge],
      updatedAt: Date.now(),
    });
    setNewEdgeTarget('');
  };

  /* -------------------- Shared Agent Model/Effort Fields ------------------- */

  const renderAgentConfig = (
    cfg: { agent?: string; model?: string; effort?: string; role?: ForkTaskRole; timeoutMs?: number },
    onPatch: (patch: Partial<typeof cfg>) => void,
    showRole = true
  ) => {
    const agent = cfg.agent ?? DEFAULT_AGENT;
    const model = cfg.model ?? DEFAULT_MODEL;
    const effort = cfg.effort ?? DEFAULT_EFFORT;
    const problem = modelCeilingProblem(agent, model, effort);
    const isClaude = agent.toLowerCase() === 'claude';

    return (
      <div className="space-y-2.5 p-3 rounded-xl bg-surface/45 border border-border">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-foreground">Agent & Ceiling</span>
          <Badge variant="ai" className="text-[9.5px] font-mono">
            ≤ sonnet-5-5 · medium
          </Badge>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={LABEL_CLS}>Agent</label>
            <select
              value={agent}
              onChange={(e) => {
                const nextAgent = e.target.value;
                onPatch({
                  agent: nextAgent,
                  model: nextAgent === 'claude' ? DEFAULT_MODEL : cfg.model,
                  effort:
                    cfg.effort === 'low' || cfg.effort === 'medium' ? cfg.effort : DEFAULT_EFFORT,
                });
              }}
              className={INPUT_CLS}
            >
              <option value="claude">claude (default)</option>
              <option value="codex">codex</option>
              <option value="agy">agy</option>
            </select>
          </div>
          {showRole && (
            <div>
              <label className={LABEL_CLS}>Role</label>
              <select
                value={cfg.role ?? 'build'}
                onChange={(e) => onPatch({ role: e.target.value as ForkTaskRole })}
                className={INPUT_CLS}
              >
                {FORK_TASK_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={LABEL_CLS}>Model</label>
            {isClaude ? (
              <select
                value={
                  (ALLOWED_CLAUDE_MODELS as readonly string[]).includes(model)
                    ? model
                    : DEFAULT_MODEL
                }
                onChange={(e) => onPatch({ model: e.target.value })}
                className={INPUT_CLS}
              >
                {ALLOWED_CLAUDE_MODELS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={model}
                onChange={(e) => onPatch({ model: e.target.value })}
                placeholder="Model name…"
                className={INPUT_CLS}
              />
            )}
          </div>
          <div>
            <label className={LABEL_CLS}>Effort</label>
            <select
              value={effort === 'low' ? 'low' : 'medium'}
              onChange={(e) => onPatch({ effort: e.target.value })}
              className={INPUT_CLS}
            >
              {ALLOWED_EFFORTS.map((ef) => (
                <option key={ef} value={ef}>
                  {ef}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className={LABEL_CLS}>Start Timeout (seconds)</label>
          <input
            type="number"
            min={1}
            max={86400}
            value={cfg.timeoutMs ? Math.round(cfg.timeoutMs / 1000) : ''}
            onChange={(e) => {
              const sec = Number(e.target.value);
              onPatch({ timeoutMs: sec > 0 ? Math.min(86400, sec) * 1000 : undefined });
            }}
            placeholder="Default"
            className={INPUT_CLS}
          />
        </div>

        {problem && (
          <div className="flex items-start gap-1.5 text-[11px] text-destructive bg-destructive/10 border border-destructive/25 rounded-lg p-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{problem}</span>
          </div>
        )}
      </div>
    );
  };

  /* --------------------------- Step Type Forms ----------------------------- */

  const renderNodeFields = (node: ForkWorkflowNode) => {
    const taskNodes = template.nodes.filter((n) => n.id !== node.id);

    switch (node.type) {
      case 'task':
        return (
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLS}>Title</label>
              <input
                value={node.title}
                onChange={(e) => updateNode(node.id, () => ({ ...node, title: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Prompt / Spec</label>
              <textarea
                rows={5}
                value={node.spec}
                onChange={(e) => updateNode(node.id, () => ({ ...node, spec: e.target.value }))}
                placeholder="Supports {{input.<name>}}, {{values.<name>}}, {{steps.<id>.result}}"
                className={cn(INPUT_CLS, 'font-mono')}
              />
            </div>
            {renderAgentConfig(
              node,
              (patch) => updateNode(node.id, () => ({ ...node, ...patch })),
              true
            )}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className={LABEL_CLS}>Retries (0–5)</label>
                <input
                  type="number"
                  min={0}
                  max={5}
                  value={node.retries ?? 0}
                  onChange={(e) =>
                    updateNode(node.id, () => ({
                      ...node,
                      retries: Math.max(0, Math.min(5, Number(e.target.value) || 0)),
                    }))
                  }
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className={LABEL_CLS}>Worktree</label>
                <select
                  value={node.worktree ?? ''}
                  onChange={(e) =>
                    updateNode(node.id, () => ({
                      ...node,
                      worktree: e.target.value || undefined,
                    }))
                  }
                  className={INPUT_CLS}
                >
                  <option value="">Inherit run worktree</option>
                  <option value="current">current</option>
                  <option value="new-child">new-child</option>
                  <option value="new-top-level">new-top-level</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className={LABEL_CLS}>Base Branch</label>
                <input
                  value={node.baseBranch ?? ''}
                  onChange={(e) =>
                    updateNode(node.id, () => ({
                      ...node,
                      baseBranch: e.target.value.trim() || undefined,
                    }))
                  }
                  placeholder="Optional (e.g. main)"
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className={LABEL_CLS}>Setup Script</label>
                <select
                  value={node.setup ?? 'inherit'}
                  onChange={(e) =>
                    updateNode(node.id, () => ({
                      ...node,
                      setup: e.target.value as 'run' | 'skip' | 'inherit',
                    }))
                  }
                  className={INPUT_CLS}
                >
                  <option value="inherit">inherit</option>
                  <option value="run">run</option>
                  <option value="skip">skip</option>
                </select>
              </div>
            </div>
          </div>
        );

      case 'approval':
        return (
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLS}>Title</label>
              <input
                value={node.title}
                onChange={(e) => updateNode(node.id, () => ({ ...node, title: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Instructions</label>
              <textarea
                rows={4}
                value={node.instructions ?? ''}
                onChange={(e) =>
                  updateNode(node.id, () => ({ ...node, instructions: e.target.value }))
                }
                placeholder="Context shown to the human reviewer…"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Store Answer As Value Name (optional)</label>
              <input
                value={node.answerName ?? ''}
                onChange={(e) =>
                  updateNode(node.id, () => ({
                    ...node,
                    answerName: e.target.value.trim() || undefined,
                  }))
                }
                placeholder="e.g. reviewer_notes → {{values.reviewer_notes}}"
                className={cn(INPUT_CLS, 'font-mono')}
              />
            </div>
          </div>
        );

      case 'delay':
        return (
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLS}>Title</label>
              <input
                value={node.title ?? ''}
                onChange={(e) => updateNode(node.id, () => ({ ...node, title: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Delay Minutes (1–10080)</label>
              <input
                type="number"
                min={1}
                max={10080}
                value={node.minutes}
                onChange={(e) =>
                  updateNode(node.id, () => ({
                    ...node,
                    minutes: Math.max(1, Math.min(10080, Number(e.target.value) || 1)),
                  }))
                }
                className={INPUT_CLS}
              />
            </div>
          </div>
        );

      case 'condition':
        return (
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLS}>Title</label>
              <input
                value={node.title ?? ''}
                onChange={(e) => updateNode(node.id, () => ({ ...node, title: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Condition Kind</label>
              <select
                value={node.test.kind}
                onChange={(e) =>
                  updateNode(node.id, () => ({
                    ...node,
                    test:
                      e.target.value === 'status'
                        ? { kind: 'status', status: 'completed' }
                        : { kind: 'result', op: 'includes', value: 'PASS' },
                  }))
                }
                className={INPUT_CLS}
              >
                <option value="status">Upstream Task Status</option>
                <option value="result">Upstream Result Text</option>
              </select>
            </div>
            {node.test.kind === 'status' ? (
              <div>
                <label className={LABEL_CLS}>Matches Status</label>
                <select
                  value={node.test.status}
                  onChange={(e) =>
                    updateNode(node.id, () => ({
                      ...node,
                      test: {
                        kind: 'status',
                        status: e.target.value as 'completed' | 'failed',
                      },
                    }))
                  }
                  className={INPUT_CLS}
                >
                  <option value="completed">completed</option>
                  <option value="failed">failed</option>
                </select>
              </div>
            ) : (
              <div className="space-y-2">
                <div>
                  <label className={LABEL_CLS}>Operator</label>
                  <select
                    value={node.test.op}
                    onChange={(e) =>
                      updateNode(node.id, () => ({
                        ...node,
                        test: {
                          kind: 'result',
                          op: e.target.value as 'includes' | 'notIncludes' | 'equals',
                          value: node.test.kind === 'result' ? node.test.value : '',
                        },
                      }))
                    }
                    className={INPUT_CLS}
                  >
                    <option value="includes">includes</option>
                    <option value="notIncludes">does not include</option>
                    <option value="equals">equals</option>
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLS}>Match Value</label>
                  <input
                    value={node.test.value}
                    onChange={(e) =>
                      updateNode(node.id, () => ({
                        ...node,
                        test: {
                          kind: 'result',
                          op: node.test.kind === 'result' ? node.test.op : 'includes',
                          value: e.target.value,
                        },
                      }))
                    }
                    className={INPUT_CLS}
                  />
                </div>
              </div>
            )}
          </div>
        );

      case 'judge':
        return (
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLS}>Title</label>
              <input
                value={node.title ?? ''}
                onChange={(e) => updateNode(node.id, () => ({ ...node, title: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>YES/NO Judge Question</label>
              <textarea
                rows={4}
                value={node.question}
                onChange={(e) =>
                  updateNode(node.id, () => ({ ...node, question: e.target.value }))
                }
                placeholder="YES routes to then; NO or error routes to else…"
                className={INPUT_CLS}
              />
            </div>
            {renderAgentConfig(
              node,
              (patch) => updateNode(node.id, () => ({ ...node, ...patch })),
              false
            )}
          </div>
        );

      case 'switch':
        return (
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLS}>Title</label>
              <input
                value={node.title ?? ''}
                onChange={(e) => updateNode(node.id, () => ({ ...node, title: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Compare Run Value (optional; blank = upstream result)</label>
              <input
                value={node.value ?? ''}
                onChange={(e) =>
                  updateNode(node.id, () => ({
                    ...node,
                    value: e.target.value.trim() || undefined,
                  }))
                }
                placeholder="e.g. risk"
                className={cn(INPUT_CLS, 'font-mono')}
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-foreground">
                  Cases ({node.cases.length}/10)
                </span>
                {node.cases.length < 10 && (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      const cid = generateUniqueId(
                        'case',
                        node.cases.map((c) => c.id)
                      );
                      updateNode(node.id, () => ({
                        ...node,
                        cases: [
                          ...node.cases,
                          { id: cid, label: cid, op: 'includes', value: '' },
                        ],
                      }));
                    }}
                    icon={<Plus className="w-3 h-3" />}
                  >
                    Case
                  </Button>
                )}
              </div>
              {node.cases.map((c, idx) => (
                <div
                  key={c.id}
                  className="p-2.5 rounded-lg bg-surface/50 border border-border space-y-2"
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      value={c.label ?? c.id}
                      onChange={(e) => {
                        const next = [...node.cases];
                        next[idx] = { ...c, label: e.target.value };
                        updateNode(node.id, () => ({ ...node, cases: next }));
                      }}
                      placeholder="Label"
                      className={INPUT_CLS}
                    />
                    {node.cases.length > 1 && (
                      <IconButton
                        size="xs"
                        label="Remove case"
                        onClick={() =>
                          updateNode(node.id, () => ({
                            ...node,
                            cases: node.cases.filter((_, i) => i !== idx),
                          }))
                        }
                      >
                        <Trash2 className="w-3 h-3" />
                      </IconButton>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      value={c.op}
                      onChange={(e) => {
                        const next = [...node.cases];
                        next[idx] = {
                          ...c,
                          op: e.target.value as 'includes' | 'notIncludes' | 'equals',
                        };
                        updateNode(node.id, () => ({ ...node, cases: next }));
                      }}
                      className={INPUT_CLS}
                    >
                      <option value="includes">includes</option>
                      <option value="notIncludes">notIncludes</option>
                      <option value="equals">equals</option>
                    </select>
                    <input
                      value={c.value}
                      onChange={(e) => {
                        const next = [...node.cases];
                        next[idx] = { ...c, value: e.target.value };
                        updateNode(node.id, () => ({ ...node, cases: next }));
                      }}
                      placeholder="Value"
                      className={INPUT_CLS}
                    />
                  </div>
                  <label className="flex items-center gap-2 text-[11px] text-muted-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(c.stops)}
                      onChange={(e) => {
                        const next = [...node.cases];
                        next[idx] = { ...c, stops: e.target.checked };
                        updateNode(node.id, () => ({ ...node, cases: next }));
                      }}
                    />
                    Ends branch here (no outgoing edge)
                  </label>
                </div>
              ))}
              <label className="flex items-center gap-2 text-[11px] text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(node.otherwiseStops)}
                  onChange={(e) =>
                    updateNode(node.id, () => ({ ...node, otherwiseStops: e.target.checked }))
                  }
                />
                "otherwise" branch ends here
              </label>
            </div>
          </div>
        );

      case 'join':
        return (
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLS}>Title</label>
              <input
                value={node.title ?? ''}
                onChange={(e) => updateNode(node.id, () => ({ ...node, title: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Join Mode</label>
              <select
                value={node.mode}
                onChange={(e) =>
                  updateNode(node.id, () => ({
                    ...node,
                    mode: e.target.value as 'all' | 'any',
                  }))
                }
                className={INPUT_CLS}
              >
                <option value="all">All incoming steps settled</option>
                <option value="any">First incoming step followed</option>
              </select>
            </div>
          </div>
        );

      case 'value':
        return (
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLS}>Title</label>
              <input
                value={node.title ?? ''}
                onChange={(e) => updateNode(node.id, () => ({ ...node, title: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Value Name ({`{{values.${node.name || 'name'}}}`})</label>
              <input
                value={node.name}
                onChange={(e) =>
                  updateNode(node.id, () => ({ ...node, name: e.target.value.trim() }))
                }
                className={cn(INPUT_CLS, 'font-mono')}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Source Kind</label>
              <select
                value={node.source.kind}
                onChange={(e) => {
                  const k = e.target.value;
                  const firstStep = taskNodes[0]?.id ?? '';
                  updateNode(node.id, () => ({
                    ...node,
                    source:
                      k === 'literal'
                        ? { kind: 'literal', text: '' }
                        : k === 'json'
                          ? { kind: 'json', from: firstStep, path: '' }
                          : { kind: 'between', from: firstStep, after: '', before: '' },
                  }));
                }}
                className={INPUT_CLS}
              >
                <option value="literal">Literal text</option>
                <option value="json">JSON field from step result</option>
                <option value="between">Text between markers</option>
              </select>
            </div>
            {node.source.kind === 'literal' && (
              <div>
                <label className={LABEL_CLS}>Text</label>
                <input
                  value={node.source.text}
                  onChange={(e) =>
                    updateNode(node.id, () => ({
                      ...node,
                      source: { kind: 'literal', text: e.target.value },
                    }))
                  }
                  className={INPUT_CLS}
                />
              </div>
            )}
            {node.source.kind === 'json' && (
              <>
                <div>
                  <label className={LABEL_CLS}>From Step</label>
                  <select
                    value={node.source.from}
                    onChange={(e) =>
                      updateNode(node.id, () => ({
                        ...node,
                        source: {
                          kind: 'json',
                          from: e.target.value,
                          path: node.source.kind === 'json' ? node.source.path : '',
                        },
                      }))
                    }
                    className={INPUT_CLS}
                  >
                    <option value="">Select step…</option>
                    {taskNodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {stepDisplayName(n)} ({n.id})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLS}>JSON Path (e.g. risk or items.0.name)</label>
                  <input
                    value={node.source.path}
                    onChange={(e) =>
                      updateNode(node.id, () => ({
                        ...node,
                        source: {
                          kind: 'json',
                          from: node.source.kind === 'json' ? node.source.from : '',
                          path: e.target.value,
                        },
                      }))
                    }
                    className={cn(INPUT_CLS, 'font-mono')}
                  />
                </div>
              </>
            )}
            {node.source.kind === 'between' && (
              <>
                <div>
                  <label className={LABEL_CLS}>From Step</label>
                  <select
                    value={node.source.from}
                    onChange={(e) =>
                      updateNode(node.id, () => ({
                        ...node,
                        source: {
                          kind: 'between',
                          from: e.target.value,
                          after: node.source.kind === 'between' ? node.source.after : '',
                          before: node.source.kind === 'between' ? node.source.before : '',
                        },
                      }))
                    }
                    className={INPUT_CLS}
                  >
                    <option value="">Select step…</option>
                    {taskNodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {stepDisplayName(n)} ({n.id})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className={LABEL_CLS}>After marker</label>
                    <input
                      value={node.source.after}
                      onChange={(e) =>
                        updateNode(node.id, () => ({
                          ...node,
                          source: {
                            kind: 'between',
                            from: node.source.kind === 'between' ? node.source.from : '',
                            after: e.target.value,
                            before: node.source.kind === 'between' ? node.source.before : '',
                          },
                        }))
                      }
                      className={INPUT_CLS}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLS}>Before marker</label>
                    <input
                      value={node.source.before}
                      onChange={(e) =>
                        updateNode(node.id, () => ({
                          ...node,
                          source: {
                            kind: 'between',
                            from: node.source.kind === 'between' ? node.source.from : '',
                            after: node.source.kind === 'between' ? node.source.after : '',
                            before: e.target.value,
                          },
                        }))
                      }
                      className={INPUT_CLS}
                    />
                  </div>
                </div>
              </>
            )}
          </div>
        );

      case 'foreach':
        return (
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLS}>Title</label>
              <input
                value={node.title ?? ''}
                onChange={(e) => updateNode(node.id, () => ({ ...node, title: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Items Source</label>
              <select
                value={node.items.kind}
                onChange={(e) => {
                  const k = e.target.value;
                  updateNode(node.id, () => ({
                    ...node,
                    items:
                      k === 'list'
                        ? { kind: 'list', items: ['item 1'] }
                        : k === 'result'
                          ? { kind: 'result', from: taskNodes[0]?.id ?? '' }
                          : { kind: 'value', name: 'items' },
                  }));
                }}
                className={INPUT_CLS}
              >
                <option value="list">Static list (one per line)</option>
                <option value="result">Lines / JSON array from step result</option>
                <option value="value">Run value</option>
              </select>
            </div>
            {node.items.kind === 'list' && (
              <div>
                <label className={LABEL_CLS}>Items (one per line, max 20)</label>
                <textarea
                  rows={3}
                  value={node.items.items.join('\n')}
                  onChange={(e) =>
                    updateNode(node.id, () => ({
                      ...node,
                      items: {
                        kind: 'list',
                        items: e.target.value
                          .split('\n')
                          .map((s) => s.trim())
                          .filter(Boolean)
                          .slice(0, 20),
                      },
                    }))
                  }
                  className={INPUT_CLS}
                />
              </div>
            )}
            {node.items.kind === 'result' && (
              <div>
                <label className={LABEL_CLS}>From Step</label>
                <select
                  value={node.items.from}
                  onChange={(e) =>
                    updateNode(node.id, () => ({
                      ...node,
                      items: { kind: 'result', from: e.target.value },
                    }))
                  }
                  className={INPUT_CLS}
                >
                  <option value="">Select step…</option>
                  {taskNodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {stepDisplayName(n)} ({n.id})
                    </option>
                  ))}
                </select>
              </div>
            )}
            {node.items.kind === 'value' && (
              <div>
                <label className={LABEL_CLS}>Value Name</label>
                <input
                  value={node.items.name}
                  onChange={(e) =>
                    updateNode(node.id, () => ({
                      ...node,
                      items: { kind: 'value', name: e.target.value.trim() },
                    }))
                  }
                  className={cn(INPUT_CLS, 'font-mono')}
                />
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className={LABEL_CLS}>Max Concurrent (1–5)</label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={node.maxConcurrent ?? 2}
                  onChange={(e) =>
                    updateNode(node.id, () => ({
                      ...node,
                      maxConcurrent: Math.max(1, Math.min(5, Number(e.target.value) || 2)),
                    }))
                  }
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className={LABEL_CLS}>On Item Failure</label>
                <select
                  value={node.onFailure}
                  onChange={(e) =>
                    updateNode(node.id, () => ({
                      ...node,
                      onFailure: e.target.value as 'continue' | 'fail',
                    }))
                  }
                  className={INPUT_CLS}
                >
                  <option value="continue">Continue remaining</option>
                  <option value="fail">Stop & fail step</option>
                </select>
              </div>
            </div>
            <div>
              <label className={LABEL_CLS}>Per-Item Spec (use {`{{item}}`})</label>
              <textarea
                rows={4}
                value={node.body.spec}
                onChange={(e) =>
                  updateNode(node.id, () => ({
                    ...node,
                    body: { ...node.body, spec: e.target.value },
                  }))
                }
                className={cn(INPUT_CLS, 'font-mono')}
              />
            </div>
            {renderAgentConfig(
              node.body,
              (patch) =>
                updateNode(node.id, () => ({ ...node, body: { ...node.body, ...patch } })),
              true
            )}
          </div>
        );

      case 'retry':
        return (
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLS}>Title</label>
              <input
                value={node.title ?? ''}
                onChange={(e) => updateNode(node.id, () => ({ ...node, title: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className={LABEL_CLS}>Max Iterations (1–10)</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={node.maxIterations}
                  onChange={(e) =>
                    updateNode(node.id, () => ({
                      ...node,
                      maxIterations: Math.max(1, Math.min(10, Number(e.target.value) || 3)),
                    }))
                  }
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className={LABEL_CLS}>Pass Condition</label>
                <select
                  value={node.until.op}
                  onChange={(e) =>
                    updateNode(node.id, () => ({
                      ...node,
                      until: {
                        ...node.until,
                        op: e.target.value as 'includes' | 'notIncludes' | 'equals',
                      },
                    }))
                  }
                  className={INPUT_CLS}
                >
                  <option value="includes">includes</option>
                  <option value="notIncludes">notIncludes</option>
                  <option value="equals">equals</option>
                </select>
              </div>
            </div>
            <div>
              <label className={LABEL_CLS}>Pass Text (e.g. LGTM)</label>
              <input
                value={node.until.value}
                onChange={(e) =>
                  updateNode(node.id, () => ({
                    ...node,
                    until: { ...node.until, value: e.target.value },
                  }))
                }
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Attempt Spec (use {`{{feedback}}`})</label>
              <textarea
                rows={4}
                value={node.body.spec}
                onChange={(e) =>
                  updateNode(node.id, () => ({
                    ...node,
                    body: { ...node.body, spec: e.target.value },
                  }))
                }
                className={cn(INPUT_CLS, 'font-mono')}
              />
            </div>
            {renderAgentConfig(
              node.body,
              (patch) =>
                updateNode(node.id, () => ({ ...node, body: { ...node.body, ...patch } })),
              true
            )}
          </div>
        );

      case 'notify':
        return (
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLS}>Title</label>
              <input
                value={node.title ?? ''}
                onChange={(e) => updateNode(node.id, () => ({ ...node, title: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Channels</label>
              <div className="flex items-center gap-3">
                {FORK_NOTIFY_CHANNELS.map((ch) => {
                  const checked = node.channels.includes(ch);
                  return (
                    <label
                      key={ch}
                      className="inline-flex items-center gap-1.5 text-xs text-foreground cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const next: ForkNotifyChannel[] = e.target.checked
                            ? [...new Set([...node.channels, ch])]
                            : node.channels.filter((c) => c !== ch);
                          updateNode(node.id, () => ({
                            ...node,
                            channels: next.length > 0 ? next : ['orca'],
                          }));
                        }}
                      />
                      <span className="capitalize">{ch === 'orca' ? 'nexora' : ch}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <div>
              <label className={LABEL_CLS}>Heading</label>
              <input
                value={node.heading}
                onChange={(e) => updateNode(node.id, () => ({ ...node, heading: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Message Body</label>
              <textarea
                rows={3}
                value={node.message ?? ''}
                onChange={(e) => updateNode(node.id, () => ({ ...node, message: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
          </div>
        );

      case 'gate':
        return (
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLS}>Title</label>
              <input
                value={node.title ?? ''}
                onChange={(e) => updateNode(node.id, () => ({ ...node, title: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Decision Question</label>
              <textarea
                rows={3}
                value={node.question}
                onChange={(e) =>
                  updateNode(node.id, () => ({ ...node, question: e.target.value }))
                }
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Options (2–6, one per line; 1st = then)</label>
              <textarea
                rows={3}
                value={node.options.join('\n')}
                onChange={(e) =>
                  updateNode(node.id, () => ({
                    ...node,
                    options: e.target.value
                      .split('\n')
                      .slice(0, 6),
                  }))
                }
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>On Other Answer</label>
              <select
                value={node.onOther}
                onChange={(e) =>
                  updateNode(node.id, () => ({
                    ...node,
                    onOther: e.target.value as 'else' | 'fail',
                  }))
                }
                className={INPUT_CLS}
              >
                <option value="else">Follow "else" branch</option>
                <option value="fail">Fail this step</option>
              </select>
            </div>
          </div>
        );

      case 'waitfor':
        return (
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLS}>Title</label>
              <input
                value={node.title ?? ''}
                onChange={(e) => updateNode(node.id, () => ({ ...node, title: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Check Kind</label>
              <select
                value={node.check.kind}
                onChange={(e) => {
                  const k = e.target.value;
                  updateNode(node.id, () => ({
                    ...node,
                    check:
                      k === 'file-exists'
                        ? { kind: 'file-exists', worktree: '', path: '' }
                        : k === 'branch-merged'
                          ? { kind: 'branch-merged', repo: '', branch: '' }
                          : { kind: 'pr-checks', repo: '', branch: '' },
                  }));
                }}
                className={INPUT_CLS}
              >
                <option value="pr-checks">PR checks passed</option>
                <option value="branch-merged">Branch merged</option>
                <option value="file-exists">File exists in worktree</option>
              </select>
            </div>
            {node.check.kind === 'file-exists' ? (
              <>
                <div>
                  <label className={LABEL_CLS}>Worktree Selector (optional)</label>
                  <input
                    value={node.check.worktree}
                    onChange={(e) =>
                      updateNode(node.id, () => ({
                        ...node,
                        check: {
                          kind: 'file-exists',
                          worktree: e.target.value,
                          path: node.check.kind === 'file-exists' ? node.check.path : '',
                        },
                      }))
                    }
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLS}>Relative File Path</label>
                  <input
                    value={node.check.path}
                    onChange={(e) =>
                      updateNode(node.id, () => ({
                        ...node,
                        check: {
                          kind: 'file-exists',
                          worktree: node.check.kind === 'file-exists' ? node.check.worktree : '',
                          path: e.target.value,
                        },
                      }))
                    }
                    placeholder="e.g. dist/report.json"
                    className={cn(INPUT_CLS, 'font-mono')}
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className={LABEL_CLS}>Repo Selector (optional)</label>
                  <input
                    value={node.check.repo}
                    onChange={(e) => {
                      const prevCheck = node.check;
                      if (prevCheck.kind === 'file-exists') return;
                      updateNode(node.id, () => ({
                        ...node,
                        check: { ...prevCheck, repo: e.target.value },
                      }));
                    }}
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLS}>Branch</label>
                  <input
                    value={node.check.branch}
                    onChange={(e) => {
                      const prevCheck = node.check;
                      if (prevCheck.kind === 'file-exists') return;
                      updateNode(node.id, () => ({
                        ...node,
                        check: { ...prevCheck, branch: e.target.value },
                      }));
                    }}
                    placeholder="e.g. feat/my-pr"
                    className={cn(INPUT_CLS, 'font-mono')}
                  />
                </div>
              </>
            )}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className={LABEL_CLS}>Poll Interval (30–3600s)</label>
                <input
                  type="number"
                  min={30}
                  max={3600}
                  value={node.intervalSeconds}
                  onChange={(e) =>
                    updateNode(node.id, () => ({
                      ...node,
                      intervalSeconds: Math.max(30, Math.min(3600, Number(e.target.value) || 60)),
                    }))
                  }
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label className={LABEL_CLS}>Timeout (1–1440m)</label>
                <input
                  type="number"
                  min={1}
                  max={1440}
                  value={node.timeoutMinutes}
                  onChange={(e) =>
                    updateNode(node.id, () => ({
                      ...node,
                      timeoutMinutes: Math.max(1, Math.min(1440, Number(e.target.value) || 60)),
                    }))
                  }
                  className={INPUT_CLS}
                />
              </div>
            </div>
          </div>
        );

      case 'subflow': {
        const candidates = allTemplates.filter((t) => t.id !== template.id);
        return (
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLS}>Title</label>
              <input
                value={node.title ?? ''}
                onChange={(e) => updateNode(node.id, () => ({ ...node, title: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Target Saved Workflow</label>
              <select
                value={node.templateId ?? ''}
                onChange={(e) =>
                  updateNode(node.id, () => ({
                    ...node,
                    templateId: e.target.value || undefined,
                  }))
                }
                className={INPUT_CLS}
              >
                <option value="">Choose workflow…</option>
                {candidates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.id})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-foreground">Child Inputs</span>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    updateNode(node.id, () => ({
                      ...node,
                      inputs: [...(node.inputs ?? []), { name: 'goal', value: '' }],
                    }))
                  }
                  icon={<Plus className="w-3 h-3" />}
                >
                  Add
                </Button>
              </div>
              {(node.inputs ?? []).map((inp, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <input
                    value={inp.name}
                    onChange={(e) => {
                      const next = [...(node.inputs ?? [])];
                      next[idx] = { ...inp, name: e.target.value };
                      updateNode(node.id, () => ({ ...node, inputs: next }));
                    }}
                    placeholder="name"
                    className={cn(INPUT_CLS, 'w-28 font-mono')}
                  />
                  <input
                    value={inp.value}
                    onChange={(e) => {
                      const next = [...(node.inputs ?? [])];
                      next[idx] = { ...inp, value: e.target.value };
                      updateNode(node.id, () => ({ ...node, inputs: next }));
                    }}
                    placeholder="value / {{input.x}}"
                    className={INPUT_CLS}
                  />
                  <IconButton
                    size="xs"
                    label="Remove input"
                    onClick={() =>
                      updateNode(node.id, () => ({
                        ...node,
                        inputs: (node.inputs ?? []).filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    <Trash2 className="w-3 h-3" />
                  </IconButton>
                </div>
              ))}
            </div>
          </div>
        );
      }

      case 'end':
        return (
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLS}>Title</label>
              <input
                value={node.title ?? ''}
                onChange={(e) => updateNode(node.id, () => ({ ...node, title: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Run Outcome</label>
              <select
                value={node.outcome}
                onChange={(e) =>
                  updateNode(node.id, () => ({
                    ...node,
                    outcome: e.target.value as 'succeeded' | 'failed',
                  }))
                }
                className={INPUT_CLS}
              >
                <option value="succeeded">Succeeded</option>
                <option value="failed">Failed</option>
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>Completion Message</label>
              <textarea
                rows={3}
                value={node.message ?? ''}
                onChange={(e) => updateNode(node.id, () => ({ ...node, message: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
          </div>
        );
    }
  };

  /* --------------------------- Trigger Helpers ----------------------------- */

  const triggers = template.triggers ?? [];
  const planTrigger = triggers.find((t): t is ForkPlanItemReadyTrigger => t.kind === 'plan-item-ready');
  const prTrigger = triggers.find((t): t is ForkPrStateTrigger => t.kind === 'pr-state-change');
  const petHubTrigger = triggers.find((t) => t.kind === 'pet-hub');
  const petHubEnabled = petHubTrigger ? petHubTrigger.enabled : true;

  const upsertTrigger = (
    kind: 'plan-item-ready' | 'pr-state-change' | 'pet-hub',
    next: ForkWorkflowTemplate['triggers'] extends Array<infer U> | undefined ? U : never
  ) => {
    const others = triggers.filter((t) => t.kind !== kind);
    onChangeTemplate({
      ...template,
      triggers: [...others, next],
      updatedAt: Date.now(),
    });
  };

  /* ------------------------------- Render ---------------------------------- */

  const schedule = template.schedule ?? {
    enabled: false,
    cron: '0 9 * * 1-5',
    environmentId: FORK_LOCAL_HOST_ENVIRONMENT_ID,
    coordinator: terminals[0]?.handle ?? '',
  };

  const inputs = template.inputs ?? [];
  const limits = template.limits ?? {};

  return (
    <aside className="flex flex-col min-h-0 bg-sidebar/30 border-l border-border overflow-hidden">
      {/* 5 Inspector Tabs */}
      <div className="grid grid-cols-5 border-b border-border bg-card/65 p-1 gap-0.5 shrink-0">
        {(
          [
            { id: 'selected', label: 'Selected' },
            { id: 'schedule', label: 'Schedule' },
            { id: 'triggers', label: 'Triggers' },
            { id: 'inputs', label: 'Inputs' },
            { id: 'limits', label: 'Limits' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={cn(
              'h-7 rounded-[6px] text-[11px] font-medium transition-colors cursor-pointer truncate px-1',
              tab === item.id
                ? 'bg-surface text-foreground border border-border shadow-xs'
                : 'text-muted-foreground hover-text-fg'
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Inspector Body */}
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-3.5 space-y-4">
        {/* TAB 1: SELECTED STEP OR EDGE */}
        {tab === 'selected' && (
          <>
            {selectedEdge ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-ai-action" />
                    <span className="text-xs font-semibold text-foreground">Connection</span>
                  </div>
                  <Button
                    size="xs"
                    variant="danger"
                    onClick={() => removeEdge(selectedEdge.id)}
                    icon={<Trash2 className="w-3 h-3" />}
                  >
                    Delete
                  </Button>
                </div>

                {(() => {
                  const src = template.nodes.find((n) => n.id === selectedEdge.source);
                  const dst = template.nodes.find((n) => n.id === selectedEdge.target);
                  const isBranching =
                    src &&
                    (src.type === 'condition' ||
                      src.type === 'judge' ||
                      src.type === 'gate' ||
                      src.type === 'switch');
                  return (
                    <div className="space-y-3">
                      <div className="rounded-lg bg-surface/60 border border-border p-2.5 text-xs">
                        <span className="font-semibold text-foreground">
                          {src ? stepDisplayName(src) : selectedEdge.source}
                        </span>
                        <span className="mx-1.5 text-muted-foreground">→</span>
                        <span className="font-semibold text-foreground">
                          {dst ? stepDisplayName(dst) : selectedEdge.target}
                        </span>
                      </div>

                      {isBranching ? (
                        <div>
                          <label className={LABEL_CLS}>Branch Handle</label>
                          <select
                            value={selectedEdge.branch ?? 'then'}
                            onChange={(e) =>
                              updateEdge(selectedEdge.id, { branch: e.target.value })
                            }
                            className={INPUT_CLS}
                          >
                            {src.type === 'switch' ? (
                              <>
                                {src.cases.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.label || c.id}
                                  </option>
                                ))}
                                <option value={FORK_SWITCH_OTHERWISE}>otherwise</option>
                              </>
                            ) : (
                              <>
                                <option value="then">then</option>
                                <option value="else">else</option>
                              </>
                            )}
                          </select>
                        </div>
                      ) : (
                        <div>
                          <label className={LABEL_CLS}>Follow When</label>
                          <select
                            value={selectedEdge.when ?? 'success'}
                            onChange={(e) =>
                              updateEdge(selectedEdge.id, {
                                when: e.target.value as ForkEdgeWhen,
                              })
                            }
                            className={INPUT_CLS}
                          >
                            {FORK_EDGE_WHEN.map((w) => (
                              <option key={w} value={w}>
                                {w}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            ) : selectedNode ? (
              <div className="space-y-4">
                {/* Step Header */}
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          'px-1.5 py-0.5 rounded text-[10px] font-semibold border',
                          STEP_META_BY_TYPE[selectedNode.type].badgeBg
                        )}
                      >
                        {STEP_META_BY_TYPE[selectedNode.type].label}
                      </span>
                      <span className="text-[10.5px] font-mono text-muted-foreground truncate">
                        {selectedNode.id}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <IconButton
                      size="xs"
                      label="Duplicate step"
                      onClick={() => onDuplicateNode(selectedNode.id)}
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </IconButton>
                    <IconButton
                      size="xs"
                      label="Delete step"
                      onClick={() => onDeleteNode(selectedNode.id)}
                    >
                      <Trash2 className="w-3.5 h-3.5 text-destructive" />
                    </IconButton>
                  </div>
                </div>

                {/* Type-Specific Form */}
                {renderNodeFields(selectedNode)}

                {/* Outgoing Edges Manager */}
                {selectedNode.type !== 'end' && (
                  <div className="space-y-2.5 pt-3 border-t border-border">
                    <span className="text-[11px] font-semibold text-foreground">
                      Outgoing Connections
                    </span>

                    {template.edges
                      .filter((e) => e.source === selectedNode.id)
                      .map((edge) => {
                        const dst = template.nodes.find((n) => n.id === edge.target);
                        const lbl = edgeLabel(edge, selectedNode) || 'on success';
                        return (
                          <div
                            key={edge.id}
                            className="flex items-center justify-between gap-2 rounded-lg bg-surface/60 border border-border px-2.5 py-1.5 text-xs"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onSelectNode(null);
                                onSelectEdge(edge.id);
                              }}
                              className="min-w-0 text-left flex items-center gap-1.5 cursor-pointer"
                            >
                              <Badge variant="outline" className="text-[9.5px]">
                                {lbl}
                              </Badge>
                              <span className="truncate text-foreground font-medium">
                                → {dst ? stepDisplayName(dst) : edge.target}
                              </span>
                            </button>
                            <IconButton
                              size="xs"
                              label="Remove edge"
                              onClick={() => removeEdge(edge.id)}
                            >
                              <Trash2 className="w-3 h-3" />
                            </IconButton>
                          </div>
                        );
                      })}

                    {/* Add Edge Controls */}
                    <div className="space-y-1.5 pt-1">
                      <select
                        value={newEdgeTarget}
                        onChange={(e) => setNewEdgeTarget(e.target.value)}
                        className={INPUT_CLS}
                      >
                        <option value="">Connect to step…</option>
                        {template.nodes
                          .filter((n) => n.id !== selectedNode.id)
                          .map((n) => (
                            <option key={n.id} value={n.id}>
                              {stepDisplayName(n)} ({n.id})
                            </option>
                          ))}
                      </select>

                      {newEdgeTarget && (
                        <div className="flex items-center gap-1.5">
                          {selectedNode.type === 'condition' ||
                          selectedNode.type === 'judge' ||
                          selectedNode.type === 'gate' ||
                          selectedNode.type === 'switch' ? (
                            <select
                              value={
                                newEdgeBranch ||
                                (selectedNode.type === 'switch'
                                  ? selectedNode.cases[0]?.id ?? FORK_SWITCH_OTHERWISE
                                  : 'then')
                              }
                              onChange={(e) => setNewEdgeBranch(e.target.value)}
                              className={INPUT_CLS}
                            >
                              {selectedNode.type === 'switch' ? (
                                <>
                                  {selectedNode.cases.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.label || c.id}
                                    </option>
                                  ))}
                                  <option value={FORK_SWITCH_OTHERWISE}>otherwise</option>
                                </>
                              ) : (
                                <>
                                  <option value="then">then</option>
                                  <option value="else">else</option>
                                </>
                              )}
                            </select>
                          ) : (
                            <select
                              value={newEdgeWhen}
                              onChange={(e) => setNewEdgeWhen(e.target.value as ForkEdgeWhen)}
                              className={INPUT_CLS}
                            >
                              {FORK_EDGE_WHEN.map((w) => (
                                <option key={w} value={w}>
                                  {w}
                                </option>
                              ))}
                            </select>
                          )}
                          <Button
                            size="xs"
                            variant="primary"
                            onClick={() => addOutgoingEdge(selectedNode)}
                            icon={<Plus className="w-3 h-3" />}
                          >
                            Link
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center py-8 space-y-1.5">
                <p className="text-xs font-medium text-foreground">No step selected</p>
                <p className="text-[11px] text-muted-foreground">
                  Tap any step or edge on the canvas to configure its settings and connections.
                </p>
              </div>
            )}
          </>
        )}

        {/* TAB 2: SCHEDULE */}
        {tab === 'schedule' && (
          <div className="space-y-4">
            <label className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card/60 p-3 cursor-pointer">
              <div>
                <p className="text-xs font-semibold text-foreground">Enable Cron Schedule</p>
                <p className="text-[11px] text-muted-foreground">
                  Automatically trigger this workflow on a recurring schedule.
                </p>
              </div>
              <input
                type="checkbox"
                checked={schedule.enabled}
                onChange={(e) =>
                  onChangeTemplate({
                    ...template,
                    schedule: { ...schedule, enabled: e.target.checked },
                    updatedAt: Date.now(),
                  })
                }
                className="w-4 h-4 accent-primary"
              />
            </label>

            <div className="space-y-1.5">
              <span className={LABEL_CLS}>Quick Presets</span>
              <div className="flex flex-wrap gap-1.5">
                {CRON_PRESETS.map((preset) => (
                  <button
                    key={preset.cron}
                    type="button"
                    onClick={() =>
                      onChangeTemplate({
                        ...template,
                        schedule: { ...schedule, cron: preset.cron },
                        updatedAt: Date.now(),
                      })
                    }
                    className={cn(
                      'px-2.5 py-1 rounded-full text-[11px] border transition-colors cursor-pointer',
                      schedule.cron === preset.cron
                        ? 'bg-primary text-primary-foreground border-transparent'
                        : 'bg-surface text-foreground border-border hover:bg-muted'
                    )}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className={LABEL_CLS}>5-Field Cron Expression (min hour dom mon dow)</label>
              <input
                value={schedule.cron}
                onChange={(e) =>
                  onChangeTemplate({
                    ...template,
                    schedule: { ...schedule, cron: e.target.value },
                    updatedAt: Date.now(),
                  })
                }
                placeholder="0 9 * * 1-5"
                className={cn(INPUT_CLS, 'font-mono')}
              />
            </div>

            <div>
              <label className={LABEL_CLS}>Coordinator Terminal</label>
              <select
                value={schedule.coordinator}
                onChange={(e) =>
                  onChangeTemplate({
                    ...template,
                    schedule: { ...schedule, coordinator: e.target.value },
                    updatedAt: Date.now(),
                  })
                }
                className={INPUT_CLS}
              >
                <option value="">Select coordinator terminal…</option>
                {schedule.coordinator &&
                  !terminals.some((t) => t.handle === schedule.coordinator) && (
                    <option value={schedule.coordinator}>{schedule.coordinator}</option>
                  )}
                {terminals.map((t) => (
                  <option key={t.handle} value={t.handle}>
                    {t.title} · {t.handle}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* TAB 3: TRIGGERS */}
        {tab === 'triggers' && (
          <div className="space-y-4">
            {/* Plan Item Ready Watcher */}
            <div className="rounded-xl border border-border bg-card/60 p-3 space-y-2.5">
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <div>
                  <p className="text-xs font-semibold text-foreground">Plan Item Ready</p>
                  <p className="text-[11px] text-muted-foreground">
                    Trigger when an open plan item has all dependencies done.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(planTrigger?.enabled)}
                  onChange={(e) =>
                    upsertTrigger('plan-item-ready', {
                      id: planTrigger?.id ?? 'trg_plan_ready',
                      kind: 'plan-item-ready',
                      enabled: e.target.checked,
                      projectPath: planTrigger?.projectPath ?? repos[0]?.path ?? '',
                      planId: planTrigger?.planId ?? '',
                      environmentId:
                        planTrigger?.environmentId ?? FORK_LOCAL_HOST_ENVIRONMENT_ID,
                      coordinator: planTrigger?.coordinator ?? terminals[0]?.handle ?? '',
                      intervalSeconds: planTrigger?.intervalSeconds ?? 60,
                    })
                  }
                  className="w-4 h-4 accent-primary"
                />
              </label>

              {planTrigger && (
                <div className="space-y-2 pt-1 border-t border-border/60">
                  <div>
                    <label className={LABEL_CLS}>Project Path</label>
                    <input
                      value={planTrigger.projectPath}
                      onChange={(e) =>
                        upsertTrigger('plan-item-ready', {
                          ...planTrigger,
                          projectPath: e.target.value,
                        })
                      }
                      placeholder="/path/to/repo"
                      className={cn(INPUT_CLS, 'font-mono')}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className={LABEL_CLS}>Plan ID (optional)</label>
                      <input
                        value={planTrigger.planId}
                        onChange={(e) =>
                          upsertTrigger('plan-item-ready', {
                            ...planTrigger,
                            planId: e.target.value,
                          })
                        }
                        placeholder="plan-slug"
                        className={cn(INPUT_CLS, 'font-mono')}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLS}>Interval (30–3600s)</label>
                      <input
                        type="number"
                        min={30}
                        max={3600}
                        value={planTrigger.intervalSeconds}
                        onChange={(e) =>
                          upsertTrigger('plan-item-ready', {
                            ...planTrigger,
                            intervalSeconds: Math.max(
                              30,
                              Math.min(3600, Number(e.target.value) || 60)
                            ),
                          })
                        }
                        className={INPUT_CLS}
                      />
                    </div>
                  </div>
                  <div>
                    <label className={LABEL_CLS}>Coordinator</label>
                    <select
                      value={planTrigger.coordinator}
                      onChange={(e) =>
                        upsertTrigger('plan-item-ready', {
                          ...planTrigger,
                          coordinator: e.target.value,
                        })
                      }
                      className={INPUT_CLS}
                    >
                      <option value="">Select coordinator…</option>
                      {terminals.map((t) => (
                        <option key={t.handle} value={t.handle}>
                          {t.title} · {t.handle}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>

            {/* PR State Change Watcher */}
            <div className="rounded-xl border border-border bg-card/60 p-3 space-y-2.5">
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <div>
                  <p className="text-xs font-semibold text-foreground">PR State Change</p>
                  <p className="text-[11px] text-muted-foreground">
                    Trigger when a branch PR hits a lifecycle or CI check event.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(prTrigger?.enabled)}
                  onChange={(e) =>
                    upsertTrigger('pr-state-change', {
                      id: prTrigger?.id ?? 'trg_pr_state',
                      kind: 'pr-state-change',
                      enabled: e.target.checked,
                      repo: prTrigger?.repo ?? '',
                      branch: prTrigger?.branch ?? '',
                      event: prTrigger?.event ?? 'checks-failed',
                      environmentId:
                        prTrigger?.environmentId ?? FORK_LOCAL_HOST_ENVIRONMENT_ID,
                      coordinator: prTrigger?.coordinator ?? terminals[0]?.handle ?? '',
                      intervalSeconds: prTrigger?.intervalSeconds ?? 60,
                    })
                  }
                  className="w-4 h-4 accent-primary"
                />
              </label>

              {prTrigger && (
                <div className="space-y-2 pt-1 border-t border-border/60">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className={LABEL_CLS}>Repo Selector</label>
                      <input
                        value={prTrigger.repo}
                        onChange={(e) =>
                          upsertTrigger('pr-state-change', { ...prTrigger, repo: e.target.value })
                        }
                        placeholder="optional"
                        className={INPUT_CLS}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLS}>Branch</label>
                      <input
                        value={prTrigger.branch}
                        onChange={(e) =>
                          upsertTrigger('pr-state-change', { ...prTrigger, branch: e.target.value })
                        }
                        placeholder="main"
                        className={cn(INPUT_CLS, 'font-mono')}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className={LABEL_CLS}>Event</label>
                      <select
                        value={prTrigger.event}
                        onChange={(e) =>
                          upsertTrigger('pr-state-change', {
                            ...prTrigger,
                            event: e.target.value as ForkPrEvent,
                          })
                        }
                        className={INPUT_CLS}
                      >
                        {FORK_PR_EVENTS.map((ev) => (
                          <option key={ev} value={ev}>
                            {ev}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={LABEL_CLS}>Interval (30–3600s)</label>
                      <input
                        type="number"
                        min={30}
                        max={3600}
                        value={prTrigger.intervalSeconds}
                        onChange={(e) =>
                          upsertTrigger('pr-state-change', {
                            ...prTrigger,
                            intervalSeconds: Math.max(
                              30,
                              Math.min(3600, Number(e.target.value) || 60)
                            ),
                          })
                        }
                        className={INPUT_CLS}
                      />
                    </div>
                  </div>
                  <div>
                    <label className={LABEL_CLS}>Coordinator</label>
                    <select
                      value={prTrigger.coordinator}
                      onChange={(e) =>
                        upsertTrigger('pr-state-change', {
                          ...prTrigger,
                          coordinator: e.target.value,
                        })
                      }
                      className={INPUT_CLS}
                    >
                      <option value="">Select coordinator…</option>
                      {terminals.map((t) => (
                        <option key={t.handle} value={t.handle}>
                          {t.title} · {t.handle}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>

            {/* Pet Hub Toggle */}
            <label className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card/60 p-3 cursor-pointer">
              <div>
                <p className="text-xs font-semibold text-foreground">Offer in Pet Hub</p>
                <p className="text-[11px] text-muted-foreground">
                  Show this workflow in the Pet Hub quick-run launcher.
                </p>
              </div>
              <input
                type="checkbox"
                checked={petHubEnabled}
                onChange={(e) =>
                  upsertTrigger('pet-hub', {
                    id: petHubTrigger?.id ?? 'trg_pet_hub',
                    kind: 'pet-hub',
                    enabled: e.target.checked,
                  })
                }
                className="w-4 h-4 accent-primary"
              />
            </label>
          </div>
        )}

        {/* TAB 4: INPUTS */}
        {tab === 'inputs' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                Run Inputs ({inputs.length}/20)
              </span>
              {inputs.length < 20 && (
                <Button
                  size="xs"
                  variant="primary"
                  onClick={() => {
                    const name = generateUniqueId(
                      'param',
                      inputs.map((i) => i.name)
                    );
                    const next: ForkWorkflowInput[] = [...inputs, { name, label: '', default: '' }];
                    onChangeTemplate({ ...template, inputs: next, updatedAt: Date.now() });
                  }}
                  icon={<Plus className="w-3 h-3" />}
                >
                  Add Input
                </Button>
              )}
            </div>

            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Reference inputs anywhere in step prompts using{' '}
              <code className="font-mono text-ai-action">{'{{input.<name>}}'}</code>.
            </p>

            {inputs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                No inputs defined yet.
              </div>
            ) : (
              inputs.map((inp, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-border bg-card/60 p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10.5px] text-ai-action">
                      {`{{input.${inp.name || 'name'}}}`}
                    </span>
                    <IconButton
                      size="xs"
                      label="Delete input"
                      onClick={() =>
                        onChangeTemplate({
                          ...template,
                          inputs: inputs.filter((_, i) => i !== idx),
                          updatedAt: Date.now(),
                        })
                      }
                    >
                      <Trash2 className="w-3 h-3 text-destructive" />
                    </IconButton>
                  </div>
                  <div>
                    <label className={LABEL_CLS}>Name (identifier)</label>
                    <input
                      value={inp.name}
                      onChange={(e) => {
                        const next = [...inputs];
                        next[idx] = { ...inp, name: e.target.value };
                        onChangeTemplate({ ...template, inputs: next, updatedAt: Date.now() });
                      }}
                      className={cn(INPUT_CLS, 'font-mono')}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLS}>Label</label>
                    <input
                      value={inp.label ?? ''}
                      onChange={(e) => {
                        const next = [...inputs];
                        next[idx] = { ...inp, label: e.target.value };
                        onChangeTemplate({ ...template, inputs: next, updatedAt: Date.now() });
                      }}
                      placeholder="Friendly prompt label"
                      className={INPUT_CLS}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLS}>Default Value</label>
                    <input
                      value={inp.default ?? ''}
                      onChange={(e) => {
                        const next = [...inputs];
                        next[idx] = { ...inp, default: e.target.value };
                        onChangeTemplate({ ...template, inputs: next, updatedAt: Date.now() });
                      }}
                      placeholder="Optional default"
                      className={INPUT_CLS}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* TAB 5: LIMITS */}
        {tab === 'limits' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-card/60 p-3.5 space-y-3">
              <div>
                <label className={LABEL_CLS}>Max Concurrent Agents (1–20)</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={limits.maxConcurrentAgents ?? ''}
                  onChange={(e) => {
                    const val = e.target.value ? Number(e.target.value) : undefined;
                    onChangeTemplate({
                      ...template,
                      limits: {
                        ...limits,
                        maxConcurrentAgents:
                          val !== undefined ? Math.max(1, Math.min(20, val)) : undefined,
                      },
                      updatedAt: Date.now(),
                    });
                  }}
                  placeholder="Default (unlimited)"
                  className={INPUT_CLS}
                />
                <p className="text-[10.5px] text-muted-foreground mt-1">
                  Caps parallel agents running simultaneously across tasks and for-each steps.
                </p>
              </div>

              <div>
                <label className={LABEL_CLS}>Max Run Duration in Minutes (1–10080)</label>
                <input
                  type="number"
                  min={1}
                  max={10080}
                  value={limits.maxRunMinutes ?? ''}
                  onChange={(e) => {
                    const val = e.target.value ? Number(e.target.value) : undefined;
                    onChangeTemplate({
                      ...template,
                      limits: {
                        ...limits,
                        maxRunMinutes:
                          val !== undefined ? Math.max(1, Math.min(10080, val)) : undefined,
                      },
                      updatedAt: Date.now(),
                    });
                  }}
                  placeholder="Default (no hard cap)"
                  className={INPUT_CLS}
                />
                <p className="text-[10.5px] text-muted-foreground mt-1">
                  Automatically fails the run and stops active workers if exceeded (max 7 days =
                  10080 min).
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
