import { describe, expect, it } from 'vitest';
import { consumeMovedNotePath, registerMovedNotePath } from './noteMoves';

describe('noteMoves', () => {
  it('returns null when no move is pending', () => {
    expect(consumeMovedNotePath('notes/a.md')).toBeNull();
  });

  it('maps a moved note once and then clears the mapping', () => {
    registerMovedNotePath('notes/a.md', 'archive/a.md', {
      baseHash: 'hash-2',
      title: 'a',
      content: '# a\n',
    });
    expect(consumeMovedNotePath('notes/a.md')).toEqual({
      path: 'archive/a.md',
      baseHash: 'hash-2',
      title: 'a',
      content: '# a\n',
    });
    expect(consumeMovedNotePath('notes/a.md')).toBeNull();
  });

  it('ignores moves that do not change the path', () => {
    registerMovedNotePath('notes/a.md', 'notes/a.md');
    expect(consumeMovedNotePath('notes/a.md')).toBeNull();
  });
});
