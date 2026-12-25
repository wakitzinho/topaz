import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DragEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Bookmark,
  ChevronRight,
  Copy,
  FolderInput,
  Image as ImageIcon,
  PenLine,
  Plus,
  Trash2,
} from 'lucide-react';
import { fileOperationErrorMessage, listFiles } from '../lib/api';
import { isImagePath } from '../lib/attachments';
import { useBookmarkStore } from '../lib/bookmarks';
import { collectDroppedFiles, uploadDroppedFiles } from '../lib/dropFiles';
import {
  invalidateVaultFiles,
  useCopyNote,
  useDeleteAttachment,
  useDeleteNote,
  useMoveNote,
  useVaultSettings,
} from '../lib/hooks';
import {
  displayEntryName,
  fileName,
  joinVaultPath,
  noteRoute,
  parentDir,
} from '../lib/routes';
import type { FileEntry } from '../lib/types';
import { EmptyState } from './EmptyState';
import { DeleteNoteDialog, MoveDialog, RenameDialog } from './FileDialogs';

interface FileTreeProps {
  vault: string;
  activePath: string | null;
  onCreateNote: () => void;
  creating: boolean;
  onOpenNote?: (path: string, newTab?: boolean) => void;
  onPathMoved?: (from: string, to: string) => void;
  onPathDeleted?: (path: string) => void;
}

const EMPTY_BOOKMARKS: string[] = [];

interface ContextMenuState {
  path: string;
  x: number;
  y: number;
}

interface FileDialogState {
  type: 'rename' | 'move' | 'delete';
  path: string;
}

interface TreeHandlers {
  onOpenNote: (path: string, newTab?: boolean) => void;
  onContextMenu: (path: string, event: ReactMouseEvent<HTMLElement>) => void;
  onDragStart: (path: string, event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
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

  const moveMutation = useMoveNote(vault, onPathMoved, activePath);
  const copyMutation = useCopyNote(vault);
  const deleteMutation = useDeleteNote(vault, onPathDeleted);
  const deleteAttachmentMutation = useDeleteAttachment(vault, onPathDeleted);
  const settingsQuery = useVaultSettings(vault);
  const confirmBeforeDelete = settingsQuery.data?.files.confirmBeforeDelete ?? true;
  const deleteMode = settingsQuery.data?.files.deleteMode ?? 'trash';

  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [dialog, setDialog] = useState<FileDialogState | null>(null);
  const [draggingPath, setDraggingPath] = useState<string | null>(null);
  const dragPathRef = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [externalDrag, setExternalDrag] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [operationMessage, setOperationMessage] = useState<OperationMessage | null>(null);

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

  const dropMove = useCallback(
    async (path: string, destination: string) => {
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
      onContextMenu: (path, event) => {
        event.preventDefault();
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        const x = event.clientX || rect.left + 16;
        const y = event.clientY || rect.bottom;
        setMenu({ path, x, y });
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
    [openNote, setOperationError],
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

      {entries.length === 0 ? (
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
        />
      )}

      {menu ? (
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
            setDialog({ type: 'rename', path });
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
                    `could not delete ${isImagePath(path) ? 'picture' : 'note'}`,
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
      ) : null}

      {dialog?.type === 'rename' ? (
        <RenameDialog
          path={dialog.path}
          onMove={moveFile}
          onClose={() => setDialog(null)}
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
          kindLabel={isImagePath(dialog.path) ? 'picture' : 'note'}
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

  const attachment = isImagePath(menu.path);
  const left = Math.max(8, Math.min(menu.x, window.innerWidth - 232));
  const top = Math.max(8, Math.min(menu.y, window.innerHeight - 250));

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={`file actions for ${fileName(menu.path)}`}
      className="topaz-context-menu"
      style={{ left, top }}
      onKeyDown={handleMenuKeyDown}
      onContextMenu={(event) => event.preventDefault()}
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
        {attachment ? 'delete picture' : 'delete note'}
      </button>
    </div>,
    document.body,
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
}: FolderRowProps) {
  const containsActive = Boolean(
    activePath && (activePath === entry.path || activePath.startsWith(`${entry.path}/`)),
  );
  const [open, setOpen] = useState(containsActive);
  const childQuery = useQuery({
    queryKey: ['files', vault, entry.path],
    queryFn: () => listFiles(vault, entry.path),
    enabled: open,
    retry: false,
  });

  return (
    <li role="none" data-drop-folder={entry.path}>
      <button
        type="button"
        role="treeitem"
        aria-expanded={open}
        aria-level={depth + 1}
        aria-selected={false}
        data-drop-folder={entry.path}
        data-drop-target={dropTarget === entry.path ? 'true' : undefined}
        onClick={() => setOpen((value) => !value)}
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
        <span className="min-w-0 flex-1 truncate text-left">{entry.name}</span>
        {(draggingPath || externalDrag) && dropTarget === entry.path ? (
          <span className="topaz-drop-hint">
            {externalDrag && !draggingPath ? 'drop here' : 'move here'}
          </span>
        ) : null}
      </button>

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
}

function NoteRow({
  entry,
  depth,
  activePath,
  draggingPath,
  bookmarked,
  handlers,
}: NoteRowProps) {
  const active = activePath === entry.path;
  const attachment = entry.kind === 'attachment';

  return (
    <li role="none">
      <div
        role="treeitem"
        tabIndex={0}
        aria-level={depth + 1}
        aria-selected={active}
        draggable={!attachment}
        data-kind={entry.kind}
        data-drop-folder={parentDir(entry.path)}
        data-dragging={draggingPath === entry.path ? 'true' : undefined}
        onClick={() => handlers.onOpenNote(entry.path)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            handlers.onOpenNote(entry.path);
          }
        }}
        onContextMenu={(event) => handlers.onContextMenu(entry.path, event)}
        onDragStart={
          attachment ? undefined : (event) => handlers.onDragStart(entry.path, event)
        }
        onDragEnd={attachment ? undefined : handlers.onDragEnd}
        className="topaz-tree-row"
        style={{ paddingLeft: `${28 + depth * 16}px` }}
      >
        {attachment ? (
          <ImageIcon size={13} aria-hidden="true" className="flex-none text-muted" />
        ) : null}
        <span className="min-w-0 flex-1 truncate text-left">{displayEntryName(entry)}</span>
        {bookmarked ? (
          <span role="img" aria-label="bookmarked" className="topaz-tree-bookmark">
            <Bookmark size={12} aria-hidden="true" fill="currentColor" />
          </span>
        ) : null}
      </div>
    </li>
  );
}
