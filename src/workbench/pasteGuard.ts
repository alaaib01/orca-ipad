/**
 * Collapses duplicate deliveries of one user paste. On macOS a single ⌘V can reach the page as a DOM
 * `paste` event (Edit-menu `paste:` / WebKit editing command), as a keydown, and as an async native
 * clipboard read, in any order. Every path funnels its text through one guard so the PTY sees it once.
 */
export interface PasteGuard {
  /** True when `text` should be delivered now; false when an identical paste was delivered within the window. */
  accept(text: string): boolean;
}

export function createPasteGuard(windowMs = 600, now: () => number = Date.now): PasteGuard {
  let lastText: string | null = null;
  let lastAt = 0;
  return {
    accept(text: string): boolean {
      const t = now();
      if (lastText === text && t - lastAt < windowMs) return false;
      lastText = text;
      lastAt = t;
      return true;
    }
  };
}
