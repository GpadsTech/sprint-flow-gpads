import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { db } from '@/api/client';
import { safeReturnPath } from '@/lib/authReturnTo';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [isLoadingAuth, setIsLoadingAuth] = useState(true);
  const [authError, setAuthError] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);

  const checkUserAuth = useCallback(async () => {
    setIsLoadingAuth(true);
    try {
      const currentUser = await db.auth.me();
      setUser(currentUser || null);
      setAuthError(null);
      return currentUser || null;
    } catch (error) {
      setAuthError({ type: 'unknown', message: error.message });
      setUser(null);
      return null;
    } finally {
      setAuthChecked(true);
      setIsLoadingAuth(false);
    }
  }, []);

  useEffect(() => {
    checkUserAuth();
  }, [checkUserAuth]);

  const logout = useCallback(async () => {
    try {
      await db.auth.logout();
    } catch (error) {
      setAuthError({ type: 'unknown', message: error.message });
    } finally {
      setUser(null);
      setAuthChecked(true);
      setIsLoadingAuth(false);
      window.location.assign('/login');
    }
  }, []);

  const navigateToLogin = useCallback(() => {
    const returnTo = safeReturnPath(
      `${window.location.pathname}${window.location.search}${window.location.hash}`,
    );
    const destination = returnTo === '/' ? '/login' : `/login?returnTo=${encodeURIComponent(returnTo)}`;
    window.location.assign(destination);
  }, []);

  const isAuthenticated = Boolean(user);

  return (
    <AuthContext.Provider value={{
      user, isAuthenticated, isLoadingAuth, isLoadingPublicSettings: false,
      authError, appPublicSettings: null, authChecked,
      logout, navigateToLogin, checkUserAuth, checkAppState: checkUserAuth,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth deve ser usado dentro de AuthProvider');
  return context;
}
