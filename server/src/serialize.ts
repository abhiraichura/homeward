// Turns internal rows into wire types, applying the viewer's perspective and privacy level.

import {
  greatCircleArc,
  levelIncludes,
  visibleLevel,
  maskContact,
  simplify,
  type Leg,
  type LatLon,
  type Liveness,
  type PublicUser,
  type SosInfo,
  type Trip,
  type TripEvent,
  type TripState,
  type TripSummary,
  type TripView,
  type Watcher,
} from '@homeward/shared';
import type { Db } from './db';
import { MODES } from './engine/modes';
import { headline, withViewerTime } from './engine/story';
import type { LegRow, TripCore, TripRow } from './engine/types';
import { getPublicUsers } from './repo/users';
import { getLegs, getTrip, latestSos, listEvents, listWatchers, memberWatcher, trackOf, type EventRow, type WatcherRow } from './repo/trips';
import type { Config } from './config';
import { getUser } from './repo/users';

export interface Viewer {
  role: 'traveler' | 'watcher';
  userId: string | null;
  watcher: WatcherRow | null;
  hour12: boolean | null;
  tz: string | null;
}

export const detailOf = (v: Viewer) => (v.role === 'traveler' ? 'all' : v.watcher?.detail ?? 'key');
const hidesLive = (v: Viewer) => detailOf(v) === 'arrival';

export function resolveViewer(db: Db, trip: TripRow, userId: string): Viewer | null {
  const u = getUser(db, userId);
  if (trip.travelerId === userId) {
    return { role: 'traveler', userId, watcher: null, hour12: u?.prefs.hour12 ?? null, tz: u?.prefs.timezone ?? null };
  }
  const w = memberWatcher(db, trip.id, userId);
  if (!w) return null;
  return { role: 'watcher', userId, watcher: w, hour12: u?.prefs.hour12 ?? null, tz: u?.prefs.timezone ?? null };
}

export function linkViewer(w: WatcherRow): Viewer {
  return { role: 'watcher', userId: null, watcher: w, hour12: false, tz: w.tz };
}

export const tripToWire = (t: TripRow): Trip => ({
  id: t.id, travelerId: t.travelerId, title: t.title, status: t.status, sharing: t.sharing, autoStart: t.autoStart,
  origin: t.origin, destination: t.destination, createdAt: t.createdAt, startedAt: t.startedAt, endedAt: t.endedAt, consentAt: t.consentAt, checkGraceMin: t.checkGraceMin, expectedBy: t.expectedBy,
});

export function legToWire(l: LegRow, hideLive: boolean): Leg {
  return {
    id: l.id, tripId: l.tripId, idx: l.idx, mode: l.mode, carrier: l.carrier, number: l.number, from: l.from, to: l.to,
    schedDep: l.schedDep, schedArr: l.schedArr, estDep: l.estDep, estArr: l.estArr, actualDep: l.actualDep, actualArr: l.actualArr,
    status: l.status, progress: l.progress, delayMin: l.delayMin, confidence: l.confidence,
    position: hideLive ? null : l.position, notes: l.notes, details: l.details,
  };
}

function liveness(trip: TripRow, legs: LegRow[], core: TripCore, now: number): Liveness {
  if (trip.status !== 'active') return 'none';
  const cur = legs.find((l) => l.id === core.currentLegId);
  const seen = core.lastSeen;
  if (!seen) return cur?.mode === 'flight' && cur.status === 'moving' ? 'recent' : 'none';
  const age = (now - Date.parse(seen.at)) / 1000;
  if (seen.source === 'schedule') return 'none';
  const mc = cur ? MODES[cur.mode] : MODES.car;
  if (cur?.mode === 'flight' && cur.status === 'moving' && seen.source === 'feed') return age < 10 * 60 ? 'live' : 'recent';
  if (age <= 150) return 'live';
  if (age <= mc.staleSec) return 'recent';
  return 'stale';
}

export function stateFor(trip: TripRow, legs: LegRow[], traveler: PublicUser, viewer: Viewer, now: number): TripState {
  const core = trip.core;
  const hide = hidesLive(viewer);
  const live = hide ? 'none' : liveness(trip, legs, core, now);
  const h = headline({
    who: { name: traveler.name, call: traveler.callName, self: viewer.role === 'traveler' },
    trip,
    legs,
    core,
    now,
    fmt: { hour12: viewer.hour12 },
    liveness: live,
  });
  return {
    headline: h.headline,
    subline: h.subline,
    status: trip.status,
    sharing: trip.sharing,
    currentLegId: core.currentLegId,
    progress: core.progress,
    eta: core.eta,
    lastSeen: hide ? null : core.lastSeen,
    liveness: live,
    sosActive: trip.sosActive,
    battery: hide ? null : core.battery,
    updatedAt: core.updatedAt,
    check: viewer.role === 'traveler' && trip.status === 'active' ? (core.flags.checkAlerted ? 'alerted' : core.flags.checkAskedAt ? 'asked' : null) : null,
  };
}

export function eventToWire(e: EventRow, viewer: Viewer): TripEvent {
  const data = { ...e.data };
  const self = data.self as string | undefined;
  delete data.self;
  let message = e.message;
  if (viewer.role === 'traveler' && self) message = self;
  else message = withViewerTime(message, e.data, viewer.tz, { hour12: viewer.hour12 });
  if (viewer.role === 'watcher' && hidesLive(viewer) && e.type !== 'sos') {
    delete data.lat;
    delete data.lon;
  }
  return { id: e.id, tripId: e.tripId, legId: e.legId, type: e.type, severity: e.severity, message, at: e.at, data };
}

export function visibleEvents(events: EventRow[], viewer: Viewer): EventRow[] {
  if (viewer.role === 'traveler') return events;
  const detail = detailOf(viewer);
  return events.filter((e) => e.type !== 'check_in' && (e.type === 'sos' || e.type === 'sos_resolved' || levelIncludes(visibleLevel(detail), e.type)));
}

export function consentOf(w: Pick<WatcherRow, 'kind' | 'contactKind' | 'consentAt' | 'declinedAt'>): Watcher['consent'] {
  if (!(w.kind === 'link' && w.contactKind)) return 'not_needed';
  if (w.declinedAt) return 'declined';
  return w.consentAt ? 'accepted' : 'waiting';
}

export function watcherToWire(w: WatcherRow, cfg: Config, includeUrl: boolean, users: Map<string, PublicUser>): Watcher {
  return {
    id: w.id,
    tripId: w.tripId,
    kind: w.kind,
    user: w.userId ? users.get(w.userId) ?? null : null,
    label: w.label,
    contactKind: w.contactKind,
    contactHint: maskContact(w.contactKind, w.contact),
    detail: w.detail,
    quiet: w.quiet,
    url: includeUrl && w.token && consentOf(w) !== 'waiting' && consentOf(w) !== 'declined' ? `${cfg.publicUrl}/w/${w.token}` : null,
    consent: consentOf(w),
    inviteSentAt: w.inviteSentAt,
    lang: w.lang,
    createdAt: w.createdAt,
    lastOpenedAt: w.lastOpenedAt,
    revokedAt: w.revokedAt,
  };
}

export function routesOf(legs: LegRow[]): Record<string, LatLon[]> {
  const out: Record<string, LatLon[]> = {};
  for (const l of legs) {
    if (l.route?.polyline.length) out[l.id] = l.route.polyline.length > 300 ? simplify(l.route.polyline, 30) : l.route.polyline;
    else if (l.mode === 'flight') out[l.id] = greatCircleArc([l.from.lat, l.from.lon], [l.to.lat, l.to.lon], 48);
    else out[l.id] = [[l.from.lat, l.from.lon], [l.to.lat, l.to.lon]];
  }
  return out;
}

export function sosOf(db: Db, tripId: string): SosInfo | null {
  const s = latestSos(db, tripId);
  if (!s || s.resolvedAt) return null;
  return { id: s.id, at: s.at, lat: s.lat, lon: s.lon, message: s.message, resolvedAt: null };
}

export function buildView(db: Db, cfg: Config, tripId: string, viewer: Viewer, now: number): TripView | null {
  const trip = getTrip(db, tripId);
  if (!trip) return null;
  const legs = getLegs(db, tripId);
  const users = getPublicUsers(db, [trip.travelerId]);
  const traveler = users.get(trip.travelerId) ?? { id: trip.travelerId, name: 'Traveller', color: '#2b6cd9' };
  const hide = hidesLive(viewer);
  const events = visibleEvents(listEvents(db, tripId, { limit: 60 }), viewer).map((e) => eventToWire(e, viewer));
  let watchers: Watcher[] | null = null;
  if (viewer.role === 'traveler') {
    const rows = listWatchers(db, tripId);
    const wu = getPublicUsers(db, rows.map((w) => w.userId).filter(Boolean) as string[]);
    watchers = rows.map((w) => watcherToWire(w, cfg, true, wu));
  }
  return {
    trip: tripToWire(trip),
    traveler,
    legs: legs.map((l) => legToWire(l, hide)),
    state: stateFor(trip, legs, traveler, viewer, now),
    events,
    watchers,
    routes: routesOf(legs),
    track: hide ? [] : trackOf(db, tripId),
    sos: sosOf(db, tripId),
    viewer: { role: viewer.role, watcherId: viewer.watcher?.id ?? null },
  };
}

export function buildSummary(db: Db, trip: TripRow, role: 'traveler' | 'watcher', viewer: Viewer, now: number): TripSummary {
  const legs = getLegs(db, trip.id);
  const users = getPublicUsers(db, [trip.travelerId]);
  const traveler = users.get(trip.travelerId) ?? { id: trip.travelerId, name: 'Traveller', color: '#2b6cd9' };
  return {
    trip: tripToWire(trip),
    traveler,
    state: stateFor(trip, legs, traveler, viewer, now),
    legs: legs.map((l) => ({ id: l.id, mode: l.mode, status: l.status, progress: l.progress, from: l.from, to: l.to })),
    role,
  };
}
