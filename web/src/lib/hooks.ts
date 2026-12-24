import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ApiError, createNote, logout } from './api';
import { noteRoute, untitledPath } from './routes';
import type { Note, SessionResponse } from './types';

export function useCreateNote(vault: string) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  return useMutation({
    mutationFn: async (): Promise<Note> => {
      for (let index = 1; index <= 20; index += 1) {
        try {
          return await createNote(vault, { path: untitledPath(index), content: '' });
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
      await queryClient.invalidateQueries({ queryKey: ['files', vault] });
      navigate(noteRoute(vault, note.path));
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
