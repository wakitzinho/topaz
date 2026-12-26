import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { VaultSearchDialog } from './VaultSearchDialog';
import { searchVault } from '../lib/api';

vi.mock('../lib/api', () => ({
  searchVault: vi.fn(),
}));

const mockedSearch = vi.mocked(searchVault);

beforeEach(() => {
  mockedSearch.mockReset();
  mockedSearch.mockResolvedValue({
    results: [
      {
        path: 'notes/Lighthouse.md',
        title: 'Lighthouse',
        snippet: '',
        filenameMatch: true,
      },
      {
        path: 'Alpha.md',
        title: 'Alpha',
        snippet: 'The golden lighthouse keeps watch.',
        filenameMatch: false,
      },
    ],
  });
});

function renderDialog(onSelect: (path: string) => void = () => undefined) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <VaultSearchDialog vault="main" onClose={() => undefined} onSelect={onSelect} />
    </QueryClientProvider>,
  );
}

describe('VaultSearchDialog', () => {
  it('searches filenames and document words, then opens the selected file', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderDialog(onSelect);

    const input = screen.getByRole('textbox', { name: 'search vault' });
    await user.type(input, 'lighthouse');

    await waitFor(() => expect(mockedSearch).toHaveBeenCalledWith('main', 'lighthouse'));
    expect(await screen.findByText('The golden lighthouse keeps watch.')).toBeInTheDocument();

    await user.keyboard('{ArrowDown}{Enter}');
    expect(onSelect).toHaveBeenCalledWith('Alpha.md');
  });

  it('opens the first result on Enter', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderDialog(onSelect);

    await user.type(screen.getByRole('textbox', { name: 'search vault' }), 'light');
    const option = await screen.findByRole('option', { name: /Lighthouse/ });
    await user.click(option);
    expect(onSelect).toHaveBeenCalledWith('notes/Lighthouse.md');
  });
});
