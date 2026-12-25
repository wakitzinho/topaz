import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FileTree } from './FileTree';
import {
  copyNote,
  createCanvas,
  createFolder,
  createNote,
  listFiles,
  moveNote,
} from '../lib/api';
import type { FilesResponse, Note } from '../lib/types';

vi.mock('../lib/api', () => {
  class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  return {
    ApiError,
    listFiles: vi.fn(),
    moveNote: vi.fn(),
    copyNote: vi.fn(),
    deleteNote: vi.fn(),
    deleteAttachment: vi.fn(),
    createNote: vi.fn(),
    createCanvas: vi.fn(),
    createFolder: vi.fn(),
    uploadAttachment: vi.fn(),
    logout: vi.fn(),
    getSettings: vi.fn(async () => ({
      appearance: { accent: '#e8a33d', fontFamily: 'Inter', fontSize: 16 },
      editor: { inlineTitle: true, spellcheck: true, readableLineLength: true },
      files: {
        startup: 'vault-picker',
        focusNewTabs: true,
        updateLinks: true,
        confirmBeforeDelete: true,
        deleteMode: 'trash',
      },
      customFonts: [],
    })),
    putSettings: vi.fn(),
    uploadFont: vi.fn(),
    deleteFont: vi.fn(),
    fileOperationErrorMessage: vi.fn((_error: unknown, fallback: string) => fallback),
  };
});

const mockedListFiles = vi.mocked(listFiles);
const mockedCreateCanvas = vi.mocked(createCanvas);
const mockedCreateNote = vi.mocked(createNote);
const mockedCreateFolder = vi.mocked(createFolder);
const mockedMoveNote = vi.mocked(moveNote);
const mockedCopyNote = vi.mocked(copyNote);

function note(path: string, title: string): Note {
  return { path, title, content: `# ${title}\n`, hash: 'hash', mtime: 1 };
}

function canvasResponse(path: string) {
  return {
    path,
    content: '{\n  "nodes": [],\n  "edges": []\n}\n',
    hash: 'canvas-hash',
    mtime: 1,
  };
}

let rootEntries: FilesResponse['entries'];
let folderEntries: Record<string, FilesResponse['entries']>;

function renderTree(options: { onOpenNote?: (path: string, newTab?: boolean) => void } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/v/main']}>
        <FileTree
          vault="main"
          activePath={null}
          onOpenNote={options.onOpenNote}
          onCreateNote={() => undefined}
          creating={false}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  rootEntries = [
    { name: 'docs', path: 'docs', kind: 'folder' },
    { name: 'Alpha.md', path: 'Alpha.md', kind: 'note' },
    { name: 'Board.canvas', path: 'Board.canvas', kind: 'canvas' },
    { name: 'pic.png', path: 'pic.png', kind: 'attachment' },
  ];
  folderEntries = {
    docs: [{ name: 'Child.md', path: 'docs/Child.md', kind: 'note' }],
  };
  mockedListFiles.mockReset();
  mockedListFiles.mockImplementation(async (_vault, path = '') => {
    if (path === '') return { path: '', entries: rootEntries };
    return { path, entries: folderEntries[path] ?? [] };
  });
  mockedCreateCanvas.mockReset();
  mockedCreateCanvas.mockImplementation(async (_vault, folder = '') => {
    const path = folder ? `${folder}/Untitled.canvas` : 'Untitled.canvas';
    rootEntries = [
      ...rootEntries,
      { name: 'Untitled.canvas', path, kind: 'canvas' },
    ];
    return canvasResponse(path);
  });
  mockedCreateNote.mockReset();
  mockedCreateNote.mockImplementation(async (_vault, payload) =>
    note(payload.path, payload.path),
  );
  mockedCreateFolder.mockReset();
  mockedCreateFolder.mockResolvedValue({ path: 'docs/2026' });
  mockedMoveNote.mockReset();
  mockedMoveNote.mockImplementation(async (_vault, payload) =>
    note(payload.targetPath, payload.targetPath),
  );
  mockedCopyNote.mockReset();
  mockedCopyNote.mockResolvedValue(note('Board-copy.canvas', 'Board-copy'));
});

describe('FileTree canvases', () => {
  it('renders canvas rows and opens them like files', async () => {
    const user = userEvent.setup();
    const onOpenNote = vi.fn();
    renderTree({ onOpenNote });
    const row = await screen.findByRole('treeitem', { name: 'Board.canvas' });
    expect(row).toHaveAttribute('data-kind', 'canvas');
    await user.click(row);
    expect(onOpenNote).toHaveBeenCalledWith('Board.canvas', false);
  });

  it('lets image rows start a drag', async () => {
    renderTree();
    const row = await screen.findByRole('treeitem', { name: /pic\.png/ });
    expect(row).toHaveAttribute('draggable', 'true');
  });

  it('opens the creation menu on empty tree space and creates a canvas at the root', async () => {
    const user = userEvent.setup();
    const onOpenNote = vi.fn();
    renderTree({ onOpenNote });
    await screen.findByRole('tree');

    const root = document.querySelector('.topaz-tree-root') as HTMLElement;
    fireEvent.contextMenu(root, { clientX: 40, clientY: 300 });
    const menu = await screen.findByRole('menu', { name: 'create in vault root' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['new note', 'new folder', 'new canvas']);

    await user.click(within(menu).getByRole('menuitem', { name: 'new canvas' }));
    await waitFor(() => {
      expect(mockedCreateCanvas).toHaveBeenCalledWith('main', '');
    });
    expect(onOpenNote).toHaveBeenCalledWith('Untitled.canvas', false);
  });

  it('inline-renames a freshly created canvas in the tree', async () => {
    const user = userEvent.setup();
    renderTree();
    await screen.findByRole('tree');
    const root = document.querySelector('.topaz-tree-root') as HTMLElement;
    fireEvent.contextMenu(root, { clientX: 40, clientY: 300 });
    await user.click(
      within(await screen.findByRole('menu')).getByRole('menuitem', {
        name: 'new canvas',
      }),
    );

    const input = await screen.findByLabelText('rename Untitled');
    expect(input).toHaveValue('Untitled');
    fireEvent.change(input, { target: { value: 'Ideas' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(mockedMoveNote).toHaveBeenCalledWith('main', {
        path: 'Untitled.canvas',
        targetPath: 'Ideas.canvas',
        updateLinks: true,
      });
    });
  });

  it('scopes the creation menu to a folder row', async () => {
    const user = userEvent.setup();
    renderTree();
    const folder = await screen.findByRole('treeitem', { name: /docs/ });
    fireEvent.contextMenu(folder, { clientX: 50, clientY: 90 });
    const menu = await screen.findByRole('menu', { name: 'create in docs' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['new note', 'new folder', 'new canvas']);

    await user.click(within(menu).getByRole('menuitem', { name: 'new canvas' }));
    await waitFor(() => {
      expect(mockedCreateCanvas).toHaveBeenCalledWith('main', 'docs');
    });
  });

  it('creates a note and a folder inside a folder from the menu', async () => {
    const user = userEvent.setup();
    renderTree();
    const folder = await screen.findByRole('treeitem', { name: /docs/ });

    fireEvent.contextMenu(folder, { clientX: 50, clientY: 90 });
    await user.click(
      within(await screen.findByRole('menu')).getByRole('menuitem', {
        name: 'new note',
      }),
    );
    await waitFor(() => {
      expect(mockedCreateNote).toHaveBeenCalledWith('main', {
        path: 'docs/untitled.md',
        content: '# untitled\n',
      });
    });

    fireEvent.contextMenu(folder, { clientX: 50, clientY: 90 });
    await user.click(
      within(await screen.findByRole('menu')).getByRole('menuitem', {
        name: 'new folder',
      }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Create a folder inside docs.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('folder name'), '2026');
    await user.click(within(dialog).getByRole('button', { name: 'Create folder' }));
    await waitFor(() => {
      expect(mockedCreateFolder).toHaveBeenCalledWith('main', 'docs/2026');
    });
  });

  it('renames and copies a canvas from its context menu', async () => {
    const user = userEvent.setup();
    renderTree();
    const row = await screen.findByRole('treeitem', { name: 'Board.canvas' });

    fireEvent.contextMenu(row, { clientX: 60, clientY: 120 });
    const menu = await screen.findByRole('menu', { name: 'file actions for Board.canvas' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual([
      'open file in new tab',
      'rename',
      'make a copy',
      'move file to',
      'bookmark',
      'delete canvas',
    ]);

    await user.click(within(menu).getByRole('menuitem', { name: 'rename' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Rename canvas')).toBeInTheDocument();
    const input = within(dialog).getByLabelText('new name');
    expect(input).toHaveValue('Board');
    await user.clear(input);
    await user.type(input, 'Renamed');
    await user.click(within(dialog).getByRole('button', { name: 'Rename' }));
    await waitFor(() => {
      expect(mockedMoveNote).toHaveBeenCalledWith('main', {
        path: 'Board.canvas',
        targetPath: 'Renamed.canvas',
        updateLinks: true,
      });
    });

    fireEvent.contextMenu(row, { clientX: 60, clientY: 120 });
    await user.click(
      within(await screen.findByRole('menu')).getByRole('menuitem', {
        name: 'make a copy',
      }),
    );
    await waitFor(() => {
      expect(mockedCopyNote).toHaveBeenCalledWith('main', {
        path: 'Board.canvas',
        targetPath: 'Board-copy.canvas',
      });
    });
  });
});
