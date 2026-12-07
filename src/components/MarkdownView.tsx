import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import MarkdownIt from 'markdown-it';
import { cn } from './ui';
import { nativeBridge } from '@/native/bridge';
import { safeHttpUrl } from './safeUrl';
import { workspaceFileLocation } from '@/workbench/agent-chat/transcript/filePath';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
});

// Add target="_blank" and rel="noopener noreferrer" to links
const defaultLinkOpen =
  md.renderer.rules.link_open ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

// The iPad shell (WebViewContainer.swift) opens only http/https links externally
// and cancels everything else; strip any other scheme so it renders as inert text.
function isHttpUrl(href: string | null): boolean {
  return safeHttpUrl(href) !== null;
}

interface MarkdownEnv {
  /** True when the host handles workspace file paths (links and inline code become openers). */
  openFile?: boolean;
  /** Session worktree path; absolute file paths link only when inside it. */
  worktreeRoot?: string | null;
  /** Inside a link's content: images must not emit their own anchor. */
  inLink?: boolean;
}

/** `data-open-file` (+ optional `data-open-line`) attribute string for an opener element. */
function openAttrs(loc: { path: string; line?: number }): string {
  return (
    `data-open-file="${escapeHtml(loc.path)}"` +
    (loc.line ? ` data-open-line="${loc.line}"` : '')
  );
}

md.renderer.rules.link_open = (tokens, idx, options, env: MarkdownEnv, self) => {
  const token = tokens[idx];
  const href = token.attrGet('href');
  // Link text for autolinked bare tokens ("src/a.ts"), or the href of an explicit relative link.
  const label = tokens[idx + 1]?.type === 'text' ? tokens[idx + 1].content : '';
  const loc = env?.openFile
    ? token.markup === 'linkify'
      ? workspaceFileLocation(label, env.worktreeRoot)
      : href && !isHttpUrl(href)
        ? workspaceFileLocation(safeDecode(href) ?? href, env.worktreeRoot)
        : null
    : null;
  if (loc) {
    token.attrs = (token.attrs ?? []).filter(([k]) => k !== 'href');
    token.attrSet('data-open-file', loc.path);
    if (loc.line) token.attrSet('data-open-line', String(loc.line));
    token.attrSet('role', 'button');
    token.attrSet('tabindex', '0');
    token.attrSet('class', 'orca-md-filelink cursor-pointer underline underline-offset-2');
  } else if (isHttpUrl(href)) {
    token.attrSet('target', '_blank');
    token.attrSet('rel', 'noopener noreferrer');
  } else {
    token.attrs = (token.attrs ?? []).filter(([k]) => k !== 'href');
  }
  if (env) env.inLink = true;
  return defaultLinkOpen(tokens, idx, options, env, self);
};

const defaultLinkClose =
  md.renderer.rules.link_close ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.link_close = (tokens, idx, options, env: MarkdownEnv, self) => {
  if (env) env.inLink = false;
  return defaultLinkClose(tokens, idx, options, env, self);
};

// Never auto-load remote images (a reply could exfiltrate data via the URL on render):
// show the escaped alt text plus a tappable http(s) link instead of an <img>.
md.renderer.rules.image = (tokens, idx, _options, env: MarkdownEnv) => {
  const token = tokens[idx];
  const src = token.attrGet('src');
  const alt = escapeHtml(token.content || '');
  // `[![alt](img)](url)`: the surrounding link is the only anchor; no nested <a>.
  if (env?.inLink) return alt || 'image';
  if (!src || !isHttpUrl(src)) return alt || 'image';
  return (
    `${alt ? `${alt} ` : ''}` +
    `<a href="${escapeHtml(src)}" target="_blank" rel="noopener noreferrer">[image link]</a>`
  );
};

const defaultCodeInline =
  md.renderer.rules.code_inline ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.code_inline = (tokens, idx, options, env: MarkdownEnv, self) => {
  const loc = env?.openFile ? workspaceFileLocation(tokens[idx].content, env.worktreeRoot) : null;
  if (!loc) return defaultCodeInline(tokens, idx, options, env, self);
  return (
    `<code ${openAttrs(loc)} role="button" tabindex="0" ` +
    `class="orca-md-filelink cursor-pointer underline decoration-dotted underline-offset-2">` +
    `${escapeHtml(tokens[idx].content)}</code>`
  );
};

function safeDecode(encoded: string): string | null {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

// Fenced blocks nested inside lists/quotes stay static HTML that wraps, with a Copy button emitted
// here (html: false means agent text cannot inject one); MarkdownView handles it by delegation.
// Top-level fences are split out and rendered by <CodeBlock>.
export const NESTED_COPY_ATTR = 'data-copy-nested-code';
md.renderer.rules.fence = (tokens, idx) => {
  const token = tokens[idx];
  return (
    `<div class="orca-md-nested-fence">` +
    `<button type="button" class="orca-md-nested-copy" ${NESTED_COPY_ATTR}>Copy</button>` +
    `<pre class="orca-scroll"><code>${escapeHtml(token.content)}</code></pre></div>`
  );
};

export type MarkdownSegment =
  | { kind: 'html'; key: string; html: string }
  | { kind: 'code'; key: string; lang: string; code: string };

/** Splits markdown into prose HTML segments and top-level fenced code blocks (stable index keys). */
export function segmentMarkdown(
  content: string,
  openFile = false,
  worktreeRoot?: string | null
): MarkdownSegment[] {
  const env: MarkdownEnv = { openFile, worktreeRoot };
  const tokens = md.parse(content || '', env);
  const segments: MarkdownSegment[] = [];
  let start = 0;
  const flush = (end: number) => {
    if (end <= start) return;
    const html = md.renderer.render(tokens.slice(start, end), md.options, env);
    if (html) segments.push({ kind: 'html', key: `h${segments.length}`, html });
  };
  tokens.forEach((token, i) => {
    if (token.type !== 'fence' || token.level !== 0) return;
    flush(i);
    const lang = token.info ? token.info.trim().split(/\s+/)[0] : '';
    segments.push({ kind: 'code', key: `c${segments.length}`, lang, code: token.content });
    start = i + 1;
  });
  flush(tokens.length);
  return segments;
}

/** Full-document HTML (fences as plain <pre>); pure, for tests and non-React callers. */
export function renderMarkdownHtml(
  content: string,
  openFile = false,
  worktreeRoot?: string | null
): string {
  return md.render(content || '', { openFile, worktreeRoot } satisfies MarkdownEnv);
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [wrapped, setWrapped] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(timer.current);
    };
  }, []);

  const copy = useCallback(() => {
    void nativeBridge
      .copyText(code)
      .then((ok) => {
        if (!ok || !mounted.current) return;
        nativeBridge.haptic('success');
        setCopied(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setCopied(false), 1400);
      })
      .catch(() => {});
  }, [code]);

  const btn =
    'px-2 py-0.5 rounded-md border border-border bg-card text-foreground text-[11px] font-medium cursor-pointer hover:bg-muted active:bg-muted pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:px-3.5 pointer-coarse:text-xs';
  return (
    <div className="orca-md-codeblock my-2.5 rounded-[10px] border border-border bg-card overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 pointer-coarse:py-1 border-b border-border bg-surface/70 text-[11px] text-muted-foreground">
        <span className="font-mono uppercase tracking-wider text-[10px] truncate min-w-0">{lang || 'code'}</span>
        <span className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            aria-pressed={wrapped}
            aria-label="Wrap long lines"
            onClick={() => setWrapped((w) => !w)}
            className={cn('orca-md-wrap', btn)}
          >
            {wrapped ? 'No wrap' : 'Wrap'}
          </button>
          <button
            type="button"
            aria-label={lang ? `Copy ${lang} code` : 'Copy code'}
            onClick={copy}
            className={cn('orca-md-copy', btn)}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
          <span role="status" aria-live="polite" className="sr-only">
            {copied ? 'Code copied' : ''}
          </span>
        </span>
      </div>
      <pre
        className={cn(
          '!m-0 !border-0 !rounded-none !bg-transparent orca-scroll',
          wrapped ? 'whitespace-pre-wrap break-words' : 'overflow-x-auto'
        )}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

const HtmlSegment = memo(function HtmlSegment({ html }: { html: string }) {
  return <div className="orca-md-prose" dangerouslySetInnerHTML={{ __html: html }} />;
});

export interface MarkdownViewProps {
  content: string;
  className?: string;
  /** Opens a workspace file path (link or inline code) in an editor tab; omit to render them inert. */
  onOpenFile?: (path: string, line?: number) => void;
  /** Session worktree path: absolute file paths inside it link (workspace-relative); others stay text. */
  worktreeRoot?: string | null;
}

/** Path and optional line of the opener element `el` carries. */
function openTarget(el: HTMLElement | null | undefined): { path: string; line?: number } | null {
  const path = el?.getAttribute('data-open-file');
  if (!path) return null;
  const line = Number(el?.getAttribute('data-open-line'));
  return Number.isInteger(line) && line > 0 ? { path, line } : { path };
}

export function MarkdownView({ content, className, onOpenFile, worktreeRoot }: MarkdownViewProps) {
  const canOpenFile = Boolean(onOpenFile);
  // A nested fence just copied. Feedback is a React-owned toast, so the streamed HTML is never mutated.
  const [copiedNested, setCopiedNested] = useState(false);
  const copiedTimer = useRef<number | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(copiedTimer.current);
    };
  }, []);
  const segments = React.useMemo(
    () => segmentMarkdown(content, canOpenFile, worktreeRoot),
    [content, canOpenFile, worktreeRoot]
  );

  const open = useCallback(
    (el: HTMLElement | null | undefined): boolean => {
      const target = openTarget(el);
      if (!target || !onOpenFile) return false;
      if (target.line) onOpenFile(target.path, target.line);
      else onOpenFile(target.path);
      return true;
    },
    [onOpenFile]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-open-file]');
      if (open(el)) e.preventDefault();
    },
    [open]
  );

  const handleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      const copyEl = target?.closest<HTMLElement>(`[${NESTED_COPY_ATTR}]`);
      if (copyEl && e.currentTarget.contains(copyEl)) {
        const text = copyEl.parentElement?.querySelector('pre')?.textContent;
        if (text != null) {
          void nativeBridge
            .copyText(text)
            .then((ok) => {
              if (!ok) return;
              nativeBridge.haptic('success');
              if (!mounted.current) return;
              setCopiedNested(true);
              window.clearTimeout(copiedTimer.current);
              copiedTimer.current = window.setTimeout(() => setCopiedNested(false), 1400);
            })
            .catch(() => {});
        }
        return;
      }
      if (open(target?.closest<HTMLElement>('[data-open-file]'))) e.preventDefault();
    },
    [open]
  );

  return (
    <div onClick={handleClick} onKeyDown={handleKeyDown} className={cn('orca-markdown', className)}>
      {segments.map((s) =>
        s.kind === 'code' ? (
          <CodeBlock key={s.key} lang={s.lang} code={s.code} />
        ) : (
          <HtmlSegment key={s.key} html={s.html} />
        )
      )}
      {/* The live region stays mounted and only its text changes: VoiceOver often skips a node that mounts with its text. */}
      <span role="status" className="orca-md-copied-toast">
        {copiedNested ? 'Copied' : ''}
      </span>
    </div>
  );
}
