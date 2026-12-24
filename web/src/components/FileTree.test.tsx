import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { FileTree } from './FileTree';
import { listFiles } from '../lib/api';
import type { FilesResponse } from '../lib/types';

vi.mock('../lib/api', () => ({
  listFiles: vi.fn(),
}));

const mockedListFiles = vi.mocked(listFiles);

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

function renderTree(activePath: string | null = null) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/v/main']}>
        <FileTree
          vault="main"
          activePath={activePath}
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

beforeEach(() => {
  mockedListFiles.mockReset();
  mockedListFiles.mockImplementation(async (_vault, path = '') => {
    const response = responses[path];
    if (!response) throw new Error(`unexpected path: ${path}`);
    return response;
  });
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
});
