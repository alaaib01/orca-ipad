import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  FastForward,
  Play,
  Save,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  cn,
} from '@/components/ui';
import {
  buildResolvedConflictText,
  normalizeConflictRead,
  parseConflictMarkers,
  type GitConflictReadResult,
  type GitSequencerState,
} from './types';

export interface ConflictsTabProps {
  cwd: string;
  sequencer: GitSequencerState;
  refreshTick: number;
  onMutated: () => void;
  onConflictCount?: (count: number) => void;
  onError: (msg: string | null) => void;
}

export function ConflictsTab({
  cwd,
  sequencer,
  refreshTick,
  onMutated,
  onConflictCount,
  onError,
}: ConflictsTabProps) {
  const [files, setFiles] = useState<string[]>([]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [conflictDoc, setConflictDoc] = useState<GitConflictReadResult | null>(null);
  const [choices, setChoices] = useState<Map<number, 'current' | 'incoming' | 'both'>>(
    () => new Map(),
  );
  const [manualMode, setManualMode] = useState(false);
  const [manualText, setManualText] = useState('');

  const [loading, setLoading] = useState(false);
  const [loadingFile, setLoadingFile] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const selectedFileRef = useRef(selectedFile);
  selectedFileRef.current = selectedFile;
  const onConflictCountRef = useRef(onConflictCount);
  onConflictCountRef.current = onConflictCount;

  const loadFile = useCallback(
    async (file: string) => {
      if (!cwd) return;
      setLoadingFile(true);
      setManualMode(false);
      setChoices(new Map());
      try {
        const res = await forkApi.gitControl.conflictRead(cwd, file);
        const parsed = normalizeConflictRead(res, file);
        setConflictDoc(parsed);
        setManualText(parsed.workingText);
      } catch (err) {
        setConflictDoc(null);
        onError(err instanceof Error ? err.message : `Failed to read conflict file ${file}`);
      } finally {
        setLoadingFile(false);
      }
    },
    [cwd, onError],
  );

  const loadList = useCallback(async () => {
    if (!cwd) return;
    setLoading(true);
    try {
      const res = await forkApi.gitControl.conflictsList(cwd);
      const rawFiles = res && Array.isArray(res.files) ? res.files.filter((f): f is string => typeof f === 'string') : [];
      setFiles(rawFiles);
      onConflictCountRef.current?.(rawFiles.length);

      const cur = selectedFileRef.current;
      const stillThere = cur && rawFiles.includes(cur);
      const target = stillThere ? cur : rawFiles[0] ?? null;
      setSelectedFile(target);
      if (target) {
        void loadFile(target);
      } else {
        setConflictDoc(null);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to list merge conflicts');
    } finally {
      setLoading(false);
    }
  }, [cwd, loadFile, onError]);

  useEffect(() => {
    void loadList();
  }, [loadList, refreshTick]);

  const parsedMarkers = useMemo(
    () => parseConflictMarkers(conflictDoc?.workingText ?? ''),
    [conflictDoc?.workingText],
  );

  const computedContent = useMemo(
    () =>
      manualMode
        ? manualText
        : buildResolvedConflictText(parsedMarkers.segments, choices),
    [manualMode, manualText, parsedMarkers.segments, choices],
  );

  const unresolvedCount = useMemo(() => {
    if (manualMode) {
      return (manualText.match(/^<<<<<<< /gm) ?? []).length;
    }
    return parsedMarkers.hunks.filter((h) => !choices.has(h.id)).length;
  }, [manualMode, manualText, parsedMarkers.hunks, choices]);

  const setHunkChoice = (id: number, choice: 'current' | 'incoming' | 'both') => {
    setChoices((prev) => {
      const next = new Map(prev);
      next.set(id, choice);
      return next;
    });
  };

  const applyAll = (choice: 'current' | 'incoming' | 'both') => {
    const next = new Map<number, 'current' | 'incoming' | 'both'>();
    for (const h of parsedMarkers.hunks) {
      next.set(h.id, choice);
    }
    setManualMode(false);
    setChoices(next);
  };

  const handleAiResolve = async () => {
    if (!selectedFile) return;
    setBusyKey('ai');
    onError(null);
    try {
      const res = await forkApi.gitControl.aiResolveConflict(cwd, selectedFile, 'claude');
      if (res && typeof res.resolved === 'string') {
        setManualText(res.resolved);
        setManualMode(true);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'AI conflict resolution failed');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveAndStage = async () => {
    if (!selectedFile) return;
    setBusyKey('save');
    onError(null);
    try {
      await forkApi.gitControl.conflictWrite(cwd, selectedFile, computedContent, true);
      await loadList();
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save & stage conflict resolution');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSequencer = async (action: 'continue' | 'skip' | 'abort') => {
    setBusyKey(`seq:${action}`);
    onError(null);
    try {
      await forkApi.gitControl.sequencerAction(cwd, action);
      await loadList();
      onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : `Failed to ${action} ${sequencer}`);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Active Sequencer Banner */}
      {sequencer !== 'none' && sequencer !== 'bisect' && (
        <div className="px-4 py-2.5 border-b border-warning/30 bg-warning/10 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 text-xs font-medium text-warning">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Git <strong className="uppercase">{sequencer}</strong> in progress
              {files.length > 0
                ? ` — resolve ${files.length} remaining ${files.length === 1 ? 'file' : 'files'}`
                : ' — ready to continue'}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="primary"
              loading={busyKey === 'seq:continue'}
              disabled={busyKey !== null || files.length > 0}
              icon={<Play className="w-3 h-3" />}
              onClick={() => void handleSequencer('continue')}
            >
              Continue
            </Button>
            {(sequencer === 'rebase' || sequencer === 'cherry-pick') && (
              <Button
                size="xs"
                variant="secondary"
                loading={busyKey === 'seq:skip'}
                disabled={busyKey !== null}
                icon={<FastForward className="w-3 h-3" />}
                onClick={() => void handleSequencer('skip')}
              >
                Skip
              </Button>
            )}
            <Button
              size="xs"
              variant="danger"
              loading={busyKey === 'seq:abort'}
              disabled={busyKey !== null}
              icon={<XCircle className="w-3 h-3" />}
              onClick={() => void handleSequencer('abort')}
            >
              Abort
            </Button>
          </div>
        </div>
      )}

      {loading && files.length === 0 ? (
        <LoadingState label="Checking for merge conflicts…" />
      ) : files.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="w-6 h-6 text-success" />}
          title="No merge conflicts"
          description="All files in this worktree are cleanly merged and resolved."
        />
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[300px_1fr] divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
          {/* Left: Conflicted Files */}
          <div className="flex flex-col min-h-0 overflow-hidden bg-sidebar/25">
            <div className="px-3 py-2 border-b border-border bg-card/50 text-xs font-semibold text-foreground orca-tabular">
              Conflicted Files ({files.length})
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-2.5 space-y-1">
              {files.map((file) => {
                const active = file === selectedFile;
                return (
                  <button
                    key={file}
                    type="button"
                    onClick={() => {
                      setSelectedFile(file);
                      void loadFile(file);
                    }}
                    className={cn(
                      'w-full text-left flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-mono transition-colors cursor-pointer',
                      active
                        ? 'bg-destructive/12 border border-destructive/30 text-foreground'
                        : 'border border-transparent hover-surface text-foreground/90',
                    )}
                  >
                    <AlertTriangle className="w-3.5 h-3.5 text-destructive shrink-0" />
                    <span className="truncate">{file}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Interactive Hunk Resolver */}
          <div className="flex flex-col min-h-0 overflow-hidden bg-background">
            {loadingFile ? (
              <LoadingState label="Loading conflict hunks…" />
            ) : !selectedFile || !conflictDoc ? (
              <EmptyState
                compact
                title="Select a conflicted file"
                description="Choose a file on the left to resolve conflict hunks or run Claude AI Resolve."
              />
            ) : (
              <>
                {/* File Resolution Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-border bg-card/65 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-xs font-semibold text-foreground truncate">
                      {selectedFile}
                    </span>
                    <Badge variant={unresolvedCount === 0 ? 'success' : 'danger'} className="orca-tabular">
                      {unresolvedCount === 0
                        ? 'Ready to save'
                        : `${unresolvedCount} unresolved`}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {!manualMode && parsedMarkers.hunks.length > 0 && (
                      <>
                        <Button size="xs" variant="outline" onClick={() => applyAll('current')}>
                          All Ours
                        </Button>
                        <Button size="xs" variant="outline" onClick={() => applyAll('incoming')}>
                          All Theirs
                        </Button>
                      </>
                    )}
                    <Button
                      size="xs"
                      variant="secondary"
                      loading={busyKey === 'ai'}
                      disabled={busyKey !== null}
                      icon={<Sparkles className="w-3.5 h-3.5 text-ai-action" />}
                      onClick={() => void handleAiResolve()}
                    >
                      AI Resolve (Claude)
                    </Button>
                    <Button
                      size="xs"
                      variant={manualMode ? 'primary' : 'outline'}
                      icon={<Code2 className="w-3.5 h-3.5" />}
                      onClick={() => {
                        if (!manualMode) {
                          setManualText(computedContent);
                          setManualMode(true);
                        } else {
                          setManualMode(false);
                        }
                      }}
                    >
                      {manualMode ? 'Hunk View' : 'Edit Manually'}
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      loading={busyKey === 'save'}
                      disabled={busyKey !== null}
                      icon={<Save className="w-3.5 h-3.5" />}
                      onClick={() => void handleSaveAndStage()}
                    >
                      Save &amp; Stage
                    </Button>
                  </div>
                </div>

                {/* Body: Manual Editor OR Hunk Cards */}
                {manualMode ? (
                  <div className="flex-1 min-h-0 p-4 flex flex-col">
                    <textarea
                      value={manualText}
                      onChange={(e) => setManualText(e.target.value)}
                      spellCheck={false}
                      className="flex-1 w-full rounded-xl bg-editor-surface border border-border p-3.5 font-mono text-xs leading-relaxed text-foreground focus:outline-none focus:ring-2 focus:ring-ring/35 resize-none orca-scroll"
                    />
                  </div>
                ) : (
                  <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-4 space-y-3">
                    {parsedMarkers.segments.map((seg, idx) => {
                      if (seg.kind === 'common') {
                        const preview =
                          seg.lines.length > 10
                            ? [
                                ...seg.lines.slice(0, 4),
                                `… ${seg.lines.length - 8} unchanged lines …`,
                                ...seg.lines.slice(-4),
                              ]
                            : seg.lines;
                        return (
                          <pre
                            key={`common-${idx}`}
                            className="font-mono text-[11.5px] leading-relaxed text-muted-foreground bg-surface/40 rounded-lg px-3 py-2 overflow-x-auto orca-scroll"
                          >
                            {preview.join('\n')}
                          </pre>
                        );
                      }

                      const { hunk } = seg;
                      const choice = choices.get(hunk.id);
                      return (
                        <div
                          key={`hunk-${hunk.id}`}
                          className={cn(
                            'rounded-xl border overflow-hidden',
                            choice ? 'border-success/40 bg-card' : 'border-destructive/35 bg-card',
                          )}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-border bg-surface/70">
                            <div className="flex items-center gap-2 text-xs">
                              <Badge variant={choice ? 'success' : 'danger'}>
                                Conflict #{hunk.id}
                              </Badge>
                              {choice && (
                                <span className="text-[11px] text-success font-medium">
                                  Selected:{' '}
                                  {choice === 'current'
                                    ? 'Current (Ours)'
                                    : choice === 'incoming'
                                      ? 'Incoming (Theirs)'
                                      : 'Both'}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                size="xs"
                                variant={choice === 'current' ? 'primary' : 'secondary'}
                                onClick={() => setHunkChoice(hunk.id, 'current')}
                              >
                                Use Current (Ours)
                              </Button>
                              <Button
                                size="xs"
                                variant={choice === 'incoming' ? 'primary' : 'secondary'}
                                onClick={() => setHunkChoice(hunk.id, 'incoming')}
                              >
                                Use Incoming (Theirs)
                              </Button>
                              <Button
                                size="xs"
                                variant={choice === 'both' ? 'primary' : 'outline'}
                                onClick={() => setHunkChoice(hunk.id, 'both')}
                              >
                                Use Both
                              </Button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-border font-mono text-[11.5px]">
                            <div
                              className={cn(
                                'p-3 space-y-1',
                                choice === 'current' || choice === 'both'
                                  ? 'bg-success/10'
                                  : 'bg-unread/[0.04]',
                              )}
                            >
                              <div className="text-[10.5px] font-semibold text-unread">
                                Current ({hunk.currentLabel})
                              </div>
                              <pre className="whitespace-pre-wrap break-words text-foreground">
                                {hunk.currentLines.join('\n') || '(empty)'}
                              </pre>
                            </div>
                            <div
                              className={cn(
                                'p-3 space-y-1',
                                choice === 'incoming' || choice === 'both'
                                  ? 'bg-success/10'
                                  : 'bg-ai-action/[0.04]',
                              )}
                            >
                              <div className="text-[10.5px] font-semibold text-ai-action">
                                Incoming ({hunk.incomingLabel})
                              </div>
                              <pre className="whitespace-pre-wrap break-words text-foreground">
                                {hunk.incomingLines.join('\n') || '(empty)'}
                              </pre>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
