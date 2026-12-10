import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MarkdownIt from 'markdown-it';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { cn } from './ui';
import { nativeBridge } from '@/native/bridge';
import { safeHttpUrl } from './safeUrl';
import { workspaceFileLocation } from '@/workbench/agent-chat/transcript/filePath';
import { MermaidBlock } from './MermaidBlock';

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

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [rehypeKatex];

export function MarkdownView({ content, className, onOpenFile, worktreeRoot }: MarkdownViewProps) {
  const canOpenFile = Boolean(onOpenFile);

  const components = useMemo<Components>(
    () => ({
      a({ href, children }) {
        const rawHref = typeof href === 'string' ? href : '';
        const loc = canOpenFile
          ? rawHref && !isHttpUrl(rawHref)
            ? workspaceFileLocation(safeDecode(rawHref) ?? rawHref, worktreeRoot)
            : null
          : null;
        if (loc && onOpenFile) {
          return (
            <a
              role="button"
              tabIndex={0}
              data-open-file={loc.path}
              data-open-line={loc.line ? String(loc.line) : undefined}
              className="orca-md-filelink cursor-pointer underline underline-offset-2"
              onClick={(e) => {
                e.preventDefault();
                if (loc.line) onOpenFile(loc.path, loc.line);
                else onOpenFile(loc.path);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  if (loc.line) onOpenFile(loc.path, loc.line);
                  else onOpenFile(loc.path);
                }
              }}
            >
              {children}
            </a>
          );
        }
        if (isHttpUrl(rawHref)) {
          return (
            <a href={rawHref} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          );
        }
        return <span>{children}</span>;
      },
      img({ alt, src }) {
        const safeSrc = typeof src === 'string' && isHttpUrl(src) ? src : null;
        if (!safeSrc) return <span>{alt || ''}</span>;
        return (
          <span>
            {alt ? `${alt} ` : ''}
            <a href={safeSrc} target="_blank" rel="noopener noreferrer">
              [image link]
            </a>
          </span>
        );
      },
      pre({ children }) {
        return <>{children}</>;
      },
      code({ className: codeClassName, children }) {
        const match = /language-([^\s]+)/.exec(codeClassName || '');
        const raw = String(children ?? '');
        const text = raw.replace(/\n$/, '');
        // Fenced/indented blocks always end in "\n" (mdast-util-to-hast appends it); inline code
        // never does. Testing before the strip keeps a one-line fence without a language a block.
        const isBlock = Boolean(match) || raw.includes('\n');

        if (isBlock) {
          const lang = (match?.[1] ?? '').toLowerCase();
          if (lang === 'mermaid') {
            return <MermaidBlock code={text} />;
          }
          return <CodeBlock lang={lang} code={text} />;
        }

        const loc = canOpenFile ? workspaceFileLocation(text, worktreeRoot) : null;
        if (loc && onOpenFile) {
          return (
            <code
              role="button"
              tabIndex={0}
              data-open-file={loc.path}
              data-open-line={loc.line ? String(loc.line) : undefined}
              className="orca-md-filelink cursor-pointer underline decoration-dotted underline-offset-2"
              onClick={(e) => {
                e.preventDefault();
                if (loc.line) onOpenFile(loc.path, loc.line);
                else onOpenFile(loc.path);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  if (loc.line) onOpenFile(loc.path, loc.line);
                  else onOpenFile(loc.path);
                }
              }}
            >
              {children}
            </code>
          );
        }
        return <code className={codeClassName}>{children}</code>;
      },
    }),
    [canOpenFile, onOpenFile, worktreeRoot]
  );

  return (
    <div className={cn('orca-markdown', className)}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={components}
      >
        {content || ''}
      </ReactMarkdown>
    </div>
  );
}
