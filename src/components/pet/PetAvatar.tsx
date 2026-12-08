import React from 'react';
import type { PetCharacterId } from '@/state';
import { cn } from '@/components/ui';

export type PetVisualState =
  | 'idle'
  | 'working'
  | 'waiting'
  | 'celebrate'
  | 'error'
  | 'sleeping'
  | 'dragging-left'
  | 'dragging-right';

export interface PetAvatarProps {
  character: PetCharacterId;
  state: PetVisualState;
  size: number;
  hearts?: number;
}

function animClassFor(state: PetVisualState): string {
  switch (state) {
    case 'working':
      return 'orca-pet-anim-working';
    case 'waiting':
      return 'orca-pet-anim-waiting';
    case 'celebrate':
      return 'orca-pet-anim-celebrate';
    case 'sleeping':
      return 'orca-pet-anim-sleeping';
    case 'dragging-left':
    case 'dragging-right':
      return '';
    default:
      return 'orca-pet-anim-idle';
  }
}

function Eyes({
  state,
  lx,
  rx,
  y,
  color = '#ffffff',
  pupil = '#09090c',
}: {
  state: PetVisualState;
  lx: number;
  rx: number;
  y: number;
  color?: string;
  pupil?: string;
}) {
  if (state === 'sleeping') {
    return (
      <g stroke={color} strokeWidth="2.4" strokeLinecap="round" fill="none">
        <path d={`M ${lx - 4} ${y} Q ${lx} ${y + 3} ${lx + 4} ${y}`} />
        <path d={`M ${rx - 4} ${y} Q ${rx} ${y + 3} ${rx + 4} ${y}`} />
      </g>
    );
  }
  if (state === 'celebrate') {
    return (
      <g stroke={color} strokeWidth="2.6" strokeLinecap="round" fill="none">
        <path d={`M ${lx - 4.5} ${y + 1.5} Q ${lx} ${y - 4} ${lx + 4.5} ${y + 1.5}`} />
        <path d={`M ${rx - 4.5} ${y + 1.5} Q ${rx} ${y - 4} ${rx + 4.5} ${y + 1.5}`} />
      </g>
    );
  }
  if (state === 'error') {
    return (
      <g stroke="#f87171" strokeWidth="2.5" strokeLinecap="round">
        <line x1={lx - 3.5} y1={y - 3.5} x2={lx + 3.5} y2={y + 3.5} />
        <line x1={lx + 3.5} y1={y - 3.5} x2={lx - 3.5} y2={y + 3.5} />
        <line x1={rx - 3.5} y1={y - 3.5} x2={rx + 3.5} y2={y + 3.5} />
        <line x1={rx + 3.5} y1={y - 3.5} x2={rx - 3.5} y2={y + 3.5} />
      </g>
    );
  }
  const offsetX = state === 'dragging-left' ? -1.8 : state === 'dragging-right' ? 1.8 : 0;
  const r = state === 'waiting' ? 4.4 : 3.7;
  return (
    <g>
      <circle cx={lx} cy={y} r={r} fill={color} />
      <circle cx={rx} cy={y} r={r} fill={color} />
      <circle cx={lx + offsetX} cy={y} r={r * 0.48} fill={pupil} />
      <circle cx={rx + offsetX} cy={y} r={r * 0.48} fill={pupil} />
      <circle cx={lx + offsetX - 1} cy={y - 1.2} r={1.1} fill="#ffffff" />
      <circle cx={rx + offsetX - 1} cy={y - 1.2} r={1.1} fill="#ffffff" />
    </g>
  );
}

function OrcaSvg({ state }: { state: PetVisualState }) {
  return (
    <svg viewBox="0 0 96 96" className="w-full h-full drop-shadow-[0_10px_18px_rgba(0,0,0,0.35)]">
      <defs>
        <linearGradient id="orcaBody" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#1f2430" />
          <stop offset="100%" stopColor="#090b10" />
        </linearGradient>
        <linearGradient id="orcaBelly" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#e4e8f0" />
        </linearGradient>
      </defs>
      {/* Celebrate Water Spout */}
      {state === 'celebrate' && (
        <g stroke="#60a5fa" strokeWidth="2.6" strokeLinecap="round" fill="none">
          <path d="M 48 20 Q 42 8 34 12" />
          <path d="M 48 20 Q 54 8 62 12" />
          <circle cx="32" cy="14" r="2" fill="#93c5fd" stroke="none" />
          <circle cx="64" cy="14" r="2" fill="#93c5fd" stroke="none" />
        </g>
      )}
      {/* Dorsal Fin */}
      <path d="M 45 25 C 46 11 58 10 56 26 Z" fill="#13161f" stroke="#2d3344" strokeWidth="1.2" />
      {/* Tail Fluke */}
      <path d="M 74 52 C 86 44 90 50 84 57 C 90 62 84 70 73 60 Z" fill="#11141c" />
      {/* Main Body */}
      <ellipse cx="47" cy="52" rx="30" ry="24" fill="url(#orcaBody)" stroke="rgba(255,255,255,0.16)" strokeWidth="1.4" />
      {/* Classic White Eye Patches */}
      <ellipse cx="29" cy="44" rx="6.5" ry="3.8" transform="rotate(-18 29 44)" fill="#f8fafc" opacity="0.92" />
      <ellipse cx="60" cy="44" rx="6.5" ry="3.8" transform="rotate(18 60 44)" fill="#f8fafc" opacity="0.92" />
      {/* White Belly */}
      <path d="M 22 57 C 28 73 62 75 70 58 C 58 63 34 63 22 57 Z" fill="url(#orcaBelly)" />
      {/* Side Flipper */}
      <path d="M 35 61 C 28 72 38 78 46 67 Z" fill="#151822" />
      {/* Eyes */}
      <Eyes state={state} lx={36} rx={53} y={48} />
      {/* Mouth */}
      {state === 'waiting' ? (
        <ellipse cx="44.5" cy="58" rx="3.4" ry="2.8" fill="#f59e0b" />
      ) : state === 'celebrate' ? (
        <path d="M 39 56 Q 44.5 62 50 56" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" fill="none" />
      ) : (
        <path d="M 40 57 Q 44.5 60 49 57" stroke="#e2e8f0" strokeWidth="1.8" strokeLinecap="round" fill="none" />
      )}
    </svg>
  );
}

function ClaudinoSvg({ state }: { state: PetVisualState }) {
  return (
    <svg viewBox="0 0 96 96" className="w-full h-full drop-shadow-[0_10px_18px_rgba(124,58,237,0.3)]">
      <defs>
        <linearGradient id="mageRobe" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#d97757" />
          <stop offset="100%" stopColor="#9a3412" />
        </linearGradient>
        <linearGradient id="mageHat" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#6d28d9" />
          <stop offset="100%" stopColor="#3b0764" />
        </linearGradient>
      </defs>
      {/* Wizard Hat */}
      <path d="M 24 42 L 49 10 L 70 42 Z" fill="url(#mageHat)" stroke="#a78bfa" strokeWidth="1.3" />
      <ellipse cx="48" cy="42" rx="28" ry="6.5" fill="#4c1d95" stroke="#a78bfa" strokeWidth="1.2" />
      {/* Star on Hat */}
      <circle cx="48" cy="27" r="3" fill="#fbbf24" />
      {/* Face & Robe */}
      <rect x="27" y="44" width="42" height="34" rx="14" fill="url(#mageRobe)" stroke="rgba(255,255,255,0.18)" strokeWidth="1.4" />
      <rect x="33" y="48" width="30" height="16" rx="8" fill="#18121e" />
      <Eyes state={state} lx={41} rx={55} y={56} color="#fde68a" pupil="#18121e" />
      {/* Arcane Staff */}
      <line x1="75" y1="34" x2="79" y2="76" stroke="#a16207" strokeWidth="3.5" strokeLinecap="round" />
      <circle
        cx="75"
        cy="31"
        r="5.5"
        fill={state === 'waiting' ? '#f59e0b' : state === 'working' ? '#38bdf8' : '#c084fc'}
        opacity="0.95"
      />
    </svg>
  );
}

function CodexBotSvg({ state }: { state: PetVisualState }) {
  const visorColor =
    state === 'waiting'
      ? '#f59e0b'
      : state === 'celebrate'
        ? '#22c55e'
        : state === 'error'
          ? '#ef4444'
          : '#38bdf8';
  return (
    <svg viewBox="0 0 96 96" className="w-full h-full drop-shadow-[0_10px_18px_rgba(14,165,233,0.28)]">
      <defs>
        <linearGradient id="botShell" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#272d3a" />
          <stop offset="100%" stopColor="#11151d" />
        </linearGradient>
      </defs>
      {/* Antenna */}
      <line x1="48" y1="18" x2="48" y2="28" stroke="#94a3b8" strokeWidth="3" strokeLinecap="round" />
      <circle cx="48" cy="15" r="4.5" fill={visorColor} />
      {/* Chassis */}
      <rect x="20" y="28" width="56" height="44" rx="16" fill="url(#botShell)" stroke="rgba(255,255,255,0.2)" strokeWidth="1.5" />
      {/* Side Ears */}
      <rect x="13" y="42" width="7" height="16" rx="3.5" fill="#334155" />
      <rect x="76" y="42" width="7" height="16" rx="3.5" fill="#334155" />
      {/* Glass Visor */}
      <rect x="27" y="37" width="42" height="22" rx="9" fill="#090d14" stroke={visorColor} strokeWidth="1.6" />
      <Eyes state={state} lx={40} rx={56} y={48} color={visorColor} pupil="#090d14" />
      {/* Terminal Prompt Chin */}
      <text x="48" y="67" textAnchor="middle" fill="#94a3b8" fontSize="8" fontFamily="monospace">
        {state === 'working' ? '> run' : state === 'waiting' ? '? ask' : '> _'}
      </text>
      {/* Hover Jet Glow */}
      <ellipse cx="48" cy="79" rx="16" ry="3.5" fill={visorColor} opacity="0.32" />
    </svg>
  );
}

function GremlinSvg({ state }: { state: PetVisualState }) {
  return (
    <svg viewBox="0 0 96 96" className="w-full h-full drop-shadow-[0_10px_18px_rgba(16,185,129,0.28)]">
      <defs>
        <linearGradient id="gremBody" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#10b981" />
          <stop offset="100%" stopColor="#065f46" />
        </linearGradient>
      </defs>
      {/* Pointy Ears */}
      <path d="M 24 44 L 8 28 L 32 34 Z" fill="#059669" stroke="#34d399" strokeWidth="1.2" />
      <path d="M 72 44 L 88 28 L 64 34 Z" fill="#059669" stroke="#34d399" strokeWidth="1.2" />
      {/* Head / Body */}
      <ellipse cx="48" cy="53" rx="26" ry="23" fill="url(#gremBody)" stroke="rgba(255,255,255,0.2)" strokeWidth="1.4" />
      {/* Cheek blush */}
      <circle cx="31" cy="56" r="3.5" fill="#fb7185" opacity="0.45" />
      <circle cx="65" cy="56" r="3.5" fill="#fb7185" opacity="0.45" />
      <Eyes state={state} lx={39} rx={57} y={49} color="#fef08a" pupil="#052e16" />
      {/* Mischievous Fang Grin */}
      <path d="M 39 59 Q 48 66 57 59" stroke="#052e16" strokeWidth="2.2" strokeLinecap="round" fill="none" />
      <polygon points="42,60 44.5,64 46.5,60.5" fill="#ffffff" />
      <polygon points="51.5,60.5 53.5,64 55.5,60" fill="#ffffff" />
    </svg>
  );
}

export function PetAvatar({ character, state, size, hearts = 0 }: PetAvatarProps) {
  const tilt =
    state === 'dragging-left'
      ? '-rotate-12 scale-105'
      : state === 'dragging-right'
        ? 'rotate-12 scale-105'
        : '';

  return (
    <div
      className={cn(
        'relative select-none transition-transform duration-150',
        animClassFor(state),
        tilt
      )}
      style={{ width: size, height: size }}
    >
      {/* Reactive Ambient Halo */}
      {(state === 'waiting' || state === 'working' || state === 'celebrate') && (
        <div
          className={cn(
            'absolute inset-2 rounded-full blur-lg pointer-events-none transition-opacity',
            state === 'waiting' && 'bg-warning/35 animate-pulse',
            state === 'working' && 'bg-ai-action/30 animate-pulse',
            state === 'celebrate' && 'bg-success/35 animate-pulse'
          )}
        />
      )}

      {/* Thin theme-aware rim so light parts (belly, eyes) and dark bodies stay legible on any background */}
      <div className="absolute inset-0 [filter:drop-shadow(0_0_0.75px_rgba(15,23,42,0.6))] dark:[filter:drop-shadow(0_0_0.75px_rgba(255,255,255,0.45))]">
        {character === 'orca' && <OrcaSvg state={state} />}
        {character === 'claudino' && <ClaudinoSvg state={state} />}
        {character === 'codex-bot' && <CodexBotSvg state={state} />}
        {character === 'gremlin' && <GremlinSvg state={state} />}
      </div>

      {/* Status Micro-Badge */}
      {state === 'waiting' && (
        <span className="absolute -top-0.5 right-0.5 w-6 h-6 rounded-full bg-warning text-black font-bold text-xs flex items-center justify-center shadow-md ring-2 ring-background animate-bounce">
          ?
        </span>
      )}
      {state === 'error' && (
        <span className="absolute -top-0.5 right-0.5 w-6 h-6 rounded-full bg-destructive text-destructive-foreground font-bold text-xs flex items-center justify-center shadow-md ring-2 ring-background">
          !
        </span>
      )}
      {state === 'celebrate' && (
        <span className="absolute -top-0.5 right-0.5 w-6 h-6 rounded-full bg-success text-white font-bold text-xs flex items-center justify-center shadow-md ring-2 ring-background">
          ✓
        </span>
      )}

      {/* Sleeping Zzz */}
      {state === 'sleeping' && (
        <span className="orca-pet-zzz absolute -top-2 right-1 text-xs font-mono font-bold text-muted-foreground pointer-events-none">
          zZ
        </span>
      )}

      {/* Petted Heart Particles */}
      {hearts > 0 && (
        <span
          key={hearts}
          className="orca-pet-heart absolute -top-3 left-1/2 -translate-x-1/2 text-rose-400 text-sm pointer-events-none select-none"
        >
          ♥
        </span>
      )}
    </div>
  );
}
