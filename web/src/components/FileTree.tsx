import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DragEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Bookmark,
  ChevronRight,
  Copy,
  FolderInput,
  FolderPlus,
  Image as ImageIcon,
  LayoutGrid,
  PenLine,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  ApiError,
  createCanvas,
  createFolder,
  createNote,
  fileOperationErrorMessage,
  listFiles,
} from '../lib/api';
import { isImagePath } from '../lib/attachments';
import { useBookmarkStore } from '../lib/bookmarks';
import { collectDroppedFiles, uploadDroppedFiles } from '../lib/dropFiles';
import {
  invalidateVaultFiles,
  useCopyNote,
  useDeleteAttachment,
  useDeleteNote,
  useMoveNote,
  useRenameFolder,
  useVaultSettings,
} from '../lib/hooks';
import {
  canvasTitleFromPath,
  displayEntryName,
  fileName,
  isCanvasPath,
  joinVaultPath,
  noteRoute,
  noteTitleFromPath,
  parentDir,
  replaceFileName,
  untitledFolderName,
  validateEntryName,
} from '../lib/routes';
import type { FileEntry } from '../lib/types';
import { collectVaultFiles } from '../lib/vaultTree';
import { EmptyState } from './EmptyState';
import { DeleteNoteDialog, MoveDialog } from './FileDialogs';

interface FileTreeProps {
  vault: string;
  activePath: string | null;
  onCreateNote: () => void;
  creating: boolean;
  onOpenNote?: (path: string, newTab?: boolean) => void;
  onPathMoved?: (from: string, to: string) => void;
  onPathDeleted?: (path: string) => void;
  bookmarkedOnly?: boolean;
  /** Path to put into inline rename mode, e.g. a note created outside the tree. */
  renamePath?: string | null;
  onRenamePathHandled?: () => void;
  /** Incrementing token that asks the tree to create a root folder inline. */
  createFolderSignal?: number;
}

const EMPTY_BOOKMARKS: string[] = [];

interface ContextMenuState {
  path: string;
  x: number;
  y: number;
}

type TreeMenuState =
  | ({ kind: 'file' } & ContextMenuState)
  | { kind: 'create'; folder: string; x: number; y: number };

interface FileDialogState {
  type: 'move' | 'delete';
  path: string;
}

interface TreeHandlers {
  onOpenNote: (path: string, newTab?: boolean) => void;
  onStartRename: (path: string) => void;
  onContextMenu: (path: string, event: ReactMouseEvent<HTMLElement>) => void;
  onFolderContextMenu: (folder: string, event: ReactMouseEvent<HTMLElement>) => void;
  onDragStart: (path: string, event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
}

/** Filename stem shown while editing a note or canvas in the tree. */
function inlineRenameStem(path: string): string {
  return isCanvasPath(path) ? canvasTitleFromPath(path) : noteTitleFromPath(path);
}

function dropFolderFromEvent(event: DragEvent<HTMLElement>): string {
  const target = event.target;
  if (!(target instanceof Element)) return '';
  const holder = target.closest<HTMLElement>('[data-drop-folder]');
  return holder?.dataset.dropFolder ?? '';
}

function hasFileDrag(event: DragEvent, draggingPath: string | null): boolean {
  if (draggingPath) return true;
  const types = event.dataTransfer?.types;
  if (!types) return false;
  const list = Array.from(types);
  return list.includes('application/x-topaz-path') || list.includes('Files');
}

function hasExternalFileDrag(event: DragEvent, draggingPath: string | null): boolean {
  if (draggingPath) return false;
  const types = event.dataTransfer?.types;
  return types ? Array.from(types).includes('Files') : false;
}

interface OperationMessage {
  tone: 'error' | 'success';
  text: string;
}

function readDraggedPath(event: DragEvent, fallback: string | null): string | null {
  const data = event.dataTransfer;
  if (data) {
    const custom = data.getData('application/x-topaz-path');
    if (custom) return custom;
    const plain = data.getData('text/plain');
    if (plain) return plain;
  }
  return fallback;
}

export function FileTree({
  vault,
  activePath,
  onCreateNote,
  creating,
  onOpenNote,
  onPathMoved,
  onPathDeleted,
  bookmarkedOnly = false,
  renamePath = null,
  onRenamePathHandled,
  createFolderSignal = 0,
}: FileTreeProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const rootQuery = useQuery({
    queryKey: ['files', vault, ''],
    queryFn: () => listFiles(vault, ''),
    retry: false,
  });

  const bookmarkedPaths = useBookmarkStore(
    (state) => state.byVault[vault] ?? EMPTY_BOOKMARKS,
  );
  const toggleBookmark = useBookmarkStore((state) => state.toggleBookmark);
  const bookmarkedSet = useMemo(() => new Set(bookmarkedPaths), [bookmarkedPaths]);
  const allFilesQuery = useQuery({
    queryKey: ['all-notes', vault],
    queryFn: () => collectVaultFiles(vault),
    enabled: bookmarkedOnly,
    retry: false,
    staleTime: 10_000,
  });
  const bookmarkedEntries = useMemo(
    () => (allFilesQuery.data ?? []).filter((entry) => bookmarkedSet.has(entry.path)),
    [allFilesQuery.data, bookmarkedSet],
  );

  const moveMutation = useMoveNote(vault, onPathMoved, activePath);
  const renameFolderMutation = useRenameFolder(vault, onPathMoved, activePath);
  const copyMutation = useCopyNote(vault);
  const deleteMutation = useDeleteNote(vault, onPathDeleted);
  const deleteAttachmentMutation = useDeleteAttachment(vault, onPathDeleted);
  const settingsQuery = useVaultSettings(vault);
  const confirmBeforeDelete = settingsQuery.data?.files.confirmBeforeDelete ?? true;
  const deleteMode = settingsQuery.data?.files.deleteMode ?? 'trash';

  const [menu, setMenu] = useState<TreeMenuState | null>(null);
  const [dialog, setDialog] = useState<FileDialogState | null>(null);
  const [draggingPath, setDraggingPath] = useState<string | null>(null);
  const dragPathRef = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [externalDrag, setExternalDrag] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [operationMessage, setOperationMessage] = useState<OperationMessage | null>(null);
  const [localRenamePath, setInlineRenamePath] = useState<string | null>(null);
  const inlineRenamePath = localRenamePath ?? renamePath;
  const createFolderSignalRef = useRef(createFolderSignal);

  const setOperationError = useCallback((message: string | null) => {
    setOperationMessage(message === null ? null : { tone: 'error', text: message });
  }, []);

  const closeMenu = useCallback(() => setMenu(null), []);

  const openNote = useCallback(
    (path: string, newTab = false) => {
      if (onOpenNote) {
        onOpenNote(path, newTab);
      } else {
        navigate(noteRoute(vault, path));
      }
    },
    [navigate, onOpenNote, vault],
  );

  const moveFile = useCallback(
    async (from: string, to: string) => {
      setOperationError(null);
      await moveMutation.mutateAsync({ from, to });
    },
    [moveMutation, setOperationError],
  );

  const createNoteInFolder = useCallback(
    async (folder: string) => {
      setOperationError(null);
      try {
        const inlineTitle = settingsQuery.data?.editor.inlineTitle ?? true;
        for (let index = 1; index <= 20; index += 1) {
          const target = joinVaultPath(
            folder,
            index <= 1 ? 'untitled.md' : `untitled-${index}.md`,
          );
          try {
            const note = await createNote(vault, {
              path: target,
              content: inlineTitle ? `# ${noteTitleFromPath(target)}\n` : '',
            });
            queryClient.setQueryData(['note', vault, note.path], note);
            invalidateVaultFiles(queryClient, vault);
            setInlineRenamePath(note.path);
            openNote(note.path);
            return;
          } catch (error) {
            if (error instanceof ApiError && error.status === 409) continue;
            throw error;
          }
        }
        throw new Error('no free untitled name');
      } catch (error) {
        setOperationError(fileOperationErrorMessage(error, 'could not create note'));
      }
    },
    [openNote, queryClient, setOperationError, settingsQuery.data, vault],
  );

  const createCanvasInFolder = useCallback(
    async (folder: string) => {
      setOperationError(null);
      try {
        const created = await createCanvas(vault, folder);
        invalidateVaultFiles(queryClient, vault);
        setInlineRenamePath(created.path);
        openNote(created.path);
      } catch (error) {
        setOperationError(fileOperationErrorMessage(error, 'could not create canvas'));
      }
    },
    [openNote, queryClient, setOperationError, vault],
  );

  const createFolderInFolder = useCallback(
    async (folder: string) => {
      setOperationError(null);
      try {
        for (let index = 1; index <= 20; index += 1) {
          const target = joinVaultPath(folder, untitledFolderName(index));
          try {
            const created = await createFolder(vault, target);
            invalidateVaultFiles(queryClient, vault);
            setInlineRenamePath(created.path);
            return;
          } catch (error) {
            if (error instanceof ApiError && error.status === 409) continue;
            throw error;
          }
        }
        throw new Error('no free untitled name');
      } catch (error) {
        setOperationError(fileOperationErrorMessage(error, 'could not create folder'));
      }
    },
    [queryClient, setOperationError, vault],
  );

  const startInlineRename = useCallback((path: string) => {
    setInlineRenamePath(path);
  }, []);

  useEffect(() => {
    if (createFolderSignal === createFolderSignalRef.current) return;
    createFolderSignalRef.current = createFolderSignal;
    void createFolderInFolder('');
  }, [createFolderInFolder, createFolderSignal]);

  const commitInlineRename = useCallback(
    async (fromPath: string, value: string, kind: FileEntry['kind']) => {
      if (inlineRenamePath !== fromPath) return;
      setInlineRenamePath(null);
      onRenamePathHandled?.();
      const trimmed = value.trim();
      if (!trimmed) return;
      if (kind === 'folder') {
        const validation = validateEntryName(trimmed);
        if (validation) {
          setOperationError(validation);
          return;
        }
        const target = replaceFileName(fromPath, trimmed);
        if (target === fromPath) return;
        try {
          await renameFolderMutation.mutateAsync({ from: fromPath, to: target });
        } catch (error) {
          setOperationError(fileOperationErrorMessage(error, 'could not rename folder'));
        }
        return;
      }
      const name = fileName(fromPath);
      const canvas = isCanvasPath(name);
      const extension = canvas
        ? name.slice(-7)
        : name.toLowerCase().endsWith('.md')
          ? name.slice(-3)
          : '';
      const stem =
        extension && trimmed.toLowerCase().endsWith(extension.toLowerCase())
          ? trimmed.slice(0, -extension.length)
          : trimmed;
      const validation = validateEntryName(stem);
      if (validation) {
        setOperationError(validation);
        return;
      }
      const target = replaceFileName(fromPath, `${stem}${extension}`);
      if (target === fromPath) return;
      try {
        await moveMutation.mutateAsync({ from: fromPath, to: target });
      } catch (error) {
        setOperationError(fileOperationErrorMessage(error, 'could not rename file'));
      }
    },
    [inlineRenamePath, moveMutation, onRenamePathHandled, renameFolderMutation, setOperationError],
  );

  const cancelInlineRename = useCallback(() => {
    setInlineRenamePath(null);
    onRenamePathHandled?.();
  }, [onRenamePathHandled]);

  const dropMove = useCallback(
    async (path: string, destination: string) => {
      if (isImagePath(path)) {
        setOperationError('pictures cannot be moved yet');
        return;
      }
      const target = joinVaultPath(destination, fileName(path));
      if (target === path) return;
      try {
        await moveMutation.mutateAsync({ from: path, to: target });
      } catch (error) {
        setOperationError(fileOperationErrorMessage(error, 'could not move file'));
      }
    },
    [moveMutation, setOperationError],
  );

  const copyFile = useCallback(
    async (path: string) => {
      setOperationError(null);
      try {
        await copyMutation.mutateAsync(path);
      } catch (error) {
        setOperationError(fileOperationErrorMessage(error, 'could not copy file'));
      }
    },
    [copyMutation, setOperationError],
  );

  const deleteFile = useCallback(
    async (path: string) => {
      setOperationError(null);
      if (isImagePath(path)) {
        await deleteAttachmentMutation.mutateAsync({ path });
      } else {
        await deleteMutation.mutateAsync({ path });
      }
    },
    [deleteAttachmentMutation, deleteMutation, setOperationError],
  );

  const handlers = useMemo<TreeHandlers>(
    () => ({
      onOpenNote: openNote,
      onStartRename: startInlineRename,
      onContextMenu: (path, event) => {
        event.preventDefault();
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        const x = event.clientX || rect.left + 16;
        const y = event.clientY || rect.bottom;
        setMenu({ kind: 'file', path, x, y });
      },
      onFolderContextMenu: (folder, event) => {
        event.preventDefault();
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        const x = event.clientX || rect.left + 16;
        const y = event.clientY || rect.bottom;
        setMenu({ kind: 'create', folder, x, y });
      },
      onDragStart: (path, event) => {
        setOperationError(null);
        dragPathRef.current = path;
        setDraggingPath(path);
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', path);
          event.dataTransfer.setData('application/x-topaz-path', path);
        }
      },
      onDragEnd: () => {
        dragPathRef.current = null;
        setDraggingPath(null);
        setDropTarget(null);
        setExternalDrag(false);
      },
    }),
    [openNote, setOperationError, startInlineRename],
  );

  const handleExternalDrop = useCallback(
    async (dataTransfer: DataTransfer | null, destination: string) => {
      setOperationMessage(null);
      setUploading(true);
      try {
        const dropped = await collectDroppedFiles(dataTransfer);
        if (dropped.length === 0) {
          setOperationMessage({ tone: 'error', text: 'could not read the dropped files' });
          return;
        }
        const result = await uploadDroppedFiles(vault, destination, dropped);
        if (result.added.length > 0) {
          invalidateVaultFiles(queryClient, vault);
        }
        const where = destination ? `to ${destination}` : 'to the vault root';
        const addedText =
          result.added.length === 1
            ? `added 1 file ${where}`
            : `added ${result.added.length} files ${where}`;
        if (result.failures.length > 0) {
          const text =
            result.added.length > 0
              ? `${addedText} · ${result.failures.join(' · ')}`
              : result.failures.join(' · ');
          setOperationMessage({ tone: 'error', text });
        } else {
          setOperationMessage({ tone: 'success', text: addedText });
        }
      } catch (error) {
        setOperationError(fileOperationErrorMessage(error, 'could not add dropped files'));
      } finally {
        setUploading(false);
      }
    },
    [queryClient, setOperationError, vault],
  );

  const handleTreeDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!hasFileDrag(event, dragPathRef.current)) return;
      event.preventDefault();
      const external = hasExternalFileDrag(event, dragPathRef.current);
      if (event.dataTransfer) event.dataTransfer.dropEffect = external ? 'copy' : 'move';
      setExternalDrag(external);
      const target = dropFolderFromEvent(event);
      setDropTarget((current) => (current === target ? current : target));
    },
    [],
  );

  const handleTreeDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDropTarget(null);
    setExternalDrag(false);
  }, []);

  const handleTreeDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const destination = dropFolderFromEvent(event);
      const dataTransfer = event.dataTransfer;
      const internalPath = dragPathRef.current;
      const isExternal =
        !internalPath &&
        ((dataTransfer?.files?.length ?? 0) > 0 ||
          hasExternalFileDrag(event, internalPath));
      dragPathRef.current = null;
      setDropTarget(null);
      setDraggingPath(null);
      setExternalDrag(false);
      if (isExternal) {
        void handleExternalDrop(dataTransfer, destination);
        return;
      }
      const dragged = readDraggedPath(event, internalPath);
      if (dragged) void dropMove(dragged, destination);
    },
    [dropMove, handleExternalDrop],
  );

  const dragActive = Boolean(draggingPath || externalDrag);

  if (rootQuery.isPending) {
    return (
      <div
        className="topaz-tree-root"
        data-drag-active={dragActive ? 'true' : 'false'}
        data-external-drag={externalDrag ? 'true' : 'false'}
        data-drop-target={dragActive && dropTarget === '' ? 'true' : 'false'}
        onDragEnter={handleTreeDragOver}
        onDragOver={handleTreeDragOver}
        onDragLeave={handleTreeDragLeave}
        onDrop={handleTreeDrop}
      >
        <div role="status" className="px-4 py-3 text-[12px] text-muted">
          loading files…
        </div>
      </div>
    );
  }

  if (rootQuery.isError) {
    return (
      <div
        className="topaz-tree-root"
        data-drag-active={dragActive ? 'true' : 'false'}
        data-external-drag={externalDrag ? 'true' : 'false'}
        data-drop-target={dragActive && dropTarget === '' ? 'true' : 'false'}
        onDragEnter={handleTreeDragOver}
        onDragOver={handleTreeDragOver}
        onDragLeave={handleTreeDragLeave}
        onDrop={handleTreeDrop}
      >
        <EmptyState
          compact
          title="couldn't load files"
          description="check the server connection."
          action={
            <button
              type="button"
              className="topaz-btn topaz-btn-ghost"
              onClick={() => rootQuery.refetch()}
            >
              retry
            </button>
          }
        />
      </div>
    );
  }

  const entries = rootQuery.data?.entries ?? [];

  return (
    <div
      className="topaz-tree-root"
      data-drag-active={dragActive ? 'true' : 'false'}
      data-external-drag={externalDrag ? 'true' : 'false'}
      data-drop-target={dragActive && dropTarget === '' ? 'true' : 'false'}
      onDragEnter={handleTreeDragOver}
      onDragOver={handleTreeDragOver}
      onDragLeave={handleTreeDragLeave}
      onDrop={handleTreeDrop}
      onContextMenu={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest('[role="treeitem"]')) return;
        event.preventDefault();
        setMenu({ kind: 'create', folder: '', x: event.clientX, y: event.clientY });
      }}
    >
      {uploading ? (
        <div
          role="status"
          className="mx-1 mb-1 rounded-md border border-hairline bg-elevated px-2 py-1.5 text-[11px] text-muted"
        >
          adding dropped files…
        </div>
      ) : null}

      {operationMessage?.tone === 'error' ? (
        <div
          role="alert"
          className="mx-1 mb-1 flex items-start gap-1.5 rounded-md border border-hairline bg-elevated px-2 py-1.5 text-[11px] text-danger"
        >
          <span className="min-w-0 flex-1">{operationMessage.text}</span>
          <button
            type="button"
            className="flex-none text-muted hover:text-primary"
            aria-label="dismiss error"
            onClick={() => setOperationMessage(null)}
          >
            ×
          </button>
        </div>
      ) : operationMessage?.tone === 'success' ? (
        <div
          role="status"
          className="mx-1 mb-1 flex items-start gap-1.5 rounded-md border border-hairline bg-elevated px-2 py-1.5 text-[11px] text-success"
        >
          <span className="min-w-0 flex-1">{operationMessage.text}</span>
          <button
            type="button"
            className="flex-none text-muted hover:text-primary"
            aria-label="dismiss message"
            onClick={() => setOperationMessage(null)}
          >
            ×
          </button>
        </div>
      ) : null}

      {bookmarkedOnly ? (
        allFilesQuery.isPending ? (
          <div role="status" className="px-4 py-3 text-[12px] text-muted">
            loading bookmarks…
          </div>
        ) : allFilesQuery.isError ? (
          <EmptyState
            compact
            title="couldn't load bookmarks"
            description="check the server connection."
            action={
              <button
                type="button"
                className="topaz-btn topaz-btn-ghost"
                onClick={() => allFilesQuery.refetch()}
              >
                retry
              </button>
            }
          />
        ) : bookmarkedEntries.length === 0 ? (
          <EmptyState
            compact
            title="no bookmarks yet"
            description="right-click a file and choose bookmark to pin it here."
          />
        ) : (
          <ul role="tree" aria-label="bookmarked files" className="relative pb-1">
            {bookmarkedEntries.map((entry) => (
              <NoteRow
                key={entry.path}
                entry={entry}
                depth={0}
                activePath={activePath}
                draggingPath={draggingPath}
                bookmarked
                handlers={handlers}
                inlineRenamePath={inlineRenamePath}
                onInlineRenameCommit={commitInlineRename}
                onInlineRenameCancel={cancelInlineRename}
              />
            ))}
          </ul>
        )
      ) : entries.length === 0 ? (
        <EmptyState
          compact
          title="no notes yet"
          description="drop .md files or images here, or create your first markdown note."
          action={
            <button
              type="button"
              className="topaz-btn topaz-btn-primary"
              onClick={onCreateNote}
              disabled={creating}
            >
              new note
            </button>
          }
        />
      ) : (
        <TreeLevel
          vault={vault}
          entries={entries}
          depth={0}
          activePath={activePath}
          draggingPath={draggingPath}
          externalDrag={externalDrag}
          dropTarget={dropTarget}
          bookmarkedSet={bookmarkedSet}
          handlers={handlers}
          inlineRenamePath={inlineRenamePath}
          onInlineRenameCommit={commitInlineRename}
          onInlineRenameCancel={cancelInlineRename}
          revealPath={inlineRenamePath}
        />
      )}

      {menu?.kind === 'file' ? (
        <FileContextMenu
          menu={menu}
          bookmarked={bookmarkedSet.has(menu.path)}
          onClose={closeMenu}
          onOpenNewTab={() => {
            const path = menu.path;
            closeMenu();
            openNote(path, true);
          }}
          onRename={() => {
            const path = menu.path;
            closeMenu();
            startInlineRename(path);
          }}
          onCopy={() => {
            const path = menu.path;
            closeMenu();
            void copyFile(path);
          }}
          onMove={() => {
            const path = menu.path;
            closeMenu();
            setDialog({ type: 'move', path });
          }}
          onDelete={() => {
            const path = menu.path;
            closeMenu();
            if (confirmBeforeDelete) {
              setDialog({ type: 'delete', path });
            } else {
              void deleteFile(path).catch((error) =>
                setOperationError(
                  fileOperationErrorMessage(
                    error,
                    `could not delete ${isImagePath(path) ? 'picture' : isCanvasPath(path) ? 'canvas' : 'note'}`,
                  ),
                ),
              );
            }
          }}
          onToggleBookmark={() => {
            toggleBookmark(vault, menu.path);
            closeMenu();
          }}
        />
      ) : menu?.kind === 'create' ? (
        <CreationContextMenu
          folder={menu.folder}
          x={menu.x}
          y={menu.y}
          onClose={closeMenu}
          onRename={
            menu.folder
              ? () => {
                  const folder = menu.folder;
                  closeMenu();
                  startInlineRename(folder);
                }
              : undefined
          }
          onNewNote={(folder) => {
            closeMenu();
            void createNoteInFolder(folder);
          }}
          onNewFolder={(folder) => {
            closeMenu();
            void createFolderInFolder(folder);
          }}
          onNewCanvas={(folder) => {
            closeMenu();
            void createCanvasInFolder(folder);
          }}
        />
      ) : null}

      {dialog?.type === 'move' ? (
        <MoveDialog
          vault={vault}
          path={dialog.path}
          onMove={moveFile}
          onClose={() => setDialog(null)}
        />
      ) : null}

      {dialog?.type === 'delete' ? (
        <DeleteNoteDialog
          path={dialog.path}
          deleteMode={deleteMode}
          kindLabel={
            isImagePath(dialog.path)
              ? 'picture'
              : isCanvasPath(dialog.path)
                ? 'canvas'
                : 'note'
          }
          onDelete={deleteFile}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}

interface FileContextMenuProps {
  menu: ContextMenuState;
  bookmarked: boolean;
  onClose: () => void;
  onOpenNewTab: () => void;
  onRename: () => void;
  onCopy: () => void;
  onMove: () => void;
  onDelete: () => void;
  onToggleBookmark: () => void;
}

interface ContextMenuShellProps {
  label: string;
  x: number;
  y: number;
  estimatedHeight?: number;
  onClose: () => void;
  children: ReactNode;
}

function ContextMenuShell({
  label,
  x,
  y,
  estimatedHeight = 250,
  onClose,
  children,
}: ContextMenuShellProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const first = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]');
    first?.focus({ preventScroll: true });
    const handlePointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled)',
      ) ?? [],
    );
    if (items.length === 0) return;
    const activeIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    const nextIndex =
      event.key === 'ArrowDown'
        ? (activeIndex + 1) % items.length
        : (activeIndex - 1 + items.length) % items.length;
    items[nextIndex]?.focus();
  }

  const left = Math.max(8, Math.min(x, window.innerWidth - 232));
  const top = Math.max(8, Math.min(y, window.innerHeight - estimatedHeight));

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={label}
      className="topaz-context-menu"
      style={{ left, top }}
      onKeyDown={handleMenuKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      {children}
    </div>,
    document.body,
  );
}

function FileContextMenu({
  menu,
  bookmarked,
  onClose,
  onOpenNewTab,
  onRename,
  onCopy,
  onMove,
  onDelete,
  onToggleBookmark,
}: FileContextMenuProps) {
  const attachment = isImagePath(menu.path);
  const canvas = isCanvasPath(menu.path);

  return (
    <ContextMenuShell
      label={`file actions for ${fileName(menu.path)}`}
      x={menu.x}
      y={menu.y}
      onClose={onClose}
    >
      <button type="button" role="menuitem" className="topaz-menu-item" onClick={onOpenNewTab}>
        <Plus size={15} aria-hidden="true" />
        open file in new tab
      </button>
      {!attachment ? (
        <>
          <button type="button" role="menuitem" className="topaz-menu-item" onClick={onRename}>
            <PenLine size={15} aria-hidden="true" />
            rename
          </button>
          <button type="button" role="menuitem" className="topaz-menu-item" onClick={onCopy}>
            <Copy size={15} aria-hidden="true" />
            make a copy
          </button>
          <button type="button" role="menuitem" className="topaz-menu-item" onClick={onMove}>
            <FolderInput size={15} aria-hidden="true" />
            move file to
          </button>
          <div className="topaz-menu-separator" role="separator" />
        </>
      ) : null}
      <button type="button" role="menuitem" className="topaz-menu-item" onClick={onToggleBookmark}>
        <Bookmark
          size={15}
          aria-hidden="true"
          fill={bookmarked ? 'currentColor' : 'none'}
        />
        {bookmarked ? 'remove bookmark' : 'bookmark'}
      </button>
      <div className="topaz-menu-separator" role="separator" />
      <button
        type="button"
        role="menuitem"
        className="topaz-menu-item topaz-menu-item-danger"
        onClick={onDelete}
      >
        <Trash2 size={15} aria-hidden="true" />
        {attachment ? 'delete picture' : canvas ? 'delete canvas' : 'delete note'}
      </button>
    </ContextMenuShell>
  );
}

interface CreationContextMenuProps {
  folder: string;
  x: number;
  y: number;
  onClose: () => void;
  onRename?: () => void;
  onNewNote: (folder: string) => void;
  onNewFolder: (folder: string) => void;
  onNewCanvas: (folder: string) => void;
}

function CreationContextMenu({
  folder,
  x,
  y,
  onClose,
  onRename,
  onNewNote,
  onNewFolder,
  onNewCanvas,
}: CreationContextMenuProps) {
  return (
    <ContextMenuShell
      label={folder ? `folder actions for ${folder}` : 'create in vault root'}
      x={x}
      y={y}
      estimatedHeight={onRename ? 172 : 130}
      onClose={onClose}
    >
      {onRename ? (
        <>
          <button
            type="button"
            role="menuitem"
            className="topaz-menu-item"
            onClick={onRename}
          >
            <PenLine size={15} aria-hidden="true" />
            rename
          </button>
          <div className="topaz-menu-separator" role="separator" />
        </>
      ) : null}
      <button
        type="button"
        role="menuitem"
        className="topaz-menu-item"
        onClick={() => onNewNote(folder)}
      >
        <PenLine size={15} aria-hidden="true" />
        new note
      </button>
      <button
        type="button"
        role="menuitem"
        className="topaz-menu-item"
        onClick={() => onNewFolder(folder)}
      >
        <FolderPlus size={15} aria-hidden="true" />
        new folder
      </button>
      <button
        type="button"
        role="menuitem"
        className="topaz-menu-item"
        onClick={() => onNewCanvas(folder)}
      >
        <LayoutGrid size={15} aria-hidden="true" />
        new canvas
      </button>
    </ContextMenuShell>
  );
}

interface TreeLevelProps {
  vault: string;
  entries: FileEntry[];
  depth: number;
  activePath: string | null;
  draggingPath: string | null;
  externalDrag: boolean;
  dropTarget: string | null;
  bookmarkedSet: Set<string>;
  handlers: TreeHandlers;
  inlineRenamePath: string | null;
  onInlineRenameCommit: (path: string, value: string, kind: FileEntry['kind']) => void;
  onInlineRenameCancel: () => void;
  revealPath: string | null;
}

function TreeLevel({
  vault,
  entries,
  depth,
  activePath,
  draggingPath,
  externalDrag,
  dropTarget,
  bookmarkedSet,
  handlers,
  inlineRenamePath,
  onInlineRenameCommit,
  onInlineRenameCancel,
  revealPath,
}: TreeLevelProps) {
  return (
    <ul
      role={depth === 0 ? 'tree' : 'group'}
      aria-label={depth === 0 ? 'files' : undefined}
      className="relative pb-1"
    >
      {depth > 0 ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-1 top-0 w-px bg-[var(--border-hairline)]"
          style={{ left: `${18 + (depth - 1) * 16}px` }}
        />
      ) : null}
      {entries.map((entry) => {
        if (entry.kind === 'folder') {
          return (
            <FolderRow
              key={entry.path}
              vault={vault}
              entry={entry}
              depth={depth}
              activePath={activePath}
              draggingPath={draggingPath}
              externalDrag={externalDrag}
              dropTarget={dropTarget}
              bookmarkedSet={bookmarkedSet}
              handlers={handlers}
              inlineRenamePath={inlineRenamePath}
              onInlineRenameCommit={onInlineRenameCommit}
              onInlineRenameCancel={onInlineRenameCancel}
              revealPath={revealPath}
            />
          );
        }
        return (
          <NoteRow
            key={entry.path}
            entry={entry}
            depth={depth}
            activePath={activePath}
            draggingPath={draggingPath}
            bookmarked={bookmarkedSet.has(entry.path)}
            handlers={handlers}
            inlineRenamePath={inlineRenamePath}
            onInlineRenameCommit={onInlineRenameCommit}
            onInlineRenameCancel={onInlineRenameCancel}
          />
        );
      })}
    </ul>
  );
}

interface FolderRowProps {
  vault: string;
  entry: FileEntry;
  depth: number;
  activePath: string | null;
  draggingPath: string | null;
  externalDrag: boolean;
  dropTarget: string | null;
  bookmarkedSet: Set<string>;
  handlers: TreeHandlers;
  inlineRenamePath: string | null;
  onInlineRenameCommit: (path: string, value: string, kind: FileEntry['kind']) => void;
  onInlineRenameCancel: () => void;
  revealPath: string | null;
}

function FolderRow({
  vault,
  entry,
  depth,
  activePath,
  draggingPath,
  externalDrag,
  dropTarget,
  bookmarkedSet,
  handlers,
  inlineRenamePath,
  onInlineRenameCommit,
  onInlineRenameCancel,
  revealPath,
}: FolderRowProps) {
  const containsActive = Boolean(
    activePath && (activePath === entry.path || activePath.startsWith(`${entry.path}/`)),
  );
  const containsReveal = Boolean(revealPath && revealPath.startsWith(`${entry.path}/`));
  const renaming = inlineRenamePath === entry.path;
  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const open = containsReveal || (manualOpen ?? containsActive);
  const childQuery = useQuery({
    queryKey: ['files', vault, entry.path],
    queryFn: () => listFiles(vault, entry.path),
    enabled: open,
    retry: false,
  });

  return (
    <li role="none" data-drop-folder={entry.path}>
      <div
        role="treeitem"
        tabIndex={0}
        aria-expanded={open}
        aria-level={depth + 1}
        aria-selected={false}
        draggable={false}
        data-drop-folder={entry.path}
        data-drop-target={dropTarget === entry.path ? 'true' : undefined}
        onClick={() => {
          if (renaming) return;
          setManualOpen(!open);
        }}
        onKeyDown={(event) => {
          if (renaming) return;
          if (event.key === 'F2') {
            event.preventDefault();
            handlers.onStartRename(entry.path);
          } else if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            setManualOpen(!open);
          }
        }}
        onContextMenu={(event) => handlers.onFolderContextMenu(entry.path, event)}
        className="topaz-tree-row gap-1"
        style={{ paddingLeft: `${10 + depth * 16}px` }}
      >
        <ChevronRight
          size={14}
          aria-hidden="true"
          className={`flex-none text-muted transition-transform duration-150 ${
            open ? 'rotate-90' : ''
          }`}
        />
        {renaming ? (
          <InlineRenameInput
            path={entry.path}
            initialName={entry.name}
            kind="folder"
            onCommit={onInlineRenameCommit}
            onCancel={onInlineRenameCancel}
          />
        ) : (
          <span className="min-w-0 flex-1 truncate text-left">{entry.name}</span>
        )}
        {(draggingPath || externalDrag) && dropTarget === entry.path ? (
          <span className="topaz-drop-hint">
            {externalDrag && !draggingPath ? 'drop here' : 'move here'}
          </span>
        ) : null}
      </div>

      {open ? (
        childQuery.isPending ? (
          <div
            role="status"
            className="py-1 text-[11px] text-muted"
            style={{ paddingLeft: `${28 + (depth + 1) * 16}px` }}
          >
            loading…
          </div>
        ) : childQuery.isError ? (
          <div
            role="alert"
            className="py-1 text-[11px] text-danger"
            style={{ paddingLeft: `${28 + (depth + 1) * 16}px` }}
          >
            couldn't load folder
          </div>
        ) : (childQuery.data?.entries.length ?? 0) === 0 ? (
          <div
            className="py-1 text-[11px] text-muted"
            style={{ paddingLeft: `${28 + (depth + 1) * 16}px` }}
          >
            empty folder
          </div>
        ) : (
          <TreeLevel
            vault={vault}
            entries={childQuery.data?.entries ?? []}
            depth={depth + 1}
            activePath={activePath}
            draggingPath={draggingPath}
            externalDrag={externalDrag}
            dropTarget={dropTarget}
            bookmarkedSet={bookmarkedSet}
            handlers={handlers}
            inlineRenamePath={inlineRenamePath}
            onInlineRenameCommit={onInlineRenameCommit}
            onInlineRenameCancel={onInlineRenameCancel}
            revealPath={revealPath}
          />
        )
      ) : null}
    </li>
  );
}

interface NoteRowProps {
  entry: FileEntry;
  depth: number;
  activePath: string | null;
  draggingPath: string | null;
  bookmarked: boolean;
  handlers: TreeHandlers;
  inlineRenamePath: string | null;
  onInlineRenameCommit: (path: string, value: string, kind: FileEntry['kind']) => void;
  onInlineRenameCancel: () => void;
}

function InlineRenameInput({
  path,
  initialName,
  kind,
  onCommit,
  onCancel,
}: {
  path: string;
  initialName: string;
  kind: FileEntry['kind'];
  onCommit: (path: string, value: string, kind: FileEntry['kind']) => void;
  onCancel: () => void;
}) {
  const doneRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  const commit = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onCommit(path, inputRef.current?.value ?? '', kind);
  };

  const cancel = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onCancel();
  };

  return (
    <input
      ref={inputRef}
      className="topaz-tree-inline-input"
      aria-label={`rename ${initialName}`}
      defaultValue={initialName}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onBlur={commit}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          cancel();
        }
      }}
    />
  );
}

function NoteRow({
  entry,
  depth,
  activePath,
  draggingPath,
  bookmarked,
  handlers,
  inlineRenamePath,
  onInlineRenameCommit,
  onInlineRenameCancel,
}: NoteRowProps) {
  const active = activePath === entry.path;
  const attachment = entry.kind === 'attachment';
  const renaming = inlineRenamePath === entry.path;

  return (
    <li role="none">
      <div
        role="treeitem"
        tabIndex={0}
        aria-level={depth + 1}
        aria-selected={active}
        draggable={!renaming}
        data-kind={entry.kind}
        data-drop-folder={parentDir(entry.path)}
        data-dragging={draggingPath === entry.path ? 'true' : undefined}
        onClick={() => {
          if (renaming) return;
          handlers.onOpenNote(entry.path);
        }}
        onKeyDown={(event) => {
          if (renaming) return;
          if (event.key === 'F2') {
            if (attachment) return;
            event.preventDefault();
            handlers.onStartRename(entry.path);
          } else if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            handlers.onOpenNote(entry.path);
          }
        }}
        onContextMenu={(event) => handlers.onContextMenu(entry.path, event)}
        onDragStart={
          renaming ? undefined : (event) => handlers.onDragStart(entry.path, event)
        }
        onDragEnd={renaming ? undefined : handlers.onDragEnd}
        className="topaz-tree-row"
        style={{ paddingLeft: `${28 + depth * 16}px` }}
      >
        {attachment ? (
          <ImageIcon size={13} aria-hidden="true" className="flex-none text-muted" />
        ) : null}
        {renaming ? (
          <InlineRenameInput
            path={entry.path}
            initialName={inlineRenameStem(entry.path)}
            kind={entry.kind}
            onCommit={onInlineRenameCommit}
            onCancel={onInlineRenameCancel}
          />
        ) : (
          <span className="min-w-0 flex-1 truncate text-left">{displayEntryName(entry)}</span>
        )}
        {bookmarked ? (
          <span role="img" aria-label="bookmarked" className="topaz-tree-bookmark">
            <Bookmark size={12} aria-hidden="true" fill="currentColor" />
          </span>
        ) : null}
      </div>
    </li>
  );
}
