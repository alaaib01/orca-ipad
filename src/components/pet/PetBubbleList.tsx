import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { StatusDot, cn } from '@/components/ui';
import type {
  PetActionHandlers,
  PetAttentionItem,
  PetPendingDetail,
} from './petBridgeTypes';
import {
  PET_BUBBLE_AUTO_DISMISS_MS,
  PET_OPTION_ANSWER_PREFIX,
  autoDismissSignatures,
  bubbleSignature,
  pruneDismissed,
  selectVisibleBubbles,
} from './petInline';

/**
 * Bubble state shared by the in-app overlay and the native floating window:
 * - working/done bubbles auto-dismiss after PET_BUBBLE_AUTO_DISMISS_MS (paused while hovered/touched);
 * - waiting bubbles stay until answered or dismissed;
 * - a dismissed bubble stays dismissed until its state signature changes.
 */
export function usePetBubbles(attentionItems: PetAttentionItem[], enabled: boolean) {
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    setDismissed((prev) => pruneDismissed(prev, attentionItems));
  }, [attentionItems]);

  const visible = useMemo(
    () => (enabled ? selectVisibleBubbles(attentionItems, dismissed) : []),
    [enabled, attentionItems, dismissed]
  );

  // Stable string key so re-renders don't restart the timer.
  const autoKey = useMemo(() => autoDismissSignatures(visible).join('\n'), [visible]);
  useEffect(() => {
    if (!autoKey || paused) return;
    const sigs = autoKey.split('\n');
    const timer = setTimeout(() => {
      setDismissed((prev) => {
        const next = new Set(prev);
        for (const s of sigs) next.add(s);
        return next;
      });
    }, PET_BUBBLE_AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [autoKey, paused]);

  const dismiss = useCallback((item: PetAttentionItem) => {
    const sig = bubbleSignature(item);
    setDismissed((prev) => (prev.has(sig) ? prev : new Set(prev).add(sig)));
  }, []);

  return { visible, dismiss, setPaused };
}

type AnswerState = { status: 'idle' | 'sending' | 'error'; error?: string };

function WaitingInline({
  item,
  handlers,
  onAnswered,
}: {
  item: PetAttentionItem;
  handlers: PetActionHandlers;
  onAnswered: () => void;
}) {
  const [detail, setDetail] = useState<PetPendingDetail | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState('');
  const [state, setState] = useState<AnswerState>({ status: 'idle' });
  const isTerminal = item.waitingKind === 'terminal' && Boolean(item.terminalId);

  // handlers identity changes with every snapshot; reload only when the question changes.
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const itemRef = useRef(item);
  itemRef.current = item;

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setDetail(null);
    if (!itemRef.current.sessionId || isTerminal) {
      setLoaded(true);
      return;
    }
    void handlersRef.current
      .onLoadPendingDetail(itemRef.current)
      .catch(() => null)
      .then((d) => {
        if (cancelled) return;
        setDetail(d);
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [item.id, item.waitingPrompt, isTerminal]);

  const send = async (answer: string) => {
    if (state.status === 'sending') return;
    setState({ status: 'sending' });
    try {
      const res = await handlers.onAnswerAttentionItem(item, answer);
      if (res && res.ok === false) {
        setState({ status: 'error', error: res.error || 'Could not send answer' });
        return;
      }
      setDraft('');
      onAnswered();
    } catch (err) {
      setState({ status: 'error', error: err instanceof Error ? err.message : 'Could not send answer' });
    }
  };

  const sending = state.status === 'sending';
  const optionButtons: Array<{ key: string; label: string; answer: string; destructive: boolean }> =
    isTerminal
      ? [
          { key: 'y', label: 'Yes (y)', answer: 'y', destructive: false },
          { key: 'n', label: 'No (n)', answer: 'n', destructive: true },
        ]
      : (detail?.options ?? []).map((o) => ({
          key: o.id,
          label: o.label,
          answer: detail?.kind === 'approval' ? `${PET_OPTION_ANSWER_PREFIX}${o.id}` : o.id,
          destructive: o.destructive,
        }));
  const allowFreeText = isTerminal || Boolean(detail?.allowFreeText);
  const answerable = optionButtons.length > 0 || allowFreeText;

  if (!loaded) {
    return (
      <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
        <Loader2 className="w-3 h-3 animate-spin" /> Loading question…
      </div>
    );
  }
  if (!answerable) return null;

  return (
    <div className="space-y-1.5">
      {detail?.prompt && (
        <div className="text-[11px] text-foreground whitespace-pre-wrap break-words max-h-28 overflow-y-auto">
          {detail.prompt}
        </div>
      )}
      {optionButtons.length > 0 && (
        <div className="flex items-center gap-1 flex-wrap">
          {optionButtons.map((o) => (
            <button
              key={o.key}
              type="button"
              disabled={sending}
              onClick={() => void send(o.answer)}
              className={cn(
                'h-6 px-2 rounded-md text-[10px] font-medium cursor-pointer disabled:opacity-50 disabled:cursor-default',
                o.destructive
                  ? 'bg-destructive/15 text-destructive'
                  : 'bg-primary text-primary-foreground'
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
      {allowFreeText && (
        <div className="flex items-center gap-1">
          <input
            type="text"
            value={draft}
            disabled={sending}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && draft.trim()) {
                e.preventDefault();
                void send(draft);
              }
            }}
            placeholder={optionButtons.length > 0 ? 'Or type a reply…' : 'Type a reply…'}
            className="flex-1 min-w-0 h-6 px-2 rounded-md bg-background border border-border text-[11px] text-foreground placeholder:text-muted-foreground"
          />
          <button
            type="button"
            disabled={sending || !draft.trim()}
            onClick={() => void send(draft)}
            className="h-6 px-2 rounded-md bg-primary text-primary-foreground text-[10px] font-medium cursor-pointer disabled:opacity-50 disabled:cursor-default"
          >
            Reply
          </button>
        </div>
      )}
      {sending && (
        <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <Loader2 className="w-3 h-3 animate-spin" /> Sending…
        </div>
      )}
      {state.status === 'error' && (
        <div className="text-[10px] text-destructive break-words">{state.error}</div>
      )}
    </div>
  );
}

export function PetBubbleList({
  items,
  handlers,
  onDismiss,
  onPauseChange,
  onWatchInPet,
}: {
  items: PetAttentionItem[];
  handlers: PetActionHandlers;
  onDismiss: (item: PetAttentionItem) => void;
  onPauseChange: (paused: boolean) => void;
  onWatchInPet: (item: PetAttentionItem) => void;
}) {
  return (
    <div
      className="space-y-1.5"
      onPointerEnter={() => onPauseChange(true)}
      onPointerLeave={() => onPauseChange(false)}
      onPointerDown={() => onPauseChange(true)}
    >
      {items.map((item) => (
        <div
          key={item.id}
          className={cn(
            'rounded-[12px] orca-popover px-3 py-2 space-y-1.5 animate-orca-in text-foreground',
            item.kind === 'waiting' && 'border border-warning/40'
          )}
        >
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={() => handlers.onJumpToItem(item)}
              className="flex-1 min-w-0 text-left cursor-pointer"
            >
              <div className="flex items-center gap-1.5">
                <StatusDot
                  kind={
                    item.kind === 'waiting' ? 'question' : item.kind === 'working' ? 'working' : 'connected'
                  }
                  pulse={item.kind !== 'done'}
                  size="xs"
                />
                <span className="text-[11px] font-semibold text-foreground truncate">
                  {item.kind === 'waiting' ? 'Needs input' : item.kind === 'working' ? 'Working' : 'Finished'} ·{' '}
                  {item.title}
                </span>
              </div>
              <div className="text-[10px] text-muted-foreground truncate mt-0.5">
                {item.waitingPrompt || item.subtitle}
              </div>
            </button>
            <button
              type="button"
              aria-label="Dismiss bubble"
              onClick={() => onDismiss(item)}
              className="p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
            >
              <X className="w-3 h-3" />
            </button>
          </div>

          {item.kind === 'waiting' && item.canAnswerInPet && (
            <WaitingInline item={item} handlers={handlers} onAnswered={() => onDismiss(item)} />
          )}

          <div className="flex items-center gap-1 flex-wrap">
            {item.kind === 'working' && item.sessionId && (
              <button
                type="button"
                onClick={() => onWatchInPet(item)}
                className="h-5 px-2 rounded-md bg-ai-action/15 text-ai-action text-[10px] font-medium cursor-pointer"
              >
                Watch in Pet
              </button>
            )}
            <button
              type="button"
              onClick={() => handlers.onJumpToItem(item)}
              className="h-5 px-2 rounded-md bg-surface border border-border text-foreground text-[10px] font-medium cursor-pointer"
            >
              Open
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
