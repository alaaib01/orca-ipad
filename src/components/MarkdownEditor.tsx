import React, { useRef, useState } from 'react';
import {
  Bold,
  CheckSquare,
  Code,
  Columns2,
  Eye,
  FileCode2,
  Heading2,
  Italic,
  Link2,
  List,
  Pencil,
  Quote,
  Sigma,
  Strikethrough,
  Table,
  Workflow,
} from 'lucide-react';
import { MarkdownView } from './MarkdownView';
import { cn } from './ui';

type EditorMode = 'write' | 'split' | 'preview';

export interface MarkdownEditorProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  minHeightClass?: string;
  disabled?: boolean;
  defaultMode?: EditorMode;
  className?: string;
  ariaLabel?: string;
}

interface ToolbarAction {
  id: string;
  label: string;
  icon: React.ReactNode;
  apply: (selected: string) => { insert: string; cursorOffset?: number };
}

const TOOLBAR_ACTIONS: ToolbarAction[] = [
  {
    id: 'h2',
    label: 'Heading',
    icon: <Heading2 className="w-3.5 h-3.5" />,
    apply: (s) => ({ insert: `## ${s || 'Heading'}` }),
  },
  {
    id: 'bold',
    label: 'Bold',
    icon: <Bold className="w-3.5 h-3.5" />,
    apply: (s) => ({ insert: `**${s || 'bold text'}**` }),
  },
  {
    id: 'italic',
    label: 'Italic',
    icon: <Italic className="w-3.5 h-3.5" />,
    apply: (s) => ({ insert: `*${s || 'italic text'}*` }),
  },
  {
    id: 'strike',
    label: 'Strikethrough',
    icon: <Strikethrough className="w-3.5 h-3.5" />,
    apply: (s) => ({ insert: `~~${s || 'strikethrough'}~~` }),
  },
  {
    id: 'code',
    label: 'Inline code',
    icon: <Code className="w-3.5 h-3.5" />,
    apply: (s) => ({ insert: `\`${s || 'code'}\`` }),
  },
  {
    id: 'codeblock',
    label: 'Code block',
    icon: <FileCode2 className="w-3.5 h-3.5" />,
    apply: (s) => ({ insert: `\n\`\`\`ts\n${s || '// code'}\n\`\`\`\n` }),
  },
  {
    id: 'link',
    label: 'Link',
    icon: <Link2 className="w-3.5 h-3.5" />,
    apply: (s) => ({ insert: `[${s || 'link text'}](https://)` }),
  },
  {
    id: 'list',
    label: 'Bullet list',
    icon: <List className="w-3.5 h-3.5" />,
    apply: (s) => ({
      insert: s
        ? s
            .split('\n')
            .map((l) => `- ${l}`)
            .join('\n')
        : '- Item 1\n- Item 2',
    }),
  },
  {
    id: 'checklist',
    label: 'Task checklist',
    icon: <CheckSquare className="w-3.5 h-3.5" />,
    apply: (s) => ({ insert: `- [ ] ${s || 'Task item'}` }),
  },
  {
    id: 'quote',
    label: 'Blockquote',
    icon: <Quote className="w-3.5 h-3.5" />,
    apply: (s) => ({ insert: `> ${s || 'Quote'}` }),
  },
  {
    id: 'table',
    label: 'Table',
    icon: <Table className="w-3.5 h-3.5" />,
    apply: () => ({
      insert: `\n| Column 1 | Column 2 |\n| --- | --- |\n| Value 1 | Value 2 |\n`,
    }),
  },
  {
    id: 'math',
    label: 'Math (LaTeX / KaTeX)',
    icon: <Sigma className="w-3.5 h-3.5" />,
    apply: (s) => ({ insert: `\n$$\n${s || 'E = mc^2'}\n$$\n` }),
  },
  {
    id: 'mermaid',
    label: 'Mermaid diagram',
    icon: <Workflow className="w-3.5 h-3.5" />,
    apply: (s) => ({
      insert: `\n\`\`\`mermaid\n${s || 'flowchart LR\n  A[Start] --> B[Done]'}\n\`\`\`\n`,
    }),
  },
];

/** Rich Markdown editor with formatting toolbar and live Write / Split / Preview rendering (GFM, KaTeX, Mermaid). */
export function MarkdownEditor({
  value,
  onChange,
  placeholder = 'Write Markdown (supports GFM tables, checklists, $$math$$, and ```mermaid diagrams)…',
  minHeightClass = 'min-h-[180px]',
  disabled = false,
  defaultMode = 'write',
  className,
  ariaLabel = 'Markdown editor',
}: MarkdownEditorProps) {
  const [mode, setMode] = useState<EditorMode>(defaultMode);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const runToolbarAction = (action: ToolbarAction) => {
    if (disabled) return;
    if (mode === 'preview') setMode('write');
    const el = textareaRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const selected = value.slice(start, end);
    const { insert } = action.apply(selected);
    const next = value.slice(0, start) + insert + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      const pos = start + insert.length;
      ta.setSelectionRange(pos, pos);
    });
  };

  return (
    <div
      className={cn(
        'rounded-[10px] border border-border bg-card overflow-hidden flex flex-col focus-within:border-border-strong focus-within:ring-2 focus-within:ring-ring/25 transition-colors',
        className
      )}
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-2 py-1.5 border-b border-border/75 bg-surface/70 select-none">
        <div className="flex flex-wrap items-center gap-0.5">
          {TOOLBAR_ACTIONS.map((action) => (
            <button
              key={action.id}
              type="button"
              disabled={disabled}
              title={action.label}
              aria-label={action.label}
              onClick={() => runToolbarAction(action)}
              className="p-1.5 rounded-[6px] text-muted-foreground hover:text-foreground hover:bg-muted/80 disabled:opacity-40 cursor-pointer transition-colors"
            >
              {action.icon}
            </button>
          ))}
        </div>

        <div className="inline-flex rounded-[7px] border border-border bg-card/80 p-0.5 text-[10.5px]">
          <button
            type="button"
            onClick={() => setMode('write')}
            className={cn(
              'inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] cursor-pointer transition-colors',
              mode === 'write'
                ? 'bg-surface text-foreground font-medium'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <Pencil className="w-3 h-3" />
            <span>Write</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('split')}
            className={cn(
              'hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] cursor-pointer transition-colors',
              mode === 'split'
                ? 'bg-surface text-foreground font-medium'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <Columns2 className="w-3 h-3" />
            <span>Split</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('preview')}
            className={cn(
              'inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] cursor-pointer transition-colors',
              mode === 'preview'
                ? 'bg-surface text-foreground font-medium'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <Eye className="w-3 h-3" />
            <span>Preview</span>
          </button>
        </div>
      </div>

      {/* Body */}
      <div
        className={cn(
          'grid flex-1',
          mode === 'split' ? 'grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-border/75' : 'grid-cols-1'
        )}
      >
        {(mode === 'write' || mode === 'split') && (
          <textarea
            ref={textareaRef}
            aria-label={ariaLabel}
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className={cn(
              'w-full bg-transparent px-3 py-2.5 text-xs font-mono leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none resize-y orca-scroll',
              minHeightClass
            )}
          />
        )}

        {(mode === 'preview' || mode === 'split') && (
          <div className={cn('px-3.5 py-2.5 overflow-y-auto orca-scroll bg-card/60', minHeightClass)}>
            {value.trim() ? (
              <MarkdownView content={value} />
            ) : (
              <p className="text-xs text-muted-foreground italic">Nothing to preview yet.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
