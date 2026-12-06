import type { Terminal as XTerm } from '@xterm/xterm';

export interface TerminalCell {
  col: number;
  /** Absolute buffer row index (0 .. buffer.active.length - 1). */
  row: number;
}

export interface TerminalSelectionEndpoints {
  anchor: TerminalCell;
  focus: TerminalCell;
}

export interface TerminalCellGeometry {
  screenRect: DOMRect;
  containerRect: DOMRect;
  offsetX: number;
  offsetY: number;
  cellW: number;
  cellH: number;
}

export interface CellOverlayPosition {
  x: number;
  y: number;
  cellW: number;
  cellH: number;
  visible: boolean;
  viewportWidth: number;
  viewportHeight: number;
}

const WORD_CHAR_RE = /[^\s"'`()[\]{}<>|;,]/;

export function compareCells(a: TerminalCell, b: TerminalCell): number {
  if (a.row !== b.row) return a.row - b.row;
  return a.col - b.col;
}

export function normalizeSelectionEndpoints(
  sel: TerminalSelectionEndpoints
): { start: TerminalCell; end: TerminalCell } {
  if (compareCells(sel.anchor, sel.focus) <= 0) {
    return { start: sel.anchor, end: sel.focus };
  }
  return { start: sel.focus, end: sel.anchor };
}

export function selectionCharLength(
  start: TerminalCell,
  end: TerminalCell,
  cols: number
): number {
  if (end.row < start.row) return 0;
  if (end.row === start.row) {
    return Math.max(1, end.col - start.col + 1);
  }
  return (end.row - start.row) * cols + (end.col - start.col + 1);
}

/**
 * Pure helper to find word boundaries around `col` inside a single line string.
 * Expands over path/identifier/URL characters; falls back to the nearest non-space
 * span or a single cell if the line is blank.
 */
export function findWordRangeInLine(
  lineText: string,
  col: number,
  maxCols: number
): { startCol: number; endCol: number } {
  const safeMax = Math.max(0, maxCols - 1);
  const clampedCol = Math.max(0, Math.min(safeMax, col));
  const len = lineText.length;
  if (len === 0) {
    return { startCol: clampedCol, endCol: clampedCol };
  }

  let pivot = Math.min(clampedCol, len - 1);
  if (!WORD_CHAR_RE.test(lineText[pivot] ?? '')) {
    // If tapped on trailing whitespace, look slightly left first, then right
    let found = -1;
    for (let d = 1; d <= 4; d++) {
      if (pivot - d >= 0 && WORD_CHAR_RE.test(lineText[pivot - d] ?? '')) {
        found = pivot - d;
        break;
      }
      if (pivot + d < len && WORD_CHAR_RE.test(lineText[pivot + d] ?? '')) {
        found = pivot + d;
        break;
      }
    }
    if (found === -1) {
      return { startCol: clampedCol, endCol: clampedCol };
    }
    pivot = found;
  }

  let startCol = pivot;
  while (startCol > 0 && WORD_CHAR_RE.test(lineText[startCol - 1] ?? '')) {
    startCol--;
  }
  let endCol = pivot;
  while (endCol < Math.min(len - 1, safeMax) && WORD_CHAR_RE.test(lineText[endCol + 1] ?? '')) {
    endCol++;
  }

  return { startCol, endCol };
}

export function getTerminalCellGeometry(
  term: XTerm,
  containerEl: HTMLElement
): TerminalCellGeometry | null {
  const screenEl = term.element?.querySelector('.xterm-screen') as HTMLElement | null;
  if (!screenEl || term.cols <= 0 || term.rows <= 0) return null;
  const screenRect = screenEl.getBoundingClientRect();
  if (screenRect.width <= 0 || screenRect.height <= 0) return null;
  const containerRect = containerEl.getBoundingClientRect();
  return {
    screenRect,
    containerRect,
    offsetX: screenRect.left - containerRect.left,
    offsetY: screenRect.top - containerRect.top,
    cellW: screenRect.width / term.cols,
    cellH: screenRect.height / term.rows,
  };
}

export function viewportPointToCell(
  term: XTerm,
  containerEl: HTMLElement,
  clientX: number,
  clientY: number
): TerminalCell | null {
  const geom = getTerminalCellGeometry(term, containerEl);
  if (!geom) return null;
  const relX = clientX - geom.screenRect.left;
  const relY = clientY - geom.screenRect.top;
  const col = Math.max(0, Math.min(term.cols - 1, Math.floor(relX / geom.cellW)));
  const viewRow = Math.max(0, Math.min(term.rows - 1, Math.floor(relY / geom.cellH)));
  const buf = term.buffer.active;
  const absRow = Math.max(0, Math.min(Math.max(0, buf.length - 1), buf.viewportY + viewRow));
  return { col, row: absRow };
}

export function cellToOverlayPosition(
  term: XTerm,
  containerEl: HTMLElement,
  col: number,
  absRow: number
): CellOverlayPosition | null {
  const geom = getTerminalCellGeometry(term, containerEl);
  if (!geom) return null;
  const buf = term.buffer.active;
  const relRow = absRow - buf.viewportY;
  const x = geom.offsetX + col * geom.cellW;
  const y = geom.offsetY + relRow * geom.cellH;
  const visible = relRow >= 0 && relRow < term.rows;
  return {
    x,
    y,
    cellW: geom.cellW,
    cellH: geom.cellH,
    visible,
    viewportWidth: geom.containerRect.width,
    viewportHeight: geom.containerRect.height,
  };
}

export function seedWordSelectionAtCell(
  term: XTerm,
  cell: TerminalCell
): TerminalSelectionEndpoints {
  const line = term.buffer.active.getLine(cell.row);
  const lineText = line ? line.translateToString(true) : '';
  const { startCol, endCol } = findWordRangeInLine(lineText, cell.col, term.cols);
  return {
    anchor: { col: startCol, row: cell.row },
    focus: { col: endCol, row: cell.row },
  };
}

/** Finds the last non-empty visible line in the viewport for 1-tap "Select" button seeding. */
export function seedDefaultVisibleSelection(term: XTerm): TerminalSelectionEndpoints {
  const buf = term.buffer.active;
  const startRow = buf.viewportY;
  const endRow = Math.min(buf.length - 1, buf.viewportY + term.rows - 1);
  for (let r = endRow; r >= startRow; r--) {
    const line = buf.getLine(r);
    const trimmed = line ? line.translateToString(true) : '';
    if (trimmed.trim().length > 0) {
      let startCol = 0;
      while (startCol < trimmed.length && /\s/.test(trimmed[startCol]!)) startCol++;
      const endCol = Math.max(startCol, Math.min(term.cols - 1, trimmed.length - 1));
      return {
        anchor: { col: startCol, row: r },
        focus: { col: endCol, row: r },
      };
    }
  }
  const fallbackRow = Math.max(0, startRow);
  return {
    anchor: { col: 0, row: fallbackRow },
    focus: { col: Math.max(0, Math.min(term.cols - 1, 10)), row: fallbackRow },
  };
}

export function applySelectionEndpoints(
  term: XTerm,
  sel: TerminalSelectionEndpoints
): string {
  const { start, end } = normalizeSelectionEndpoints(sel);
  const length = selectionCharLength(start, end, term.cols);
  term.select(start.col, start.row, length);
  return term.getSelection();
}

export function extractVisibleScreenText(term: XTerm): string {
  const buf = term.buffer.active;
  const start = buf.viewportY;
  const end = Math.min(buf.length, buf.viewportY + term.rows);
  const lines: string[] = [];
  for (let i = start; i < end; i++) {
    const line = buf.getLine(i);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && lines.length > 0) {
      lines[lines.length - 1] += text;
    } else {
      lines.push(text);
    }
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines.join('\n');
}
