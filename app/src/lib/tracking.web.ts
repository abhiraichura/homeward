// Browser location sharing. A browser can only report while the tab is open, so this is a "keep this tab open" mode;
// the phone app is what tracks in the background.

import { ApiError, HomewardClient, type BatteryMode, type PingInput, type SamplingHint } from '@homeward/shared';
import { kv, tokenStore } from './storage';

export type PermissionLevel = 'granted' | 'foreground' | 'denied' | 'undetermined';
export type StartResult = { ok: true; level: PermissionLevel } | { ok: false; reason: 'denied' | 'disabled' | 'error' };

const QUEUE_KEY = 'tracking.queue';
const STATE_KEY = 'tracking.state';

interface WebState {
  tripId: string;
  baseUrl: string;
  hint: SamplingHint | null;
  lastUploadAt: number | null;
}

let state: WebState | null = null;
let watchId: number | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let lastSent = 0;
let flushing = false;

export const trackingSupported = typeof navigator !== 'undefined' && 'geolocation' in navigator;

export async function permissionLevel(): Promise<PermissionLevel> {
  try {
    const q = await (navigator as Navigator & { permissions?: { query(d: { name: string }): Promise<{ state: string }> } }).permissions?.query({ name: 'geolocation' });
    if (q?.state === 'granted') return 'foreground';
    if (q?.state === 'denied') return 'denied';
  } catch {
    /* not supported */
  }
  return 'undetermined';
}

export async function requestPermission(): Promise<PermissionLevel> {
  if (!trackingSupported) return 'denied';
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      () => resolve('foreground'),
      (err) => resolve(err.code === err.PERMISSION_DENIED ? 'denied' : 'undetermined'),
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 },
    );
  });
}

const readQueue = async () => (await kv.get<PingInput[]>(QUEUE_KEY)) ?? [];

function client() {
  return new HomewardClient({ baseUrl: state!.baseUrl, tokens: tokenStore });
}

export async function pendingCount() {
  return (await readQueue()).length;
}

export async function flushNow(): Promise<void> {
  if (!state || flushing) return;
  flushing = true;
  try {
    for (let i = 0; i < 20; i++) {
      const q = await readQueue();
      if (!q.length) break;
      const batch = q.slice(0, 80);
      try {
        const res = await client().sendPings(state.tripId, batch);
        await kv.set(QUEUE_KEY, (await readQueue()).slice(batch.length));
        state.hint = res.sampling;
        state.lastUploadAt = Date.now();
        if (!res.sampling.track) {
          await stopTracking();
          return;
        }
      } catch (e) {
        if (e instanceof ApiError && (e.status === 404 || e.status === 403)) await stopTracking();
        break;
      }
    }
  } finally {
    flushing = false;
  }
}

async function onFix(pos: GeolocationPosition) {
  if (!state) return;
  const intervalMs = Math.max(5, state.hint?.intervalSec ?? 15) * 1000;
  if (Date.now() - lastSent < intervalMs * 0.8) return;
  lastSent = Date.now();
  const c = pos.coords;
  let battery: number | null = null;
  try {
    const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number }> };
    battery = nav.getBattery ? Math.round((await nav.getBattery()).level * 100) / 100 : null;
  } catch {
    battery = null;
  }
  const ping: PingInput = {
    lat: c.latitude,
    lon: c.longitude,
    accuracy: c.accuracy ?? null,
    speed: c.speed != null && c.speed >= 0 ? c.speed : null,
    heading: c.heading != null && c.heading >= 0 ? c.heading : null,
    altitude: c.altitude ?? null,
    battery,
    ts: Math.round(pos.timestamp),
  };
  const q = await readQueue();
  if (!q.some((p) => p.ts === ping.ts)) await kv.set(QUEUE_KEY, [...q, ping].slice(-1500));
  await flushNow();
}

export async function startTracking(tripId: string, baseUrl: string, _battery: BatteryMode, interactive = true): Promise<StartResult> {
  if (!trackingSupported) return { ok: false, reason: 'disabled' };
  const level = (await permissionLevel()) === 'foreground' ? 'foreground' : interactive ? await requestPermission() : 'undetermined';
  if (level !== 'foreground') return { ok: false, reason: 'denied' };
  if (state?.tripId === tripId && watchId != null) return { ok: true, level };
  await stopWatchers();
  state = { tripId, baseUrl, hint: null, lastUploadAt: null };
  await kv.set(STATE_KEY, state);
  watchId = navigator.geolocation.watchPosition((p) => void onFix(p), () => undefined, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  timer = setInterval(() => void flushNow(), 30_000);
  return { ok: true, level };
}

async function stopWatchers() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  if (timer) clearInterval(timer);
  watchId = null;
  timer = null;
}

export async function stopTracking(): Promise<void> {
  await stopWatchers();
  state = null;
  await kv.remove(STATE_KEY);
  await kv.remove(QUEUE_KEY);
}

export interface TrackingStatus {
  running: boolean;
  mode: 'background' | 'foreground' | 'off';
  tripId: string | null;
  pending: number;
  lastUploadAt: number | null;
}

export async function trackingStatus(): Promise<TrackingStatus> {
  return { running: watchId != null, mode: watchId != null ? 'foreground' : 'off', tripId: state?.tripId ?? null, pending: (await readQueue()).length, lastUploadAt: state?.lastUploadAt ?? null };
}

export async function currentPosition(): Promise<{ lat: number; lon: number } | null> {
  if (!trackingSupported) return null;
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 },
    );
  });
}
