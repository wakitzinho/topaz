import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { FolderOpen, X } from 'lucide-react';
import { ApiError, createVault, importVault } from '../lib/api';
import {
  collectDroppedFolder,
  folderFromFileList,
} from '../lib/folderImport';
import type { CollectedFolder } from '../lib/folderImport';
import { formatBytes } from '../lib/format';
import { sanitizeVaultName, validateVaultName } from '../lib/vaultName';
import type { Vault, VaultsResponse } from '../lib/types';
import { GemMark } from './GemMark';
import { Modal } from './Modal';

interface VaultDialogProps {
  onClose: () => void;
  onCreated: (name: string) => void;
}

function rememberVault(queryClient: QueryClient, vault: Vault): void {
  queryClient.setQueryData<VaultsResponse>(['vaults'], (old) => {
    const others = (old?.vaults ?? []).filter((item) => item.name !== vault.name);
    return {
      vaults: [...others, vault].sort((a, b) =>
        a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
      ),
    };
  });
  void queryClient.invalidateQueries({ queryKey: ['vaults'] });
}

function vaultErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 413) return 'that folder is larger than the server upload limit';
    if (error.status === 409 || error.status === 403 || error.status === 400) return error.message;
    if (error.status === 500 && error.message !== 'internal server error') return error.message;
  }
  return "couldn't create the vault";
}

export function CreateVaultDialog({ onClose, onCreated }: VaultDialogProps) {
  const [name, setName] = useState('');
  const [touched, setTouched] = useState(false);
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (value: string) => createVault(value),
    onSuccess: (vault) => {
      rememberVault(queryClient, vault);
      onCreated(vault.name);
    },
  });

  const validation = validateVaultName(name);
  const error = mutation.isError
    ? vaultErrorMessage(mutation.error)
    : touched && validation
      ? validation
      : null;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (validation || mutation.isPending) return;
    mutation.mutate(name);
  }

  return (
    <Modal onClose={mutation.isPending ? undefined : onClose} labelledBy="create-vault-title">
      <div className="topaz-dialog-panel">
        <button
          type="button"
          className="topaz-icon-btn absolute right-3 top-3"
          aria-label="close create vault dialog"
          onClick={onClose}
          disabled={mutation.isPending}
        >
          <X size={16} aria-hidden="true" />
        </button>

        <div className="flex items-center gap-3 pr-8">
          <span className="flex-none text-accent">
            <GemMark size={26} />
          </span>
          <div>
            <h2 id="create-vault-title" className="text-[15px] font-semibold text-primary">
              Create new vault
            </h2>
            <p className="text-[12px] text-secondary">
              Create a new Topaz vault under a folder.
            </p>
          </div>
        </div>

        <form className="mt-5" onSubmit={handleSubmit} noValidate>
          <label
            htmlFor="vault-name"
            className="mb-1.5 block text-[11px] font-medium uppercase tracking-[0.08em] text-muted"
          >
            vault name
          </label>
          <input
            id="vault-name"
            className="topaz-input"
            placeholder="my vault"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setTouched(true);
              if (mutation.isError) mutation.reset();
            }}
            disabled={mutation.isPending}
            data-autofocus
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'create-vault-error' : 'create-vault-hint'}
          />
          {error ? (
            <p id="create-vault-error" role="alert" className="mt-2 text-[12px] text-danger">
              {error}
            </p>
          ) : (
            <p id="create-vault-hint" className="mt-2 text-[12px] text-muted">
              A folder with this name will be created in the vaults directory.
            </p>
          )}

          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              className="topaz-btn topaz-btn-ghost h-8"
              onClick={onClose}
              disabled={mutation.isPending}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="topaz-btn topaz-btn-primary h-8 min-w-[92px]"
              disabled={mutation.isPending}
            >
              {mutation.isPending ? 'Creating…' : 'Create'}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}

type Phase = 'idle' | 'scanning' | 'ready';

export function OpenFolderDialog({ onClose, onCreated }: VaultDialogProps) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [selection, setSelection] = useState<CollectedFolder | null>(null);
  const [vaultName, setVaultName] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const scanIdRef = useRef(0);
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (input: { name: string; files: CollectedFolder['files'] }) =>
      importVault(input.name, input.files),
    onSuccess: (vault) => {
      rememberVault(queryClient, vault);
      onCreated(vault.name);
    },
  });

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.webkitdirectory = true;
    input.multiple = true;
  }, []);

  const busy = phase === 'scanning' || mutation.isPending;
  const validation = validateVaultName(vaultName);
  const error = mutation.isError
    ? vaultErrorMessage(mutation.error)
    : localError ?? (touched && validation ? validation : null);

  async function acceptFolder(task: Promise<CollectedFolder>) {
    const scanId = scanIdRef.current + 1;
    scanIdRef.current = scanId;
    mutation.reset();
    setLocalError(null);
    setSelection(null);
    setPhase('scanning');
    try {
      const folder = await task;
      if (scanIdRef.current !== scanId) return;
      setSelection(folder);
      setVaultName(sanitizeVaultName(folder.name));
      setTouched(false);
      setPhase('ready');
    } catch (scanError) {
      if (scanIdRef.current !== scanId) return;
      setPhase('idle');
      setLocalError(
        scanError instanceof Error ? scanError.message : 'could not read that folder',
      );
    }
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;
    const folder = folderFromFileList(files);
    if (!folder) {
      setLocalError('that folder has no files');
      return;
    }
    void acceptFolder(Promise.resolve(folder));
  }

  function handleDrop(event: DragEvent<HTMLButtonElement>) {
    event.preventDefault();
    setDragActive(false);
    if (busy) return;
    const items = Array.from(event.dataTransfer.items ?? []);
    const entries: FileSystemEntry[] = [];
    for (const item of items) {
      if (item.kind !== 'file') continue;
      const entry = item.webkitGetAsEntry();
      if (!entry) {
        setLocalError(
          'your browser can’t read dropped folders; choose a folder instead',
        );
        return;
      }
      entries.push(entry);
    }
    if (entries.length === 0) return;
    if (entries.length > 1) {
      setLocalError('drop one folder at a time');
      return;
    }
    const entry = entries[0];
    if (!entry.isDirectory) {
      setLocalError('drop a folder, not a file');
      return;
    }
    void acceptFolder(collectDroppedFolder(entry));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (!selection || validation || mutation.isPending) return;
    mutation.mutate({ name: vaultName, files: selection.files });
  }

  return (
    <Modal onClose={busy ? undefined : onClose} labelledBy="open-folder-title">
      <div className="topaz-dialog-panel">
        <button
          type="button"
          className="topaz-icon-btn absolute right-3 top-3"
          aria-label="close open folder dialog"
          onClick={onClose}
          disabled={busy}
        >
          <X size={16} aria-hidden="true" />
        </button>

        <div className="flex items-center gap-3 pr-8">
          <span className="flex-none text-accent">
            <GemMark size={26} />
          </span>
          <div>
            <h2 id="open-folder-title" className="text-[15px] font-semibold text-primary">
              Open folder as vault
            </h2>
            <p className="text-[12px] text-secondary">
              Choose an existing folder of Markdown files.
            </p>
          </div>
        </div>

        <input
          ref={inputRef}
          type="file"
          className="hidden"
          onChange={handleInputChange}
          aria-hidden="true"
          tabIndex={-1}
        />

        {phase === 'ready' && selection ? (
          <form className="mt-5" onSubmit={handleSubmit} noValidate>
            <div className="flex items-center gap-3 rounded-[8px] border border-hairline bg-elevated px-3 py-2.5">
              <FolderOpen size={20} aria-hidden="true" className="flex-none text-accent" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-primary">
                  {selection.name}
                </p>
                <p className="text-[11px] text-secondary">
                  {selection.files.length}{' '}
                  {selection.files.length === 1 ? 'file' : 'files'} ·{' '}
                  {formatBytes(selection.totalBytes)}
                </p>
              </div>
              <button
                type="button"
                className="topaz-btn topaz-btn-ghost h-7"
                onClick={() => inputRef.current?.click()}
                disabled={busy}
              >
                change
              </button>
            </div>

            <label
              htmlFor="import-vault-name"
              className="mb-1.5 mt-4 block text-[11px] font-medium uppercase tracking-[0.08em] text-muted"
            >
              vault name
            </label>
            <input
              id="import-vault-name"
              className="topaz-input"
              value={vaultName}
              onChange={(event) => {
                setVaultName(event.target.value);
                setTouched(true);
                if (mutation.isError) mutation.reset();
              }}
              disabled={mutation.isPending}
              autoFocus
              data-autofocus
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'open-folder-error' : 'open-folder-hint'}
            />
            {error ? (
              <p id="open-folder-error" role="alert" className="mt-2 text-[12px] text-danger">
                {error}
              </p>
            ) : (
              <p id="open-folder-hint" className="mt-2 text-[12px] text-muted">
                The folder’s files will be copied into a new vault.
              </p>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="topaz-btn topaz-btn-ghost h-8"
                onClick={onClose}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="topaz-btn topaz-btn-primary h-8 min-w-[104px]"
                disabled={busy}
              >
                {mutation.isPending ? 'Creating…' : 'Create vault'}
              </button>
            </div>
          </form>
        ) : phase === 'scanning' ? (
          <div
            role="status"
            className="mt-5 flex min-h-[170px] flex-col items-center justify-center rounded-[8px] border border-dashed border-line px-4 text-center"
          >
            <p className="text-[13px] text-secondary">reading folder…</p>
          </div>
        ) : (
          <>
            <button
              type="button"
              className={`mt-5 flex min-h-[170px] w-full flex-col items-center justify-center gap-2 rounded-[8px] border border-dashed px-4 py-6 text-center transition-colors duration-150 ${
                dragActive
                  ? 'border-accent bg-selected'
                  : 'border-line-strong hover:border-accent hover:bg-hover'
              }`}
              onClick={() => inputRef.current?.click()}
              onDragEnter={(event) => {
                event.preventDefault();
                if (!busy) setDragActive(true);
              }}
              onDragOver={(event) => {
                event.preventDefault();
                if (busy) return;
                event.dataTransfer.dropEffect = 'copy';
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              disabled={busy}
              data-autofocus
            >
              <span className="pointer-events-none flex flex-col items-center gap-2">
                <FolderOpen size={28} aria-hidden="true" className="text-accent" />
                <span className="text-[13px] font-medium text-primary">
                  drop a folder here
                </span>
                <span className="text-[12px] text-secondary">
                  or click to choose a folder
                </span>
              </span>
            </button>
            {error ? (
              <p role="alert" className="mt-3 text-[12px] text-danger">
                {error}
              </p>
            ) : (
              <p className="mt-3 text-center text-[11px] text-muted">
                Everything in the folder is copied into your Topaz vaults directory.
              </p>
            )}
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                className="topaz-btn topaz-btn-ghost h-8"
                onClick={onClose}
                disabled={busy}
              >
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
