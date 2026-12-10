import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, History, Send, Sparkles, Wand2 } from 'lucide-react';
import { forkApi } from '@/rpc';
import {
  useAiCatalogStore,
  useConnectionStore,
  useSeedAgentDefaults,
  useUiStore,
  useWorkbenchStore,
  useWorkspaceStore,
} from '@/state';
import { Badge, Button, EmptyState, LoadingState, cn } from '@/components/ui';
import { AiProviderModelPicker } from '@/components/AiRunConfigPicker';
import { PageFrame } from '../PageShell';

interface PromptRevision {
  revisionId: string;
  promptText: string;
  targetModel?: string;
  createdAt?: string;
}

export function PromptRefinerPage() {
  const connStatus = useConnectionStore((s) => s.status);
  const cwd = useWorkspaceStore((s) => s.activeWorktreePath);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const openTab = useWorkbenchStore((s) => s.openTab);
  const setActiveView = useUiStore((s) => s.setActiveView);

  const [roughPrompt, setRoughPrompt] = useState('');
  const [targetProvider, setTargetProvider] = useState('claude');
  const [targetModel, setTargetModel] = useState('claude-sonnet-5-5');
  const seedDefaults = useSeedAgentDefaults(targetProvider, 'chat', (d) => {
    if (d.model) setTargetModel(d.model);
  });
  const [refinedOutput, setRefinedOutput] = useState('');
  const [assumptions, setAssumptions] = useState<string[]>([]);
  const [history, setHistory] = useState<PromptRevision[]>([]);
  const [loading, setLoading] = useState(false);
  const [refining, setRefining] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (connStatus !== 'connected' || !cwd) return;
    setLoading(true);
    setError(null);
    try {
      const res = (await forkApi.promptRefiner.history(cwd)) as
        | PromptRevision[]
        | { revisions?: PromptRevision[]; history?: PromptRevision[]; items?: PromptRevision[] };
      const list = Array.isArray(res)
        ? res
        : Array.isArray(res?.revisions)
          ? res.revisions
          : Array.isArray(res?.history)
            ? res.history
            : Array.isArray(res?.items)
              ? res.items
              : [];
      setHistory(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load prompt history');
    } finally {
      setLoading(false);
    }
  }, [connStatus, cwd]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRefine = async () => {
    if (!cwd || !roughPrompt.trim()) return;
    setRefining(true);
    setError(null);
    try {
      const res = (await forkApi.promptRefiner.refine({
        cwd,
        roughPrompt: roughPrompt.trim(),
        targetModel,
        answered: [],
        agent: targetProvider,
        model: targetModel,
      })) as { prompt?: string; refinedPrompt?: string; assumptions?: string[] };
      setRefinedOutput(res?.prompt ?? res?.refinedPrompt ?? '');
      setAssumptions(Array.isArray(res?.assumptions) ? res.assumptions : []);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Prompt refinement failed');
    } finally {
      setRefining(false);
    }
  };

  // Desktop parity: a revision is saved when the final prompt leaves the page (send or copy).
  // Unchanged text reuses its revision id so a repeat cannot duplicate history.
  const savedRef = useRef<{ id: string; text: string } | null>(null);
  const saveRevision = async (text: string) => {
    if (!cwd || !text.trim() || !targetModel.trim()) return;
    const reuse = savedRef.current?.text === text;
    const revisionId = reuse && savedRef.current ? savedRef.current.id : `pr-${crypto.randomUUID()}`;
    savedRef.current = { id: revisionId, text };
    try {
      await forkApi.promptRefiner.call({ op: 'save', cwd, revisionId, targetModel, text });
      await load();
    } catch (err) {
      setError(err instanceof Error ? `Prompt not saved to history: ${err.message}` : 'Prompt not saved to history');
    }
  };

  const handleSendToAgent = () => {
    const prompt = refinedOutput.trim() || roughPrompt.trim();
    if (!prompt) return;
    if (refinedOutput.trim()) void saveRevision(refinedOutput);
    openTab({
      kind: 'agent-session',
      title: 'Refined Prompt',
      worktreeId: activeWorktreeId ?? undefined,
      cwd: cwd ?? undefined,
      agentId: targetProvider || 'claude',
      metadata: { initialPrompt: prompt },
    });
    setActiveView('workbench');
  };

  const handleCopy = async () => {
    if (!refinedOutput) return;
    try {
      await navigator.clipboard.writeText(refinedOutput);
      void saveRevision(refinedOutput);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <PageFrame
      title="Prompt Refiner"
      subtitle={cwd || 'Turn rough ideas into crisp, repo-grounded engineering prompts'}
      icon={<Wand2 className="w-4 h-4" />}
      loading={loading || refining}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
    >
      {!cwd ? (
        <EmptyState
          icon={<Wand2 className="w-7 h-7" />}
          title="No active worktree selected"
          description="Select a workspace from the sidebar so the refiner can ground prompts in your codebase."
        />
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_320px] divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
          {/* Left: Composer + Refined Output */}
          <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-5 space-y-5">
            <div className="bg-card border border-border rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <label className="text-xs font-semibold text-foreground">Rough Prompt</label>
                <AiProviderModelPicker
                  variant="toolbar"
                  providerId={targetProvider}
                  onProviderChange={(next) => {
                    setTargetProvider(next);
                    const cached = useAiCatalogStore.getState().modelsByProvider[next];
                    const fallback = useAiCatalogStore.getState().getFallbackModels(next);
                    const firstId = cached?.[0]?.id ?? fallback?.[0]?.id;
                    if (firstId) setTargetModel(firstId);
                  }}
                  model={targetModel}
                  onModelChange={(m) => {
                    seedDefaults.markTouched();
                    setTargetModel(m || 'claude-sonnet-5-5');
                  }}
                  allowHostDefaultModel={false}
                  worktreeId={activeWorktreeId ?? undefined}
                />
              </div>
              <textarea
                rows={5}
                value={roughPrompt}
                onChange={(e) => setRoughPrompt(e.target.value)}
                placeholder="Describe what you want to build or fix…"
                className="w-full rounded-xl bg-input border border-border p-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring resize-y"
              />
              <div className="flex items-center justify-end gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  disabled={refining || !roughPrompt.trim()}
                  onClick={() => void handleRefine()}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {refining ? 'Refining…' : 'Refine Prompt'}
                </Button>
              </div>
            </div>

            {refinedOutput && (
              <div className="bg-card border border-border rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
                  <span className="text-xs font-semibold text-foreground">Refined Prompt</span>
                  <div className="flex items-center gap-1.5">
                    <Button size="xs" variant="outline" onClick={() => void handleCopy()}>
                      <Copy className="w-3.5 h-3.5" />
                      {copied ? 'Copied' : 'Copy'}
                    </Button>
                    <Button size="xs" variant="primary" onClick={handleSendToAgent}>
                      <Send className="w-3.5 h-3.5" />
                      Send to AI Agent
                    </Button>
                  </div>
                </div>
                {/* The prompt is agent input (XML-style sections, line-based lists), so show it verbatim. */}
                <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-foreground">
                  {refinedOutput}
                </pre>
                {assumptions.length > 0 && (
                  <div className="pt-3 border-t border-border space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Assumptions
                    </div>
                    <ul className="list-disc pl-5 space-y-1 text-xs text-muted-foreground">
                      {assumptions.map((a, idx) => (
                        <li key={idx}>{a}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Revision History */}
          <div className="overflow-y-auto orca-scroll p-3.5 space-y-2.5 bg-sidebar/20">
            <div className="flex items-center gap-2 px-1 text-xs font-semibold text-muted-foreground">
              <History className="w-3.5 h-3.5" />
              <span>History ({history.length})</span>
            </div>
            {loading && history.length === 0 ? (
              <LoadingState compact label="Loading history…" />
            ) : history.length === 0 ? (
              <EmptyState compact icon={<History className="w-5 h-5" />} title="No revisions yet" />
            ) : (
              history.map((rev) => (
                <button
                  key={rev.revisionId}
                  type="button"
                  onClick={() => {
                    setRefinedOutput(rev.promptText);
                    setAssumptions([]);
                    savedRef.current = { id: rev.revisionId, text: rev.promptText };
                  }}
                  className={cn(
                    'w-full text-left bg-card border border-border rounded-xl p-3 hover:border-ring/50 transition-colors space-y-1.5',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {rev.targetModel ?? 'default'}
                    </Badge>
                    {rev.createdAt && (
                      <span className="text-[10px] text-muted-foreground tabular-nums">
                        {new Date(rev.createdAt).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-foreground line-clamp-3">{rev.promptText}</p>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </PageFrame>
  );
}
