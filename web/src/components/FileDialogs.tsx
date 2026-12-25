import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Folder, FolderOpen, X } from 'lucide-react';
import { createFolder, fileOperationErrorMessage } from '../lib/api';
import { invalidateVaultFiles } from '../lib/hooks';
import {
  canvasName,
  canvasTitleFromPath,
  fileName,
  isCanvasPath,
  joinVaultPath,
  markdownName,
  noteTitleFromPath,
  parentDir,
  replaceFileName,
  validateEntryName,
  validateFolderPathInput,
} from '../lib/routes';
import { collectFolders } from '../lib/vaultTree';
import { Modal } from './Modal';

function DialogCloseButton({
  label,
  onClose,
  disabled,
}: {
  label: string;
  onClose: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="topaz-icon-btn absolute right-3 top-3"
      aria-label={label}
      onClick={onClose}
      disabled={disabled}
    >
      <X size={16} aria-hidden="true" />
    </button>
  );
}

interface RenameDialogProps {
  path: string;
  onMove: (from: string, to: string) => Promise<void>;
  onClose: () => void;
}

export function RenameDialog({ path, onMove, onClose }: RenameDialogProps) {
  const canvas = isCanvasPath(path);
  const [name, setName] = useState(() =>
    canvas ? canvasTitleFromPath(path) : noteTitleFromPath(path),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dir = parentDir(path);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateEntryName(canvas ? name.trim().replace(/\.canvas$/i, '') : name);
    if (validation) {
      setError(validation);
      return;
    }
    const nextName = canvas ? canvasName(name.trim()) : markdownName(name.trim());
    if (nextName === fileName(path)) {
      setError('name is unchanged');
      return;
    }
    const targetPath = replaceFileName(path, nextName);
    if (targetPath === path) {
      setError('name is unchanged');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onMove(path, targetPath);
      onClose();
    } catch (err) {
      setError(fileOperationErrorMessage(err, 'could not rename file'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal onClose={submitting ? undefined : onClose} labelledBy="rename-file-title">
      <div className="topaz-dialog-panel">
        <DialogCloseButton
          label="close rename dialog"
          onClose={onClose}
          disabled={submitting}
        />
        <h2 id="rename-file-title" className="pr-8 text-[15px] font-semibold text-primary">
          {canvas ? 'Rename canvas' : 'Rename file'}
        </h2>
        <p className="mt-1 text-[12px] text-secondary">
          {dir ? `In ${dir}` : 'In the vault root'}
        </p>
        <form className="mt-5" onSubmit={handleSubmit} noValidate>
          <label
            htmlFor="rename-file-input"
            className="mb-1.5 block text-[11px] font-medium uppercase tracking-[0.08em] text-muted"
          >
            new name
          </label>
          <input
            id="rename-file-input"
            className="topaz-input"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
            disabled={submitting}
            data-autofocus
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'rename-file-error' : undefined}
          />
          {error ? (
            <p id="rename-file-error" role="alert" className="mt-2 text-[12px] text-danger">
              {error}
            </p>
          ) : null}
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              className="topaz-btn topaz-btn-ghost h-8"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="topaz-btn topaz-btn-primary h-8 min-w-[82px]"
              disabled={submitting}
            >
              {submitting ? 'Renaming…' : 'Rename'}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}

interface MoveDialogProps {
  vault: string;
  path: string;
  onMove: (from: string, to: string) => Promise<void>;
  onClose: () => void;
}

export function MoveDialog({ vault, path, onMove, onClose }: MoveDialogProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currentDir = parentDir(path);

  const foldersQuery = useQuery({
    queryKey: ['folders', vault],
    queryFn: () => collectFolders(vault),
    retry: false,
  });

  const destinations = useMemo(() => {
    const folders = (foldersQuery.data ?? []).filter((folder) => folder !== currentDir);
    return currentDir === '' ? folders : ['', ...folders];
  }, [currentDir, foldersQuery.data]);

  const destination =
    selected !== null && destinations.includes(selected)
      ? selected
      : destinations.length === 0
        ? null
        : currentDir !== '' && destinations.includes('')
          ? ''
          : destinations[0];

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (destination === null) return;
    const targetPath = joinVaultPath(destination, fileName(path));
    if (targetPath === path) {
      setError('file is already in that folder');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onMove(path, targetPath);
      onClose();
    } catch (err) {
      setError(fileOperationErrorMessage(err, 'could not move file'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal onClose={submitting ? undefined : onClose} labelledBy="move-file-title">
      <div className="topaz-dialog-panel">
        <DialogCloseButton
          label="close move dialog"
          onClose={onClose}
          disabled={submitting}
        />
        <h2 id="move-file-title" className="pr-8 text-[15px] font-semibold text-primary">
          Move file to
        </h2>
        <p className="mt-1 text-[12px] text-secondary">
          Choose a destination folder for {fileName(path)}.
        </p>
        <form className="mt-5" onSubmit={handleSubmit}>
          {foldersQuery.isPending ? (
            <p role="status" className="py-4 text-center text-[12px] text-muted">
              reading folders…
            </p>
          ) : foldersQuery.isError ? (
            <p role="alert" className="py-4 text-center text-[12px] text-danger">
              couldn't load folders
            </p>
          ) : destinations.length === 0 ? (
            <p className="py-4 text-center text-[12px] text-muted">
              there are no other folders yet
            </p>
          ) : (
            <div
              role="listbox"
              aria-label="destination folders"
              className="topaz-scroll max-h-[240px] space-y-1 overflow-y-auto rounded-md border border-hairline bg-app p-1.5"
            >
              {destinations.map((folder, index) => {
                const isSelected = destination === folder;
                return (
                  <button
                    key={folder === '' ? '__root__' : folder}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className="topaz-move-option"
                    onClick={() => {
                      setSelected(folder);
                      setError(null);
                    }}
                    data-autofocus={index === 0 ? '' : undefined}
                    disabled={submitting}
                  >
                    {folder === '' ? (
                      <FolderOpen size={15} aria-hidden="true" className="flex-none" />
                    ) : (
                      <Folder size={15} aria-hidden="true" className="flex-none" />
                    )}
                    <span className="min-w-0 flex-1 truncate text-left">
                      {folder === '' ? 'vault root' : folder}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {error ? (
            <p role="alert" className="mt-2 text-[12px] text-danger">
              {error}
            </p>
          ) : null}
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              className="topaz-btn topaz-btn-ghost h-8"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="topaz-btn topaz-btn-primary h-8 min-w-[82px]"
              disabled={submitting || destination === null}
            >
              {submitting ? 'Moving…' : 'Move'}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}

interface DeleteNoteDialogProps {
  path: string;
  deleteMode?: 'trash' | 'permanent';
  /** 'note' by default; pictures reuse this dialog with their own label. */
  kindLabel?: string;
  onDelete: (path: string) => Promise<void>;
  onClose: () => void;
}

export function DeleteNoteDialog({
  path,
  deleteMode,
  kindLabel = 'note',
  onDelete,
  onClose,
}: DeleteNoteDialogProps) {
  const toTrash = deleteMode === 'trash';
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await onDelete(path);
      onClose();
    } catch (err) {
      setError(fileOperationErrorMessage(err, `could not delete ${kindLabel}`));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal onClose={submitting ? undefined : onClose} labelledBy="delete-note-title">
      <div className="topaz-dialog-panel">
        <DialogCloseButton
          label="close delete dialog"
          onClose={onClose}
          disabled={submitting}
        />
        <h2 id="delete-note-title" className="pr-8 text-[15px] font-semibold text-primary">
          Delete {kindLabel}
        </h2>
        <p className="mt-1 text-[12px] text-secondary">
          {toTrash
            ? `Delete ${fileName(path)}? It moves to .topaz/trash inside the vault and can be restored from disk.`
            : `Delete ${fileName(path)}? This permanently removes the file from the vault and cannot be undone.`}
        </p>
        <form className="mt-5" onSubmit={handleSubmit} noValidate>
          {error ? (
            <p role="alert" className="mb-3 text-[12px] text-danger">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="topaz-btn topaz-btn-ghost h-8"
              onClick={onClose}
              disabled={submitting}
              data-autofocus
            >
              Cancel
            </button>
            <button
              type="submit"
              className="topaz-btn topaz-btn-danger h-8 min-w-[82px]"
              disabled={submitting}
            >
              {submitting ? 'Deleting…' : 'Delete'}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}

interface NewFolderDialogProps {
  vault: string;
  /** Optional parent folder the new folder is created inside ('' = vault root). */
  parent?: string;
  onClose: () => void;
}

export function NewFolderDialog({ vault, parent = '', onClose }: NewFolderDialogProps) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateFolderPathInput(value);
    if (validation) {
      setError(validation);
      return;
    }
    const targetPath = joinVaultPath(parent, value.trim());
    setSubmitting(true);
    setError(null);
    try {
      await createFolder(vault, targetPath);
      invalidateVaultFiles(queryClient, vault);
      void queryClient.invalidateQueries({ queryKey: ['folders', vault] });
      onClose();
    } catch (err) {
      setError(fileOperationErrorMessage(err, 'could not create folder'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal onClose={submitting ? undefined : onClose} labelledBy="new-folder-title">
      <div className="topaz-dialog-panel">
        <DialogCloseButton
          label="close new folder dialog"
          onClose={onClose}
          disabled={submitting}
        />
        <h2 id="new-folder-title" className="pr-8 text-[15px] font-semibold text-primary">
          New folder
        </h2>
        <p className="mt-1 text-[12px] text-secondary">
          {parent ? `Create a folder inside ${parent}.` : 'Create a folder inside this vault.'}
        </p>
        <form className="mt-5" onSubmit={handleSubmit} noValidate>
          <label
            htmlFor="new-folder-input"
            className="mb-1.5 block text-[11px] font-medium uppercase tracking-[0.08em] text-muted"
          >
            folder name
          </label>
          <input
            id="new-folder-input"
            className="topaz-input"
            placeholder={parent ? 'folder name' : 'projects'}
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setError(null);
            }}
            disabled={submitting}
            data-autofocus
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'new-folder-error' : 'new-folder-hint'}
          />
          {error ? (
            <p id="new-folder-error" role="alert" className="mt-2 text-[12px] text-danger">
              {error}
            </p>
          ) : (
            <p id="new-folder-hint" className="mt-2 text-[12px] text-muted">
              {parent
                ? `This folder is created inside ${parent}.`
                : 'Use / to nest folders, for example projects/2026.'}
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              className="topaz-btn topaz-btn-ghost h-8"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="topaz-btn topaz-btn-primary h-8 min-w-[92px]"
              disabled={submitting}
            >
              {submitting ? 'Creating…' : 'Create folder'}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
