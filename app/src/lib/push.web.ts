// Web push (VAPID) for the browser version of the app.

import type { HomewardClient } from '@homeward/shared';
import { kv } from './storage';

export type PushPermission = 'granted' | 'denied' | 'undetermined';
export type EnableResult = { ok: true } | { ok: false; reason: 'denied' | 'simulator' | 'token' | 'server'; message: string };

export function configurePush() {
  /* handled by the service worker */
}

const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export async function pushPermission(): Promise<PushPermission> {
  if (!supported()) return 'denied';
  return Notification.permission === 'granted' ? 'granted' : Notification.permission === 'denied' ? 'denied' : 'undetermined';
}

function b64(s: string): Uint8Array {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function enablePush(api: HomewardClient, opts: { prompt?: boolean; vapidKey?: string | null } = {}): Promise<EnableResult> {
  if (!supported()) return { ok: false, reason: 'token', message: 'This browser does not support notifications. On iPhone, add Homeward to your Home Screen first.' };
  let key = opts.vapidKey ?? null;
  if (!key) key = (await api.config().catch(() => null))?.features.webPushKey ?? null;
  if (!key) return { ok: false, reason: 'server', message: 'Notifications are not set up on this server.' };
  let perm = Notification.permission;
  if (perm === 'default' && opts.prompt !== false) perm = await Notification.requestPermission();
  if (perm !== 'granted') return { ok: false, reason: 'denied', message: 'Notifications are blocked in this browser. Allow them in the site settings to hear when someone arrives.' };
  try {
    const reg = (await navigator.serviceWorker.getRegistration('/')) ?? (await navigator.serviceWorker.register('/sw.js', { scope: '/' }));
    await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) as BufferSource }));
    const prev = await kv.get<{ id: string; token: string }>('pushDevice');
    const token = JSON.stringify(sub.toJSON());
    if (prev && prev.token !== token) await api.removeDevice(prev.id).catch(() => undefined);
    const dev = await api.registerDevice({ platform: 'web', kind: 'webpush', token });
    await kv.set('pushDevice', { id: dev.id, token });
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: 'token', message: `Could not turn on notifications (${(e as Error).message}).` };
  }
}

export async function disablePush(api: HomewardClient): Promise<void> {
  const prev = await kv.get<{ id: string; token: string }>('pushDevice');
  if (prev) await api.removeDevice(prev.id).catch(() => undefined);
  await kv.remove('pushDevice');
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    await (await reg?.pushManager.getSubscription())?.unsubscribe();
  } catch {
    /* ignore */
  }
}

export async function isRegistered(): Promise<boolean> {
  return !!(await kv.get('pushDevice'));
}

export function useNotificationRouting(_enabled: boolean) {
  /* notificationclick in the service worker opens the right URL */
}
