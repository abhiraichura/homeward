// Builds the payload the map renders from a TripView. Pure and dependency-light so the
// app, the watcher page and the tests all share one implementation.

import type { LatLon, MapLeg, MapMarker, MapPayload, TripView } from './types';
import { greatCircleArc } from './geo';

export interface MapOptions {
  theme: 'light' | 'dark';
  focus?: MapPayload['focus'];
  markers?: MapMarker[];
  /** Only show this leg's route highlighted; others are drawn muted. Defaults to all. */
  hideTrack?: boolean;
}

export function viewToMapPayload(view: TripView, opts: MapOptions): MapPayload {
  const legs: MapLeg[] = view.legs.map((l) => ({
    id: l.id,
    mode: l.mode,
    status: l.status,
    from: { lat: l.from.lat, lon: l.from.lon, name: l.from.name },
    to: { lat: l.to.lat, lon: l.to.lon, name: l.to.name },
    route: view.routes[l.id] ?? (l.mode === 'flight' ? greatCircleArc([l.from.lat, l.from.lon], [l.to.lat, l.to.lon], 48) : null),
  }));

  const cur = view.legs.find((l) => l.id === view.state.currentLegId) ?? null;
  const seen = view.state.lastSeen;
  const live = view.state.liveness;
  const position: MapPayload['position'] =
    seen && view.state.status === 'active' && seen.source !== 'schedule'
      ? {
          lat: seen.lat,
          lon: seen.lon,
          mode: cur?.mode ?? 'other',
          source: seen.source,
          heading: seen.heading ?? null,
          label: view.traveler.name,
          stale: live === 'stale',
        }
      : null;

  const markers: MapMarker[] = [...(opts.markers ?? [])];
  if (view.sos) markers.push({ id: 'sos', lat: view.sos.lat ?? seen?.lat ?? 0, lon: view.sos.lon ?? seen?.lon ?? 0, label: 'SOS', kind: 'sos' });

  return {
    legs,
    track: opts.hideTrack ? [] : (view.track as LatLon[]),
    position,
    markers: markers.filter((m) => Number.isFinite(m.lat) && Number.isFinite(m.lon) && !(m.lat === 0 && m.lon === 0)),
    sos: !!view.sos,
    theme: opts.theme,
    focus: opts.focus ?? 'fit',
  };
}
