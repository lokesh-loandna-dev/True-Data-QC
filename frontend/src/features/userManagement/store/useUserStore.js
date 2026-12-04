import { create } from 'zustand';
import { userService } from '../services/userService';

let inFlightUsersPromise = null;

export const useUserStore = create((set, get) => ({
  users: [],
  loading: false,
  error: null,

  fetchUsers: async () => {
    if (inFlightUsersPromise) {
      return inFlightUsersPromise;
    }
    const hasCached = get().users.length > 0;
    set({ loading: !hasCached, error: null });
    inFlightUsersPromise = (async () => {
      try {
        const response = await userService.getAllUsers();
        set({ users: response.users, loading: false });
        return response.users;
      } catch (error) {
        set({ error: error.message || 'Failed to fetch users', loading: false });
        return [];
      } finally {
        inFlightUsersPromise = null;
      }
    })();
    return inFlightUsersPromise;
  },

  updateRole: async (userId, newRole) => {
    set({ error: null });
    try {
      await userService.updateUserRole(userId, newRole);
      // Update the local state
      set((state) => ({
        users: state.users.map((user) =>
          user.id === userId ? { ...user, role: newRole } : user
        ),
      }));
    } catch (error) {
      set({ error: error.message || 'Failed to update user role' });
      // We might want to re-fetch if there's an error to ensure UI sync
      throw error;
    }
  },

  updateStatus: async (userId, newStatus, role) => {
    set({ error: null });
    try {
      const response = await userService.updateUserStatus(userId, newStatus, role);
      const assignedRole = response?.role || role;
      set((state) => ({
        users: state.users.map((user) =>
          user.id === userId
            ? {
                ...user,
                status: newStatus,
                ...(assignedRole ? { role: assignedRole } : {}),
              }
            : user
        ),
      }));
    } catch (error) {
      set({ error: error.message || 'Failed to update user status' });
      throw error;
    }
  },
}));
