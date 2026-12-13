import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { getApi } from './api';
import { qk, queryClient } from './query';

export function useTrips(scope: 'current' | 'history', enabled = true) {
  const q = useQuery({ queryKey: qk.trips(scope), queryFn: () => getApi().trips(scope), enabled });
  // Quietly fetch the full view of trips happening now, so they still open when the signal drops.
  const data = q.data;
  useEffect(() => {
    if (!data || scope !== 'current') return;
    for (const t of data.slice(0, 8)) {
      if (t.trip.status === 'completed' || t.trip.status === 'cancelled') continue;
      void queryClient.prefetchQuery({ queryKey: qk.trip(t.trip.id), queryFn: () => getApi().trip(t.trip.id), staleTime: 60_000 });
    }
  }, [data, scope]);
  return q;
}

export function useTrip(id: string | undefined) {
  return useQuery({
    queryKey: qk.trip(id ?? ''),
    queryFn: () => getApi().trip(id!),
    enabled: !!id,
    // the websocket keeps this fresh; polling is the safety net while a trip is live
    refetchInterval: (q) => (q.state.data?.state.status === 'active' ? 45_000 : false),
  });
}

export function useCircles() {
  return useQuery({ queryKey: qk.circles, queryFn: () => getApi().circles() });
}

export function useConfig() {
  return useQuery({ queryKey: qk.config, queryFn: () => getApi().config(), staleTime: 10 * 60_000 });
}
