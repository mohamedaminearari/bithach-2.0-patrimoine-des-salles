'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AuthUser, LoginInput, LoginResponse, RegisterInput } from '@r13/shared';
import { api, refreshSession, setAccessToken, setUnauthorizedHandler } from '@/lib/api-client';
import { disconnectSocket } from '@/lib/socket';

type Status = 'loading' | 'authenticated' | 'unauthenticated';

interface AuthContextValue {
  status: Status;
  user: AuthUser | null;
  login: (input: LoginInput) => Promise<AuthUser>;
  register: (input: RegisterInput) => Promise<AuthUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);

  const applySession = useCallback((session: LoginResponse) => {
    setAccessToken(session.accessToken);
    setUser(session.user);
    setStatus('authenticated');
    return session.user;
  }, []);

  const clearSession = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setStatus('unauthenticated');
    disconnectSocket();
    queryClient.clear();
  }, [queryClient]);

  // Restore the session from the HttpOnly refresh cookie on first load.
  useEffect(() => {
    let cancelled = false;
    refreshSession().then((session) => {
      if (cancelled) return;
      if (session) applySession(session);
      else setStatus('unauthenticated');
    });
    return () => {
      cancelled = true;
    };
  }, [applySession]);

  // Access token rotation is transparent; a definitive 401 ends the session.
  useEffect(() => {
    setUnauthorizedHandler(clearSession);
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  // Proactively refresh shortly before the access token expires.
  useEffect(() => {
    if (status !== 'authenticated') return;
    const id = setInterval(() => {
      refreshSession().then((s) => {
        if (s) setUser(s.user);
      });
    }, 12 * 60 * 1000);
    return () => clearInterval(id);
  }, [status]);

  const login = useCallback(
    async (input: LoginInput) => applySession(await api.post<LoginResponse>('/auth/login', input)),
    [applySession],
  );

  const register = useCallback(
    async (input: RegisterInput) => applySession(await api.post<LoginResponse>('/auth/register', input)),
    [applySession],
  );

  const logout = useCallback(async () => {
    await api.post('/auth/logout').catch(() => undefined);
    clearSession();
  }, [clearSession]);

  const value = useMemo(() => ({ status, user, login, register, logout }), [status, user, login, register, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

/** For components rendered inside the authenticated area. */
export function useCurrentUser(): AuthUser {
  const { user } = useAuth();
  if (!user) throw new Error('useCurrentUser used outside an authenticated layout');
  return user;
}
