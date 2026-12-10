import { Loader2, Mic, Square, X } from 'lucide-react'
import { IconButton, cn } from '@/components/ui'
import { formatElapsed } from './dictationLogic'
import type { DictationState } from './useDictation'

/** Mic toolbar button: start, stop (while recording) or cancel (while starting). */
export function DictationButton({
  state,
  size
}: {
  state: DictationState
  size: 'xs' | 'touch'
}) {
  const { phase } = state
  const recording = phase === 'recording'
  const label =
    phase === 'idle'
      ? 'Dictate'
      : recording
        ? 'Stop dictation and insert text'
        : phase === 'starting'
          ? 'Cancel dictation'
          : 'Transcribing'
  return (
    <IconButton
      label={label}
      size={size}
      active={recording}
      disabled={phase === 'finishing'}
      aria-pressed={recording}
      onClick={state.toggle}
      className={cn(recording && 'text-destructive border-destructive/40')}
    >
      {phase === 'starting' || phase === 'finishing' ? (
        <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
      ) : recording ? (
        <Square aria-hidden className="h-3 w-3 fill-current" />
      ) : (
        <Mic aria-hidden className="h-3.5 w-3.5" />
      )}
    </IconButton>
  )
}

const BAR_HEIGHTS = ['30%', '55%', '78%', '100%']

/** Level meter: four bars that fill with the input level. */
function LevelBars({ bars }: { bars: number }) {
  return (
    <span aria-hidden className="flex h-4 items-end gap-[3px]">
      {BAR_HEIGHTS.map((h, i) => (
        <span
          key={h}
          style={{ height: h }}
          className={cn(
            'w-[3px] rounded-full transition-colors duration-100 motion-reduce:transition-none',
            i < bars ? 'bg-destructive' : 'bg-muted-foreground/30'
          )}
        />
      ))}
    </span>
  )
}

/**
 * Status line above the message box while dictating, and the error line after a failure. The
 * `role=status` region announces start and finish to VoiceOver; the partial text is a preview only.
 */
export function DictationStrip({ state }: { state: DictationState }) {
  const { phase, error } = state
  if (phase === 'idle' && !error) return null
  return (
    <div className="space-y-1.5">
      {phase !== 'idle' && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs text-muted-foreground"
        >
          {phase === 'recording' ? (
            <>
              <span className="h-2 w-2 shrink-0 rounded-full bg-destructive animate-orca-pulse" />
              <LevelBars bars={state.bars} />
              <span className="tabular-nums text-foreground">{formatElapsed(state.elapsedMs)}</span>
              <span className="min-w-0 flex-1 truncate" aria-live="off">
                {state.partial || 'Listening…'}
              </span>
              <button
                type="button"
                aria-label="Cancel dictation"
                onClick={state.cancel}
                className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:w-11"
              >
                <X aria-hidden className="h-3.5 w-3.5" />
              </button>
            </>
          ) : (
            <>
              <Loader2 aria-hidden className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
              <span className="min-w-0 flex-1">
                {phase === 'starting' ? 'Starting microphone…' : 'Transcribing…'}
              </span>
              {/* A slow or hung host finish must not hold the mic hostage until its deadline. */}
              <button
                type="button"
                aria-label={phase === 'starting' ? 'Cancel dictation' : 'Cancel transcription'}
                onClick={state.cancel}
                className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:w-11"
              >
                <X aria-hidden className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/28 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
        >
          <p className="min-w-0 flex-1 break-words">{error}</p>
          <button
            type="button"
            aria-label="Dismiss dictation message"
            onClick={state.dismissError}
            className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:w-11"
          >
            <X aria-hidden className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  )
}
