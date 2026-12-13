// Small always-on behaviours that follow the signed-in session.

import { useEffect } from 'react';
import { currentServerUrl, getApi } from './api';
import { useTrips } from './hooks';
import { enablePush, pushPermission } from './push';
import { useSession } from './session';
import { startTracking, stopTracking } from './tracking';

/** The trip this phone is currently sharing (if any). */
export function useOwnActiveTrip(enabled = true) {
  const trips = useTrips('current', enabled);
  const own = trips.data?.find((t) => t.role === 'traveler' && t.trip.status === 'active' && t.state.sharing === 'on') ?? null;
  return { own, loaded: trips.data !== undefined };
}

/**
 * Keep location sharing in step with the trip list: start it for the active trip (without
 * ever popping up a permission prompt at launch) and stop it when nothing is being shared.
 */
export function useKeepTracking(enabled: boolean) {
  const { user } = useSession();
  const { own, loaded } = useOwnActiveTrip(enabled);
  const id = own?.trip.id ?? null;
  const battery = user?.prefs.battery ?? 'balanced';
  useEffect(() => {
    if (!enabled || !loaded) return; // never stop sharing just because we are offline and have no list
    if (id) void startTracking(id, currentServerUrl(), battery, false);
    else void stopTracking();
  }, [enabled, loaded, id, battery]);
}

/** Refresh this device's push registration whenever the app opens, if the person already allowed alerts. */
export function useKeepPush(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    (async () => {
      try {
        if ((await pushPermission()) === 'granted' && alive) await enablePush(getApi(), { prompt: false });
      } catch {
        /* alerts simply stay as they were */
      }
    })();
    return () => {
      alive = false;
    };
  }, [enabled]);
}
