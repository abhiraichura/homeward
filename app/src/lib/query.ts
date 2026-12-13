import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { QueryClient, type QueryKey } from '@tanstack/react-query';
import { ApiError, type TripSummary, type TripView } from '@homeward/shared';
import { Platform } from 'react-native';
import { storage as webStorage } from './storage';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      gcTime: 24 * 3600_000,
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
      refetchOnWindowFocus: true,
      networkMode: 'offlineFirst',
    },
    mutations: { networkMode: 'online' },
  },
});

export const persister = createAsyncStoragePersister({
  storage: Platform.OS === 'web' ? webStorage : AsyncStorage,
  key: 'hw.cache',
  throttleTime: 2000,
});

const PERSIST_ROOTS = new Set(['trips', 'trip', 'circles', 'config', 'places']);
export const shouldPersist = (key: QueryKey) => PERSIST_ROOTS.has(String(key[0]));

export const qk = {
  trips: (scope: 'current' | 'history') => ['trips', scope] as const,
  trip: (id: string) => ['trip', id] as const,
  circles: ['circles'] as const,
  config: ['config'] as const,
};

/** Put a fresh TripView in the cache and keep the list summaries in step. */
export function primeTrip(view: TripView) {
  queryClient.setQueryData(qk.trip(view.trip.id), view);
  for (const scope of ['current', 'history'] as const) {
    queryClient.setQueryData<TripSummary[]>(qk.trips(scope), (old) => {
      if (!old) return old;
      const idx = old.findIndex((t) => t.trip.id === view.trip.id);
      if (idx < 0) return old;
      const prev = old[idx]!;
      const next: TripSummary = {
        ...prev,
        trip: view.trip,
        state: view.state,
        legs: view.legs.map((l) => ({ id: l.id, mode: l.mode, status: l.status, progress: l.progress, from: l.from, to: l.to })),
      };
      return [...old.slice(0, idx), next, ...old.slice(idx + 1)];
    });
  }
  void queryClient.invalidateQueries({ queryKey: ['trips'] });
}

export async function resetCaches() {
  queryClient.clear();
  try {
    await persister.removeClient();
  } catch {
    /* ignore */
  }
}
