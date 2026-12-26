import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { FileTree } from './FileTree';
import {
  copyNote,
  createNote,
  deleteAttachment,
  deleteNote,
  listFiles,
  moveNote,
  renameFolder,
  uploadAttachment,
} from '../lib/api';
import { useBookmarkStore } from '../lib/bookmarks';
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
    renameFolder: vi.fn(),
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
const mockedMoveNote = vi.mocked(moveNote);
const mockedCopyNote = vi.mocked(copyNote);
const mockedDeleteNote = vi.mocked(deleteNote);
const mockedDeleteAttachment = vi.mocked(deleteAttachment);
const mockedUploadAttachment = vi.mocked(uploadAttachment);
const mockedCreateNote = vi.mocked(createNote);
const mockedRenameFolder = vi.mocked(renameFolder);

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

interface RenderOptions {
  onOpenNote?: (path: string, newTab?: boolean) => void;
  onPathMoved?: (from: string, to: string) => void;
  onPathDeleted?: (path: string) => void;
  renamePath?: string | null;
  onRenamePathHandled?: () => void;
}

function renderTree(activePath: string | null = null, options: RenderOptions = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/v/main']}>
        <FileTree
          vault="main"
          activePath={activePath}
          onOpenNote={options.onOpenNote}
          onPathMoved={options.onPathMoved}
          onPathDeleted={options.onPathDeleted}
          renamePath={options.renamePath}
          onRenamePathHandled={options.onRenamePathHandled}
          onCreateNote={() => undefined}
          creating={false}
        />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const responses: Record<string, FilesResponse> = {
  '': {
    path: '',
    entries: [
      { name: 'docs', path: 'docs', kind: 'folder' },
      { name: 'alpha.md', path: 'alpha.md', kind: 'note' },
      { name: 'welcome.md', path: 'welcome.md', kind: 'note' },
    ],
  },
  docs: {
    path: 'docs',
    entries: [{ name: 'child.md', path: 'docs/child.md', kind: 'note' }],
  },
};

function note(path: string, title: string): Note {
  return { path, title, content: `# ${title}\n`, hash: 'hash', mtime: 1 };
}

beforeEach(() => {
  mockedListFiles.mockReset();
  mockedListFiles.mockImplementation(async (_vault, path = '') => {
    const response = responses[path];
    if (!response) throw new Error(`unexpected path: ${path}`);
    return response;
  });
  mockedMoveNote.mockReset();
  mockedMoveNote.mockImplementation(async (_vault, payload) => {
    const title = payload.targetPath.split('/').pop()?.replace(/\.md$/i, '') ?? 'note';
    return note(payload.targetPath, title);
  });
  mockedCopyNote.mockReset();
  mockedCopyNote.mockResolvedValue(note('alpha-copy.md', 'alpha'));
  mockedDeleteNote.mockReset();
  mockedDeleteNote.mockResolvedValue(undefined);
  mockedDeleteAttachment.mockReset();
  mockedDeleteAttachment.mockResolvedValue(undefined);
  mockedCreateNote.mockReset();
  mockedCreateNote.mockImplementation(async (_vault, payload) =>
    note(payload.path, payload.path),
  );
  mockedUploadAttachment.mockReset();
  mockedUploadAttachment.mockResolvedValue({ path: 'chart.png' });
  mockedRenameFolder.mockReset();
  mockedRenameFolder.mockImplementation(async (_vault, payload) => ({
    path: payload.targetPath,
  }));
  useBookmarkStore.setState({ byVault: {} });
});

describe('FileTree', () => {
  it('renders folders before notes with markdown extensions hidden', async () => {
    renderTree();
    expect(await screen.findByRole('tree')).toBeInTheDocument();
    const items = screen.getAllByRole('treeitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'docs',
      'alpha',
      'welcome',
    ]);
    expect(mockedListFiles).toHaveBeenCalledWith('main', '');
  });

  it('loads folder children on expand', async () => {
    const user = userEvent.setup();
    renderTree();
    const folder = await screen.findByRole('treeitem', { name: /docs/ });
    expect(folder).toHaveAttribute('aria-expanded', 'false');

    await user.click(folder);
    expect(await screen.findByRole('treeitem', { name: /child/ })).toBeInTheDocument();
    expect(folder).toHaveAttribute('aria-expanded', 'true');
    expect(mockedListFiles).toHaveBeenCalledWith('main', 'docs');
  });

  it('opens a note route on click and marks the active row', async () => {
    const user = userEvent.setup();
    renderTree('welcome.md');
    const active = await screen.findByRole('treeitem', { name: /welcome/ });
    expect(active).toHaveAttribute('aria-selected', 'true');

    const alpha = screen.getByRole('treeitem', { name: /alpha/ });
    expect(alpha).toHaveAttribute('aria-selected', 'false');
    await user.click(alpha);
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/v/main/n/alpha.md');
    });
  });

  it('shows image attachments inside folders and opens them', async () => {
    mockedListFiles.mockImplementation(async (_vault, path = '') => {
      if (path === '') {
        return {
          path: '',
          entries: [{ name: 'pictures', path: 'pictures', kind: 'folder' }],
        };
      }
      if (path === 'pictures') {
        return {
          path: 'pictures',
          entries: [
            { name: 'chart.png', path: 'pictures/chart.png', kind: 'attachment' },
          ],
        };
      }
      throw new Error(`unexpected path: ${path}`);
    });
    const user = userEvent.setup();
    const onOpenNote = vi.fn();
    renderTree(null, { onOpenNote });

    await user.click(await screen.findByRole('treeitem', { name: /pictures/ }));
    const picture = await screen.findByRole('treeitem', { name: /chart\.png/ });
    expect(picture).toHaveAttribute('data-kind', 'attachment');
    expect(screen.queryByText('empty folder')).not.toBeInTheDocument();

    await user.click(picture);
    expect(onOpenNote).toHaveBeenCalledWith('pictures/chart.png', false);

    await user.pointer({ keys: '[MouseRight]', target: picture });
    const menu = await screen.findByRole('menu', {
      name: 'file actions for chart.png',
    });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['open file in new tab', 'bookmark', 'delete picture']);
  });

  it('shows an empty state with a new note action', async () => {
    mockedListFiles.mockResolvedValueOnce({ path: '', entries: [] });
    const user = userEvent.setup();
    const onCreateNote = vi.fn();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <FileTree
            vault="main"
            activePath={null}
            onCreateNote={onCreateNote}
            creating={false}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('no notes yet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'new note' }));
    expect(onCreateNote).toHaveBeenCalledTimes(1);
  });

  it('opens the requested context menu on right click', async () => {
    const user = userEvent.setup();
    renderTree();
    const alpha = await screen.findByRole('treeitem', { name: /alpha/ });
    await user.pointer({ keys: '[MouseRight]', target: alpha });

    const menu = await screen.findByRole('menu', { name: 'file actions for alpha.md' });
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
      'delete note',
    ]);
  });

  it('opens a file in a new tab from the context menu', async () => {
    const user = userEvent.setup();
    const onOpenNote = vi.fn();
    renderTree(null, { onOpenNote });
    const alpha = await screen.findByRole('treeitem', { name: /alpha/ });
    await user.pointer({ keys: '[MouseRight]', target: alpha });
    await user.click(screen.getByRole('menuitem', { name: 'open file in new tab' }));
    expect(onOpenNote).toHaveBeenCalledWith('alpha.md', true);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('toggles a bookmark from the context menu', async () => {
    const user = userEvent.setup();
    renderTree();
    const alpha = await screen.findByRole('treeitem', { name: /alpha/ });
    await user.pointer({ keys: '[MouseRight]', target: alpha });
    await user.click(screen.getByRole('menuitem', { name: 'bookmark' }));

    await waitFor(() => {
      expect(useBookmarkStore.getState().byVault.main).toEqual(['alpha.md']);
    });
    expect(screen.getByRole('img', { name: 'bookmarked' })).toBeInTheDocument();

    await user.pointer({ keys: '[MouseRight]', target: alpha });
    await user.click(screen.getByRole('menuitem', { name: 'remove bookmark' }));
    await waitFor(() => {
      expect(useBookmarkStore.getState().byVault.main).toEqual([]);
    });
  });

  it('makes a copy next to the file', async () => {
    const user = userEvent.setup();
    renderTree();
    const alpha = await screen.findByRole('treeitem', { name: /alpha/ });
    await user.pointer({ keys: '[MouseRight]', target: alpha });
    await user.click(screen.getByRole('menuitem', { name: 'make a copy' }));
    await waitFor(() => {
      expect(mockedCopyNote).toHaveBeenCalledWith('main', {
        path: 'alpha.md',
        targetPath: 'alpha-copy.md',
      });
    });
  });

  it('deletes a note after confirmation from the context menu', async () => {
    const user = userEvent.setup();
    const onPathDeleted = vi.fn();
    renderTree(null, { onPathDeleted });
    const alpha = await screen.findByRole('treeitem', { name: /alpha/ });
    await user.pointer({ keys: '[MouseRight]', target: alpha });
    await user.click(screen.getByRole('menuitem', { name: 'delete note' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Delete alpha\.md/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(mockedDeleteNote).toHaveBeenCalledWith('main', 'alpha.md', 'trash');
    });
    expect(onPathDeleted).toHaveBeenCalledWith('alpha.md');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('deletes a picture after confirmation from the context menu', async () => {
    mockedListFiles.mockImplementation(async (_vault, path = '') => {
      if (path === '') {
        return {
          path: '',
          entries: [{ name: 'pictures', path: 'pictures', kind: 'folder' }],
        };
      }
      if (path === 'pictures') {
        return {
          path: 'pictures',
          entries: [
            { name: 'chart.png', path: 'pictures/chart.png', kind: 'attachment' },
          ],
        };
      }
      throw new Error(`unexpected path: ${path}`);
    });
    const user = userEvent.setup();
    const onPathDeleted = vi.fn();
    renderTree(null, { onPathDeleted });
    await user.click(await screen.findByRole('treeitem', { name: /pictures/ }));
    const picture = await screen.findByRole('treeitem', { name: /chart\.png/ });

    await user.pointer({ keys: '[MouseRight]', target: picture });
    await user.click(screen.getByRole('menuitem', { name: 'delete picture' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Delete picture/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Delete chart\.png/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(mockedDeleteAttachment).toHaveBeenCalledWith(
        'main',
        'pictures/chart.png',
        'trash',
      );
    });
    expect(mockedDeleteNote).not.toHaveBeenCalled();
    expect(onPathDeleted).toHaveBeenCalledWith('pictures/chart.png');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('renames a file inline in the tree from the context menu', async () => {
    const user = userEvent.setup();
    const onPathMoved = vi.fn();
    renderTree(null, { onPathMoved });
    const alpha = await screen.findByRole('treeitem', { name: /alpha/ });
    await user.pointer({ keys: '[MouseRight]', target: alpha });
    await user.click(screen.getByRole('menuitem', { name: 'rename' }));

    const input = await screen.findByLabelText('rename alpha');
    expect(input).toHaveValue('alpha');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.clear(input);
    await user.type(input, 'renamed');
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(mockedMoveNote).toHaveBeenCalledWith('main', {
        path: 'alpha.md',
        targetPath: 'renamed.md',
        updateLinks: true,
      });
    });
    expect(onPathMoved).toHaveBeenCalledWith('alpha.md', 'renamed.md');
    await waitFor(() => {
      expect(screen.queryByLabelText('rename alpha')).not.toBeInTheDocument();
    });
  });

  it('cancels inline rename with Escape without moving the file', async () => {
    const user = userEvent.setup();
    renderTree();
    const alpha = await screen.findByRole('treeitem', { name: /alpha/ });
    await user.pointer({ keys: '[MouseRight]', target: alpha });
    await user.click(screen.getByRole('menuitem', { name: 'rename' }));

    const input = await screen.findByLabelText('rename alpha');
    await user.clear(input);
    await user.type(input, 'discarded');
    await user.keyboard('{Escape}');

    await waitFor(() => {
      expect(screen.queryByLabelText('rename alpha')).not.toBeInTheDocument();
    });
    expect(mockedMoveNote).not.toHaveBeenCalled();
  });

  it('starts inline rename with F2 and keeps the markdown extension', async () => {
    const user = userEvent.setup();
    renderTree();
    const alpha = await screen.findByRole('treeitem', { name: /alpha/ });
    alpha.focus();
    await user.keyboard('{F2}');

    const input = await screen.findByLabelText('rename alpha');
    await user.clear(input);
    await user.type(input, 'notes.md');
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(mockedMoveNote).toHaveBeenCalledWith('main', {
        path: 'alpha.md',
        targetPath: 'notes.md',
        updateLinks: true,
      });
    });
  });

  it('shows an inline error when a renamed file has an invalid name', async () => {
    const user = userEvent.setup();
    renderTree();
    const alpha = await screen.findByRole('treeitem', { name: /alpha/ });
    await user.pointer({ keys: '[MouseRight]', target: alpha });
    await user.click(screen.getByRole('menuitem', { name: 'rename' }));

    const input = await screen.findByLabelText('rename alpha');
    await user.clear(input);
    await user.type(input, 'bad/name');
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'use the move action to change folders',
    );
    expect(mockedMoveNote).not.toHaveBeenCalled();
  });

  it('starts inline rename for a path requested from outside the tree', async () => {
    const user = userEvent.setup();
    const onRenamePathHandled = vi.fn();
    renderTree(null, { renamePath: 'alpha.md', onRenamePathHandled });
    const input = await screen.findByLabelText('rename alpha');
    expect(input).toHaveValue('alpha');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(onRenamePathHandled).toHaveBeenCalledTimes(1);
    });
  });

  it('renames a folder inline and remaps bookmarks for files inside it', async () => {
    const user = userEvent.setup();
    const onPathMoved = vi.fn();
    useBookmarkStore.setState({ byVault: { main: ['docs/child.md', 'alpha.md'] } });
    renderTree(null, { onPathMoved });
    const folder = await screen.findByRole('treeitem', { name: /docs/ });
    await user.pointer({ keys: '[MouseRight]', target: folder });
    const menu = await screen.findByRole('menu', { name: 'folder actions for docs' });
    await user.click(within(menu).getByRole('menuitem', { name: 'rename' }));

    const input = await screen.findByLabelText('rename docs');
    expect(input).toHaveValue('docs');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.clear(input);
    await user.type(input, 'guides');
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(mockedRenameFolder).toHaveBeenCalledWith('main', {
        path: 'docs',
        targetPath: 'guides',
        updateLinks: true,
      });
    });
    expect(onPathMoved).toHaveBeenCalledWith('docs', 'guides');
    expect(useBookmarkStore.getState().byVault.main).toEqual([
      'guides/child.md',
      'alpha.md',
    ]);
  });

  it('rejects an invalid folder name inline without calling the server', async () => {
    const user = userEvent.setup();
    renderTree();
    const folder = await screen.findByRole('treeitem', { name: /docs/ });
    await user.pointer({ keys: '[MouseRight]', target: folder });
    await user.click(screen.getByRole('menuitem', { name: 'rename' }));

    const input = await screen.findByLabelText('rename docs');
    await user.clear(input);
    await user.type(input, '.hidden');
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'names cannot start with a dot',
    );
    expect(mockedRenameFolder).not.toHaveBeenCalled();
  });

  it('moves a file to a folder from the context menu dialog', async () => {
    const user = userEvent.setup();
    const onPathMoved = vi.fn();
    renderTree(null, { onPathMoved });
    const alpha = await screen.findByRole('treeitem', { name: /alpha/ });
    await user.pointer({ keys: '[MouseRight]', target: alpha });
    await user.click(screen.getByRole('menuitem', { name: 'move file to' }));

    const dialog = await screen.findByRole('dialog');
    const option = await within(dialog).findByRole('option', { name: 'docs' });
    await user.click(option);
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));

    await waitFor(() => {
      expect(mockedMoveNote).toHaveBeenCalledWith('main', {
        path: 'alpha.md',
        targetPath: 'docs/alpha.md',
        updateLinks: true,
      });
    });
    expect(onPathMoved).toHaveBeenCalledWith('alpha.md', 'docs/alpha.md');
  });

  it('drags a file into a folder and out to the vault root', async () => {
    const onPathMoved = vi.fn();
    renderTree('docs/child.md', { onPathMoved });
    const folder = await screen.findByRole('treeitem', { name: /docs/ });
    const alpha = screen.getByRole('treeitem', { name: /alpha/ });

    const makeDataTransfer = () => {
      const store: Record<string, string> = {};
      let types: string[] = [];
      return {
        effectAllowed: 'all',
        dropEffect: 'none',
        get types() {
          return types;
        },
        setData(type: string, value: string) {
          store[type] = value;
          types = Array.from(new Set([...types, type]));
        },
        getData(type: string) {
          return store[type] ?? '';
        },
      };
    };

    const intoFolder = makeDataTransfer();
    fireEvent.dragStart(alpha, { dataTransfer: intoFolder });
    fireEvent.dragOver(folder, { dataTransfer: intoFolder });
    expect(folder).toHaveAttribute('data-drop-target', 'true');
    fireEvent.drop(folder, { dataTransfer: intoFolder });
    await waitFor(() => {
      expect(mockedMoveNote).toHaveBeenCalledWith('main', {
        path: 'alpha.md',
        targetPath: 'docs/alpha.md',
        updateLinks: true,
      });
    });

    const child = await screen.findByRole('treeitem', { name: /child/ });
    const toRoot = makeDataTransfer();
    fireEvent.dragStart(child, { dataTransfer: toRoot });
    const root = document.querySelector('.topaz-tree-root');
    expect(root).not.toBeNull();
    fireEvent.dragOver(root as Element, { dataTransfer: toRoot });
    expect(root).toHaveAttribute('data-drop-target', 'true');
    fireEvent.drop(root as Element, { dataTransfer: toRoot });
    await waitFor(() => {
      expect(mockedMoveNote).toHaveBeenCalledWith('main', {
        path: 'docs/child.md',
        targetPath: 'child.md',
        updateLinks: true,
      });
    });
    expect(onPathMoved).toHaveBeenCalledWith('alpha.md', 'docs/alpha.md');
  });

  it('adds a dropped markdown file to the folder it is dropped on', async () => {
    renderTree();
    const folder = await screen.findByRole('treeitem', { name: /docs/ });
    const file = new File(['# dropped\n'], 'dropped.md', { type: 'text/markdown' });
    const dataTransfer = {
      types: ['Files'],
      files: [file],
      items: [],
      dropEffect: 'none',
    };

    fireEvent.dragOver(folder, { dataTransfer });
    expect(folder).toHaveAttribute('data-drop-target', 'true');
    expect(screen.getByText('drop here')).toBeInTheDocument();

    fireEvent.drop(folder, { dataTransfer });
    await waitFor(() => {
      expect(mockedCreateNote).toHaveBeenCalledWith('main', {
        path: 'docs/dropped.md',
        content: '# dropped\n',
      });
    });
    expect(await screen.findByText('added 1 file to docs')).toBeInTheDocument();
  });

  it('adds a dropped image to the vault root when dropped on the tree background', async () => {
    renderTree();
    await screen.findByRole('tree');
    const file = new File(['png-bytes'], 'chart.png', { type: 'image/png' });
    const dataTransfer = {
      types: ['Files'],
      files: [file],
      items: [],
      dropEffect: 'none',
    };
    const root = document.querySelector('.topaz-tree-root');
    expect(root).not.toBeNull();

    fireEvent.dragOver(root as Element, { dataTransfer });
    expect(root).toHaveAttribute('data-drop-target', 'true');
    fireEvent.drop(root as Element, { dataTransfer });

    await waitFor(() => {
      expect(mockedUploadAttachment).toHaveBeenCalledWith('main', 'chart.png', file);
    });
    expect(
      await screen.findByText('added 1 file to the vault root'),
    ).toBeInTheDocument();
  });

  it('adds a file dropped on a note to that note folder', async () => {
    renderTree('docs/child.md');
    const child = await screen.findByRole('treeitem', { name: /child/ });
    const file = new File(['# sibling\n'], 'sibling.md', { type: 'text/markdown' });
    const dataTransfer = {
      types: ['Files'],
      files: [file],
      items: [],
      dropEffect: 'none',
    };

    fireEvent.drop(child, { dataTransfer });

    await waitFor(() => {
      expect(mockedCreateNote).toHaveBeenCalledWith('main', {
        path: 'docs/sibling.md',
        content: '# sibling\n',
      });
    });
  });

  it('reports unsupported dropped files instead of uploading them', async () => {
    renderTree();
    const folder = await screen.findByRole('treeitem', { name: /docs/ });
    const file = new File(['pdf-bytes'], 'paper.pdf', { type: 'application/pdf' });
    const dataTransfer = {
      types: ['Files'],
      files: [file],
      items: [],
      dropEffect: 'none',
    };

    fireEvent.drop(folder, { dataTransfer });

    expect(
      await screen.findByRole('alert'),
    ).toHaveTextContent(/paper\.pdf \(only \.md notes/);
    expect(mockedCreateNote).not.toHaveBeenCalled();
    expect(mockedUploadAttachment).not.toHaveBeenCalled();
  });

  it('reports a conflict when a dropped file already exists', async () => {
    mockedCreateNote.mockRejectedValueOnce(new Error('already-exists-marker'));
    renderTree();
    const folder = await screen.findByRole('treeitem', { name: /docs/ });
    const file = new File(['# dropped\n'], 'dropped.md', { type: 'text/markdown' });
    const dataTransfer = {
      types: ['Files'],
      files: [file],
      items: [],
      dropEffect: 'none',
    };

    fireEvent.drop(folder, { dataTransfer });

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not add dropped\.md/);
  });
});
