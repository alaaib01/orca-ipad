import { describe, expect, it } from 'vitest';
import { createPasteGuard } from '../src/workbench/pasteGuard';

describe('createPasteGuard', () => {
  it('drops an identical paste inside the window and accepts it after', () => {
    let t = 1000;
    const g = createPasteGuard(600, () => t);
    expect(g.accept('abc')).toBe(true);
    t += 200;
    expect(g.accept('abc')).toBe(false);
    t += 700;
    expect(g.accept('abc')).toBe(true);
  });

  it('accepts different text immediately', () => {
    let t = 0;
    const g = createPasteGuard(600, () => t);
    expect(g.accept('a')).toBe(true);
    t += 10;
    expect(g.accept('b')).toBe(true);
  });
});
