import React from 'react';
import { cn } from './ui';

export interface OrcaLogoProps {
  className?: string;
}

/**
 * Nexora application brand icon sourced from Nexora.png (`public/nexora-icon.png`).
 */
export function OrcaLogo({ className }: OrcaLogoProps) {
  return (
    <img
      src="/nexora-icon.png"
      alt="Nexora"
      draggable={false}
      className={cn(
        'shrink-0 rounded-[22%] object-cover select-none ring-1 ring-white/10',
        className
      )}
    />
  );
}
