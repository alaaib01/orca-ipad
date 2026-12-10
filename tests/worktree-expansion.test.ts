import { describe, expect, it } from 'vitest';
import { formatRelativeShort, isWorktreeExpanded } from '../src/shell/worktreeExpansion';

describe('isWorktreeExpanded', () => {
  it('defaults to expanded only when the worktree has sessions', () => {
    expect(isWorktreeExpanded({}, 'a', 2)).toBe(true);
    expect(isWorktreeExpanded({}, 'a', 0)).toBe(false);
  });
  it('lets the stored toggle win', () => {
    expect(isWorktreeExpanded({ a: false }, 'a', 3)).toBe(false);
    expect(isWorktreeExpanded({ a: true }, 'a', 0)).toBe(true);
  });
});

describe('formatRelativeShort', () => {
  it('formats buckets', () => {
    const now = 10_000_000;
    expect(formatRelativeShort(now - 5_000, now)).toBe('now');
    expect(formatRelativeShort(now - 5 * 60_000, now)).toBe('5m');
    expect(formatRelativeShort(now - 3 * 3_600_000, now)).toBe('3h');
    expect(formatRelativeShort(now - 2 * 86_400_000, now)).toBe('2d');
  });
});
