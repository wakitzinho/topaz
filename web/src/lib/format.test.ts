import { describe, expect, it } from 'vitest';
import {
  extractOutline,
  formatBytes,
  formatWords,
  saveStatusLabel,
  textStats,
} from './format';

describe('textStats', () => {
  it('counts words and characters', () => {
    expect(textStats('')).toEqual({ words: 0, chars: 0 });
    expect(textStats('  \n ')).toEqual({ words: 0, chars: 4 });
    expect(textStats('one two\nthree')).toEqual({ words: 3, chars: 13 });
  });
});

describe('save status labels', () => {
  it('uses short lowercase labels', () => {
    expect(saveStatusLabel('saved')).toBe('saved');
    expect(saveStatusLabel('dirty')).toBe('unsaved');
    expect(saveStatusLabel('saving')).toBe('saving…');
    expect(saveStatusLabel('conflict')).toBe('conflict');
    expect(saveStatusLabel('error')).toBe("couldn't save");
  });

  it('pluralizes words', () => {
    expect(formatWords(0)).toBe('0 words');
    expect(formatWords(1)).toBe('1 word');
    expect(formatWords(42)).toBe('42 words');
  });

  it('formats byte counts compactly', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(10 * 1024 * 1024)).toBe('10 MB');
  });
});

describe('extractOutline', () => {
  it('collects markdown headings and ignores fenced code', () => {
    const content = [
      '# Title',
      '## Section one',
      '```md',
      '# not a heading',
      '```',
      '### Deep ###',
      '####### too deep',
    ].join('\n');
    expect(extractOutline(content)).toEqual([
      { level: 1, text: 'Title', line: 1 },
      { level: 2, text: 'Section one', line: 2 },
      { level: 3, text: 'Deep', line: 6 },
    ]);
  });
});
