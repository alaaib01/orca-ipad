import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Edit3, Eye, Save, WrapText } from 'lucide-react';
import { useUiStore } from '@/state';
import { Badge, Button, IconButton, cn } from './ui';

export function detectLanguageFromPath(filePath?: string): string {
  if (!filePath) return 'text';
  const name = filePath.split('/').pop() ?? '';
  const lower = name.toLowerCase();
  if (lower === 'dockerfile') return 'dockerfile';
  if (lower === 'makefile') return 'makefile';
  const ext = lower.includes('.') ? lower.split('.').pop() ?? '' : '';
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'tsx',
    js: 'javascript',
    jsx: 'jsx',
    mjs: 'javascript',
    cjs: 'javascript',
    json: 'json',
    md: 'markdown',
    css: 'css',
    scss: 'scss',
    html: 'html',
    xml: 'xml',
    svg: 'svg',
    py: 'python',
    rs: 'rust',
    go: 'go',
    swift: 'swift',
    kt: 'kotlin',
    java: 'java',
    c: 'c',
    h: 'c',
    cpp: 'cpp',
    hpp: 'cpp',
    sh: 'shell',
    bash: 'shell',
    zsh: 'shell',
    yml: 'yaml',
    yaml: 'yaml',
    toml: 'toml',
    sql: 'sql',
    rb: 'ruby',
    php: 'php',
  };
  return map[ext] ?? (ext || 'text');
}

/** The 1-based line a tab asks to open at (`tab.metadata.line`), or undefined when absent or invalid. */
export function requestedLine(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

/** `tab.metadata.lineRequest`: a nonce the opener bumps so opening the same file:line again re-jumps. */
export function requestedLineNonce(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Identity of one jump request: a new file, line or nonce is a new jump. */
export function lineJumpKey(filePath: string | undefined, line: number | undefined, request?: number): string | null {
  return line ? `${filePath ?? ''}:${line}:${request ?? 0}` : null;
}

/** A jump is only done once the row has layout (a hidden pane or detached row cannot scroll). */
export function jumpRowHasLayout(row: { getClientRects(): { length: number } }): boolean {
  return row.getClientRects().length > 0;
}

/** scrollTop that centres a row in its own scroll container (geometry from getBoundingClientRect). */
export function centeredScrollTop(
  rowTop: number,
  rowHeight: number,
  containerTop: number,
  containerHeight: number,
  scrollTop: number
): number {
  return Math.max(0, scrollTop + (rowTop - containerTop) - containerHeight / 2 + rowHeight / 2);
}

/** How long the jumped-to line stays highlighted. */
const LINE_HIGHLIGHT_MS = 2000;

export interface CodeViewerProps {
  content: string;
  /** 1-based line to scroll to and briefly highlight (view mode) when it changes or the file loads. */
  line?: number;
  /** Bumped by the opener on every open request, so the same line can be jumped to again. */
  lineRequest?: number;
  filePath?: string;
  language?: string;
  editable?: boolean;
  /** Open in edit mode (only with `editable`), for openers whose own UI already chose editing. */
  initialEditing?: boolean;
  saving?: boolean;
  onSave?: (nextContent: string) => Promise<void> | void;
  className?: string;
}

export function CodeViewer({
  content,
  line,
  lineRequest,
  filePath,
  language,
  editable = false,
  initialEditing = false,
  saving = false,
  onSave,
  className,
}: CodeViewerProps) {
  const editorFontSize = useUiStore((s) => s.appearanceSettings.editorFontSize);
  const [editing, setEditing] = useState(editable && initialEditing);
  const [draft, setDraft] = useState(content);
  const [wrap, setWrap] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setDraft(content);
  }, [content]);

  const dirty = editing && draft !== content;
  const resolvedLang = language ?? detectLanguageFromPath(filePath);
  const lines = useMemo(() => (editing ? draft : content).split('\n'), [content, draft, editing]);

  // Jump to `line` once per (file, line) as soon as there is content to show, then flash it.
  const bodyRef = useRef<HTMLDivElement>(null);
  const jumpedRef = useRef<string | null>(null);
  const highlightTimer = useRef<number | undefined>(undefined);
  const [highlighted, setHighlighted] = useState<number | null>(null);
  const jumpKey = lineJumpKey(filePath, line, lineRequest);
  // Bumped when the body gains layout (a hidden pane shown), so a postponed jump runs then.
  const [layoutTick, setLayoutTick] = useState(0);
  useEffect(() => {
    const body = bodyRef.current;
    if (editing || !body || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (body.getClientRects().length > 0) setLayoutTick((n) => n + 1);
    });
    observer.observe(body);
    return () => observer.disconnect();
  }, [editing]);
  useEffect(() => {
    if (!line) {
      jumpedRef.current = null;
      return;
    }
    if (editing || !content || jumpedRef.current === jumpKey) return;
    const target = Math.min(line, lines.length);
    const body = bodyRef.current;
    const row = body?.querySelector<HTMLElement>(`[data-line="${target}"]`);
    if (!body || !row || !jumpRowHasLayout(row)) return;
    jumpedRef.current = jumpKey;
    // Scroll our own container only: scrollIntoView would also scroll ancestors (the pane, the page).
    const rowBox = row.getBoundingClientRect();
    const bodyBox = body.getBoundingClientRect();
    body.scrollTop = centeredScrollTop(rowBox.top, rowBox.height, bodyBox.top, body.clientHeight, body.scrollTop);
    setHighlighted(target);
    window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => setHighlighted(null), LINE_HIGHLIGHT_MS);
  }, [line, jumpKey, editing, content, lines.length, layoutTick]);
  useEffect(() => () => window.clearTimeout(highlightTimer.current), []);

  const handleCopy = useCallback(() => {
    navigator.clipboard?.writeText(editing ? draft : content).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    }).catch(() => {});
  }, [content, draft, editing]);

  const handleSave = useCallback(async () => {
    if (!onSave) return;
    await onSave(draft);
  }, [draft, onSave]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (dirty && onSave) void handleSave();
      }
    },
    [dirty, handleSave, onSave]
  );

  return (
    <div className={cn('flex flex-col h-full w-full bg-editor-surface overflow-hidden', className)}>
      {/* Compact toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 h-9 border-b border-border bg-sidebar shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {filePath && (
            <span className="font-mono text-xs text-foreground truncate" title={filePath}>
              {filePath}
            </span>
          )}
          <Badge variant="outline" className="font-mono uppercase text-[10px]">
            {resolvedLang}
          </Badge>
          <span className="text-[11px] text-muted-foreground hidden sm:inline">
            {lines.length} {lines.length === 1 ? 'line' : 'lines'}
          </span>
          {dirty && <Badge variant="warning">Modified</Badge>}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <IconButton
            label={wrap ? 'Disable word wrap' : 'Enable word wrap'}
            size="xs"
            active={wrap}
            onClick={() => setWrap((w) => !w)}
          >
            <WrapText className="w-3.5 h-3.5" />
          </IconButton>

          <IconButton label="Copy file content" size="xs" onClick={handleCopy}>
            {copied ? <Check className="w-3.5 h-3.5 text-success" /> : <Copy className="w-3.5 h-3.5" />}
          </IconButton>

          {editable && (
            <Button
              size="xs"
              variant={editing ? 'secondary' : 'ghost'}
              icon={editing ? <Eye className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
              onClick={() => setEditing((v) => !v)}
            >
              {editing ? 'View' : 'Edit'}
            </Button>
          )}

          {editing && onSave && (
            <Button
              size="xs"
              variant="primary"
              loading={saving}
              disabled={!dirty}
              icon={<Save className="w-3.5 h-3.5" />}
              onClick={() => void handleSave()}
            >
              Save
            </Button>
          )}
        </div>
      </div>

      {/* Body */}
      {editing ? (
        <div className="flex-1 min-h-0 flex bg-editor-surface">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            style={{ fontSize: `${editorFontSize}px` }}
            className={cn(
              'flex-1 w-full h-full resize-none bg-transparent text-foreground font-mono leading-[1.6] p-3 focus:outline-none orca-scroll',
              wrap ? 'whitespace-pre-wrap' : 'whitespace-pre'
            )}
          />
        </div>
      ) : (
        <div ref={bodyRef} className="flex-1 min-h-0 orca-scroll select-text">
          <table
            className="w-full border-collapse font-mono leading-[1.6]"
            style={{ fontSize: `${editorFontSize}px` }}
          >
            <tbody>
              {lines.map((line, idx) => (
                <tr
                  key={idx}
                  data-line={idx + 1}
                  className={cn(
                    'hover:bg-muted/35 transition-colors duration-500',
                    highlighted === idx + 1 && 'bg-warning/25'
                  )}
                >
                  <td className="select-none text-right pr-3 pl-3 py-0 text-[11px] text-muted-foreground/60 w-12 align-top border-r border-border/50">
                    {idx + 1}
                  </td>
                  <td
                    className={cn(
                      'pl-3 pr-4 py-0 text-foreground align-top',
                      wrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                    )}
                  >
                    {line || '\u00A0'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
