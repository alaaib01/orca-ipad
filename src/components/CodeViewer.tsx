import React, { useCallback, useEffect, useMemo, useState } from 'react';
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

export interface CodeViewerProps {
  content: string;
  filePath?: string;
  language?: string;
  editable?: boolean;
  saving?: boolean;
  onSave?: (nextContent: string) => Promise<void> | void;
  className?: string;
}

export function CodeViewer({
  content,
  filePath,
  language,
  editable = false,
  saving = false,
  onSave,
  className,
}: CodeViewerProps) {
  const editorFontSize = useUiStore((s) => s.appearanceSettings.editorFontSize);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(content);
  const [wrap, setWrap] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setDraft(content);
  }, [content]);

  const dirty = editing && draft !== content;
  const resolvedLang = language ?? detectLanguageFromPath(filePath);
  const lines = useMemo(() => (editing ? draft : content).split('\n'), [content, draft, editing]);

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
        <div className="flex-1 min-h-0 orca-scroll select-text">
          <table
            className="w-full border-collapse font-mono leading-[1.6]"
            style={{ fontSize: `${editorFontSize}px` }}
          >
            <tbody>
              {lines.map((line, idx) => (
                <tr key={idx} className="hover:bg-muted/35">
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
