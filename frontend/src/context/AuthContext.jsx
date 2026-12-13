import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import * as authApi from '../api/auth.js';
import { setUnauthorizedHandler } from '../api/client.js';
import { tokenStore } from '../utils/tokenStore.js';
import { useToast } from './ToastContext.jsx';

export const AuthContext = createContext(null);

/**
 * status: 'loading'  = we have a saved token and are checking it with the server
 *         'authenticated' | 'anonymous'
 */
export function AuthProvider({ children }) {
  const toast = useToast();
  const [status, setStatus] = useState(() => (tokenStore.get() ? 'loading' : 'anonymous'));
  const [user, setUser] = useState(null);

  // Restore the session when the page loads.
  useEffect(() => {
    if (!tokenStore.get()) return undefined;
    let cancelled = false;
    authApi
      .me()
      .then(({ user: current }) => {
        if (cancelled) return;
        setUser(current);
        setStatus('authenticated');
      })
      .catch(() => {
        if (cancelled) return;
        tokenStore.clear();
        setStatus('anonymous');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // The API client calls this when the server says the session is over (expired, logged out elsewhere...).
  useEffect(() => {
    setUnauthorizedHandler(() => {
      tokenStore.clear();
      setUser(null);
      setStatus('anonymous');
      toast.info('Your session has ended. Please sign in again.');
    });
    return () => setUnauthorizedHandler(null);
  }, [toast]);

  const startSession = useCallback(({ token, user: current }) => {
    tokenStore.set(token);
    setUser(current);
    setStatus('authenticated');
  }, []);

  const login = useCallback(async (credentials) => startSession(await authApi.login(credentials)), [startSession]);
  const register = useCallback(async (details) => startSession(await authApi.register(details)), [startSession]);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      /* the token may already be invalid: we are leaving either way */
    }
    tokenStore.clear();
    setUser(null);
    setStatus('anonymous');
  }, []);

  const value = useMemo(
    () => ({ status, user, isAdmin: user?.role === 'ADMIN', login, register, logout }),
    [status, user, login, register, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}