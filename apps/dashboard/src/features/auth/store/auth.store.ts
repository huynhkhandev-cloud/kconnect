import type { AuthUserSummary, Permission, UserAvailability } from '@kconnect/shared';
import { create } from 'zustand';

export interface AuthSessionState {
  user: AuthUserSummary | null;
  permissions: Permission[];
  isHydrated: boolean;
  setSession: (user: AuthUserSummary, permissions: Permission[]) => void;
  updateAvailability: (availability: UserAvailability) => void;
  clearSession: () => void;
  markHydrated: () => void;
}

export const useAuthStore = create<AuthSessionState>((set) => ({
  user: null,
  permissions: [],
  isHydrated: false,
  setSession: (user, permissions) => set({ user, permissions, isHydrated: true }),
  updateAvailability: (availability) =>
    set((state) => ({
      user: state.user ? { ...state.user, availability } : null,
    })),
  clearSession: () => set({ user: null, permissions: [], isHydrated: true }),
  markHydrated: () => set({ isHydrated: true }),
}));
