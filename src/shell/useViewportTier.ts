import { useEffect, useState } from 'react';

export type ViewportTier = 'compact' | 'standard' | 'large';
export type ViewportOrientation = 'landscape' | 'portrait';

export interface ViewportInfo {
  tier: ViewportTier;
  width: number;
  height: number;
  orientation: ViewportOrientation;
  isTouch: boolean;
}

function readViewport(): ViewportInfo {
  if (typeof window === 'undefined') {
    return {
      tier: 'large',
      width: 1366,
      height: 1024,
      orientation: 'landscape',
      isTouch: false,
    };
  }

  const width = window.innerWidth;
  const height = window.innerHeight;
  const tier: ViewportTier = width <= 768 ? 'compact' : width < 1200 ? 'standard' : 'large';
  const orientation: ViewportOrientation = width >= height ? 'landscape' : 'portrait';
  const isTouch =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : 'ontouchstart' in window;

  return { tier, width, height, orientation, isTouch };
}

export function useViewportTier(): ViewportInfo {
  const [info, setInfo] = useState<ViewportInfo>(readViewport);

  useEffect(() => {
    let raf = 0;
    const handleResize = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        setInfo((prev) => {
          const next = readViewport();
          if (
            prev.tier === next.tier &&
            prev.orientation === next.orientation &&
            prev.width === next.width &&
            prev.height === next.height
          ) {
            return prev;
          }
          return next;
        });
      });
    };

    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
    };
  }, []);

  return info;
}
