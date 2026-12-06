import React, { useMemo, useState } from 'react';
import { Columns2, Minus, Plus, Rows2 } from 'lucide-react';
import { Badge, Button, EmptyState, SegmentedControl, cn } from './ui';

export interface ParsedDiffLine {
  type: 'meta' | 'hunk' | 'add' | 'del' | 'ctx';
  text: string;
  oldLine?: number;
  newLine?: number;
}

export function parseUnifiedDiff(diff: string): {
  lines: ParsedDiffLine[];
  additions: number;
  deletions: number;
} {
  if (!diff.trim()) return { lines: [], additions: 0, deletions: 0 };

  const raw = diff.split('\n');
  const lines: ParsedDiffLine[] = [];
  let oldNum = 0;
  let newNum = 0;
  let additions = 0;
  let deletions = 0;

  for (const line of raw) {
    if (
      line.startsWith('diff --git') ||
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('new file') ||
      line.startsWith('deleted file') ||
      line.startsWith('Binary files')
    ) {
      lines.push({ type: 'meta', text: line });
      continue;
    }

    if (line.startsWith('@@')) {
      const m = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (m) {
        oldNum = parseInt(m[1], 10);
        newNum = parseInt(m[2], 10);
      }
      lines.push({ type: 'hunk', text: line });
      continue;
    }

    if (line.startsWith('+')) {
      additions += 1;
      lines.push({ type: 'add', text: line.slice(1), newLine: newNum++ });
    } else if (line.startsWith('-')) {
      deletions += 1;
      lines.push({ type: 'del', text: line.slice(1), oldLine: oldNum++ });
    } else if (line.startsWith(' ')) {
      lines.push({ type: 'ctx', text: line.slice(1), oldLine: oldNum++, newLine: newNum++ });
    } else if (line === '\\ No newline at end of file') {
      lines.push({ type: 'meta', text: line });
    } else if (line.length > 0) {
      lines.push({ type: 'ctx', text: line });
    }
  }

  return { lines, additions, deletions };
}

interface SplitRow {
  left?: ParsedDiffLine;
  right?: ParsedDiffLine;
  hunk?: string;
}

function buildSplitRows(lines: ParsedDiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (l.type === 'meta') {
      i += 1;
      continue;
    }
    if (l.type === 'hunk') {
      rows.push({ hunk: l.text });
      i += 1;
      continue;
    }
    if (l.type === 'ctx') {
      rows.push({ left: l, right: l });
      i += 1;
      continue;
    }
    // Pair consecutive dels & adds
    const dels: ParsedDiffLine[] = [];
    const adds: ParsedDiffLine[] = [];
    while (i < lines.length && lines[i].type === 'del') {
      dels.push(lines[i]);
      i += 1;
    }
    while (i < lines.length && lines[i].type === 'add') {
      adds.push(lines[i]);
      i += 1;
    }
    const max = Math.max(dels.length, adds.length);
    for (let k = 0; k < max; k++) {
      rows.push({ left: dels[k], right: adds[k] });
    }
  }
  return rows;
}

export interface DiffViewerProps {
  diff: string;
  filePath?: string;
  staged?: boolean;
  onStage?: () => void;
  onUnstage?: () => void;
  busy?: boolean;
  defaultMode?: 'unified' | 'split';
  className?: string;
}

export function DiffViewer({
  diff,
  filePath,
  staged,
  onStage,
  onUnstage,
  busy,
  defaultMode = 'unified',
  className,
}: DiffViewerProps) {
  const [mode, setMode] = useState<'unified' | 'split'>(defaultMode);
  const parsed = useMemo(() => parseUnifiedDiff(diff), [diff]);
  const splitRows = useMemo(() => (mode === 'split' ? buildSplitRows(parsed.lines) : []), [mode, parsed.lines]);

  return (
    <div className={cn('flex flex-col h-full w-full bg-editor-surface overflow-hidden', className)}>
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3 h-10 border-b border-border bg-sidebar shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {filePath && (
            <span className="font-mono text-xs font-medium text-foreground truncate" title={filePath}>
              {filePath}
            </span>
          )}
          {staged !== undefined && (
            <Badge variant={staged ? 'success' : 'neutral'}>{staged ? 'Staged' : 'Unstaged'}</Badge>
          )}
          <span className="inline-flex items-center gap-1.5 text-[11px] font-mono shrink-0">
            <span className="text-success">+{parsed.additions}</span>
            <span className="text-destructive">-{parsed.deletions}</span>
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <SegmentedControl
            value={mode}
            onChange={setMode}
            size="sm"
            options={[
              { value: 'unified', label: 'Unified', icon: <Rows2 className="w-3.5 h-3.5" /> },
              { value: 'split', label: 'Split', icon: <Columns2 className="w-3.5 h-3.5" /> },
            ]}
          />
          {staged === false && onStage && (
            <Button
              size="xs"
              variant="secondary"
              loading={busy}
              icon={<Plus className="w-3.5 h-3.5" />}
              onClick={onStage}
            >
              Stage
            </Button>
          )}
          {staged === true && onUnstage && (
            <Button
              size="xs"
              variant="secondary"
              loading={busy}
              icon={<Minus className="w-3.5 h-3.5" />}
              onClick={onUnstage}
            >
              Unstage
            </Button>
          )}
        </div>
      </div>

      {/* Body */}
      {parsed.lines.length === 0 ? (
        <EmptyState
          compact
          title="No diff content"
          description="This file has no textual changes to display."
        />
      ) : mode === 'unified' ? (
        <div className="flex-1 min-h-0 orca-scroll select-text">
          <table className="w-full border-collapse font-mono text-[12px] leading-[1.55]">
            <tbody>
              {parsed.lines.map((line, idx) => {
                if (line.type === 'meta') {
                  return (
                    <tr key={idx} className="bg-surface/60 text-muted-foreground">
                      <td colSpan={3} className="px-3 py-0.5 text-[11px] whitespace-pre">
                        {line.text}
                      </td>
                    </tr>
                  );
                }
                if (line.type === 'hunk') {
                  return (
                    <tr key={idx} className="bg-unread/10 text-unread border-y border-border/60">
                      <td colSpan={3} className="px-3 py-1 text-[11.5px] font-medium whitespace-pre">
                        {line.text}
                      </td>
                    </tr>
                  );
                }
                const rowBg =
                  line.type === 'add'
                    ? 'bg-success/12 text-foreground'
                    : line.type === 'del'
                    ? 'bg-destructive/12 text-foreground'
                    : '';
                const sign = line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';
                const signColor =
                  line.type === 'add'
                    ? 'text-success'
                    : line.type === 'del'
                    ? 'text-destructive'
                    : 'text-muted-foreground/40';
                return (
                  <tr key={idx} className={rowBg}>
                    <td className="select-none text-right px-2 w-10 text-[10.5px] text-muted-foreground/60 border-r border-border/40">
                      {line.oldLine ?? ''}
                    </td>
                    <td className="select-none text-right px-2 w-10 text-[10.5px] text-muted-foreground/60 border-r border-border/40">
                      {line.newLine ?? ''}
                    </td>
                    <td className="px-2 whitespace-pre">
                      <span className={cn('inline-block w-4 select-none font-semibold', signColor)}>
                        {sign}
                      </span>
                      {line.text}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex-1 min-h-0 orca-scroll select-text">
          <table className="w-full table-fixed border-collapse font-mono text-[12px] leading-[1.55]">
            <tbody>
              {splitRows.map((row, idx) => {
                if (row.hunk) {
                  return (
                    <tr key={idx} className="bg-unread/10 text-unread border-y border-border/60">
                      <td colSpan={4} className="px-3 py-1 text-[11.5px] font-medium whitespace-pre">
                        {row.hunk}
                      </td>
                    </tr>
                  );
                }
                const leftBg = row.left?.type === 'del' ? 'bg-destructive/12' : '';
                const rightBg = row.right?.type === 'add' ? 'bg-success/12' : '';
                return (
                  <tr key={idx}>
                    <td
                      className={cn(
                        'select-none text-right px-2 w-10 text-[10.5px] text-muted-foreground/60 border-r border-border/40',
                        leftBg
                      )}
                    >
                      {row.left?.oldLine ?? ''}
                    </td>
                    <td
                      className={cn(
                        'px-2 whitespace-pre overflow-hidden text-ellipsis border-r border-border',
                        leftBg
                      )}
                    >
                      {row.left ? (
                        <>
                          <span className="inline-block w-3.5 select-none text-destructive font-semibold">
                            {row.left.type === 'del' ? '-' : ' '}
                          </span>
                          {row.left.text}
                        </>
                      ) : null}
                    </td>
                    <td
                      className={cn(
                        'select-none text-right px-2 w-10 text-[10.5px] text-muted-foreground/60 border-r border-border/40',
                        rightBg
                      )}
                    >
                      {row.right?.newLine ?? ''}
                    </td>
                    <td className={cn('px-2 whitespace-pre overflow-hidden text-ellipsis', rightBg)}>
                      {row.right ? (
                        <>
                          <span className="inline-block w-3.5 select-none text-success font-semibold">
                            {row.right.type === 'add' ? '+' : ' '}
                          </span>
                          {row.right.text}
                        </>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
