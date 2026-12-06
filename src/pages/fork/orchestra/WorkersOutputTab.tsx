import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  MessageSquare,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  SegmentedControl,
  StatusDot,
  cn,
} from '@/components/ui';
import type { OrchestraActionRequest } from './actions';
import {
  extractErrorMessage,
  parseWorkerOutput,
  type OrchestraWorker,
  type WorkerOutputSnapshot,
  type WorkerOutputSource,
} from './types';

/* ---------------------- Reusable Worker Output Viewer --------------------- */

export interface WorkerOutputViewerProps {
  dispatchId: string | null;
  live: boolean;
  compact?: boolean;
}

export function WorkerOutputViewer({ dispatchId, live, compact }: WorkerOutputViewerProps) {
  const [source, setSource] = useState<WorkerOutputSource>('auto');
  const [output, setOutput] = useState<WorkerOutputSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pendingRef = useRef(false);
  const genRef = useRef(0);

  const fetchOutput = useCallback(async () => {
    if (!dispatchId || pendingRef.current) return;
    const version = genRef.current;
    pendingRef.current = true;
    setLoading(true);
    try {
      const res = await forkApi.orchestra.rpc(
        'orchestration.workerRead',
        { dispatch: dispatchId, source, limit: 200 },
        false
      );
      const parsed = parseWorkerOutput(res.result);
      if (genRef.current === version) {
        setOutput(parsed);
        setError(null);
      }
    } catch (err) {
      if (genRef.current === version) {
        setError(extractErrorMessage(err, 'Could not read worker output'));
      }
    } finally {
      if (genRef.current === version) {
        pendingRef.current = false;
        setLoading(false);
      }
    }
  }, [dispatchId, source]);

  useEffect(() => {
    genRef.current += 1;
    pendingRef.current = false;
    setOutput(null);
    setError(null);
    if (dispatchId) {
      void fetchOutput();
    }
  }, [dispatchId, source, fetchOutput]);

  useEffect(() => {
    if (!live || !dispatchId) return;
    const timer = window.setInterval(() => {
      void fetchOutput();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [live, dispatchId, fetchOutput]);

  if (!dispatchId) {
    return (
      <EmptyState
        compact
        icon={<Terminal className="w-5 h-5" />}
        title="No dispatch selected"
        description="Select a worker to read its live transcript or terminal tail."
      />
    );
  }

  return (
    <div className="flex flex-col min-h-0 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl<WorkerOutputSource>
          size="sm"
          value={source}
          onChange={setSource}
          options={[
            { value: 'auto', label: 'Auto' },
            { value: 'transcript', label: 'Transcript' },
            { value: 'terminal', label: 'Terminal' },
          ]}
        />
        <div className="flex items-center gap-1.5">
          {output?.agentLiveness && (
            <Badge
              variant={
                output.agentLiveness === 'live'
                  ? 'success'
                  : output.agentLiveness === 'exited'
                    ? 'neutral'
                    : 'warning'
              }
            >
              Agent: {output.agentLiveness}
            </Badge>
          )}
          {output?.liveness && (
            <Badge variant="outline">Term: {output.liveness}</Badge>
          )}
          <Button
            size="xs"
            variant="secondary"
            disabled={loading}
            onClick={() => void fetchOutput()}
            icon={<RefreshCw className={cn('w-3 h-3', loading && 'animate-spin')} />}
          >
            Read latest
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg bg-destructive/10 border border-destructive/25 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      )}

      {output?.warnings && output.warnings.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg bg-warning/10 border border-warning/25 px-3 py-2 text-[11px] text-warning">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{output.warnings.join(' · ')}</span>
        </div>
      )}

      <div className="rounded-xl border border-border bg-background/85 overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-border bg-sidebar/50 text-[10.5px] text-muted-foreground">
          <span className="font-mono truncate">dispatch: {dispatchId}</span>
          <div className="flex items-center gap-2 shrink-0">
            {output && <span>source: {output.source}</span>}
            {output?.clipped && <Badge variant="warning">Clipped</Badge>}
            {live && (
              <span className="inline-flex items-center gap-1 text-success">
                <StatusDot kind="connected" pulse size="xs" /> 3s poll
              </span>
            )}
          </div>
        </div>
        {loading && !output ? (
          <LoadingState compact label="Reading worker output…" />
        ) : (
          <pre
            className={cn(
              'p-3 text-[11px] font-mono text-foreground/90 whitespace-pre-wrap break-words overflow-auto orca-scroll leading-relaxed',
              compact ? 'max-h-64' : 'max-h-[460px]'
            )}
          >
            {output?.text ? output.text : 'No output recorded yet.'}
          </pre>
        )}
      </div>
    </div>
  );
}

/* --------------------------- Workers & Output Tab ------------------------- */

export interface WorkersOutputTabProps {
  workers: OrchestraWorker[];
  total: number;
  hasMore: boolean;
  live: boolean;
  disabled: boolean;
  loadingMore?: boolean;
  onLoadMore: () => void;
  onAction: (request: OrchestraActionRequest) => void;
}

export function WorkersOutputTab({
  workers,
  total,
  hasMore,
  live,
  disabled,
  loadingMore,
  onLoadMore,
  onAction,
}: WorkersOutputTabProps) {
  const [selectedDispatchId, setSelectedDispatchId] = useState<string | null>(
    workers[0]?.dispatchId ?? null
  );

  useEffect(() => {
    if (workers.length === 0) {
      setSelectedDispatchId(null);
      return;
    }
    if (!selectedDispatchId || !workers.some((w) => w.dispatchId === selectedDispatchId)) {
      setSelectedDispatchId(workers[0].dispatchId);
    }
  }, [workers, selectedDispatchId]);

  const selectedWorker = workers.find((w) => w.dispatchId === selectedDispatchId) ?? null;

  if (workers.length === 0) {
    return (
      <EmptyState
        icon={<Activity className="w-6 h-6" />}
        title="No workers reported for this run"
        description="Dispatch a ready task to start a worker agent and inspect its live stream here."
      />
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[320px_1fr] gap-4 min-h-0">
      {/* Left Worker List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between px-1 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">
            Workers ({workers.length}
            {total > workers.length ? ` of ${total}` : ''})
          </span>
          {live && <Badge variant="success">Live</Badge>}
        </div>

        <div className="space-y-2 max-h-[540px] overflow-y-auto orca-scroll pr-0.5">
          {workers.map((worker) => {
            const active = worker.dispatchId === selectedDispatchId;
            const liveness = worker.projection?.liveness.verdict ?? 'unverifiable';
            const provider = worker.projection?.provider;
            const stage = worker.projection?.stage;
            return (
              <div
                key={worker.dispatchId}
                onClick={() => setSelectedDispatchId(worker.dispatchId)}
                className={cn(
                  'rounded-xl border p-3 space-y-2 transition-all cursor-pointer',
                  active
                    ? 'bg-card border-ring/55 [box-shadow:var(--shadow-card),var(--highlight-rim)]'
                    : 'bg-card/50 border-border hover:bg-card'
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <StatusDot
                      kind={
                        liveness === 'live'
                          ? 'connected'
                          : liveness === 'exited'
                            ? 'idle'
                            : 'working'
                      }
                      pulse={liveness === 'live'}
                      size="xs"
                    />
                    <span className="text-xs font-semibold text-foreground truncate">
                      {provider ? provider.id : worker.workerState}
                    </span>
                    {provider?.model && (
                      <span className="text-[10px] font-mono text-muted-foreground truncate">
                        {provider.model}
                      </span>
                    )}
                  </div>
                  <Badge
                    variant={
                      liveness === 'live'
                        ? 'success'
                        : liveness === 'exited'
                          ? 'neutral'
                          : 'warning'
                    }
                  >
                    {liveness}
                  </Badge>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono text-muted-foreground">
                  <span>task: {worker.taskId.slice(0, 10)}</span>
                  <span>·</span>
                  <span>{worker.dispatchStatus}</span>
                  {worker.projection?.host.kind === 'remote' && (
                    <Badge variant="outline">remote</Badge>
                  )}
                </div>

                {stage && (
                  <p className="text-[11px] text-muted-foreground line-clamp-2">
                    <span className="font-medium text-foreground/85">{stage.activity}</span>
                    {stage.detail ? ` — ${stage.detail}` : ''}
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[10px] font-mono text-muted-foreground truncate">
                    {worker.agentTerminalHandle || worker.dispatchId}
                  </span>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={disabled}
                    onClick={(e) => {
                      e.stopPropagation();
                      onAction({
                        kind: 'message',
                        to: worker.agentTerminalHandle || worker.dispatchId,
                      });
                    }}
                    icon={<MessageSquare className="w-3 h-3" />}
                  >
                    Intervene
                  </Button>
                </div>
              </div>
            );
          })}
        </div>

        {hasMore && (
          <Button
            size="xs"
            variant="outline"
            className="w-full"
            loading={loadingMore}
            onClick={onLoadMore}
          >
            Load more workers
          </Button>
        )}
      </div>

      {/* Right Live Output Viewer */}
      <div className="orca-card p-4 space-y-3 min-w-0">
        {selectedWorker && (
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-foreground truncate">
                {selectedWorker.projection?.provider?.id || selectedWorker.workerState} ·{' '}
                <span className="font-mono">{selectedWorker.taskId}</span>
              </h3>
              <p className="text-[11px] text-muted-foreground truncate">
                {selectedWorker.projection?.stage.activity}
                {selectedWorker.projection?.stage.detail
                  ? ` — ${selectedWorker.projection.stage.detail}`
                  : ''}
              </p>
            </div>
            <Button
              size="xs"
              variant="secondary"
              disabled={disabled}
              onClick={() =>
                onAction({
                  kind: 'message',
                  to: selectedWorker.agentTerminalHandle || selectedWorker.dispatchId,
                })
              }
              icon={<MessageSquare className="w-3 h-3" />}
            >
              Send Intervention
            </Button>
          </div>
        )}

        <WorkerOutputViewer dispatchId={selectedDispatchId} live={live} />
      </div>
    </div>
  );
}
