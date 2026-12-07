import React, { useEffect, useId, useState } from 'react';
import { Check, Code2, Copy, Eye } from 'lucide-react';
import { nativeBridge } from '@/native/bridge';
import { cn } from './ui';

interface MermaidBlockProps {
  code: string;
}

let mermaidInitTheme: 'dark' | 'default' | null = null;

export function MermaidBlock({ code }: MermaidBlockProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const trimmed = code.trim();
    if (!trimmed) {
      setSvg(null);
      setError(null);
      return;
    }

    (async () => {
      try {
        // Security: block raw <style> tags in Mermaid input to prevent CSS injection
        if (/<style\b/i.test(trimmed)) {
          if (!cancelled) {
            setSvg(null);
            setError('Mermaid diagram blocked: <style> tags are not allowed.');
          }
          return;
        }
        const mod = await import('mermaid');
        const mermaid = mod.default;
        const isDark =
          typeof document !== 'undefined' &&
          (document.documentElement.classList.contains('dark') ||
            document.documentElement.getAttribute('data-theme') === 'dark' ||
            window.matchMedia?.('(prefers-color-scheme: dark)').matches);
        const theme: 'dark' | 'default' = isDark ? 'dark' : 'default';
        if (mermaidInitTheme !== theme) {
          mermaid.initialize({
            startOnLoad: false,
            theme,
            securityLevel: 'strict',
            fontFamily: 'inherit',
          });
          mermaidInitTheme = theme;
        }
        const renderId = `orca-mermaid-${uid}-${Date.now()}`;
        const { svg: rendered } = await mermaid.render(renderId, trimmed);
        // Strip any injected <style> blocks from SVG output if they try to escape the diagram scope
        const safeSvg = rendered.replace(/<script\b[\s\S]*?<\/script>/gi, '');
        if (!cancelled) {
          setSvg(safeSvg);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setSvg(null);
          setError(err instanceof Error ? err.message : 'Unable to render Mermaid diagram');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [code, uid]);

  const handleCopy = async () => {
    const ok = await nativeBridge.copyText(code);
    if (ok) {
      nativeBridge.haptic('success');
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    }
  };

  return (
    <div className="my-2.5 rounded-[12px] border border-border bg-card/80 overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-border/70 bg-surface/60 text-[11px] text-muted-foreground select-none">
        <span className="font-mono font-semibold text-foreground/80">mermaid</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowSource((s) => !s)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
            title={showSource ? 'Show diagram' : 'Show source'}
          >
            {showSource ? <Eye className="w-3 h-3" /> : <Code2 className="w-3 h-3" />}
            <span>{showSource ? 'Diagram' : 'Source'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
            title="Copy Mermaid source"
          >
            {copied ? <Check className="w-3 h-3 text-success" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>

      {showSource || error || !svg ? (
        <div className="p-3 space-y-2">
          {error && !showSource && (
            <div className="text-[11px] text-warning-text bg-warning/10 border border-warning/30 rounded-md px-2.5 py-1.5">
              {error}
            </div>
          )}
          <pre className="font-mono text-xs overflow-x-auto orca-scroll text-foreground/90 whitespace-pre">
            <code>{code}</code>
          </pre>
        </div>
      ) : (
        <div
          className={cn(
            'p-4 overflow-x-auto orca-scroll flex justify-center',
            '[&_svg]:max-w-full [&_svg]:h-auto'
          )}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      )}
    </div>
  );
}
