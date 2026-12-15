import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { getMe, login as apiLogin, logout as apiLogout } from '../api/authApi';
import { ROLES } from '../constants';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadUser = useCallback(async () => {
    try {
      const u = await getMe();
      setUser(u);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUser();
  }, [loadUser]);

  const login = async (username, password) => {
    const { user: u } = await apiLogin(username, password);
    setUser(u);
  };

  const logout = async () => {
    await apiLogout();
    setUser(null);
  };

  const isAdmin = user?.role === ROLES.ADMIN;
  const isProvider = user?.role === ROLES.PROVIDER;
  const isViewer = user?.role === ROLES.VIEWER;

  /**
   * May the user do `perm` ("devices.edit") in `locationId`, or anywhere? Only hides screens and
   * buttons; the server checks every request. Accounts from before per-location roles use their role.
   */
  const can = useCallback((perm, locationId) => {
    if (!user) return false;
    const a = user.access;
    if (user.role === ROLES.ADMIN || a?.all) return true;
    if (!a) return user.role === ROLES.VIEWER ? perm.endsWith('.view') : true;
    if (locationId === undefined || locationId === null) return a.any.includes(perm);
    return !!a.byLocation?.[locationId]?.includes(perm);
  }, [user]);

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, loadUser, setUser, isAdmin, isProvider, isViewer, can }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
