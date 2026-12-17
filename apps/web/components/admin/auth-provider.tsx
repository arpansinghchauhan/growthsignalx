'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ApiError,
  callApi,
  changePassword as changePasswordCall,
  fetchMe,
  login,
  logout,
  refreshSession,
  type AdminUser,
  type LoginResult,
} from '../../lib/admin-api';

/** `unavailable`: the page-load refresh could not reach the API, so we do not know if a session exists. */
export type AuthStatus = 'loading' | 'signedOut' | 'signedIn' | 'unavailable';

export interface AuthContextValue {
  status: AuthStatus;
  user: AdminUser | null;
  signIn(email: string, password: string, totpCode?: string): Promise<AdminUser>;
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
  signOut(): Promise<void>;
  /** A call with the access token; on 401 the session is refreshed once and the call repeated. */
  authedCall<T>(path: string, init?: RequestInit): Promise<T>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}

/**
 * One refresh at a time. The API treats an old refresh token as theft and ends the session, so two
 * parallel refreshes (React strict mode, two failing calls) would sign the user out.
 */
type Refreshed = LoginResult | null | 'network';
let inFlight: Promise<Refreshed> | null = null;
function refreshOnce(): Promise<Refreshed> {
  inFlight ??= refreshSession()
    .catch((error: unknown): Refreshed =>
      error instanceof ApiError && error.code === 'NETWORK' ? 'network' : null,
    )
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** Keeps the access token in memory only (never in storage); the refresh cookie is httpOnly. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<AdminUser | null>(null);
  const token = useRef<string | null>(null);

  const accept = useCallback((outcome: Refreshed): LoginResult | null => {
    const result = outcome === 'network' ? null : outcome;
    token.current = result?.accessToken ?? null;
    setUser(result?.user ?? null);
    setStatus(result ? 'signedIn' : outcome === 'network' ? 'unavailable' : 'signedOut');
    return result;
  }, []);

  useEffect(() => {
    void refreshOnce().then(accept);
  }, [accept]);

  const signIn = useCallback<AuthContextValue['signIn']>(
    async (email, password, totpCode) => {
      const result = accept(await login(email, password, totpCode));
      return (result as LoginResult).user;
    },
    [accept],
  );

  const changePassword = useCallback<AuthContextValue['changePassword']>(
    async (currentPassword, newPassword) => {
      if (!token.current) throw new ApiError('UNAUTHENTICATED', 401);
      await changePasswordCall(token.current, currentPassword, newPassword);
      // The access token still says "must change your password"; a refresh issues a clean one.
      const renewed = accept(await refreshOnce());
      if (!renewed) throw new ApiError('UNAUTHENTICATED', 401);
      setUser(await fetchMe(renewed.accessToken));
    },
    [accept],
  );

  const signOut = useCallback(async () => {
    const current = token.current;
    accept(null);
    if (current) await logout(current).catch(() => undefined);
  }, [accept]);

  const authedCall = useCallback<AuthContextValue['authedCall']>(
    async (path, init) => {
      try {
        return await callApi(path, init, token.current ?? undefined);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error;
        const renewed = accept(await refreshOnce());
        if (!renewed) throw error;
        return callApi(path, init, renewed.accessToken);
      }
    },
    [accept],
  );

  const value = useMemo(
    () => ({ status, user, signIn, changePassword, signOut, authedCall }),
    [status, user, signIn, changePassword, signOut, authedCall],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
