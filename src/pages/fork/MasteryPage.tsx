import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  GraduationCap,
  MessageSquare,
  Plus,
  Send,
  Sparkles,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { useConnectionStore } from '@/state';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  SegmentedControl,
  cn,
} from '@/components/ui';
import { MarkdownView } from '@/components/MarkdownView';
import { PageFrame } from '../PageShell';

type MasteryTab = 'overview' | 'programs' | 'workspace' | 'review' | 'progress';

interface MasteryProgram {
  id: string;
  title: string;
  topic?: string;
  progressPct?: number;
  competencies?: Array<{ name: string; score: number }>;
}

interface MasterySession {
  id: string;
  programId?: string;
  title?: string;
  turns?: Array<{ role: string; content: string }>;
}

export function MasteryPage() {
  const connStatus = useConnectionStore((s) => s.status);

  const [tab, setTab] = useState<MasteryTab>('overview');
  const [programs, setPrograms] = useState<MasteryProgram[]>([]);
  const [selectedProgramId, setSelectedProgramId] = useState<string | null>(null);
  const [programDetail, setProgramDetail] = useState<MasteryProgram | null>(null);
  const [sessions, setSessions] = useState<MasterySession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [sessionDetail, setSessionDetail] = useState<MasterySession | null>(null);

  const [newProgramTitle, setNewProgramTitle] = useState('');
  const [learnerMessage, setLearnerMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedProgramIdRef = useRef(selectedProgramId);
  selectedProgramIdRef.current = selectedProgramId;

  const loadSession = useCallback(async (programId: string, sessionId: string) => {
    try {
      const res = (await forkApi.mastery.call('getSession', {
        programId,
        sessionId,
      })) as MasterySession | { session?: MasterySession };
      const s = (res && 'session' in res && res.session ? res.session : res) as MasterySession;
      setSessionDetail(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load session');
    }
  }, []);

  const loadProgram = useCallback(
    async (programId: string) => {
      try {
        const [progRes, sessRes] = await Promise.all([
          forkApi.mastery.call('getProgram', { programId }),
          forkApi.mastery.call('listSessions', { programId }),
        ]);
        const p =
          progRes && typeof progRes === 'object' && 'program' in progRes
            ? ((progRes as { program: MasteryProgram }).program)
            : (progRes as MasteryProgram);
        setProgramDetail(p);

        const sList = Array.isArray(sessRes)
          ? (sessRes as MasterySession[])
          : Array.isArray((sessRes as { sessions?: MasterySession[] })?.sessions)
            ? (sessRes as { sessions: MasterySession[] }).sessions
            : [];
        setSessions(sList);
        const nextSessId = sList[0]?.id ?? null;
        setSelectedSessionId(nextSessId);
        if (nextSessId) {
          void loadSession(programId, nextSessId);
        } else {
          setSessionDetail(null);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load program');
      }
    },
    [loadSession],
  );

  const load = useCallback(async () => {
    if (connStatus !== 'connected') return;
    setLoading(true);
    setError(null);
    try {
      const res = await forkApi.mastery.call('listPrograms');
      const list = Array.isArray(res)
        ? (res as MasteryProgram[])
        : Array.isArray((res as { programs?: MasteryProgram[] })?.programs)
          ? (res as { programs: MasteryProgram[] }).programs
          : [];
      setPrograms(list);
      const cur = selectedProgramIdRef.current;
      const next = cur && list.some((p) => p.id === cur) ? cur : (list[0]?.id ?? null);
      setSelectedProgramId(next);
      if (next) {
        await loadProgram(next);
      } else {
        setProgramDetail(null);
        setSessions([]);
        setSessionDetail(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Mastery programs');
    } finally {
      setLoading(false);
    }
  }, [connStatus, loadProgram]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateProgram = async () => {
    if (!newProgramTitle.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await forkApi.mastery.call('createProgram', {
        title: newProgramTitle.trim(),
        topic: newProgramTitle.trim(),
      });
      setNewProgramTitle('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create program');
    } finally {
      setBusy(false);
    }
  };

  const handleMentorTurn = async () => {
    if (!selectedProgramId || !selectedSessionId || !learnerMessage.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await forkApi.mastery.call('mentorTurn', {
        programId: selectedProgramId,
        sessionId: selectedSessionId,
        learnerMessage: learnerMessage.trim(),
        action: 'reply',
      });
      setLearnerMessage('');
      await loadSession(selectedProgramId, selectedSessionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mentor turn failed');
    } finally {
      setBusy(false);
    }
  };

  const competencies = programDetail?.competencies ?? [];
  const turns = sessionDetail?.turns ?? [];

  return (
    <PageFrame
      title="Engineering Mastery"
      subtitle="Socratic mentoring, competency roadmaps, and spaced review"
      icon={<GraduationCap className="w-4 h-4" />}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      onClearError={() => setError(null)}
      toolbar={
        <SegmentedControl<MasteryTab>
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'overview', label: 'Overview' },
            { value: 'programs', label: `Programs (${programs.length})` },
            { value: 'workspace', label: 'Learning Workspace' },
            { value: 'review', label: 'Spaced Review' },
            { value: 'progress', label: 'Progress' },
          ]}
        />
      }
    >
      <div className="flex-1 min-h-0 overflow-y-auto orca-scroll p-5 space-y-5">
        {loading && programs.length === 0 ? (
          <LoadingState label="Loading Engineering Mastery…" />
        ) : tab === 'overview' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-card border border-border rounded-xl p-4">
                <div className="text-[11px] text-muted-foreground">Active Programs</div>
                <div className="text-2xl font-semibold text-foreground tabular-nums mt-1">{programs.length}</div>
              </div>
              <div className="bg-card border border-border rounded-xl p-4">
                <div className="text-[11px] text-muted-foreground">Sessions</div>
                <div className="text-2xl font-semibold text-foreground tabular-nums mt-1">{sessions.length}</div>
              </div>
              <div className="bg-card border border-border rounded-xl p-4">
                <div className="text-[11px] text-muted-foreground">Competencies Tracked</div>
                <div className="text-2xl font-semibold text-foreground tabular-nums mt-1">{competencies.length}</div>
              </div>
            </div>
            {programDetail ? (
              <div className="bg-card border border-border rounded-xl p-5 space-y-2">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-foreground">{programDetail.title}</h2>
                  <Badge variant="ai" className="tabular-nums">
                    {programDetail.progressPct ?? 0}% mastery
                  </Badge>
                </div>
                {programDetail.topic && (
                  <p className="text-xs text-muted-foreground">{programDetail.topic}</p>
                )}
              </div>
            ) : (
              <EmptyState icon={<GraduationCap className="w-6 h-6" />} title="No mastery programs yet" description="Create a program in the Programs tab to start Socratic sessions." />
            )}
          </div>
        ) : tab === 'programs' ? (
          <div className="max-w-3xl space-y-4">
            <div className="flex items-center gap-2 bg-card border border-border rounded-xl p-2.5">
              <input
                value={newProgramTitle}
                onChange={(e) => setNewProgramTitle(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void handleCreateProgram()}
                placeholder="New mastery program topic (e.g. Distributed Consensus)…"
                className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground px-2 focus:outline-none"
              />
              <Button size="sm" variant="primary" disabled={busy || !newProgramTitle.trim()} onClick={() => void handleCreateProgram()}>
                <Plus className="w-3.5 h-3.5" />
                Create
              </Button>
            </div>
            <div className="space-y-2.5">
              {programs.map((p) => {
                const active = p.id === selectedProgramId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedProgramId(p.id);
                      void loadProgram(p.id);
                    }}
                    className={cn(
                      'w-full text-left bg-card border rounded-xl p-4 flex items-center justify-between gap-3 transition-colors',
                      active ? 'border-ring/50 shadow-sm' : 'border-border hover:border-ring/30',
                    )}
                  >
                    <div>
                      <div className="text-xs font-semibold text-foreground">{p.title}</div>
                      {p.topic && <div className="text-[11px] text-muted-foreground mt-0.5">{p.topic}</div>}
                    </div>
                    <Badge variant="neutral" className="tabular-nums">{p.progressPct ?? 0}%</Badge>
                  </button>
                );
              })}
            </div>
          </div>
        ) : tab === 'workspace' ? (
          <div className="max-w-4xl space-y-4">
            {!selectedSessionId ? (
              <EmptyState icon={<MessageSquare className="w-6 h-6" />} title="No active Socratic session" description="Select a program with an active session to continue mentoring." />
            ) : (
              <>
                <div className="space-y-3">
                  {turns.map((turn, idx) => (
                    <div
                      key={idx}
                      className={cn(
                        'rounded-xl border p-4',
                        turn.role === 'learner' || turn.role === 'user'
                          ? 'bg-accent/40 border-border ml-8'
                          : 'bg-card border-border mr-8',
                      )}
                    >
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                        {turn.role}
                      </div>
                      <MarkdownView content={turn.content} />
                    </div>
                  ))}
                </div>
                <div className="flex items-center gap-2 bg-card border border-border rounded-xl p-2.5">
                  <input
                    value={learnerMessage}
                    onChange={(e) => setLearnerMessage(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void handleMentorTurn()}
                    placeholder="Reply to your Socratic mentor…"
                    className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground px-2 focus:outline-none"
                  />
                  <Button size="sm" variant="primary" disabled={busy || !learnerMessage.trim()} onClick={() => void handleMentorTurn()}>
                    <Send className="w-3.5 h-3.5" />
                    Send
                  </Button>
                </div>
              </>
            )}
          </div>
        ) : tab === 'review' ? (
          <EmptyState
            icon={<BookOpen className="w-6 h-6" />}
            title="Spaced review queue up to date"
            description="Completed concepts from your Mastery sessions will surface here for spaced recall."
          />
        ) : competencies.length === 0 ? (
          <EmptyState icon={<Award className="w-6 h-6" />} title="No competency scores yet" />
        ) : (
          <div className="max-w-3xl space-y-3">
            {competencies.map((c, idx) => (
              <div key={idx} className="bg-card border border-border rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-foreground flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-ai" />
                    {c.name}
                  </span>
                  <span className="font-mono tabular-nums text-muted-foreground">{c.score}%</span>
                </div>
                <div className="h-2 rounded-full bg-muted overflow-hidden">
                  <div className="h-full bg-ai transition-all" style={{ width: `${Math.min(100, c.score)}%` }} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </PageFrame>
  );
}
