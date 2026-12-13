import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { distanceM, type RealtimeMessage, type TripSummary, type TripView } from '@homeward/shared';
import { getApi } from './api';
import { qk, queryClient } from './query';

type Status = 'connecting' | 'open' | 'closed';
const Ctx = createContext<{ status: Status }>({ status: 'closed' });
export const useRealtimeStatus = () => useContext(Ctx).status;

function applyMessage(m: RealtimeMessage) {
  if (m.type === 'trip.updated') {
    let refetch = false;
    queryClient.setQueryData<TripView>(qk.trip(m.tripId), (old) => {
      if (!old) return old;
      // an SOS starting or ending carries details (message, position) that only the full view has
      if (old.state.sosActive !== m.state.sosActive) refetch = true;
      // extend the trail with the newest phone position so the map line grows between refreshes
      let track = old.track;
      const seen = m.state.lastSeen;
      if (seen && seen.source === 'phone' && m.trip.status === 'active') {
        const last = track[track.length - 1];
        if (!last || distanceM(last[0], last[1], seen.lat, seen.lon) > 8) track = [...track.slice(-1999), [seen.lat, seen.lon]];
      }
      return { ...old, trip: m.trip, legs: m.legs, state: m.state, track };
    });
    if (refetch) void queryClient.invalidateQueries({ queryKey: qk.trip(m.tripId) });
    let found = false;
    for (const scope of ['current', 'history'] as const) {
      queryClient.setQueryData<TripSummary[]>(qk.trips(scope), (old) => {
        if (!old) return old;
        const i = old.findIndex((t) => t.trip.id === m.tripId);
        if (i < 0) return old;
        found = true;
        const prev = old[i]!;
        const next: TripSummary = {
          ...prev,
          trip: m.trip,
          state: m.state,
          legs: m.legs.map((l) => ({ id: l.id, mode: l.mode, status: l.status, progress: l.progress, from: l.from, to: l.to })),
        };
        return [...old.slice(0, i), next, ...old.slice(i + 1)];
      });
    }
    // a trip we haven't listed yet (just shared with us), or one that moved between lists
    if (!found || m.trip.status === 'completed' || m.trip.status === 'cancelled') void queryClient.invalidateQueries({ queryKey: ['trips'] });
    if (!queryClient.getQueryData(qk.trip(m.tripId))) void queryClient.invalidateQueries({ queryKey: qk.trip(m.tripId) });
  } else if (m.type === 'trip.event') {
    queryClient.setQueryData<TripView>(qk.trip(m.tripId), (old) => {
      if (!old) return old;
      if (old.events.some((e) => e.id === m.event.id)) return old;
      return { ...old, events: [m.event, ...old.events].slice(0, 80) };
    });
  } else if (m.type === 'trip.removed') {
    queryClient.removeQueries({ queryKey: qk.trip(m.tripId) });
    void queryClient.invalidateQueries({ queryKey: ['trips'] });
  }
}

export function RealtimeProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>('closed');
  const connRef = useRef<ReturnType<ReturnType<typeof getApi>['realtime']> | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const conn = getApi().realtime({
      onMessage: applyMessage,
      onStatus: setStatus,
      onResync: () => void queryClient.invalidateQueries(),
    });
    connRef.current = conn;
    conn.start();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        conn.start(); // no-op if already running
        void queryClient.invalidateQueries();
      }
    });
    return () => {
      sub.remove();
      conn.stop();
      connRef.current = null;
      setStatus('closed');
    };
  }, [enabled]);

  const value = useMemo(() => ({ status }), [status]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
