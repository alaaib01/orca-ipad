import React, { useCallback, useMemo, useRef } from 'react';
import MarkdownIt from 'markdown-it';
import { cn } from './ui';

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

md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx].attrSet('target', '_blank');
  tokens[idx].attrSet('rel', 'noopener noreferrer');
  return defaultLinkOpen(tokens, idx, options, env, self);
};

// Render fenced code blocks with language badge + copy button
md.renderer.rules.fence = (tokens, idx) => {
  const token = tokens[idx];
  const info = token.info ? token.info.trim().split(/\s+/)[0] : '';
  const langLabel = info ? escapeHtml(info) : 'code';
  const code = token.content;
  const encoded = encodeURIComponent(code);

  return (
    `<div class="orca-md-codeblock my-2.5 rounded-lg border border-border bg-card overflow-hidden">` +
    `<div class="flex items-center justify-between px-3 py-1.5 border-b border-border bg-surface/70 text-[11px] text-muted-foreground">` +
    `<span class="font-mono uppercase tracking-wider text-[10px]">${langLabel}</span>` +
    `<button type="button" data-copy-code="${encoded}" class="orca-md-copy px-2 py-0.5 rounded border border-border bg-card text-foreground text-[11px] font-medium cursor-pointer hover:bg-muted">Copy</button>` +
    `</div>` +
    `<pre class="!m-0 !border-0 !rounded-none !bg-transparent overflow-x-auto orca-scroll"><code>${escapeHtml(code)}</code></pre>` +
    `</div>`
  );
};

export interface MarkdownViewProps {
  content: string;
  className?: string;
}

export function MarkdownView({ content, className }: MarkdownViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  const html = useMemo(() => md.render(content || ''), [content]);

  const handleClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const btn = target?.closest<HTMLButtonElement>('button[data-copy-code]');
    if (!btn) return;
    const encoded = btn.getAttribute('data-copy-code');
    if (!encoded) return;
    const text = decodeURIComponent(encoded);
    navigator.clipboard?.writeText(text).then(() => {
      const prev = btn.textContent;
      btn.textContent = 'Copied';
      window.setTimeout(() => {
        btn.textContent = prev || 'Copy';
      }, 1400);
    }).catch(() => {});
  }, []);

  return (
    <div
      ref={containerRef}
      onClick={handleClick}
      className={cn('orca-markdown', className)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
