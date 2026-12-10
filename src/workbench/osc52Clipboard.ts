// OSC 52 ("Manipulate Selection Data") clipboard writes for TUIs.
//
// xterm.js does not implement OSC 52, so CLIs that own the mouse (Claude Code's
// fullscreen mode, tmux, Neovim, Zellij) and copy through this escape had their
// copies dropped. Ported from Orca desktop's `shared/terminal/clipboard/osc52-clipboard.ts`.
//
// Payload (xterm strips `ESC ] 52 ;` and the BEL/ST terminator): `Pc ; Pd`, where
// Pc is selection letters (all routed to the system clipboard) and Pd is base64 UTF-8.
// Safety: clipboard queries (`Pd == "?"`) are ignored so no PTY process can read the
// clipboard, empty (clear) requests are refused, payloads are size-capped, and writes
// coalesce to one per microtask so a hostile stream cannot spam the native pasteboard.

export type Osc52ParseResult =
  | { kind: 'write'; text: string }
  | { kind: 'query' }
  | { kind: 'invalid'; reason: string };

const MAX_OSC52_BASE64_CHARS = 128 * 1024;
const BASE64_RE = /^[A-Za-z0-9+/=]*$/;

export function parseOsc52(data: string): Osc52ParseResult {
  const semi = data.indexOf(';');
  if (semi === -1) return { kind: 'invalid', reason: 'missing selection/data separator' };
  // tmux emits an empty Pc; every selection kind lands in the system clipboard.
  const selections = data.slice(0, semi) || 'c';
  const payload = data.slice(semi + 1);
  if (!/^[cpqs0-7]+$/.test(selections)) return { kind: 'invalid', reason: 'unknown selection kind' };
  if (payload === '?') return { kind: 'query' };
  if (payload.length > MAX_OSC52_BASE64_CHARS) {
    return { kind: 'invalid', reason: 'payload exceeds size limit' };
  }
  // TUIs may line-wrap base64; any other non-alphabet byte is rejected.
  const stripped = payload.replace(/[\t\n\v\f\r ]/g, '');
  if (!BASE64_RE.test(stripped)) return { kind: 'invalid', reason: 'payload is not valid base64' };
  let text: string;
  try {
    const binary = atob(stripped);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    text = new TextDecoder('utf-8').decode(bytes);
  } catch {
    return { kind: 'invalid', reason: 'payload is not valid base64' };
  }
  if (text === '') return { kind: 'invalid', reason: 'empty payload' };
  return { kind: 'write', text };
}

/**
 * Builds the handler for `term.parser.registerOscHandler(52, …)`. It always returns
 * true so xterm treats the sequence as handled (nothing is echoed). Writes are skipped
 * while `isReplaying()` is true, so a restored snapshot cannot overwrite a newer clipboard.
 */
export function createOsc52Handler(deps: {
  writeClipboardText: (text: string) => void | Promise<unknown>;
  isReplaying?: () => boolean;
}): (data: string) => boolean {
  let pendingText: string | null = null;
  let flushScheduled = false;
  return (data) => {
    const parsed = parseOsc52(data);
    if (parsed.kind !== 'write' || deps.isReplaying?.()) return true;
    pendingText = parsed.text;
    if (!flushScheduled) {
      flushScheduled = true;
      queueMicrotask(() => {
        flushScheduled = false;
        const next = pendingText;
        pendingText = null;
        if (next === null) return;
        try {
          void Promise.resolve(deps.writeClipboardText(next)).catch(() => {});
        } catch {
          // A missing or broken bridge must not escape into xterm's parser loop.
        }
      });
    }
    return true;
  };
}
