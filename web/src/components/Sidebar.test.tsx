import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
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
  createNote: vi.fn(),
  moveNote: vi.fn(),
  logout: vi.fn(),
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

function renderSidebar() {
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
});
