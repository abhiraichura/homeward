// Push notifications on iOS/Android through Expo's push service.

import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import type { HomewardClient } from '@homeward/shared';
import { EAS_PROJECT_ID } from './config';
import { kv } from './storage';

export type PushPermission = 'granted' | 'denied' | 'undetermined';
export type EnableResult = { ok: true } | { ok: false; reason: 'denied' | 'simulator' | 'token' | 'server'; message: string };

export const CHANNEL_ID = 'trip-updates';

export function configurePush() {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

async function ensureChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Trip updates',
    description: 'Arrivals, delays and other updates about trips you follow',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 200, 250],
    lightColor: '#ff7a1a',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
}

export async function pushPermission(): Promise<PushPermission> {
  const p = await Notifications.getPermissionsAsync();
  if (p.granted) return 'granted';
  return p.status === 'denied' && p.canAskAgain === false ? 'denied' : 'undetermined';
}

/** Ask for permission, get this device's push token and register it with the server. Safe to call repeatedly. */
export async function enablePush(api: HomewardClient, opts: { prompt?: boolean } = {}): Promise<EnableResult> {
  await ensureChannel();
  let p = await Notifications.getPermissionsAsync();
  if (!p.granted && opts.prompt !== false && p.canAskAgain !== false) {
    p = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: false, allowSound: true } });
  }
  if (!p.granted) {
    return { ok: false, reason: 'denied', message: 'Notifications are turned off for Homeward. Turn them on in your phone settings to hear when someone arrives.' };
  }
  if (!Device.isDevice) {
    return { ok: false, reason: 'simulator', message: 'Push notifications need a real phone. They do not work in a simulator or emulator without Google Play services.' };
  }
  let token: string;
  try {
    token = (await Notifications.getExpoPushTokenAsync(EAS_PROJECT_ID ? { projectId: EAS_PROJECT_ID } : undefined)).data;
  } catch (e) {
    return { ok: false, reason: 'token', message: `Could not get a push token (${(e as Error).message}). If you built this app yourself, set your EAS project id in app.json (extra.eas.projectId).` };
  }
  try {
    const prev = await kv.get<{ id: string; token: string }>('pushDevice');
    if (prev && prev.token !== token) await api.removeDevice(prev.id).catch(() => undefined);
    const dev = await api.registerDevice({ platform: Platform.OS === 'ios' ? 'ios' : 'android', kind: 'expo', token });
    await kv.set('pushDevice', { id: dev.id, token });
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: 'server', message: (e as Error).message || 'Could not register this device with the server.' };
  }
}

export async function disablePush(api: HomewardClient): Promise<void> {
  const prev = await kv.get<{ id: string; token: string }>('pushDevice');
  if (prev) await api.removeDevice(prev.id).catch(() => undefined);
  await kv.remove('pushDevice');
}

export async function isRegistered(): Promise<boolean> {
  return !!(await kv.get('pushDevice'));
}

function openFrom(data: Record<string, unknown> | undefined) {
  const tripId = typeof data?.tripId === 'string' ? data.tripId : null;
  if (tripId) router.push(`/trip/${tripId}`);
}

/** Open the right trip when someone taps a notification (including the one that launched the app). */
export function useNotificationRouting(enabled: boolean) {
  const last = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!enabled || !last) return;
    if (last.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) openFrom(last.notification.request.content.data as Record<string, unknown>);
  }, [enabled, last]);
}
