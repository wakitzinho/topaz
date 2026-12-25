import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { createFolder, listFiles } from '../lib/api';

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

beforeEach(() => {
  mockedListFiles.mockReset();
  mockedListFiles.mockResolvedValue({ path: '', entries: [] });
  mockedCreateFolder.mockReset();
  mockedCreateFolder.mockResolvedValue({ path: 'projects/2026' });
});

function renderSidebar(onOpenSettings: () => void = () => undefined) {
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
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Sidebar', () => {
  it('creates a folder from the toolbar dialog', async () => {
    const user = userEvent.setup();
    renderSidebar();
    await user.click(screen.getByRole('button', { name: 'new folder' }));

    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByLabelText('folder name');
    await user.type(input, 'projects/2026');
    await user.click(within(dialog).getByRole('button', { name: 'Create folder' }));

    await waitFor(() => {
      expect(mockedCreateFolder).toHaveBeenCalledWith('main', 'projects/2026');
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('shows a settings button instead of sign out in the footer', async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    renderSidebar(onOpenSettings);
    expect(screen.queryByRole('button', { name: 'sign out' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'settings' }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid folder names before calling the server', async () => {
    const user = userEvent.setup();
    renderSidebar();
    await user.click(screen.getByRole('button', { name: 'new folder' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('folder name'), '../escape');
    await user.click(within(dialog).getByRole('button', { name: 'Create folder' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'that name is not allowed',
    );
    expect(mockedCreateFolder).not.toHaveBeenCalled();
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
});
