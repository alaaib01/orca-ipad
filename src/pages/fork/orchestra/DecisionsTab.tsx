import React, { useState } from 'react';
import { CheckCircle2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Badge, Button, EmptyState, cn } from '@/components/ui';
import type { OrchestraActionRequest } from './actions';
import type { OrchestraGate, OrchestraTask } from './types';

export interface DecisionsTabProps {
  gates: OrchestraGate[];
  tasks: OrchestraTask[];
  disabled: boolean;
  onAction: (request: OrchestraActionRequest) => void;
}

export function DecisionsTab({ gates, tasks, disabled, onAction }: DecisionsTabProps) {
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>({});

  const pending = gates.filter((g) => g.status === 'pending');
  const resolved = gates.filter((g) => g.status !== 'pending');
  const taskById = new Map(tasks.map((t) => [t.id, t]));

  if (gates.length === 0) {
    return (
      <EmptyState
        icon={<ShieldCheck className="w-6 h-6" />}
        title="No decision gates for this run"
        description="When an agent or workflow gate pauses for human input, it will appear here."
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Pending Gates */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-foreground">
            Pending Decisions ({pending.length})
          </h3>
        </div>

        {pending.length === 0 ? (
          <div className="rounded-xl border border-border bg-card/50 p-4 text-xs text-muted-foreground">
            All decision gates have been resolved.
          </div>
        ) : (
          pending.map((gate) => {
            const task = taskById.get(gate.task_id);
            const value = draftAnswers[gate.id] ?? '';
            return (
              <div
                key={gate.id}
                className="rounded-xl border border-warning/45 bg-card p-4 space-y-3 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <ShieldAlert className="w-4 h-4 text-warning shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs font-semibold text-foreground whitespace-pre-wrap leading-relaxed">
                        {gate.question}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-muted-foreground">
                        <span>gate: {gate.id}</span>
                        <span>·</span>
                        <span>
                          task: {task?.task_title ? `${task.task_title} (${gate.task_id})` : gate.task_id}
                        </span>
                      </div>
                    </div>
                  </div>
                  <Badge variant="warning">Pending</Badge>
                </div>

                {gate.options.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {gate.options.map((option) => (
                      <button
                        key={option}
                        type="button"
                        onClick={() =>
                          setDraftAnswers((prev) => ({ ...prev, [gate.id]: option }))
                        }
                        className={cn(
                          'px-2.5 py-1 rounded-full text-xs border transition-colors cursor-pointer',
                          value === option
                            ? 'bg-primary text-primary-foreground border-transparent'
                            : 'bg-surface text-foreground border-border hover:bg-muted'
                        )}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    value={value}
                    onChange={(e) =>
                      setDraftAnswers((prev) => ({ ...prev, [gate.id]: e.target.value }))
                    }
                    placeholder="Enter resolution or pick a suggested option…"
                    className="flex-1 rounded-lg bg-input border border-border px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                  />
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={disabled}
                    onClick={() =>
                      onAction({
                        kind: 'gate',
                        gateId: gate.id,
                        question: gate.question,
                        options: gate.options,
                        initialResolution: value.trim() || undefined,
                      })
                    }
                    icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                  >
                    Resolve Gate
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Resolved / History Gates */}
      {resolved.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold text-muted-foreground">
            History ({resolved.length})
          </h3>
          {resolved.map((gate) => (
            <div
              key={gate.id}
              className="rounded-xl border border-border bg-card/55 p-3.5 space-y-1.5 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-medium text-foreground">{gate.question}</span>
                <Badge variant={gate.status === 'resolved' ? 'success' : 'danger'}>
                  {gate.status}
                </Badge>
              </div>
              <div className="text-[11px] font-mono text-muted-foreground">
                task: {gate.task_id} · gate: {gate.id}
              </div>
              {gate.resolution && (
                <p className="text-xs text-foreground/90 bg-surface/60 rounded-lg px-2.5 py-1.5 border border-border">
                  Resolution: {gate.resolution}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
