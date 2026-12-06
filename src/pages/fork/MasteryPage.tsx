import React, { useCallback, useEffect, useState } from 'react';
import { GraduationCap, Send } from 'lucide-react';
import { forkApi } from '@/rpc';
import { nativeBridge } from '@/native/bridge';
import { MarkdownView } from '@/components/MarkdownView';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  SegmentedControl,
} from '@/components/ui';
import { PageFrame, extractList } from '../PageShell';

type MasteryTab = 'overview' | 'programs' | 'workspace' | 'review' | 'progress';

export function MasteryPage() {
  const [tab, setTab] = useState<MasteryTab>('overview');
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Socratic mentor workspace
  const [mentorInput, setMentorInput] = useState('');
  const [mentorTurns, setMentorTurns] = useState<Array<{ role: 'user' | 'mentor'; text: string }>>([]);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await forkApi.mastery.call({ op: tab });
      setData((res && typeof res === 'object' ? res : null) as Record<string, unknown> | null);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to load ${tab}`);
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    if (tab !== 'workspace') void load();
  }, [tab, load]);

  const sendMentor = async () => {
    const text = mentorInput.trim();
    if (!text || sending) return;
    setMentorInput('');
    setMentorTurns((prev) => [...prev, { role: 'user', text }]);
    setSending(true);
    nativeBridge.haptic('light');
    try {
      const res = (await forkApi.mastery.call({ op: 'mentor.ask', message: text })) as Record<string, unknown>;
      const reply = String(res?.reply ?? res?.response ?? res?.text ?? JSON.stringify(res));
      setMentorTurns((prev) => [...prev, { role: 'mentor', text: reply }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mentor request failed');
    } finally {
      setSending(false);
    }
  };

  const items = extractList<Record<string, unknown>>(data, ['programs', 'items', 'queue', 'skills', 'competencies']);

  return (
    <PageFrame
      title="Engineering Mastery"
      subtitle="Programs, Socratic mentor workspace, spaced review & competency tracking"
      icon={<GraduationCap className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      toolbar={
        <SegmentedControl
          value={tab}
          onChange={setTab}
          options={[
            { value: 'overview', label: 'Overview' },
            { value: 'programs', label: 'Programs' },
            { value: 'workspace', label: 'Learning Workspace' },
            { value: 'review', label: 'Spaced Review' },
            { value: 'progress', label: 'Progress' },
          ]}
        />
      }
    >
      {tab === 'workspace' ? (
        <div className="h-full flex flex-col max-w-3xl mx-auto p-4 gap-3 overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto orca-scroll space-y-3">
            {mentorTurns.length === 0 ? (
              <EmptyState
                icon={<GraduationCap className="w-5 h-5" />}
                title="Socratic Engineering Mentor"
                description="Ask about systems design, algorithms, or architecture trade-offs for guided practice."
              />
            ) : (
              mentorTurns.map((t, idx) => (
                <div
                  key={idx}
                  className={`rounded-xl border p-3.5 text-xs ${
                    t.role === 'user' ? 'bg-surface border-border ml-8' : 'bg-card border-border mr-8'
                  }`}
                >
                  <div className="text-[10.5px] font-semibold text-muted-foreground mb-1">
                    {t.role === 'user' ? 'You' : 'Mentor'}
                  </div>
                  <MarkdownView content={t.text} />
                </div>
              ))
            )}
          </div>

          <div className="flex items-center gap-2 pt-2 border-t border-border shrink-0">
            <input
              value={mentorInput}
              onChange={(e) => setMentorInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void sendMentor();
              }}
              placeholder="Ask a question or answer the mentor's prompt…"
              className="flex-1 h-10 px-3 rounded-xl bg-card border border-border text-xs text-foreground"
            />
            <Button
              size="md"
              variant="primary"
              loading={sending}
              disabled={!mentorInput.trim()}
              icon={<Send className="w-3.5 h-3.5" />}
              onClick={() => void sendMentor()}
            >
              Send
            </Button>
          </div>
        </div>
      ) : (
        <div className="h-full overflow-y-auto orca-scroll p-4 sm:p-6 max-w-4xl space-y-3">
          {loading && items.length === 0 ? (
            <LoadingState compact label={`Loading ${tab}…`} />
          ) : items.length === 0 ? (
            <EmptyState
              compact
              icon={<GraduationCap className="w-4 h-4" />}
              title={`No ${tab} entries yet`}
              description="Start a learning program or review session on your Orca host."
            />
          ) : (
            items.map((item, idx) => {
              const pct = typeof item.progress === 'number' ? Math.round(item.progress) : undefined;
              return (
                <div key={String(item.id ?? idx)} className="rounded-xl border border-border bg-card p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      {String(item.title ?? item.name ?? item.topic ?? `Item ${idx + 1}`)}
                    </span>
                    {Boolean(item.level || item.status) && (
                      <Badge variant="outline">{String(item.level ?? item.status)}</Badge>
                    )}
                  </div>
                  {Boolean(item.description || item.prompt) && (
                    <p className="text-[11.5px] text-muted-foreground">
                      {String(item.description ?? item.prompt)}
                    </p>
                  )}
                  {pct !== undefined && (
                    <div className="space-y-1">
                      <div className="flex justify-between font-mono text-[10.5px] text-muted-foreground">
                        <span>Mastery</span>
                        <span>{pct}%</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-surface overflow-hidden">
                        <div className="h-full rounded-full bg-foreground/80" style={{ width: `${Math.min(100, pct)}%` }} />
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </PageFrame>
  );
}
