import { ApiError, HomewardClient } from '@homeward/shared';
import { defaultApiUrl } from './config';
import { kv, tokenStore } from './storage';

let baseUrl = defaultApiUrl();
let client: HomewardClient | null = null;
let onExpired: (() => void) | null = null;

export const currentServerUrl = () => baseUrl;

export function onSessionExpired(fn: (() => void) | null) {
  onExpired = fn;
}

export function getApi(): HomewardClient {
  if (!client) {
    client = new HomewardClient({ baseUrl, tokens: tokenStore, onSessionExpired: () => onExpired?.() });
  }
  return client;
}

/** Load a server address the user chose earlier (self-hosted installs). */
export async function loadServerUrl(): Promise<string> {
  const saved = await kv.get<string>('serverUrl');
  if (saved && saved !== baseUrl) {
    baseUrl = saved;
    client = null;
  }
  return baseUrl;
}

export async function setServerUrl(url: string | null): Promise<string> {
  const clean = url ? url.trim().replace(/\/+$/, '') : '';
  if (clean && !/^https?:\/\/[^\s]+$/i.test(clean)) throw new Error('Enter an address like https://homeward.example.com');
  if (clean) await kv.set('serverUrl', clean);
  else await kv.remove('serverUrl');
  baseUrl = clean || defaultApiUrl();
  client = null;
  return baseUrl;
}

export function errorMessage(e: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (e instanceof ApiError) {
    if (e.status === 0) return 'Cannot reach the server. Check your connection.';
    return e.message || fallback;
  }
  if (e instanceof Error && e.message) return e.message;
  return fallback;
}

/** Field-level errors from a 400 validation response. */
export function fieldErrors(e: unknown): Record<string, string> {
  if (e instanceof ApiError && e.code === 'validation') {
    const f = (e.details as { fields?: Record<string, string> } | undefined)?.fields;
    if (f) return f;
  }
  return {};
}
