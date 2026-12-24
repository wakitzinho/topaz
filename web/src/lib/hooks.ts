import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ApiError, copyNote, createNote, deleteNote, logout, moveNote } from './api';
import { clearNoteDraft, getNoteDraft } from './noteDrafts';
import { registerMovedNotePath } from './noteMoves';
import { copyPathFor, noteTitleFromPath, untitledPath } from './routes';
import { useBookmarkStore } from './bookmarks';
import type { Note, SessionResponse } from './types';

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
      for (let index = 1; index <= 20; index += 1) {
        try {
          const path = untitledPath(index);
          return await createNote(vault, {
            path,
            content: `# ${noteTitleFromPath(path)}\n`,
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
      const payload =
        draft === undefined
          ? { path: from, targetPath: to }
          : { path: from, targetPath: to, content: draft };
      return moveNote(vault, payload);
    },
    onSuccess: (note, { from }) => {
      queryClient.removeQueries({ queryKey: ['note', vault, from], exact: true });
      queryClient.setQueryData(['note', vault, note.path], note);
      useBookmarkStore.getState().moveBookmark(vault, from, note.path);
      if (activePath === from) {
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
      queryClient.setQueryData(['note', vault, note.path], note);
      invalidateVaultFiles(queryClient, vault);
    },
  });
}

export function useDeleteNote(vault: string, onDeleted?: (path: string) => void) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (path: string) => deleteNote(vault, path),
    onSuccess: (_result, path) => {
      queryClient.removeQueries({ queryKey: ['note', vault, path], exact: true });
      clearNoteDraft(vault, path);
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
