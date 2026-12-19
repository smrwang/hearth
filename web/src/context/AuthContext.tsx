import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AuthResponse, User } from '../types';
import {
  AUTH_EXPIRED_EVENT,
  STORAGE_KEYS,
  api,
  ApiError,
  clearTokens,
  getAccessToken,
  getRefreshToken,
  readStoredUser,
  setTokens,
  storeUser,
} from '../lib/api';
import { toast } from '../lib/toast';
import { clearConversationCaches } from '../lib/localCache';
import { queryPersister } from '../lib/queryPersister';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  signIn: (login: string, password: string) => Promise<User>;
  establishSession: (session: AuthResponse) => void;
  signOut: () => Promise<void>;
  updateUser: (user: User) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(() => readStoredUser());
  const [loading, setLoading] = useState(() => {
    const hasTokens = Boolean(getAccessToken() || getRefreshToken());
    // 本地已有缓存用户时立即渲染界面，/auth/me 在后台校验并修正状态。
    return hasTokens && !readStoredUser();
  });

  const applyUser = useCallback((next: User | null) => {
    setUser(next);
    storeUser(next);
  }, []);

  useEffect(() => {
    const handleExpired = () => {
      setUser(null);
      storeUser(null);
      clearConversationCaches();
      void queryPersister.removeClient();
      queryClient.clear();
      toast('登录状态已过期，请重新登录。', 'error');
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, handleExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, handleExpired);
  }, [queryClient]);

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      if (!getAccessToken() && !getRefreshToken()) {
        if (readStoredUser()) storeUser(null);
        if (!cancelled) {
          setUser(null);
          setLoading(false);
        }
        return;
      }
      try {
        const me = await api.get<User>('/auth/me', { silent: true });
        if (!cancelled) applyUser(me);
      } catch (error) {
        // Only a real invalid session may clear the user. A timeout or temporary
        // offline state keeps local tokens for the next retry.
        const transient = error instanceof ApiError &&
          (error.status >= 500 || error.status === 429 ||
            ['network_error', 'timeout', 'waf_blocked', 'unexpected_response', 'invalid_response'].includes(error.code));
        if (!transient && !cancelled) {
          setUser(null);
          storeUser(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void boot();
    return () => {
      cancelled = true;
    };
  }, [applyUser]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEYS.accessToken && event.key !== STORAGE_KEYS.refreshToken) return;
      if (!getAccessToken() && !getRefreshToken()) {
        setUser(null);
        storeUser(null);
        clearConversationCaches();
        void queryPersister.removeClient();
        queryClient.clear();
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [queryClient]);

  const establishSession = useCallback(
    (session: AuthResponse) => {
      setTokens(session.accessToken, session.refreshToken);
      clearConversationCaches();
      void queryPersister.removeClient();
      queryClient.clear();
      applyUser(session.user);
    },
    [applyUser, queryClient],
  );

  const signIn = useCallback(
    async (login: string, password: string) => {
      const session = await api.post<AuthResponse>(
        '/auth/login',
        { login, password },
        { auth: false },
      );
      establishSession(session);
      return session.user;
    },
    [establishSession],
  );

  const signOut = useCallback(async () => {
    const refreshToken = getRefreshToken();
    try {
      await api.post(
        '/auth/logout',
        refreshToken ? { refreshToken } : {},
        { silent: true },
      );
    } catch {
      /* 即使服务端不可达，也清理本地会话 */
    }
    clearTokens();
    clearConversationCaches();
    void queryPersister.removeClient();
    applyUser(null);
    queryClient.clear();
  }, [applyUser, queryClient]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      signIn,
      establishSession,
      signOut,
      updateUser: (next: User) => applyUser(next),
    }),
    [applyUser, establishSession, loading, signIn, signOut, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth 必须在 AuthProvider 内使用');
  return context;
}
