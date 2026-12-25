import { describe, expect, it } from 'vitest';
import type { FileEntry } from './types';
import { resolveVaultLink } from './vaultTree';

const files: FileEntry[] = [
  { name: 'Alpha.md', path: 'Alpha.md', kind: 'note' },
  { name: 'Beta.md', path: 'notes/Beta.md', kind: 'note' },
  { name: 'chart.png', path: 'pictures/chart.png', kind: 'attachment' },
  { name: 'Board.canvas', path: 'boards/Board.canvas', kind: 'canvas' },
];

describe('resolveVaultLink', () => {
  it('resolves exact, suffix and basename matches', () => {
    expect(resolveVaultLink('Alpha', files)).toBe('Alpha.md');
    expect(resolveVaultLink('Alpha.md', files)).toBe('Alpha.md');
    expect(resolveVaultLink('Beta', files)).toBe('notes/Beta.md');
    expect(resolveVaultLink('notes/Beta', files)).toBe('notes/Beta.md');
    expect(resolveVaultLink('chart.png', files)).toBe('pictures/chart.png');
  });

  it('strips heading and alias suffixes', () => {
    expect(resolveVaultLink('Beta#Heading|Alias', files)).toBe('notes/Beta.md');
    expect(resolveVaultLink('Alpha#Intro', files)).toBe('Alpha.md');
  });

  it('returns null when nothing matches or a name is ambiguous', () => {
    expect(resolveVaultLink('Missing', files)).toBeNull();
    expect(resolveVaultLink('', files)).toBeNull();
    expect(resolveVaultLink('#just-a-heading', files)).toBeNull();
    expect(
      resolveVaultLink('Note', [
        { path: 'a/Note.md', kind: 'note' },
        { path: 'b/Note.md', kind: 'note' },
      ]),
    ).toBeNull();
  });
});
