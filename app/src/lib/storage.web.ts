// Web storage: localStorage (tokens included; the browser has no keychain).
import type { AuthTokens, TokenStore } from '@homeward/shared';

const ls = (): Storage | null => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
};

export const kv = {
  async get<T>(key: string): Promise<T | null> {
    try {
      const s = ls()?.getItem(`hw.${key}`);
      return s == null ? null : (JSON.parse(s) as T);
    } catch {
      return null;
    }
  },
  async set(key: string, value: unknown): Promise<void> {
    try {
      ls()?.setItem(`hw.${key}`, JSON.stringify(value));
    } catch {
      /* ignore */
    }
  },
  async remove(key: string): Promise<void> {
    try {
      ls()?.removeItem(`hw.${key}`);
    } catch {
      /* ignore */
    }
  },
};

export const tokenStore: TokenStore = {
  get(): AuthTokens | null {
    try {
      const s = ls()?.getItem('hw.tokens');
      return s ? (JSON.parse(s) as AuthTokens) : null;
    } catch {
      return null;
    }
  },
  set(tokens: AuthTokens | null): void {
    try {
      if (tokens) ls()?.setItem('hw.tokens', JSON.stringify(tokens));
      else ls()?.removeItem('hw.tokens');
    } catch {
      /* ignore */
    }
  },
};

// AsyncStorage-compatible adapter for the React Query persister.
export const storage = {
  getItem: async (k: string) => ls()?.getItem(k) ?? null,
  setItem: async (k: string, v: string) => void ls()?.setItem(k, v),
  removeItem: async (k: string) => void ls()?.removeItem(k),
};
