import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export const LEFT_SIDEBAR_MIN = 200;
export const LEFT_SIDEBAR_MAX = 400;
export const LEFT_SIDEBAR_DEFAULT = 260;

export interface SidebarState {
  open: boolean;
  width: number;
}

interface UiState {
  left: Record<string, SidebarState>;
  toggleLeft: (vault: string) => void;
  setLeftOpen: (vault: string, open: boolean) => void;
  setLeftWidth: (vault: string, width: number) => void;
}

export function clampLeftWidth(width: number): number {
  return Math.min(LEFT_SIDEBAR_MAX, Math.max(LEFT_SIDEBAR_MIN, Math.round(width)));
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      left: {},
      toggleLeft: (vault) =>
        set((state) => {
          const current = state.left[vault] ?? {
            open: true,
            width: LEFT_SIDEBAR_DEFAULT,
          };
          return {
            left: {
              ...state.left,
              [vault]: { ...current, open: !current.open },
            },
          };
        }),
      setLeftOpen: (vault, open) =>
        set((state) => {
          const current = state.left[vault] ?? {
            open: true,
            width: LEFT_SIDEBAR_DEFAULT,
          };
          return { left: { ...state.left, [vault]: { ...current, open } } };
        }),
      setLeftWidth: (vault, width) =>
        set((state) => {
          const current = state.left[vault] ?? {
            open: true,
            width: LEFT_SIDEBAR_DEFAULT,
          };
          return {
            left: {
              ...state.left,
              [vault]: { ...current, width: clampLeftWidth(width) },
            },
          };
        }),
    }),
    {
      name: 'topaz-ui',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ left: state.left }),
    },
  ),
);
