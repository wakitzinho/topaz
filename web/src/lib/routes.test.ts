import { describe, expect, it } from 'vitest';
import {
  canvasName,
  canvasRoute,
  canvasTitleFromPath,
  copyPathFor,
  displayEntryName,
  graphRoute,
  isCanvasPath,
  noteRoute,
  parseCanvasPath,
  parseGraphPath,
  parseWorkspacePath,
  untitledFolderName,
  untitledPath,
  vaultRoute,
} from './routes';

describe('route helpers', () => {
  it('builds vault routes', () => {
    expect(vaultRoute('main')).toBe('/v/main');
    expect(vaultRoute('my vault')).toBe('/v/my%20vault');
  });

  it('encodes each note path segment', () => {
    expect(noteRoute('main', 'docs/my note #1?.md')).toBe(
      '/v/main/n/docs/my%20note%20%231%3F.md',
    );
  });

  it('round-trips workspace paths', () => {
    const path = 'folder/deep/my note #1?.md';
    const route = noteRoute('my vault', path);
    expect(parseWorkspacePath(route)).toEqual({
      vault: 'my vault',
      notePath: path,
    });
  });

  it('parses vault roots and rejects malformed paths', () => {
    expect(parseWorkspacePath('/v/main')).toEqual({ vault: 'main', notePath: null });
    expect(parseWorkspacePath('/v/main/')).toEqual({ vault: 'main', notePath: null });
    expect(parseWorkspacePath('/v/main/n/')).toBeNull();
    expect(parseWorkspacePath('/v/main/other/x.md')).toBeNull();
    expect(parseWorkspacePath('/v/main/n/%E0%A4%A.md')).toBeNull();
    expect(parseWorkspacePath('/elsewhere')).toBeNull();
  });

  it('builds and parses graph routes', () => {
    expect(graphRoute('my vault')).toBe('/v/my%20vault/graph');
    expect(parseGraphPath('/v/my%20vault/graph')).toEqual({ vault: 'my vault' });
    expect(parseGraphPath('/v/main/graph/')).toEqual({ vault: 'main' });
    expect(parseGraphPath('/v/main/graph/extra')).toBeNull();
    expect(parseGraphPath('/v/main/notes')).toBeNull();
    expect(parseGraphPath('/v/main/n/graph')).toBeNull();
    expect(parseGraphPath('/v/%E0%A4%A/graph')).toBeNull();
  });

  it('builds and parses canvas routes', () => {
    const route = canvasRoute('my vault', 'boards/my board #1.canvas');
    expect(route).toBe('/v/my%20vault/canvas/boards/my%20board%20%231.canvas');
    expect(parseCanvasPath(route)).toEqual({
      vault: 'my vault',
      canvasPath: 'boards/my board #1.canvas',
    });
    expect(parseCanvasPath('/v/main/canvas/board.canvas')).toEqual({
      vault: 'main',
      canvasPath: 'board.canvas',
    });
    expect(parseCanvasPath('/v/main/canvas/note.md')).toBeNull();
    expect(parseCanvasPath('/v/main/canvas/')).toBeNull();
    expect(parseCanvasPath('/v/main/n/board.canvas')).toBeNull();
    expect(parseCanvasPath('/v/main/canvas/%E0%A4%A.canvas')).toBeNull();
  });
});

describe('note naming helpers', () => {
  it('strips markdown extensions for display', () => {
    expect(displayEntryName({ kind: 'note', name: 'welcome.md' })).toBe('welcome');
    expect(displayEntryName({ kind: 'note', name: 'UPPER.MD' })).toBe('UPPER');
    expect(displayEntryName({ kind: 'folder', name: 'docs.md' })).toBe('docs.md');
  });

  it('generates copy paths in the same folder', () => {
    expect(copyPathFor('note.md', 1)).toBe('note-copy.md');
    expect(copyPathFor('docs/note.md', 1)).toBe('docs/note-copy.md');
    expect(copyPathFor('docs/note.md', 3)).toBe('docs/note-copy-3.md');
    expect(copyPathFor('docs/Board.canvas', 1)).toBe('docs/Board-copy.canvas');
    expect(copyPathFor('Board.canvas', 2)).toBe('Board-copy-2.canvas');
  });

  it('recognises canvas paths and titles', () => {
    expect(isCanvasPath('Board.canvas')).toBe(true);
    expect(isCanvasPath('BOARD.CANVAS')).toBe(true);
    expect(isCanvasPath('Board.md')).toBe(false);
    expect(canvasTitleFromPath('docs/My Board.canvas')).toBe('My Board');
    expect(canvasTitleFromPath('docs/note.md')).toBe('note.md');
    expect(canvasName('My Board')).toBe('My Board.canvas');
    expect(canvasName('My Board.canvas')).toBe('My Board.canvas');
  });

  it('generates untitled names', () => {
    expect(untitledPath(1)).toBe('untitled.md');
    expect(untitledPath(2)).toBe('untitled-2.md');
    expect(untitledFolderName(1)).toBe('untitled');
    expect(untitledFolderName(2)).toBe('untitled-2');
  });
});
