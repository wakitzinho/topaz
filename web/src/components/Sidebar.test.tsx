import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { createFolder, listFiles, renameFolder } from '../lib/api';
import { useBookmarkStore } from '../lib/bookmarks';

vi.mock('../lib/api', () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  },
  listFiles: vi.fn(),
  createFolder: vi.fn(),
  createCanvas: vi.fn(),
  renameFolder: vi.fn(),
  copyNote: vi.fn(),
  deleteNote: vi.fn(),
  deleteAttachment: vi.fn(),
  createNote: vi.fn(),
  uploadAttachment: vi.fn(),
  moveNote: vi.fn(),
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
}));

const mockedListFiles = vi.mocked(listFiles);
const mockedCreateFolder = vi.mocked(createFolder);
const mockedRenameFolder = vi.mocked(renameFolder);

beforeEach(() => {
  mockedListFiles.mockReset();
  mockedListFiles.mockResolvedValue({ path: '', entries: [] });
  mockedCreateFolder.mockReset();
  mockedCreateFolder.mockResolvedValue({ path: 'projects/2026' });
  mockedRenameFolder.mockReset();
  useBookmarkStore.setState({ byVault: {} });
});

function renderSidebar(
  onOpenSettings: () => void = () => undefined,
  onOpenSearch: () => void = () => undefined,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/v/main']}>
        <Sidebar
          vault="main"
          vaults={[{ name: 'main' }]}
          open
          width={260}
          activePath={null}
          onOpenNote={() => undefined}
          onPathMoved={() => undefined}
          onCreateNote={() => undefined}
          creating={false}
          createError={null}
          onToggleSidebar={() => undefined}
          onOpenSettings={onOpenSettings}
          onOpenSearch={onOpenSearch}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Sidebar', () => {
  it('uses the glowing logo button when the mini sidebar is off', () => {
    renderSidebar();
    expect(screen.getByRole('button', { name: 'all vaults' })).toHaveClass('topaz-logo-btn');
  });

  it('creates a folder from the toolbar and starts inline rename in the tree', async () => {
    const user = userEvent.setup();
    let created = false;
    mockedListFiles.mockImplementation(async () => ({
      path: '',
      entries: created ? [{ name: 'untitled', path: 'untitled', kind: 'folder' }] : [],
    }));
    mockedCreateFolder.mockImplementation(async (_vault, path) => {
      created = true;
      return { path };
    });

    renderSidebar();
    await user.click(screen.getByRole('button', { name: 'new folder' }));

    await waitFor(() => {
      expect(mockedCreateFolder).toHaveBeenCalledWith('main', 'untitled');
    });
    const input = await screen.findByLabelText('rename untitled');
    expect(input).toHaveValue('untitled');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows a settings button instead of sign out in the footer', async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    renderSidebar(onOpenSettings);
    expect(screen.queryByRole('button', { name: 'sign out' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'settings' }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('opens the vault selection screen from the manage vaults button', async () => {
    const user = userEvent.setup();
    function LocationProbe() {
      const location = useLocation();
      return (
        <output data-testid="location">
          {location.pathname}:{JSON.stringify(location.state)}
        </output>
      );
    }
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/v/main']}>
          <Sidebar
            vault="main"
            vaults={[{ name: 'main' }]}
            open
            width={260}
            activePath={null}
            onOpenNote={() => undefined}
            onPathMoved={() => undefined}
            onCreateNote={() => undefined}
            creating={false}
            createError={null}
            onToggleSidebar={() => undefined}
            onOpenSettings={() => undefined}
            onOpenSearch={() => undefined}
          />
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'switch vault' }));
    await user.click(screen.getByRole('menuitem', { name: 'manage vaults' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/:{"showPicker":true}');
  });

  it('switches vault from the vault switcher menu', async () => {
    const user = userEvent.setup();
    function LocationProbe() {
      const location = useLocation();
      return <output data-testid="location">{location.pathname}</output>;
    }
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/v/main']}>
          <Sidebar
            vault="main"
            vaults={[{ name: 'main' }, { name: 'second' }]}
            open
            width={260}
            activePath={null}
            onOpenNote={() => undefined}
            onPathMoved={() => undefined}
            onCreateNote={() => undefined}
            creating={false}
            createError={null}
            onToggleSidebar={() => undefined}
            onOpenSettings={() => undefined}
            onOpenSearch={() => undefined}
          />
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'switch vault' }));
    expect(screen.getByRole('menuitem', { name: 'main' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await user.click(screen.getByRole('menuitem', { name: 'second' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/v/second');
  });

  it('validates an inline folder rename without calling the server', async () => {
    const user = userEvent.setup();
    mockedListFiles.mockResolvedValue({
      path: '',
      entries: [{ name: 'untitled', path: 'untitled', kind: 'folder' }],
    });
    mockedCreateFolder.mockImplementation(async (_vault, path) => ({ path }));

    renderSidebar();
    await user.click(screen.getByRole('button', { name: 'new folder' }));
    const input = await screen.findByLabelText('rename untitled');
    await user.clear(input);
    await user.type(input, '.hidden');
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'names cannot start with a dot',
    );
    expect(mockedRenameFolder).not.toHaveBeenCalled();
  });

  it('swallows OS file drops outside the tree instead of navigating', async () => {
    renderSidebar();
    const toolbarButton = await screen.findByRole('button', { name: 'new note' });
    const file = new File(['# hi\n'], 'hi.md', { type: 'text/markdown' });
    const dataTransfer = {
      types: ['Files'],
      files: [file],
      items: [],
      dropEffect: 'none',
    };

    // fireEvent returns false when the handler calls preventDefault.
    expect(fireEvent.dragOver(toolbarButton, { dataTransfer })).toBe(false);
    expect(fireEvent.drop(toolbarButton, { dataTransfer })).toBe(false);
  });

  it('opens the vault search popup from the toolbar', async () => {
    const user = userEvent.setup();
    const onOpenSearch = vi.fn();
    renderSidebar(() => undefined, onOpenSearch);
    await user.click(screen.getByRole('button', { name: 'search vault' }));
    expect(onOpenSearch).toHaveBeenCalledTimes(1);
  });

  it('filters the tree to bookmarked files', async () => {
    const user = userEvent.setup();
    mockedListFiles.mockResolvedValue({
      path: '',
      entries: [
        { name: 'Alpha.md', path: 'Alpha.md', kind: 'note' },
        { name: 'Beta.md', path: 'Beta.md', kind: 'note' },
      ],
    });
    useBookmarkStore.getState().toggleBookmark('main', 'Beta.md');
    renderSidebar();

    expect(await screen.findByRole('treeitem', { name: 'Alpha' })).toBeInTheDocument();
    const filter = screen.getByRole('button', { name: 'show bookmarked files' });
    await user.click(filter);
    expect(filter).toHaveAttribute('aria-pressed', 'true');

    expect(await screen.findByRole('tree', { name: 'bookmarked files' })).toBeInTheDocument();
    expect(screen.getByRole('treeitem', { name: /Beta/ })).toBeInTheDocument();
    expect(screen.queryByRole('treeitem', { name: 'Alpha' })).not.toBeInTheDocument();
  });
});
