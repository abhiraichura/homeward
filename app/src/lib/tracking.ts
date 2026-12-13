// On-phone location sharing (iOS and Android).
//
// A background location task collects fixes (even when the phone is locked or the app is closed),
// queues them on disk, and uploads them in batches. The server answers every upload with a sampling hint
// (how often / how precisely to sample), which keeps battery use low: relaxed in flight, precise near a stop.

import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { ApiError, HomewardClient, type BatteryMode, type PingInput, type SamplingHint } from '@homeward/shared';
import { kv, tokenStore } from './storage';

export const LOCATION_TASK = 'homeward-trip-location';
const STATE_KEY = 'tracking.state';
const QUEUE_KEY = 'tracking.queue';
const MAX_QUEUE = 3000;
const BATCH = 80;

export interface TrackingState {
  tripId: string;
  baseUrl: string;
  battery: BatteryMode;
  hint: SamplingHint | null;
  startedAt: number;
  lastUploadAt: number | null;
}

export type PermissionLevel = 'granted' | 'foreground' | 'denied' | 'undetermined';

// ----------------------------------------------------------------------------- queue (serialised per JS context)

let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

const readQueue = async () => (await kv.get<PingInput[]>(QUEUE_KEY)) ?? [];
const writeQueue = (q: PingInput[]) => kv.set(QUEUE_KEY, q.length > MAX_QUEUE ? q.slice(q.length - MAX_QUEUE) : q);

export const pendingCount = async () => (await readQueue()).length;

// ----------------------------------------------------------------------------- sampling

function taskOptions(state: TrackingState): Location.LocationTaskOptions {
  const hint = state.hint;
  let acc: 'high' | 'balanced' | 'low' = hint?.accuracy ?? 'balanced';
  if (state.battery === 'saver') acc = acc === 'high' ? 'balanced' : 'low';
  if (state.battery === 'high' && acc !== 'high') acc = acc === 'low' ? 'balanced' : 'high';
  const accuracy = acc === 'high' ? Location.Accuracy.High : acc === 'balanced' ? Location.Accuracy.Balanced : Location.Accuracy.Low;
  const scale = state.battery === 'saver' ? 2 : state.battery === 'high' ? 0.6 : 1;
  const intervalSec = Math.max(5, Math.round((hint?.intervalSec ?? 20) * scale));
  const distance = Math.max(10, Math.round((hint?.distanceM ?? 50) * scale));
  return {
    accuracy,
    timeInterval: intervalSec * 1000,
    distanceInterval: distance,
    deferredUpdatesInterval: intervalSec * 1000,
    deferredUpdatesDistance: distance,
    activityType: Location.ActivityType.OtherNavigation,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: 'Homeward is sharing your trip',
      notificationBody: 'The people you chose can see your progress. Open the app to pause.',
      notificationColor: '#ff7a1a',
      killServiceOnDestroy: false,
    },
  };
}

const hintKey = (h: SamplingHint | null) => (h ? `${h.accuracy}:${Math.round(h.intervalSec / 15)}:${Math.round(h.distanceM / 50)}:${h.track}` : '');

async function applyOptions(state: TrackingState) {
  try {
    if (fgSub) {
      await startForegroundWatch(state);
      return;
    }
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
    await Location.startLocationUpdatesAsync(LOCATION_TASK, taskOptions(state));
  } catch (e) {
    console.warn('[tracking] could not apply options', e);
  }
}

// Without "always" permission we can still follow along while the app is open.
let fgSub: Location.LocationSubscription | null = null;
async function startForegroundWatch(state: TrackingState) {
  await stopForegroundWatch();
  const o = taskOptions(state);
  fgSub = await Location.watchPositionAsync(
    { accuracy: o.accuracy, timeInterval: o.timeInterval, distanceInterval: o.distanceInterval },
    (loc) => void onLocations([loc]).catch(() => undefined),
  );
}
async function stopForegroundWatch() {
  try {
    fgSub?.remove();
  } catch {
    /* ignore */
  }
  fgSub = null;
}

// ----------------------------------------------------------------------------- upload

function client(state: TrackingState): HomewardClient {
  return new HomewardClient({ baseUrl: state.baseUrl, tokens: tokenStore });
}

let flushing: Promise<void> | null = null;

/** Upload queued fixes. Safe to call from anywhere, any time. */
export function flushNow(): Promise<void> {
  if (flushing) return flushing;
  flushing = serial(async () => {
    const state = await kv.get<TrackingState>(STATE_KEY);
    if (!state) return;
    const api = client(state);
    for (let guard = 0; guard < 40; guard++) {
      const q = await readQueue();
      if (!q.length) return;
      const batch = q.slice(0, BATCH);
      try {
        const res = await api.sendPings(state.tripId, batch);
        const rest = (await readQueue()).slice(batch.length);
        await writeQueue(rest);
        state.lastUploadAt = Date.now();
        const changed = hintKey(state.hint) !== hintKey(res.sampling);
        state.hint = res.sampling;
        await kv.set(STATE_KEY, state);
        if (!res.sampling.track) {
          await stopInternal();
          return;
        }
        if (changed) await applyOptions(state);
      } catch (e) {
        if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
          // the trip is gone or no longer ours: stop quietly and drop the queue
          await stopInternal();
          return;
        }
        return; // offline or server trouble: keep the queue, try again with the next fix
      }
    }
  }).finally(() => {
    flushing = null;
  });
  return flushing;
}

async function toPing(l: Location.LocationObject, batteryLevel: number | null): Promise<PingInput> {
  const c = l.coords;
  return {
    lat: c.latitude,
    lon: c.longitude,
    accuracy: c.accuracy ?? null,
    speed: c.speed != null && c.speed >= 0 ? c.speed : null,
    heading: c.heading != null && c.heading >= 0 ? c.heading : null,
    altitude: c.altitude ?? null,
    battery: batteryLevel,
    ts: Math.round(l.timestamp),
  };
}

async function batteryLevel(): Promise<number | null> {
  try {
    const b = await Battery.getBatteryLevelAsync();
    return b >= 0 ? Math.round(b * 100) / 100 : null;
  } catch {
    return null;
  }
}

async function onLocations(locations: Location.LocationObject[]) {
  const state = await kv.get<TrackingState>(STATE_KEY);
  if (!state) {
    // nobody is tracking any more: make sure the OS stops waking us
    try {
      if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
    } catch {
      /* ignore */
    }
    return;
  }
  const bl = await batteryLevel();
  const pings = await Promise.all(locations.map((l) => toPing(l, bl)));
  await serial(async () => {
    const q = await readQueue();
    const known = new Set(q.map((p) => p.ts));
    await writeQueue([...q, ...pings.filter((p) => !known.has(p.ts))]);
  });
  await flushNow();
}

// Must be defined at module scope so the OS can start it headless.
TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  try {
    await onLocations(data.locations);
  } catch (e) {
    console.warn('[tracking] task failed', e);
  }
});

// ----------------------------------------------------------------------------- public API

export async function permissionLevel(): Promise<PermissionLevel> {
  const fg = await Location.getForegroundPermissionsAsync();
  if (!fg.granted) return fg.canAskAgain === false ? 'denied' : fg.status === 'denied' ? 'denied' : 'undetermined';
  const bg = await Location.getBackgroundPermissionsAsync();
  return bg.granted ? 'granted' : 'foreground';
}

/** Ask for location access. Background ("always") access is what lets family follow while the phone is locked. */
export async function requestPermission(): Promise<PermissionLevel> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (!fg.granted) return fg.canAskAgain === false ? 'denied' : 'denied';
  const bg = await Location.requestBackgroundPermissionsAsync();
  return bg.granted ? 'granted' : 'foreground';
}

export type StartResult = { ok: true; level: PermissionLevel } | { ok: false; reason: 'denied' | 'disabled' | 'error' };

/** `interactive: false` never shows a permission prompt (used when resuming at launch). */
export async function startTracking(tripId: string, baseUrl: string, battery: BatteryMode, interactive = true): Promise<StartResult> {
  try {
    if (!(await Location.hasServicesEnabledAsync())) return { ok: false, reason: 'disabled' };
    let level = await permissionLevel();
    if (interactive && (level === 'undetermined' || level === 'foreground')) level = await requestPermission();
    if (level === 'denied' || level === 'undetermined') return { ok: false, reason: 'denied' };
    const prev = await kv.get<TrackingState>(STATE_KEY);
    const state: TrackingState = { tripId, baseUrl, battery, hint: prev?.tripId === tripId ? prev.hint : null, startedAt: prev?.tripId === tripId ? prev.startedAt : Date.now(), lastUploadAt: prev?.lastUploadAt ?? null };
    if (prev && prev.tripId !== tripId) await serial(() => writeQueue([]));
    await kv.set(STATE_KEY, state);
    if (level === 'granted') {
      await stopForegroundWatch();
      const running = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
      if (!running || prev?.tripId !== tripId || prev?.battery !== battery) await applyOptions(state);
    } else {
      // foreground-only permission: follow while the app is open
      if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false)) await Location.stopLocationUpdatesAsync(LOCATION_TASK).catch(() => undefined);
      if (!fgSub || prev?.tripId !== tripId || prev?.battery !== battery) await startForegroundWatch(state);
    }
    // grab a first fix straight away so the family sees you at once
    try {
      const first = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      await onLocations([first]);
    } catch {
      /* the task will deliver soon */
    }
    return { ok: true, level };
  } catch (e) {
    console.warn('[tracking] start failed', e);
    return { ok: false, reason: 'error' };
  }
}

/** Must not use `serial` itself: the flush loop calls it while holding the queue lock. */
async function stopInternal(): Promise<void> {
  await stopForegroundWatch();
  try {
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  } catch {
    /* ignore */
  }
  await kv.remove(STATE_KEY);
  await kv.remove(QUEUE_KEY);
}

export function stopTracking(): Promise<void> {
  return serial(stopInternal);
}

export interface TrackingStatus {
  running: boolean;
  /** 'background' keeps going with the phone locked; 'foreground' only while the app is open. */
  mode: 'background' | 'foreground' | 'off';
  tripId: string | null;
  pending: number;
  lastUploadAt: number | null;
}

export async function trackingStatus(): Promise<TrackingStatus> {
  const state = await kv.get<TrackingState>(STATE_KEY);
  let bg = false;
  try {
    bg = !!state && (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK));
  } catch {
    bg = false;
  }
  const mode = bg ? 'background' : fgSub && state ? 'foreground' : 'off';
  return { running: mode !== 'off', mode, tripId: state?.tripId ?? null, pending: await pendingCount(), lastUploadAt: state?.lastUploadAt ?? null };
}

/** Current position once (for SOS, "near me" lookups). */
export async function currentPosition(): Promise<{ lat: number; lon: number } | null> {
  try {
    let fg = await Location.getForegroundPermissionsAsync();
    if (!fg.granted) fg = await Location.requestForegroundPermissionsAsync();
    if (!fg.granted) return null;
    const last = await Location.getLastKnownPositionAsync({ maxAge: 60_000, requiredAccuracy: 200 });
    if (last) return { lat: last.coords.latitude, lon: last.coords.longitude };
    const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    return { lat: p.coords.latitude, lon: p.coords.longitude };
  } catch {
    return null;
  }
}

export const trackingSupported = true;
