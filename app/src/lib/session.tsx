import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, type SignupBody, type User } from '@homeward/shared';
import { getApi, loadServerUrl, onSessionExpired } from './api';
import { kv, tokenStore } from './storage';
import { resetCaches } from './query';

type Status = 'loading' | 'out' | 'in';

interface SessionValue {
  status: Status;
  user: User | null;
  /** Resolves with `null` once signed in, or with a challenge when a code from the authenticator app is needed too. */
  login(email: string, password: string): Promise<{ challenge: string } | null>;
  /** Second step of sign-in: authenticator code or recovery code. */
  loginTwoFactor(challenge: string, code: string): Promise<void>;
  signup(body: SignupBody): Promise<void>;
  logout(): Promise<void>;
  /** Update profile/preferences and keep the local copy in step. */
  updateMe(patch: Parameters<ReturnType<typeof getApi>['updateMe']>[0]): Promise<User>;
  refreshUser(): Promise<void>;
  setUser(u: User): void;
}

const Ctx = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}

/** Hooks that need the signed-in user. */
export function useUser(): User {
  const { user } = useSession();
  if (!user) throw new Error('No signed-in user');
  return user;
}

export function SessionProvider({ children, onLogout }: { children: React.ReactNode; onLogout?: () => Promise<void> | void }) {
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUserState] = useState<User | null>(null);
  const onLogoutRef = useRef(onLogout);
  onLogoutRef.current = onLogout;

  const setUser = useCallback((u: User | null) => {
    setUserState(u);
    if (u) void kv.set('user', u);
    else void kv.remove('user');
  }, []);

  const clearLocal = useCallback(async (runHook = true) => {
    if (runHook) {
      try {
        await onLogoutRef.current?.();
      } catch {
        /* best effort */
      }
    }
    await tokenStore.set(null);
    await resetCaches();
    await kv.remove('user');
    setUserState(null);
    setStatus('out');
  }, []);

  // boot: restore the session, tolerate being offline
  useEffect(() => {
    let alive = true;
    (async () => {
      await loadServerUrl();
      onSessionExpired(() => {
        void clearLocal(true);
      });
      const tokens = await tokenStore.get();
      if (!tokens) {
        if (alive) setStatus('out');
        return;
      }
      const cached = await kv.get<User>('user');
      try {
        const me = await getApi().me();
        if (!alive) return;
        setUser(me);
        setStatus('in');
      } catch (e) {
        if (!alive) return;
        if (e instanceof ApiError && e.status === 401) {
          setStatus('out');
        } else if (cached) {
          setUserState(cached); // offline: open with what we last knew
          setStatus('in');
        } else {
          setStatus('out');
        }
      }
    })();
    return () => {
      alive = false;
      onSessionExpired(null);
    };
  }, [clearLocal, setUser]);

  const login = useCallback(
    async (email: string, password: string) => {
      const r = await getApi().login(email, password);
      if ('twoFactorRequired' in r) return { challenge: r.challenge };
      await resetCaches();
      setUser(r.user);
      setStatus('in');
      return null;
    },
    [setUser],
  );

  const loginTwoFactor = useCallback(
    async (challenge: string, code: string) => {
      const r = await getApi().loginTwoFactor(challenge, code);
      await resetCaches();
      setUser(r.user);
      setStatus('in');
    },
    [setUser],
  );

  const signup = useCallback(
    async (body: SignupBody) => {
      const r = await getApi().signup(body);
      await resetCaches();
      setUser(r.user);
      setStatus('in');
    },
    [setUser],
  );

  const logout = useCallback(async () => {
    try {
      await onLogoutRef.current?.();
    } catch {
      /* best effort */
    }
    await getApi().logout().catch(() => undefined);
    await clearLocal(false);
  }, [clearLocal]);

  const updateMe = useCallback(
    async (patch: Parameters<ReturnType<typeof getApi>['updateMe']>[0]) => {
      const u = await getApi().updateMe(patch);
      setUser(u);
      return u;
    },
    [setUser],
  );

  const refreshUser = useCallback(async () => {
    try {
      setUser(await getApi().me());
    } catch {
      /* keep what we have */
    }
  }, [setUser]);

  const value = useMemo<SessionValue>(
    () => ({ status, user, login, loginTwoFactor, signup, logout, updateMe, refreshUser, setUser: (u) => setUser(u) }),
    [status, user, login, loginTwoFactor, signup, logout, updateMe, refreshUser, setUser],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
