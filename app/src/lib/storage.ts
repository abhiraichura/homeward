// Native storage: tokens in the OS keychain/keystore, everything else in AsyncStorage.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import type { AuthTokens, TokenStore } from '@homeward/shared';

export const kv = {
  async get<T>(key: string): Promise<T | null> {
    try {
      const s = await AsyncStorage.getItem(`hw.${key}`);
      return s == null ? null : (JSON.parse(s) as T);
    } catch {
      return null;
    }
  },
  async set(key: string, value: unknown): Promise<void> {
    try {
      await AsyncStorage.setItem(`hw.${key}`, JSON.stringify(value));
    } catch {
      /* storage full or unavailable: not critical */
    }
  },
  async remove(key: string): Promise<void> {
    try {
      await AsyncStorage.removeItem(`hw.${key}`);
    } catch {
      /* ignore */
    }
  },
};

const TOKENS = 'hw.tokens';

/** Always reads the keychain: the app and its background location task are separate JS contexts and must see each other's refreshed tokens. */
export const tokenStore: TokenStore = {
  async get(): Promise<AuthTokens | null> {
    try {
      const s = await SecureStore.getItemAsync(TOKENS);
      return s ? (JSON.parse(s) as AuthTokens) : null;
    } catch {
      return null;
    }
  },
  async set(tokens: AuthTokens | null): Promise<void> {
    try {
      if (tokens) await SecureStore.setItemAsync(TOKENS, JSON.stringify(tokens), { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK });
      else await SecureStore.deleteItemAsync(TOKENS);
    } catch {
      /* ignore */
    }
  },
};

export const storage = AsyncStorage;
