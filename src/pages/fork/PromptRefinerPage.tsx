import React, { useCallback, useEffect, useState } from 'react';
import { Bot, Copy, Sparkles, Wand2 } from 'lucide-react';
import { useUiStore, useWorkbenchStore, useWorkspaceStore } from '@/state';
import { forkApi } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { MarkdownView } from '@/components/MarkdownView';
import { Button, EmptyState, LoadingState, SegmentedControl } from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

export function PromptRefinerPage() {
  const setActiveView = useUiStore((s) => s.setActiveView);
  const openTab = useWorkbenchStore((s) => s.openTab);
  const activeWorktreeId = useWorkspaceStore((s) => s.activeWorktreeId);
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);

  const [tab, setTab] = useState<'refine' | 'history'>('refine');
  const [draft, setDraft] = useState('');
  const [context, setContext] = useState('');
  const [refined, setRefined] = useState('');
  const [questions, setQuestions] = useState<string[]>([]);
  const [history, setHistory] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    try {
      const res = await forkApi.promptRefiner.call({ op: 'history' });
      setHistory(extractList<Record<string, unknown>>(res, ['history', 'items']));
    } catch {
      // Optional history
    }
  }, []);

  useEffect(() => {
    if (tab === 'history') void loadHistory();
  }, [tab, loadHistory]);

  const handleRefine = async () => {
    if (!draft.trim()) return;
    setLoading(true);
    setError(null);
    nativeBridge.haptic('medium');
    try {
      const res = (await forkApi.promptRefiner.call({
        op: 'refine',
        prompt: draft.trim(),
        context: context.trim() || undefined,
        cwd: activeWorktreePath ?? undefined,
      })) as Record<string, unknown>;
      setRefined(String(res?.refinedPrompt ?? res?.refined ?? res?.output ?? JSON.stringify(res, null, 2)));
      setQuestions(Array.isArray(res?.questions) ? (res.questions as string[]) : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Prompt refinement failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <PageFrame
      title="Prompt Refiner"
      subtitle="Sharpen engineering prompts with clarifying questions & context"
      icon={<Wand2 className="w-4 h-4 text-ai-action" />}
      loading={loading}
      error={error}
      onClearError={() => setError(null)}
      toolbar={
        <SegmentedControl
          value={tab}
          onChange={setTab}
          options={[
            { value: 'refine', label: 'Refiner' },
            { value: 'history', label: 'History', badge: history.length || undefined },
          ]}
        />
      }
    >
      {tab === 'refine' ? (
        <div className="h-full grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-border overflow-hidden">
          {/* Left: Draft & Context */}
          <div className="flex flex-col p-4 gap-3 overflow-y-auto orca-scroll">
            <div className="space-y-1.5 flex-1 flex flex-col">
              <label className="text-xs font-semibold text-foreground">Draft Prompt</label>
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Describe the engineering task, bug, or architecture change…"
                className="flex-1 min-h-[160px] p-3 rounded-xl bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring resize-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Extra Context (optional)</label>
              <textarea
                rows={3}
                value={context}
                onChange={(e) => setContext(e.target.value)}
                placeholder="Constraints, files, acceptance criteria…"
                className="w-full p-2.5 rounded-xl bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none resize-none"
              />
            </div>

            <Button
              size="touch"
              variant="primary"
              loading={loading}
              disabled={!draft.trim()}
              icon={<Sparkles className="w-4 h-4" />}
              onClick={() => void handleRefine()}
            >
              Refine Prompt
            </Button>
          </div>

          {/* Right: Refined Output + Grilling Questions */}
          <div className="flex flex-col p-4 gap-3 overflow-y-auto orca-scroll bg-card/30">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">Refined Output</span>
              {refined && (
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={<Copy className="w-3.5 h-3.5" />}
                    onClick={() => void navigator.clipboard?.writeText(refined)}
                  >
                    Copy
                  </Button>
                  <Button
                    size="xs"
                    variant="primary"
                    icon={<Bot className="w-3.5 h-3.5" />}
                    onClick={() => {
                      void navigator.clipboard?.writeText(refined);
                      setActiveView('workbench');
                      openTab({
                        kind: 'agent-session',
                        title: 'Refined Prompt · Agent',
                        worktreeId: activeWorktreeId ?? undefined,
                        cwd: activeWorktreePath ?? undefined,
                      });
                    }}
                  >
                    Send to Agent
                  </Button>
                </div>
              )}
            </div>

            {loading ? (
              <LoadingState compact label="Refining prompt…" />
            ) : !refined ? (
              <EmptyState
                compact
                icon={<Wand2 className="w-4 h-4" />}
                title="Ready to refine"
                description="Enter a rough prompt on the left to produce a structured specification."
              />
            ) : (
              <div className="space-y-4">
                <div className="rounded-xl border border-border bg-card p-4">
                  <MarkdownView content={refined} />
                </div>
                {questions.length > 0 && (
                  <div className="rounded-xl border border-warning/30 bg-warning/10 p-3.5 space-y-2">
                    <div className="text-xs font-semibold text-warning">Clarifying Questions</div>
                    <ul className="list-disc pl-4 space-y-1 text-xs text-foreground">
                      {questions.map((q, i) => (
                        <li key={i}>{q}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="h-full overflow-y-auto orca-scroll p-4 max-w-3xl space-y-2">
          {history.length === 0 ? (
            <EmptyState compact title="No refinement history yet" />
          ) : (
            history.map((h, idx) => (
              <button
                key={String(h.id ?? idx)}
                type="button"
                onClick={() => {
                  setDraft(String(h.draft ?? h.prompt ?? ''));
                  setRefined(String(h.refined ?? h.output ?? ''));
                  setTab('refine');
                }}
                className="w-full text-left rounded-xl border border-border bg-card p-3 hover-surface cursor-pointer space-y-1 text-xs"
              >
                <div className="font-medium text-foreground line-clamp-2">
                  {String(h.prompt ?? h.draft ?? `Item ${idx + 1}`)}
                </div>
                {Boolean(h.createdAt) && (
                  <div className="text-[10.5px] text-muted-foreground">
                    {new Date(String(h.createdAt)).toLocaleString()}
                  </div>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </PageFrame>
  );
}
