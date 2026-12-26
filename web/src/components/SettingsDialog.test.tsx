import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { SettingsDialog } from './SettingsDialog';
import { getSettings, putSettings } from '../lib/api';

vi.mock('../lib/api', () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  },
  getSettings: vi.fn(),
  putSettings: vi.fn(),
  uploadFont: vi.fn(),
  deleteFont: vi.fn(),
  logout: vi.fn(async () => ({ authenticated: false })),
}));

const mockedGetSettings = vi.mocked(getSettings);
const mockedPutSettings = vi.mocked(putSettings);

const DEFAULTS = {
  appearance: { accent: '#e8a33d', fontFamily: 'Inter', fontSize: 16, showMiniSidebar: true },
  editor: { inlineTitle: true, spellcheck: true, readableLineLength: true },
  files: {
    startup: 'vault-picker' as const,
    focusNewTabs: true,
    updateLinks: true,
    confirmBeforeDelete: true,
    deleteMode: 'trash' as const,
  },
  customFonts: [],
};

beforeEach(() => {
  mockedGetSettings.mockReset();
  mockedGetSettings.mockResolvedValue(structuredClone(DEFAULTS));
  mockedPutSettings.mockReset();
  mockedPutSettings.mockImplementation(async (_vault: string, settings: unknown) => settings as never);
});

function renderDialog() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <SettingsDialog vault="main" onClose={() => undefined} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('SettingsDialog', () => {
  it('shows sign out and the future updater placeholder under general', async () => {
    renderDialog();
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('button', { name: /sign out/ })).toBeInTheDocument();
    expect(within(dialog).getByText(/self-hosted docker/)).toBeInTheDocument();
  });

  it('appearance tab has the HSV picker, font presets and 16px default size', async () => {
    const user = userEvent.setup();
    renderDialog();
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('button', { name: 'appearance' }));

    expect(
      within(dialog).getByRole('slider', { name: 'accent saturation and brightness' }),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('slider', { name: 'accent hue' })).toBeInTheDocument();
    expect(within(dialog).getByLabelText('accent hex value')).toHaveValue('#e8a33d');
    expect(within(dialog).getByLabelText('editor font')).toBeInTheDocument();
    for (const label of ['Inter', 'Roboto', 'Open Sans', 'Source Serif 4', 'JetBrains Mono']) {
      expect(within(dialog).getByRole('option', { name: label })).toBeInTheDocument();
    }
    expect(within(dialog).getByLabelText('font size')).toHaveValue('16');
    expect(within(dialog).getByText(/the quick brown fox/)).toBeInTheDocument();
    expect(within(dialog).getByRole('switch', { name: 'mini sidebar' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('appearance tab toggles the mini sidebar and saves to vault settings', async () => {
    const user = userEvent.setup();
    renderDialog();
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('button', { name: 'appearance' }));

    const toggle = within(dialog).getByRole('switch', { name: 'mini sidebar' });
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    await waitFor(() => expect(mockedPutSettings).toHaveBeenCalled());
    const [, saved] = mockedPutSettings.mock.calls.at(-1) ?? [];
    expect((saved as typeof DEFAULTS).appearance.showMiniSidebar).toBe(false);
  });

  it('editor tab toggles inline title and saves to the vault settings', async () => {
    const user = userEvent.setup();
    renderDialog();
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('button', { name: 'editor' }));

    const toggle = within(dialog).getByRole('switch', { name: 'inline title' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    await waitFor(() => expect(mockedPutSettings).toHaveBeenCalled());
    const [, saved] = mockedPutSettings.mock.calls.at(-1) ?? [];
    expect((saved as typeof DEFAULTS).editor.inlineTitle).toBe(false);
  });

  it('files tab offers startup modes and trash/permanent delete', async () => {
    const user = userEvent.setup();
    renderDialog();
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('button', { name: 'files' }));

    const startup = within(dialog).getByLabelText('default file to open');
    expect(within(startup as HTMLElement).getByRole('option', { name: 'last opened note' })).toBeInTheDocument();
    expect(
      within(startup as HTMLElement).getByRole('option', { name: 'vault selection screen' }),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/move to \.topaz\/trash/)).toBeInTheDocument();
    expect(within(dialog).getByText(/permanently delete/)).toBeInTheDocument();
    expect(within(dialog).getByRole('switch', { name: 'confirm before deleting files' })).toBeInTheDocument();
    expect(
      within(dialog).getByRole('switch', { name: 'automatically update internal links' }),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('switch', { name: 'always focus new tabs' })).toBeInTheDocument();
  });
});
