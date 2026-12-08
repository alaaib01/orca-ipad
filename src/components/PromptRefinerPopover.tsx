import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ClipboardCheck,
  Copy,
  CornerDownLeft,
  Loader2,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import { forkApi } from '@/rpc';
import { useAiCatalogStore, useSeedAgentDefaults, useWorkspaceStore } from '@/state';
import { nativeBridge } from '@/native/bridge';
import { Badge, Button, ErrorBanner, IconButton, cn } from './ui';
import { AiProviderModelPicker } from './AiRunConfigPicker';

export interface PromptRefinerPopoverProps {
  open: boolean;
  onClose: () => void;
  cwd?: string;
  initialPrompt?: string;
  defaultTargetAgent?: string;
  placement?: 'above' | 'below' | 'inline';
  onInsert?: (refinedText: string) => void;
  insertLabel?: string;
  className?: string;
}

function defaultTargetModelForAgent(agentId?: string): string {
  const lower = (agentId || '').toLowerCase();
  if (lower.includes('codex') || lower.includes('openai')) return 'gpt-5.4';
  if (lower.includes('antigravity') || lower.includes('agy') || lower.includes('gemini')) {
    return 'gemini-2.5-pro';
  }
  return 'claude-sonnet-5-5';
}

async function copyToClipboardRobust(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    nativeBridge.copyText(text);
  } catch {
    // continue to Web Clipboard fallback
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return true; // nativeBridge already attempted copy
  }
}

export function PromptRefinerPopover({
  open,
  onClose,
  cwd,
  initialPrompt = '',
  defaultTargetAgent,
  placement = 'above',
  onInsert,
  insertLabel = 'Insert',
  className,
}: PromptRefinerPopoverProps) {
  const activeWorktreePath = useWorkspaceStore((s) => s.activeWorktreePath);
  const resolvedCwd = cwd || activeWorktreePath || '';

  const [roughPrompt, setRoughPrompt] = useState(initialPrompt);
  const [targetProvider, setTargetProvider] = useState(
    () => (defaultTargetAgent || 'claude').toLowerCase()
  );
  const [targetModel, setTargetModel] = useState(() =>
    defaultTargetModelForAgent(defaultTargetAgent)
  );
  const seedDefaults = useSeedAgentDefaults(targetProvider, 'chat', (d) => {
    if (d.model) setTargetModel(d.model);
  });
  const [refinedPrompt, setRefinedPrompt] = useState('');
  const [assumptions, setAssumptions] = useState<string[]>([]);
  const [tweakText, setTweakText] = useState('');
  const [answered, setAnswered] = useState<Array<{ question: string; answer: string }>>([]);
  const [refining, setRefining] = useState(false);
  const [copiedBanner, setCopiedBanner] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // Sync initial prompt when opening
  useEffect(() => {
    if (!open) return;
    if (initialPrompt.trim()) {
      setRoughPrompt(initialPrompt);
    }
    setTargetModel(defaultTargetModelForAgent(defaultTargetAgent));
    setError(null);
    const t = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(t);
  }, [open, initialPrompt, defaultTargetAgent]);

  // Dismiss on Escape or outside click (only for popover placements, not inline)
  useEffect(() => {
    if (!open || placement === 'inline') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open, onClose, placement]);

  if (!open) return null;

  const runRefine = async (followUpTweak?: string) => {
    const trimmed = roughPrompt.trim();
    if (!trimmed) return;
    if (!resolvedCwd) {
      setError('Select a workspace/worktree first so the refiner can ground your prompt in the repo.');
      return;
    }

    setRefining(true);
    setError(null);
    setCopiedBanner(false);

    const nextAnswered =
      followUpTweak && followUpTweak.trim()
        ? [...answered, { question: 'What should change?', answer: followUpTweak.trim() }]
        : answered;

    try {
      const res = (await forkApi.promptRefiner.refine({
        cwd: resolvedCwd,
        roughPrompt: trimmed,
        targetModel,
        answered: nextAnswered,
        agent: 'claude',
        model: 'claude-sonnet-5-5',
      })) as {
        ok?: boolean;
        prompt?: string;
        refinedPrompt?: string;
        assumptions?: string[];
        message?: string;
      };

      if (res && res.ok === false) {
        throw new Error(res.message || 'Prompt refinement failed');
      }

      const output = (res?.prompt ?? res?.refinedPrompt ?? '').trim();
      if (!output) {
        throw new Error('Refiner returned an empty prompt.');
      }

      setRefinedPrompt(output);
      setAssumptions(Array.isArray(res?.assumptions) ? res.assumptions : []);
      if (followUpTweak?.trim()) {
        setAnswered(nextAnswered);
        setTweakText('');
      }

      // Auto-copy refined prompt directly to clipboard
      await copyToClipboardRobust(output);
      setCopiedBanner(true);
      nativeBridge.haptic('success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Prompt refinement failed');
      nativeBridge.haptic('warning');
    } finally {
      setRefining(false);
    }
  };

  const handleManualCopy = async () => {
    if (!refinedPrompt) return;
    await copyToClipboardRobust(refinedPrompt);
    setCopiedBanner(true);
    nativeBridge.haptic('light');
  };

  const positionClass =
    placement === 'inline'
      ? 'w-full'
      : placement === 'below'
        ? 'absolute right-0 top-full mt-2 w-[min(430px,calc(100vw-2rem))] z-40 rounded-[14px] orca-popover animate-orca-in'
        : 'absolute left-0 bottom-full mb-2 w-[min(440px,calc(100vw-2rem))] z-40 rounded-[14px] orca-popover animate-orca-in';

  return (
    <div
      ref={panelRef}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      className={cn(positionClass, placement !== 'inline' && 'p-3.5', 'space-y-3', className)}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-6 h-6 rounded-[8px] bg-ai-action/15 text-ai-action flex items-center justify-center shrink-0">
            <Wand2 className="w-3.5 h-3.5" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-foreground leading-tight">
              Prompt Refiner
            </div>
            <div className="text-[10.5px] text-muted-foreground truncate">
              Repo-grounded refine · auto-copies to clipboard
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <AiProviderModelPicker
            variant="compact"
            providerId={targetProvider}
            onProviderChange={(next) => {
              setTargetProvider(next);
              const cached = useAiCatalogStore.getState().modelsByProvider[next];
              const fallback = useAiCatalogStore.getState().getFallbackModels(next);
              const firstId = cached?.[0]?.id ?? fallback?.[0]?.id ?? defaultTargetModelForAgent(next);
              setTargetModel(firstId);
            }}
            model={targetModel}
            onModelChange={(m) => {
              seedDefaults.markTouched();
              setTargetModel(m || defaultTargetModelForAgent(targetProvider));
            }}
            allowHostDefaultModel={false}
          />
          {placement !== 'inline' && (
            <IconButton label="Close prompt refiner" size="xs" onClick={onClose}>
              <X className="w-3.5 h-3.5" />
            </IconButton>
          )}
        </div>
      </div>

      {/* Rough Prompt Input */}
      <div className="space-y-2">
        <textarea
          ref={inputRef}
          rows={3}
          value={roughPrompt}
          onChange={(e) => setRoughPrompt(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void runRefine();
            }
          }}
          placeholder="Type a rough idea… (⌘⏎ to refine & copy to clipboard)"
          className="w-full rounded-[10px] bg-surface border border-border px-2.5 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/35 resize-y max-h-36 orca-scroll"
        />

        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-mono text-muted-foreground truncate">
            {resolvedCwd ? resolvedCwd.split('/').slice(-2).join('/') : 'No worktree selected'}
          </span>
          <Button
            size="xs"
            variant="primary"
            disabled={refining || !roughPrompt.trim()}
            icon={
              refining ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Sparkles className="w-3 h-3" />
              )
            }
            onClick={() => void runRefine()}
          >
            {refining ? 'Refining…' : 'Refine & Copy'}
          </Button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      {/* Auto-Copied Result */}
      {refinedPrompt && (
        <div className="space-y-2 pt-2 border-t border-border/80">
          {copiedBanner && (
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-[8px] bg-success/12 border border-success/30 text-[11px] text-success font-medium">
              <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Copied to clipboard — ready to paste (⌘V)</span>
            </div>
          )}

          <div className="max-h-44 overflow-y-auto orca-scroll rounded-[10px] bg-surface/80 border border-border p-2.5 text-[11.5px] leading-relaxed text-foreground whitespace-pre-wrap select-text">
            {refinedPrompt}
          </div>

          {assumptions.length > 0 && (
            <div className="text-[10.5px] text-muted-foreground space-y-0.5 px-0.5">
              <span className="font-semibold uppercase tracking-wider text-[9.5px]">
                Assumptions:
              </span>{' '}
              {assumptions.join(' · ')}
            </div>
          )}

          {/* Action Row */}
          <div className="flex items-center justify-between gap-1.5 flex-wrap">
            <div className="flex items-center gap-1.5">
              <Button
                size="xs"
                variant="secondary"
                icon={copiedBanner ? <Check className="w-3 h-3 text-success" /> : <Copy className="w-3 h-3" />}
                onClick={() => void handleManualCopy()}
              >
                {copiedBanner ? 'Copied' : 'Copy'}
              </Button>
              {onInsert && (
                <Button
                  size="xs"
                  variant="primary"
                  icon={<CornerDownLeft className="w-3 h-3" />}
                  onClick={() => {
                    onInsert(refinedPrompt);
                    nativeBridge.haptic('success');
                    onClose();
                  }}
                >
                  {insertLabel}
                </Button>
              )}
            </div>
            <Badge variant="outline" className="text-[9.5px] font-mono">
              {refinedPrompt.length} chars
            </Badge>
          </div>

          {/* Quick Follow-Up Tweak */}
          <div className="flex items-center gap-1.5 pt-1">
            <input
              type="text"
              value={tweakText}
              onChange={(e) => setTweakText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && tweakText.trim()) {
                  e.preventDefault();
                  void runRefine(tweakText);
                }
              }}
              placeholder="Tweak result (e.g. 'make shorter', 'add tests')…"
              className="flex-1 h-7 px-2 rounded-[7px] bg-surface border border-border text-[11px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            />
            <Button
              size="xs"
              variant="ghost"
              disabled={refining || !tweakText.trim()}
              onClick={() => void runRefine(tweakText)}
            >
              Apply
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
