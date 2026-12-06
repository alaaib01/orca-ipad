import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  Play,
  RotateCw,
  StopCircle,
  Terminal,
  XCircle,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  cn,
} from '@/components/ui';
import {
  formatDurationSec,
  formatRelativeIso,
  normalizePipelineJobs,
  normalizePipelineRuns,
  openExternalUrl,
  type PipelineJobSummary,
  type PipelineRunSummary,
} from './types';

function pipelineBadgeVariant(
  status: string,
): 'success' | 'danger' | 'warning' | 'neutral' {
  const s = status.toLowerCase();
  if (s === 'success' || s === 'completed' || s === 'passed') return 'success';
  if (s === 'failed' || s === 'failure' || s === 'error') return 'danger';
  if (s === 'running' || s === 'in_progress' || s === 'queued' || s === 'pending') return 'warning';
  return 'neutral';
}

function pipelineStatusIcon(status: string): React.ReactNode {
  const s = status.toLowerCase();
  if (s === 'success' || s === 'passed') return <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" />;
  if (s === 'failed' || s === 'failure') return <XCircle className="w-3.5 h-3.5 text-destructive shrink-0" />;
  if (s === 'running' || s === 'in_progress') return <Loader2 className="w-3.5 h-3.5 text-warning animate-spin shrink-0" />;
  return <Clock className="w-3.5 h-3.5 text-muted-foreground shrink-0" />;
}

export interface PipelinesTabProps {
  cwd: string;
  refreshTick: number;
  onError: (msg: string | null) => void;
}

export function PipelinesTab({ cwd, refreshTick, onError }: PipelinesTabProps) {
  const [provider, setProvider] = useState<string>('unknown');
  const [runs, setRuns] = useState<PipelineRunSummary[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [jobs, setJobs] = useState<PipelineJobSummary[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [jobLog, setJobLog] = useState('');
  const [copiedLog, setCopiedLog] = useState(false);

  const [loading, setLoading] = useState(false);
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [loadingLog, setLoadingLog] = useState(false);
  const [busyAction, setBusyAction] = useState<'retry' | 'cancel' | null>(null);

  const selectedRunRef = useRef(selectedRunId);
  selectedRunRef.current = selectedRunId;

  const loadJobLog = useCallback(
    async (runId: string, jobId: string) => {
      if (!cwd) return;
      setLoadingLog(true);
      try {
        const res = await forkApi.gitControl.pipelineJobLog(cwd, runId, jobId);
        setJobLog(res && typeof res.log === 'string' ? res.log : '');
      } catch (err) {
        setJobLog('');
        onError(err instanceof Error ? err.message : 'Failed to load job log');
      } finally {
        setLoadingLog(false);
      }
    },
    [cwd, onError],
  );

  const loadJobs = useCallback(
    async (runId: string) => {
      if (!cwd) return;
      setLoadingJobs(true);
      setJobs([]);
      setSelectedJobId(null);
      setJobLog('');
      try {
        const res = await forkApi.gitControl.pipelineJobs(cwd, runId);
        const list = normalizePipelineJobs(res);
        setJobs(list);
        if (list[0]) {
          setSelectedJobId(list[0].id);
          void loadJobLog(runId, list[0].id);
        }
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Failed to load pipeline jobs');
      } finally {
        setLoadingJobs(false);
      }
    },
    [cwd, loadJobLog, onError],
  );

  const loadRuns = useCallback(async () => {
    if (!cwd) return;
    setLoading(true);
    try {
      const res = await forkApi.gitControl.pipelinesList(cwd, { limit: 30 });
      const parsed = normalizePipelineRuns(res);
      setProvider(parsed.provider);
      setRuns(parsed.runs);

      const cur = selectedRunRef.current;
      const stillThere = cur && parsed.runs.some((r) => r.id === cur);
      const target = stillThere ? cur : parsed.runs[0]?.id ?? null;
      setSelectedRunId(target);
      if (target) {
        void loadJobs(target);
      } else {
        setJobs([]);
        setJobLog('');
      }
    } catch (err) {
      setRuns([]);
      onError(err instanceof Error ? err.message : 'Failed to load CI pipelines');
    } finally {
      setLoading(false);
    }
  }, [cwd, loadJobs, onError]);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns, refreshTick]);

  const handleAction = async (runId: string, action: 'retry' | 'cancel') => {
    setBusyAction(action);
    onError(null);
    try {
      await forkApi.gitControl.pipelineAction(cwd, runId, action);
      await loadRuns();
    } catch (err) {
      onError(err instanceof Error ? err.message : `Failed to ${action} pipeline`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyLog = async () => {
    if (!jobLog) return;
    const ok = await nativeBridge.copyText(jobLog);
    if (ok) {
      setCopiedLog(true);
      window.setTimeout(() => setCopiedLog(false), 1500);
    }
  };

  const activeRun = runs.find((r) => r.id === selectedRunId) ?? null;

  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[360px_1fr] divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
      {/* Left: Pipeline Runs List */}
      <div className="flex flex-col min-h-0 overflow-hidden bg-sidebar/25">
        <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-card/50 shrink-0">
          <span className="text-xs font-semibold text-foreground orca-tabular">
            CI Runs ({runs.length})
          </span>
          {provider !== 'unknown' && (
            <Badge variant="neutral" className="uppercase">
              {provider}
            </Badge>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-2.5 space-y-1.5">
          {loading && runs.length === 0 ? (
            <LoadingState compact label="Loading CI pipelines…" />
          ) : runs.length === 0 ? (
            <EmptyState
              compact
              icon={<Play className="w-5 h-5" />}
              title="No recent CI pipelines"
              description="No workflow runs were returned for this repository."
            />
          ) : (
            runs.map((run) => {
              const active = run.id === selectedRunId;
              return (
                <button
                  key={run.id}
                  type="button"
                  onClick={() => {
                    setSelectedRunId(run.id);
                    void loadJobs(run.id);
                  }}
                  className={cn(
                    'w-full text-left rounded-xl px-3 py-2.5 space-y-1.5 transition-colors cursor-pointer',
                    active
                      ? 'bg-surface border border-border [box-shadow:var(--highlight-rim)]'
                      : 'border border-transparent hover-surface',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {pipelineStatusIcon(run.status)}
                      <span className="text-xs font-medium text-foreground truncate">
                        {run.name}
                      </span>
                    </div>
                    <Badge variant={pipelineBadgeVariant(run.status)} className="shrink-0">
                      {run.status}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground orca-tabular">
                    <span className="font-mono truncate max-w-[160px]">{run.branch}</span>
                    <span>
                      @{run.actor}
                      {run.trigger ? ` · ${run.trigger}` : ''}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[10.5px] text-muted-foreground/80 orca-tabular">
                    <span>{formatRelativeIso(run.createdAt)}</span>
                    {run.durationSec !== undefined && (
                      <span>{formatDurationSec(run.durationSec)}</span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right: Jobs & Monospaced Job Log */}
      <div className="flex flex-col min-h-0 overflow-hidden bg-background">
        {!activeRun ? (
          <EmptyState
            icon={<Play className="w-6 h-6" />}
            title="Select a pipeline run"
            description="Inspect workflow jobs, stream job logs, or retry/cancel runs."
          />
        ) : (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Run Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-border bg-card/60 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {pipelineStatusIcon(activeRun.status)}
                  <h3 className="text-sm font-semibold text-foreground truncate">
                    {activeRun.name}
                  </h3>
                  <Badge variant={pipelineBadgeVariant(activeRun.status)}>
                    {activeRun.status}
                  </Badge>
                </div>
                <div className="text-[11px] text-muted-foreground mt-0.5 font-mono">
                  {activeRun.branch} · @{activeRun.actor}
                  {activeRun.trigger ? ` · ${activeRun.trigger}` : ''}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  size="xs"
                  variant="secondary"
                  loading={busyAction === 'retry'}
                  disabled={busyAction !== null}
                  icon={<RotateCw className="w-3.5 h-3.5" />}
                  onClick={() => void handleAction(activeRun.id, 'retry')}
                >
                  Retry
                </Button>
                {(activeRun.status === 'running' || activeRun.status === 'queued') && (
                  <Button
                    size="xs"
                    variant="danger"
                    loading={busyAction === 'cancel'}
                    disabled={busyAction !== null}
                    icon={<StopCircle className="w-3.5 h-3.5" />}
                    onClick={() => void handleAction(activeRun.id, 'cancel')}
                  >
                    Cancel
                  </Button>
                )}
                {activeRun.url && (
                  <Button
                    size="xs"
                    variant="outline"
                    icon={<ExternalLink className="w-3.5 h-3.5" />}
                    onClick={() => openExternalUrl(activeRun.url)}
                  >
                    Open URL
                  </Button>
                )}
              </div>
            </div>

            {/* Jobs Strip */}
            <div className="px-4 py-2.5 border-b border-border bg-surface/40 shrink-0">
              {loadingJobs ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground py-1">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Loading jobs…
                </div>
              ) : jobs.length === 0 ? (
                <p className="text-xs text-muted-foreground">No jobs reported for this run.</p>
              ) : (
                <div className="flex items-center gap-1.5 overflow-x-auto orca-scroll">
                  {jobs.map((job) => {
                    const active = job.id === selectedJobId;
                    return (
                      <button
                        key={job.id}
                        type="button"
                        onClick={() => {
                          setSelectedJobId(job.id);
                          void loadJobLog(activeRun.id, job.id);
                        }}
                        className={cn(
                          'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs shrink-0 cursor-pointer transition-colors',
                          active
                            ? 'bg-primary text-primary-foreground border-transparent'
                            : 'bg-card text-foreground border-border hover-surface',
                        )}
                      >
                        {pipelineStatusIcon(job.status)}
                        <span className="font-medium">{job.name}</span>
                        {job.durationSec !== undefined && (
                          <span className="text-[10.5px] opacity-75 orca-tabular">
                            {formatDurationSec(job.durationSec)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Job Log Output */}
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-editor-surface">
              <div className="flex items-center justify-between px-4 py-1.5 border-b border-border bg-sidebar/60 text-[11px] text-muted-foreground shrink-0">
                <span className="inline-flex items-center gap-1.5 font-mono">
                  <Terminal className="w-3.5 h-3.5" />
                  {jobs.find((j) => j.id === selectedJobId)?.name ?? 'Job Log'}
                </span>
                {jobLog && (
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={
                      copiedLog ? (
                        <Check className="w-3 h-3 text-success" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )
                    }
                    onClick={() => void handleCopyLog()}
                  >
                    {copiedLog ? 'Copied' : 'Copy Log'}
                  </Button>
                )}
              </div>

              {loadingLog ? (
                <LoadingState compact label="Fetching job log…" />
              ) : !jobLog ? (
                <EmptyState
                  compact
                  icon={<Terminal className="w-5 h-5" />}
                  title="No log output"
                  description="Select a job above to view its full CI execution log."
                />
              ) : (
                <pre className="flex-1 min-h-0 overflow-auto orca-scroll p-4 font-mono text-[11.5px] leading-relaxed text-foreground/95 whitespace-pre select-text">
                  {jobLog}
                </pre>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
