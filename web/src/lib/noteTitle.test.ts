import { describe, expect, it } from 'vitest';
import {
  composeNoteContent,
  parseNoteContent,
  sanitizeNoteTitle,
  withNoteTitle,
} from './noteTitle';

describe('noteTitle', () => {
  it('parses the first-line heading and body', () => {
    expect(parseNoteContent('# Hello\n\nBody line\n', 'notes/Other.md')).toEqual({
      title: 'Hello',
      body: 'Body line\n',
    });
  });

  it('normalizes a non-H1 first heading and keeps the body', () => {
    expect(parseNoteContent('## Hello\nBody', 'notes/Other.md')).toEqual({
      title: 'Hello',
      body: 'Body',
    });
  });

  it('falls back to the filename stem when no heading exists', () => {
    expect(parseNoteContent('plain body\n', 'notes/My Note.md')).toEqual({
      title: 'My Note',
      body: 'plain body\n',
    });
    expect(parseNoteContent('', 'notes/Empty.md')).toEqual({
      title: 'Empty',
      body: '',
    });
  });

  it('composes canonical content round-trip', () => {
    const content = '# My Note\n\nBody line\n';
    const parsed = parseNoteContent(content, 'My Note.md');
    expect(composeNoteContent(parsed.title, parsed.body)).toBe(content);
  });

  it('preserves YAML frontmatter above the heading', () => {
    const content = '---\ntags: [alpha]\n---\n# Old\n\nBody line\n';
    const parsed = parseNoteContent(content, 'Old.md');
    expect(parsed.title).toBe('Old');
    expect(composeNoteContent(parsed.title, parsed.body)).toBe(content);
    expect(withNoteTitle(content, 'new', 'Old.md')).toBe(
      '---\ntags: [alpha]\n---\n# new\n\nBody line\n',
    );
  });

  it('adds a missing heading after frontmatter', () => {
    const content = '---\ntags: [alpha]\n---\n\nBody line\n';
    const parsed = parseNoteContent(content, 'note.md');
    expect(parsed.title).toBe('note');
    expect(composeNoteContent(parsed.title, parsed.body)).toBe(
      '---\ntags: [alpha]\n---\n# note\n\nBody line\n',
    );
  });

  it('rewrites only the title line', () => {
    expect(withNoteTitle('# Old\n\nbody\n', 'new', 'Old.md')).toBe(
      '# new\n\nbody\n',
    );
  });

  it('sanitizes unsafe filenames', () => {
    expect(sanitizeNoteTitle('  Hello: World?  ')).toBe('Hello World');
    expect(sanitizeNoteTitle('../escape')).toBe('escape');
    expect(sanitizeNoteTitle('note.md')).toBe('note');
    expect(sanitizeNoteTitle('   ')).toBe('untitled');
    expect(sanitizeNoteTitle('...')).toBe('untitled');
  });
});
