import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface AppState {
  /** The side menu is folded. */
  isToggledMenu: boolean;
  toggleMenu: () => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      isToggledMenu: false,
      toggleMenu: () => set((state) => ({ isToggledMenu: !state.isToggledMenu })),
    }),
    {
      // People's browsers hold the setting under this name.
      name: 'cyoda-sass-app-storage',
      partialize: (state) => ({ isToggledMenu: state.isToggledMenu }),
    }
  )
);
