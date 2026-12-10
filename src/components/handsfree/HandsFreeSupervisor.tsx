import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { Check, Headphones, Mic, MicOff, SkipForward, X } from 'lucide-react';
import type { AgentSessionStatusSummary } from '@/rpc';
import { Badge, Button, IconButton, cn } from '@/components/ui';
import { nativeBridge } from '@/native/bridge';
import { useConnectionStore } from '@/state/connectionStore';
import { useAgentStatusStore } from '@/state/hostSessionSync';
import { useWorkspaceStore } from '@/state/workspaceStore';
import { useDictation } from '@/workbench/agent-chat/composer/dictation/useDictation';
import type { PetPendingDetail } from '../pet/petBridgeTypes';
import { PET_OPTION_ANSWER_PREFIX } from '../pet/petInline';
import { answerStructuredSession, loadPendingDetail } from '../pet/sessionAnswer';
import {
  endedTurns,
  interpretSpokenAnswer,
  isWaiting,
  nextWaiting,
  speakerName,
  spokenPrompt,
  waitKey,
} from './handsFree';

/** Off at every launch: the mic only opens after the user turns the mode on. */
export const useHandsFreeStore = create<{
  enabled: boolean;
  announceTurns: boolean;
  setEnabled: (enabled: boolean) => void;
  setAnnounceTurns: (on: boolean) => void;
}>((set) => ({
  enabled: false,
  announceTurns: true,
  setEnabled: (enabled) => set({ enabled }),
  setAnnounceTurns: (announceTurns) => set({ announceTurns }),
}));

/** Speaks `text`; resolves when done (or at once without speech synthesis). */
function speak(text: string): Promise<void> {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.05;
    utterance.onend = finish;
    utterance.onerror = finish;
    synth.speak(utterance);
    // WebKit sometimes drops `end`; never let the loop hang on it.
    window.setTimeout(finish, Math.min(40_000, 1_500 + text.length * 80));
  });
}

function stopSpeaking(): void {
  if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
}

function workspaceKey(raw?: string | null): string {
  if (!raw) return '';
  let s = raw.trim();
  if (s.startsWith('id:')) s = s.slice(3);
  if (s.startsWith('folder:')) s = s.slice(7);
  return s;
}

const SILENCE_STOP_MS = 1_600;
const MAX_LISTEN_MS = 25_000;

interface CurrentWait {
  session: AgentSessionStatusSummary;
  key: string;
  detail: PetPendingDetail | null;
  prompt: string;
}

/** Mounted once in `AppShell`; shows and runs only while hands-free mode is on. */
export function HandsFreeSupervisor() {
  const enabled = useHandsFreeStore((s) => s.enabled);
  return enabled ? <HandsFreePanel /> : null;
}

/**
 * Reads each chat that waits on the user aloud (approval, question or reply), listens through host
 * dictation, stops on a pause, and answers it; announces finished turns in between.
 */
function HandsFreePanel() {
  const connected = useConnectionStore((s) => s.status === 'connected');
  const sessions = useAgentStatusStore((s) => s.sessions);
  const worktrees = useWorkspaceStore((s) => s.worktrees);
  const announceTurns = useHandsFreeStore((s) => s.announceTurns);
  const setEnabled = useHandsFreeStore((s) => s.setEnabled);
  const setAnnounceTurns = useHandsFreeStore((s) => s.setAnnounceTurns);

  const [phase, setPhase] = useState<'idle' | 'speaking' | 'listening' | 'sending'>('idle');
  const [current, setCurrent] = useState<CurrentWait | null>(null);
  const [line, setLine] = useState('Watching for agents that need you.');
  const [heard, setHeard] = useState('');
  const handled = useRef(new Set<string>());
  const announcements = useRef<string[]>([]);
  const lastStatus = useRef(new Map<string, string | null>());
  const generation = useRef(0);
  const currentRef = useRef<CurrentWait | null>(null);
  currentRef.current = current;
  const replyRef = useRef<(text: string) => void>(() => undefined);

  const dictation = useDictation({
    connected,
    onText: (text) => replyRef.current(text),
    scope: 'hands-free',
    active: true,
  });
  const dictationRef = useRef(dictation);
  dictationRef.current = dictation;

  const placeOf = useCallback(
    (s: AgentSessionStatusSummary) => {
      const w = worktrees.find((x) => x.id === workspaceKey(s.workspaceId));
      return w?.displayName || w?.name || null;
    },
    [worktrees],
  );

  const listen = useCallback(() => {
    const d = dictationRef.current;
    setPhase('listening');
    if (d.available && d.phase === 'idle') d.toggle();
  }, []);

  const settle = useCallback((key: string | null) => {
    if (key) handled.current.add(key);
    setCurrent(null);
    setPhase('idle');
  }, []);

  const say = useCallback(async (text: string) => {
    const gen = generation.current;
    setPhase('speaking');
    await speak(text);
    return gen === generation.current;
  }, []);

  const send = useCallback(
    async (wait: CurrentWait, value: string, spoken: string) => {
      setPhase('sending');
      try {
        await answerStructuredSession(wait.session.sessionId, value);
        nativeBridge.haptic('success');
        setLine(`Sent ${spoken}.`);
        await say(`Sent ${spoken}.`);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'It did not go through';
        setLine(`Not sent: ${message}`);
        await say('That did not go through. Open the chat to answer.');
      }
      settle(wait.key);
    },
    [say, settle],
  );

  // A final transcript from dictation: decide what it means for the current wait.
  replyRef.current = (text: string) => {
    const wait = currentRef.current;
    setHeard(text);
    if (!wait) return;
    const intent = interpretSpokenAnswer(text, wait.detail);
    if (intent.kind === 'stop') {
      setEnabled(false);
      return;
    }
    if (intent.kind === 'skip') {
      setLine('Skipped.');
      void say('Skipped.').then(() => settle(wait.key));
      return;
    }
    if (intent.kind === 'repeat') {
      void say(intent.hint ? `${intent.hint} ${wait.prompt}` : wait.prompt).then((live) => live && listen());
      return;
    }
    void send(wait, intent.value, intent.spoken);
  };

  // Turn ends to announce, and a wait answered elsewhere drops out of the loop.
  useEffect(() => {
    if (announceTurns) {
      for (const s of endedTurns(lastStatus.current, sessions)) {
        const who = speakerName(s, placeOf(s));
        const failed = s.turnOutcome === 'failure' || s.turnOutcome === 'interruption';
        announcements.current.push(failed ? `${who} stopped with an error.` : `${who} finished.`);
      }
    }
    lastStatus.current = new Map(sessions.map((s) => [s.sessionId, s.status]));
    const wait = currentRef.current;
    if (wait && !sessions.some((s) => waitKey(s) === wait.key && isWaiting(s))) {
      generation.current += 1;
      stopSpeaking();
      if (dictationRef.current.phase !== 'idle') dictationRef.current.cancel();
      setLine('Answered elsewhere.');
      settle(wait.key);
    }
  }, [announceTurns, placeOf, sessions, settle]);

  // The loop: when idle, read announcements, then ask the oldest unhandled wait.
  useEffect(() => {
    if (phase !== 'idle' || current) return;
    const note = announcements.current.shift();
    if (note) {
      setLine(note);
      void say(note).then(() => setPhase('idle'));
      return;
    }
    const next = nextWaiting(sessions, handled.current);
    if (!next) {
      setLine('Watching for agents that need you.');
      return;
    }
    const key = waitKey(next);
    const gen = ++generation.current;
    setPhase('speaking');
    void (async () => {
      const detail = await loadPendingDetail(next.sessionId).catch(() => null);
      if (gen !== generation.current) return;
      const prompt = spokenPrompt(speakerName(next, placeOf(next)), detail);
      const wait: CurrentWait = { session: next, key, detail, prompt };
      setCurrent(wait);
      setLine(prompt);
      setHeard('');
      if (await say(prompt)) listen();
    })();
  }, [current, listen, phase, placeOf, say, sessions]);

  // Stop recording on a pause after speech, or after MAX_LISTEN_MS.
  const heardSpeech = useRef(false);
  const silentSince = useRef<number | null>(null);
  const listenStarted = useRef(0);
  useEffect(() => {
    if (dictation.phase !== 'recording') {
      heardSpeech.current = false;
      silentSince.current = null;
      listenStarted.current = 0;
      return;
    }
    if (!listenStarted.current) listenStarted.current = Date.now();
    if (dictation.bars >= 2) {
      heardSpeech.current = true;
      silentSince.current = null;
    } else if (heardSpeech.current && silentSince.current === null) {
      silentSince.current = Date.now();
    }
  }, [dictation.bars, dictation.phase]);
  useEffect(() => {
    if (dictation.phase !== 'recording') return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      const paused = silentSince.current !== null && now - silentSince.current >= SILENCE_STOP_MS;
      const tooLong = listenStarted.current > 0 && now - listenStarted.current >= MAX_LISTEN_MS;
      if (paused || tooLong) dictationRef.current.toggle();
    }, 250);
    return () => window.clearInterval(timer);
  }, [dictation.phase]);

  // Turning the mode off silences everything at once.
  useEffect(
    () => () => {
      generation.current += 1;
      stopSpeaking();
      if (dictationRef.current.phase !== 'idle') dictationRef.current.cancel();
    },
    [],
  );

  const answerWith = (value: string, spoken: string) => {
    if (!current) return;
    generation.current += 1;
    stopSpeaking();
    if (dictation.phase !== 'idle') dictation.cancel();
    void send(current, value, spoken);
  };

  const waitingCount = sessions.filter(isWaiting).length;
  const detail = current?.detail ?? null;

  return (
    <div
      role="region"
      aria-label="Hands-free supervisor"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[60] w-[min(94vw,32rem)] orca-card rounded-2xl p-3 space-y-2 shadow-xl border border-border"
    >
      <div className="flex items-center gap-2">
        <Headphones className="w-4 h-4 text-ai-action shrink-0" />
        <span className="text-xs font-semibold">Hands-free</span>
        <Badge variant={phase === 'listening' ? 'danger' : phase === 'idle' ? 'neutral' : 'warning'}>
          {phase === 'listening' && dictation.phase === 'recording' ? 'listening' : phase}
        </Badge>
        {waitingCount > 0 && <Badge variant="warning">{waitingCount} waiting</Badge>}
        <label className="ml-auto flex items-center gap-1 text-[11px] text-muted-foreground">
          <input
            type="checkbox"
            className="accent-primary"
            checked={announceTurns}
            onChange={(e) => setAnnounceTurns(e.target.checked)}
          />
          announce finished turns
        </label>
        <IconButton label="Turn hands-free off" size="xs" onClick={() => setEnabled(false)}>
          <X className="w-3.5 h-3.5" />
        </IconButton>
      </div>
      <p className="text-xs text-foreground line-clamp-4" aria-live="polite">
        {line}
      </p>
      {(dictation.partial || heard) && (
        <p className="text-[11.5px] text-muted-foreground italic truncate">“{dictation.partial || heard}”</p>
      )}
      {dictation.error && <p className="text-[11.5px] text-destructive">{dictation.error}</p>}
      {!dictation.available && (
        <p className="text-[11px] text-muted-foreground">
          {dictation.notReady ?? 'Voice dictation is not available, so answer with the buttons.'}
        </p>
      )}
      {current && (
        <div className="flex flex-wrap items-center gap-1.5">
          {detail?.kind === 'approval' ? (
            <>
              <Button size="xs" variant="primary" icon={<Check className="w-3 h-3" />} onClick={() => answerWith('__approve__', 'approved')}>
                Approve
              </Button>
              <Button size="xs" variant="danger" onClick={() => answerWith('__deny__', 'denied')}>
                Deny
              </Button>
            </>
          ) : (
            detail?.options.slice(0, 4).map((o) => (
              <Button
                key={o.id}
                size="xs"
                variant="outline"
                onClick={() => answerWith(detail.kind === 'question' ? o.label : `${PET_OPTION_ANSWER_PREFIX}${o.id}`, o.label)}
              >
                {o.label}
              </Button>
            ))
          )}
          {dictation.available && (
            <Button
              size="xs"
              variant="outline"
              icon={dictation.phase === 'recording' ? <MicOff className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
              onClick={() => (dictation.phase === 'idle' ? listen() : dictation.toggle())}
            >
              {dictation.phase === 'recording' ? 'Done' : 'Talk'}
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost"
            icon={<SkipForward className="w-3 h-3" />}
            className={cn('ml-auto')}
            onClick={() => {
              generation.current += 1;
              stopSpeaking();
              if (dictation.phase !== 'idle') dictation.cancel();
              settle(current.key);
            }}
          >
            Skip
          </Button>
        </div>
      )}
    </div>
  );
}
