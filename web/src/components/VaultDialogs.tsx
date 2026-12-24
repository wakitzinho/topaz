import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { FolderOpen, Upload, X } from 'lucide-react';
import { ApiError, createVault, importVault } from '../lib/api';
import {
  collectDroppedVault,
  folderFromFileList,
  isZipFile,
  vaultFromFiles,
  vaultFromZipFile,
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

function useVaultImportSource(onAccepted?: (folder: CollectedFolder) => void) {
  const [selection, setSelection] = useState<CollectedFolder | null>(null);
  const [scanning, setScanning] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const scanIdRef = useRef(0);

  async function accept(task: Promise<CollectedFolder | null>) {
    const scanId = scanIdRef.current + 1;
    scanIdRef.current = scanId;
    setLocalError(null);
    setSelection(null);
    setScanning(true);
    try {
      const folder = await task;
      if (scanIdRef.current !== scanId) return;
      if (!folder) {
        setLocalError('that folder has no files');
        return;
      }
      setSelection(folder);
      onAccepted?.(folder);
    } catch (scanError) {
      if (scanIdRef.current !== scanId) return;
      setLocalError(
        scanError instanceof Error ? scanError.message : 'could not read that folder',
      );
    } finally {
      if (scanIdRef.current === scanId) setScanning(false);
    }
  }

  function clear() {
    scanIdRef.current += 1;
    setSelection(null);
    setScanning(false);
    setLocalError(null);
  }

  return { selection, scanning, localError, setLocalError, accept, clear };
}

interface VaultDropzoneProps {
  selection: CollectedFolder | null;
  scanning: boolean;
  disabled: boolean;
  error: string | null;
  compact?: boolean;
  onFolderFiles: (files: File[]) => void;
  onZipFile: (file: File) => void;
  onDropEntries: (entries: FileSystemEntry[]) => void;
  onDropFiles: (files: File[]) => void;
  onClear: () => void;
}

function VaultDropzone({
  selection,
  scanning,
  disabled,
  error,
  compact = false,
  onFolderFiles,
  onZipFile,
  onDropEntries,
  onDropFiles,
  onClear,
}: VaultDropzoneProps) {
  const [dragActive, setDragActive] = useState(false);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = folderInputRef.current;
    if (!input) return;
    input.webkitdirectory = true;
    input.multiple = true;
  }, []);

  const busy = disabled || scanning;
  const zoneHeight = compact ? 'min-h-[112px]' : 'min-h-[170px]';

  function handleFolderChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length > 0) onFolderFiles(files);
  }

  function handleZipChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length > 0) onZipFile(files[0]);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    if (busy) return;

    const items = Array.from(event.dataTransfer.items ?? []);
    const entries: FileSystemEntry[] = [];
    let hasUnreadableItem = false;
    for (const item of items) {
      if (item.kind !== 'file') continue;
      const entry = item.webkitGetAsEntry?.();
      if (!entry) {
        hasUnreadableItem = true;
        break;
      }
      entries.push(entry);
    }
    if (!hasUnreadableItem && entries.length > 0) {
      onDropEntries(entries);
      return;
    }

    const files = Array.from(event.dataTransfer.files ?? []);
    if (files.length > 0) {
      onDropFiles(files);
      return;
    }
    if (hasUnreadableItem) {
      onDropEntries([]);
    }
  }

  if (selection) {
    return (
      <>
        <input
          ref={folderInputRef}
          type="file"
          className="hidden"
          aria-label="choose vault folder"
          onChange={handleFolderChange}
          tabIndex={-1}
        />
        <input
          ref={zipInputRef}
          type="file"
          className="hidden"
          accept=".zip,application/zip,application/x-zip-compressed"
          aria-label="choose vault archive"
          onChange={handleZipChange}
          tabIndex={-1}
        />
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
            onClick={() => folderInputRef.current?.click()}
            disabled={busy}
          >
            change
          </button>
          <button
            type="button"
            className="topaz-btn topaz-btn-ghost h-7"
            onClick={onClear}
            disabled={busy}
            aria-label="remove selected vault"
          >
            remove
          </button>
        </div>
        {error ? (
          <p role="alert" className="mt-2 text-[12px] text-danger">
            {error}
          </p>
        ) : null}
      </>
    );
  }

  return (
    <>
      <input
        ref={folderInputRef}
        type="file"
        className="hidden"
        aria-label="choose vault folder"
        onChange={handleFolderChange}
        tabIndex={-1}
      />
      <input
        ref={zipInputRef}
        type="file"
        className="hidden"
        accept=".zip,application/zip,application/x-zip-compressed"
        aria-label="choose vault archive"
        onChange={handleZipChange}
        tabIndex={-1}
      />

      {scanning ? (
        <div
          role="status"
          className={`flex ${zoneHeight} flex-col items-center justify-center rounded-[8px] border border-dashed border-line px-4 text-center`}
        >
          <p className="text-[13px] text-secondary">reading vault…</p>
        </div>
      ) : (
        <div
          className={`flex ${zoneHeight} w-full flex-col items-center justify-center gap-2 rounded-[8px] border border-dashed px-4 py-5 text-center transition-colors duration-150 ${
            dragActive
              ? 'border-accent bg-selected'
              : 'border-line-strong hover:border-accent'
          }`}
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
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
            setDragActive(false);
          }}
          onDrop={handleDrop}
        >
          <Upload size={26} aria-hidden="true" className="text-accent" />
          <p className="text-[13px] font-medium text-primary">
            drop a vault folder or .zip here
          </p>
          <p className="text-[12px] text-secondary">
            works with existing Obsidian vaults and exports
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              className="topaz-btn topaz-btn-ghost h-7"
              onClick={() => folderInputRef.current?.click()}
              disabled={busy}
              data-autofocus={compact ? '' : undefined}
            >
              choose folder
            </button>
            <button
              type="button"
              className="topaz-btn topaz-btn-ghost h-7"
              onClick={() => zipInputRef.current?.click()}
              disabled={busy}
            >
              choose .zip
            </button>
          </div>
        </div>
      )}

      {error ? (
        <p role="alert" className="mt-2 text-[12px] text-danger">
          {error}
        </p>
      ) : (
        <p className="mt-2 text-[11px] text-muted">
          Everything in the folder or archive is copied into a new vault.
        </p>
      )}
    </>
  );
}

export function CreateVaultDialog({ onClose, onCreated }: VaultDialogProps) {
  const [name, setName] = useState('');
  const [touched, setTouched] = useState(false);
  const queryClient = useQueryClient();
  const source = useVaultImportSource((folder) => {
    setName(sanitizeVaultName(folder.name));
    setTouched(false);
  });

  const mutation = useMutation({
    mutationFn: (input: { name: string; selection: CollectedFolder | null }) =>
      input.selection
        ? importVault(input.name, input.selection.files)
        : createVault(input.name),
    onSuccess: (vault) => {
      rememberVault(queryClient, vault);
      onCreated(vault.name);
    },
  });

  const busy = source.scanning || mutation.isPending;
  const validation = validateVaultName(name);
  const error = mutation.isError
    ? vaultErrorMessage(mutation.error)
    : touched && validation
      ? validation
      : null;

  function resetServerError() {
    if (mutation.isError) mutation.reset();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (validation || busy) return;
    mutation.mutate({ name, selection: source.selection });
  }

  return (
    <Modal onClose={busy ? undefined : onClose} labelledBy="create-vault-title">
      <div className="topaz-dialog-panel">
        <button
          type="button"
          className="topaz-icon-btn absolute right-3 top-3"
          aria-label="close create vault dialog"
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
            <h2 id="create-vault-title" className="text-[15px] font-semibold text-primary">
              Create new vault
            </h2>
            <p className="text-[12px] text-secondary">
              Start empty, or import an existing vault.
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
              resetServerError();
            }}
            disabled={busy}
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
              {source.selection
                ? "The folder's files will be copied into a new vault."
                : 'A folder with this name will be created in the vaults directory.'}
            </p>
          )}

          <div className="mb-1.5 mt-4 flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
              import existing vault
            </span>
            <span className="text-[11px] text-muted">optional</span>
          </div>
          <VaultDropzone
            selection={source.selection}
            scanning={source.scanning}
            disabled={mutation.isPending}
            error={source.localError}
            compact
            onFolderFiles={(files) => {
              resetServerError();
              const folder = folderFromFileList(files);
              void source.accept(Promise.resolve(folder));
            }}
            onZipFile={(file) => {
              resetServerError();
              void source.accept(vaultFromZipFile(file));
            }}
            onDropEntries={(entries) => {
              resetServerError();
              if (entries.length === 0) {
                source.setLocalError(
                  "your browser can't read dropped folders; choose a folder or .zip instead",
                );
                return;
              }
              void source.accept(collectDroppedVault(entries));
            }}
            onDropFiles={(files) => {
              resetServerError();
              if (files.length === 1 && isZipFile(files[0])) {
                void source.accept(vaultFromZipFile(files[0]));
                return;
              }
              void source.accept(Promise.resolve(vaultFromFiles(files)));
            }}
            onClear={() => {
              resetServerError();
              source.clear();
            }}
          />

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
              className="topaz-btn topaz-btn-primary h-8 min-w-[92px]"
              disabled={busy}
            >
              {mutation.isPending
                ? source.selection
                  ? 'Importing…'
                  : 'Creating…'
                : source.selection
                  ? 'Import vault'
                  : 'Create'}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}

export function OpenFolderDialog({ onClose, onCreated }: VaultDialogProps) {
  const [vaultName, setVaultName] = useState('');
  const [touched, setTouched] = useState(false);
  const queryClient = useQueryClient();
  const source = useVaultImportSource((folder) => {
    setVaultName(sanitizeVaultName(folder.name));
    setTouched(false);
  });

  const mutation = useMutation({
    mutationFn: (input: { name: string; files: CollectedFolder['files'] }) =>
      importVault(input.name, input.files),
    onSuccess: (vault) => {
      rememberVault(queryClient, vault);
      onCreated(vault.name);
    },
  });

  const busy = source.scanning || mutation.isPending;
  const validation = validateVaultName(vaultName);
  const error = mutation.isError
    ? vaultErrorMessage(mutation.error)
    : touched && validation
      ? validation
      : null;

  function resetServerError() {
    if (mutation.isError) mutation.reset();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (!source.selection || validation || busy) return;
    mutation.mutate({ name: vaultName, files: source.selection.files });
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
              Choose an existing folder or .zip of Markdown files.
            </p>
          </div>
        </div>

        <div className="mt-5">
          <VaultDropzone
            selection={source.selection}
            scanning={source.scanning}
            disabled={mutation.isPending}
            error={source.localError}
            onFolderFiles={(files) => {
              resetServerError();
              const folder = folderFromFileList(files);
              void source.accept(Promise.resolve(folder));
            }}
            onZipFile={(file) => {
              resetServerError();
              void source.accept(vaultFromZipFile(file));
            }}
            onDropEntries={(entries) => {
              resetServerError();
              if (entries.length === 0) {
                source.setLocalError(
                  "your browser can't read dropped folders; choose a folder or .zip instead",
                );
                return;
              }
              void source.accept(collectDroppedVault(entries));
            }}
            onDropFiles={(files) => {
              resetServerError();
              if (files.length === 1 && isZipFile(files[0])) {
                void source.accept(vaultFromZipFile(files[0]));
                return;
              }
              void source.accept(Promise.resolve(vaultFromFiles(files)));
            }}
            onClear={() => {
              resetServerError();
              source.clear();
            }}
          />
        </div>

        {source.selection ? (
          <form onSubmit={handleSubmit} noValidate>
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
                resetServerError();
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
        ) : (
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
        )}
      </div>
    </Modal>
  );
}
