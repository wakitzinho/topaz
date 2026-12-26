import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  ApiError,
  copyNote,
  createNote,
  deleteAttachment,
  deleteFont,
  deleteNote,
  getSettings,
  logout,
  moveNote,
  putSettings,
  renameFolder,
  uploadFont,
} from './api';
import { clearNoteDraft, getNoteDraft } from './noteDrafts';
import { registerMovedNotePath } from './noteMoves';
import { copyPathFor, isCanvasPath, noteTitleFromPath, untitledPath } from './routes';
import { DEFAULT_SETTINGS } from './settings';
import type { CustomFont, DeleteMode, VaultSettings } from './settings';
import { useBookmarkStore } from './bookmarks';
import type { Note, SessionResponse } from './types';

/** Debounce a value for search inputs without blocking typing. */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export function settingsQueryKey(vault: string): string[] {
  return ['settings', vault];
}

/** Per-vault settings from `.topaz/settings.json` (defaults until loaded). */
export function useVaultSettings(vault: string | null) {
  return useQuery({
    queryKey: vault ? settingsQueryKey(vault) : ['settings', null],
    queryFn: () => getSettings(vault ?? ''),
    enabled: Boolean(vault),
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

export function useUpdateSettings(vault: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (settings: VaultSettings) => putSettings(vault, settings),
    onSuccess: (saved) => {
      queryClient.setQueryData(settingsQueryKey(vault), saved);
    },
  });
}

export function useUploadFont(vault: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => uploadFont(vault, file),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: settingsQueryKey(vault) });
    },
  });
}

export function useDeleteFont(vault: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (font: CustomFont) => deleteFont(vault, font.file),
    onSuccess: (settings) => {
      queryClient.setQueryData(settingsQueryKey(vault), settings);
    },
  });
}

/** Read cached settings without subscribing (for mutation payloads). */
export function cachedSettings(
  queryClient: ReturnType<typeof useQueryClient>,
  vault: string,
): VaultSettings {
  return (
    queryClient.getQueryData<VaultSettings>(settingsQueryKey(vault)) ?? DEFAULT_SETTINGS
  );
}

export function invalidateVaultFiles(
  queryClient: ReturnType<typeof useQueryClient>,
  vault: string,
): void {
  void queryClient.invalidateQueries({ queryKey: ['files', vault] });
  void queryClient.invalidateQueries({ queryKey: ['all-notes', vault] });
  void queryClient.invalidateQueries({ queryKey: ['folders', vault] });
  void queryClient.invalidateQueries({ queryKey: ['graph', vault] });
}

export function useCreateNote(vault: string, onCreated?: (note: Note) => void) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (): Promise<Note> => {
      const inlineTitle = cachedSettings(queryClient, vault).editor.inlineTitle;
      for (let index = 1; index <= 20; index += 1) {
        try {
          const path = untitledPath(index);
          return await createNote(vault, {
            path,
            content: inlineTitle ? `# ${noteTitleFromPath(path)}\n` : '',
          });
        } catch (error) {
          if (error instanceof ApiError && error.status === 409) {
            continue;
          }
          throw error;
        }
      }
      throw new Error('no free untitled name');
    },
    onSuccess: async (note) => {
      queryClient.setQueryData(['note', vault, note.path], note);
      invalidateVaultFiles(queryClient, vault);
      onCreated?.(note);
    },
  });
}

interface MoveNoteVariables {
  from: string;
  to: string;
}

export function useMoveNote(
  vault: string,
  onMoved?: (from: string, to: string) => void,
  activePath?: string | null,
) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ from, to }: MoveNoteVariables) => {
      const draft = getNoteDraft(vault, from);
      const updateLinks = cachedSettings(queryClient, vault).files.updateLinks;
      const payload =
        draft === undefined
          ? { path: from, targetPath: to, updateLinks }
          : { path: from, targetPath: to, content: draft, updateLinks };
      return moveNote(vault, payload);
    },
    onSuccess: (note, { from }) => {
      if (isCanvasPath(note.path) || isCanvasPath(from)) {
        queryClient.removeQueries({ queryKey: ['canvas', vault, from], exact: true });
        void queryClient.invalidateQueries({ queryKey: ['canvas', vault] });
      } else {
        queryClient.removeQueries({ queryKey: ['note', vault, from], exact: true });
        queryClient.setQueryData(['note', vault, note.path], note);
      }
      if (cachedSettings(queryClient, vault).files.updateLinks) {
        // Other notes' contents changed on disk; don't serve stale caches.
        void queryClient.invalidateQueries({ queryKey: ['note', vault] });
      }
      useBookmarkStore.getState().moveBookmark(vault, from, note.path);
      if (activePath === from && !isCanvasPath(note.path)) {
        registerMovedNotePath(from, note.path, {
          baseHash: note.hash,
          title: noteTitleFromPath(note.path),
          content: note.content,
        });
      }
      invalidateVaultFiles(queryClient, vault);
      onMoved?.(from, note.path);
    },
  });
}

export function useRenameFolder(
  vault: string,
  onMoved?: (from: string, to: string) => void,
  activePath?: string | null,
) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ from, to }: MoveNoteVariables) => {
      const updateLinks = cachedSettings(queryClient, vault).files.updateLinks;
      return renameFolder(vault, { path: from, targetPath: to, updateLinks });
    },
    onSuccess: (folder, { from }) => {
      const prefix = `${from}/`;
      if (activePath?.startsWith(prefix)) {
        const movedPath = `${folder.path}${activePath.slice(from.length)}`;
        const cached = queryClient.getQueryData<Note>(['note', vault, activePath]);
        if (cached) {
          registerMovedNotePath(activePath, movedPath, {
            baseHash: cached.hash,
            title: noteTitleFromPath(movedPath),
            content: cached.content,
          });
        }
      }
      if (cachedSettings(queryClient, vault).files.updateLinks) {
        // Link/canvas rewrites may have changed other files on disk.
        void queryClient.invalidateQueries({ queryKey: ['note', vault] });
      }
      void queryClient.invalidateQueries({ queryKey: ['canvas', vault] });
      useBookmarkStore.getState().moveBookmark(vault, from, folder.path);
      invalidateVaultFiles(queryClient, vault);
      onMoved?.(from, folder.path);
    },
  });
}

export function useCopyNote(vault: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (path: string): Promise<Note> => {
      for (let attempt = 1; attempt <= 20; attempt += 1) {
        try {
          return await copyNote(vault, {
            path,
            targetPath: copyPathFor(path, attempt),
          });
        } catch (error) {
          if (error instanceof ApiError && error.status === 409) {
            continue;
          }
          throw error;
        }
      }
      throw new Error('could not find a free copy name');
    },
    onSuccess: (note) => {
      if (isCanvasPath(note.path)) {
        void queryClient.invalidateQueries({ queryKey: ['canvas', vault] });
      } else {
        queryClient.setQueryData(['note', vault, note.path], note);
      }
      invalidateVaultFiles(queryClient, vault);
    },
  });
}

interface DeleteNoteVariables {
  path: string;
  mode?: DeleteMode;
}

export function useDeleteNote(vault: string, onDeleted?: (path: string) => void) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ path, mode }: DeleteNoteVariables) =>
      deleteNote(vault, path, mode ?? cachedSettings(queryClient, vault).files.deleteMode),
    onSuccess: (_result, { path }) => {
      queryClient.removeQueries({ queryKey: ['note', vault, path], exact: true });
      queryClient.removeQueries({ queryKey: ['canvas', vault, path], exact: true });
      clearNoteDraft(vault, path);
      useBookmarkStore.getState().removeBookmark(vault, path);
      invalidateVaultFiles(queryClient, vault);
      onDeleted?.(path);
    },
  });
}

export function useDeleteAttachment(vault: string, onDeleted?: (path: string) => void) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ path, mode }: DeleteNoteVariables) =>
      deleteAttachment(
        vault,
        path,
        mode ?? cachedSettings(queryClient, vault).files.deleteMode,
      ),
    onSuccess: (_result, { path }) => {
      useBookmarkStore.getState().removeBookmark(vault, path);
      invalidateVaultFiles(queryClient, vault);
      onDeleted?.(path);
    },
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  return useMutation({
    mutationFn: logout,
    onSuccess: () => {
      queryClient.setQueryData<SessionResponse>(['session'], { authenticated: false });
      queryClient.clear();
      navigate('/login', { replace: true });
    },
  });
}
