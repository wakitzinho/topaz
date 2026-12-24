import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CreateVaultDialog } from './VaultDialogs';
import { createVault, importVault } from '../lib/api';

vi.mock('../lib/api', () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
    }
  },
  createVault: vi.fn(),
  importVault: vi.fn(),
}));

const mockedCreateVault = vi.mocked(createVault);
const mockedImportVault = vi.mocked(importVault);

beforeEach(() => {
  mockedCreateVault.mockReset();
  mockedImportVault.mockReset();
  mockedCreateVault.mockImplementation(async (name) => ({ name }));
  mockedImportVault.mockImplementation(async (name) => ({ name }));
});

function renderDialog(onCreated = vi.fn()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <CreateVaultDialog onClose={() => undefined} onCreated={onCreated} />
    </QueryClientProvider>,
  );
}

function withRelativePath(file: File, relativePath: string): File {
  Object.defineProperty(file, 'webkitRelativePath', {
    value: relativePath,
    configurable: true,
  });
  return file;
}

function pickFiles(input: HTMLElement, files: File[]) {
  Object.defineProperty(input, 'files', {
    value: files,
    configurable: true,
  });
  fireEvent.change(input);
}

function makeStoredZip(entries: Array<{ path: string; content: string }>): File {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.path);
    const data = encoder.encode(entry.content);

    const local = new Uint8Array(30 + name.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);

    localParts.push(local);
    centralParts.push(central);
    offset += local.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + eocd.length);
  let position = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, position);
    position += part.length;
  }
  return new File([out], 'My Vault.zip', { type: 'application/zip' });
}

describe('CreateVaultDialog', () => {
  it('creates an empty vault when no folder is selected', async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    renderDialog(onCreated);

    await user.type(screen.getByLabelText(/vault name/i), 'notes');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(mockedCreateVault).toHaveBeenCalledWith('notes'));
    expect(mockedImportVault).not.toHaveBeenCalled();
    expect(onCreated).toHaveBeenCalledWith('notes');
  });

  it('imports an existing vault folder chosen from the create dialog', async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    renderDialog(onCreated);

    const file = withRelativePath(
      new File(['# Welcome'], 'welcome.md'),
      'My Vault/welcome.md',
    );
    const folderInput = screen.getByLabelText('choose vault folder');
    pickFiles(folderInput, [file]);

    const importButton = await screen.findByRole('button', {
      name: 'Import vault',
    });
    expect(screen.getByLabelText(/vault name/i)).toHaveValue('My Vault');
    await user.click(importButton);

    await waitFor(() =>
      expect(mockedImportVault).toHaveBeenCalledWith('My Vault', [
        expect.objectContaining({ path: 'welcome.md' }),
      ]),
    );
    expect(mockedCreateVault).not.toHaveBeenCalled();
    expect(onCreated).toHaveBeenCalledWith('My Vault');
  });

  it('imports an Obsidian-style .zip vault export from the create dialog', async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    renderDialog(onCreated);

    const zip = makeStoredZip([
      { path: 'Obsidian Vault/welcome.md', content: '# Welcome' },
      { path: 'Obsidian Vault/docs/child.md', content: '# Child' },
    ]);
    const archiveInput = screen.getByLabelText('choose vault archive');
    pickFiles(archiveInput, [zip]);

    const importButton = await screen.findByRole('button', {
      name: 'Import vault',
    });
    expect(await screen.findByDisplayValue('Obsidian Vault')).toBeInTheDocument();
    await user.click(importButton);

    await waitFor(() =>
      expect(mockedImportVault).toHaveBeenCalledWith('Obsidian Vault', [
        expect.objectContaining({ path: 'welcome.md' }),
        expect.objectContaining({ path: 'docs/child.md' }),
      ]),
    );
    expect(mockedCreateVault).not.toHaveBeenCalled();
    expect(onCreated).toHaveBeenCalledWith('Obsidian Vault');
  });

  it('can remove a selected folder and create an empty vault instead', async () => {
    const user = userEvent.setup();
    renderDialog();

    const file = withRelativePath(
      new File(['# Welcome'], 'welcome.md'),
      'My Vault/welcome.md',
    );
    pickFiles(screen.getByLabelText('choose vault folder'), [file]);

    await screen.findByRole('button', { name: 'Import vault' });
    await user.click(screen.getByRole('button', { name: 'remove selected vault' }));

    expect(await screen.findByRole('button', { name: 'Create' })).toBeInTheDocument();
    const nameInput = screen.getByLabelText(/vault name/i);
    await user.clear(nameInput);
    await user.type(nameInput, 'fresh');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(mockedCreateVault).toHaveBeenCalledWith('fresh'));
    expect(mockedImportVault).not.toHaveBeenCalled();
  });
});
