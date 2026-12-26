import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { Ribbon } from './Ribbon';

vi.mock('../lib/api', () => ({
  logout: vi.fn(async () => ({ authenticated: false })),
}));

function renderRibbon(
  overrides: Partial<Parameters<typeof Ribbon>[0]> = {},
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props = {
    sidebarOpen: true,
    graphOpen: false,
    creatingCanvas: false,
    onToggleSidebar: vi.fn(),
    onOpenQuickSwitcher: vi.fn(),
    onOpenGraph: vi.fn(),
    onCreateCanvas: vi.fn(),
    ...overrides,
  };
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/v/main']}>
        <Ribbon {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...utils, props };
}

describe('Ribbon', () => {
  it('has the app logo and sidebar toggle', () => {
    renderRibbon({ sidebarOpen: true });
    expect(screen.getByRole('button', { name: 'all vaults' })).toHaveClass('topaz-logo-btn');
    expect(screen.getByRole('button', { name: 'toggle file sidebar' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('wires the quick switcher, graph view and new canvas buttons', async () => {
    const user = userEvent.setup();
    const { props } = renderRibbon({ graphOpen: true });
    expect(screen.getByRole('button', { name: 'open in graph view' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await user.click(screen.getByRole('button', { name: 'quick switcher' }));
    expect(props.onOpenQuickSwitcher).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'open in graph view' }));
    expect(props.onOpenGraph).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'new canvas' }));
    expect(props.onCreateCanvas).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'toggle file sidebar' }));
    expect(props.onToggleSidebar).toHaveBeenCalledTimes(1);
  });
});
