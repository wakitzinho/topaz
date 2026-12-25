import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

interface BookmarkState {
  byVault: Record<string, string[]>;
  toggleBookmark: (vault: string, path: string) => void;
  moveBookmark: (vault: string, from: string, to: string) => void;
  removeBookmark: (vault: string, path: string) => void;
}

export const useBookmarkStore = create<BookmarkState>()(
  persist(
    (set) => ({
      byVault: {},
      toggleBookmark: (vault, path) =>
        set((state) => {
          const current = state.byVault[vault] ?? [];
          const next = current.includes(path)
            ? current.filter((item) => item !== path)
            : [...current, path];
          return { byVault: { ...state.byVault, [vault]: next } };
        }),
      moveBookmark: (vault, from, to) =>
        set((state) => {
          const current = state.byVault[vault] ?? [];
          const prefix = `${from}/`;
          const next = current.map((item) =>
            item === from
              ? to
              : item.startsWith(prefix)
                ? `${to}${item.slice(from.length)}`
                : item,
          );
          if (next.every((item, index) => item === current[index])) return state;
          return { byVault: { ...state.byVault, [vault]: Array.from(new Set(next)) } };
        }),
      removeBookmark: (vault, path) =>
        set((state) => {
          const current = state.byVault[vault] ?? [];
          if (!current.includes(path)) return state;
          return {
            byVault: { ...state.byVault, [vault]: current.filter((item) => item !== path) },
          };
        }),
    }),
    {
      name: 'topaz-bookmarks',
      version: 1,
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
