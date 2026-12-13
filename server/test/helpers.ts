import { destinationPoint, distanceM, type LatLon, type Place, type TransportMode } from '@homeward/shared';
import { evaluate } from '../src/engine/evaluate';
import type { LegRow, NewEvent, PingRow, TripRow } from '../src/engine/types';

export const T0 = Date.parse('2026-10-21T09:00:00Z');
export const iso = (ms: number) => new Date(ms).toISOString();

export function place(name: string, lat: number, lon: number, extra: Partial<Place> = {}): Place {
  return { name, lat, lon, tz: 'UTC', ...extra };
}

export function mkLeg(i: number, mode: TransportMode, from: Place, to: Place, extra: Partial<LegRow> = {}): LegRow {
  return {
    id: `leg${i}`, tripId: 't1', idx: i, mode, carrier: null, number: null, from, to,
    schedDep: null, schedArr: null, estDep: null, estArr: null, actualDep: null, actualArr: null,
    status: 'scheduled', progress: 0, delayMin: 0, confidence: 0, position: null, notes: null, details: {},
    feedKey: null, route: null, manualDep: false, manualArr: false, announcedEta: null, announcedDelayMin: 0,
    distM: distanceM(from.lat, from.lon, to.lat, to.lon), flags: {}, feed: null, feedAt: null, ...extra,
  };
}

export function mkTrip(status: TripRow['status'] = 'active'): TripRow {
  return {
    id: 't1', travelerId: 'u1', title: 'Test', status, sharing: 'on', autoStart: false, consentAt: iso(T0), startedAt: iso(T0),
    endedAt: null, createdAt: iso(T0), origin: null, destination: null, sosActive: false, checkGraceMin: null, expectedBy: null,
    core: { currentLegId: null, progress: 0, eta: null, lastSeen: null, battery: null, updatedAt: iso(T0), flags: {} },
  };
}

/** Mimics what the server does around the engine: keeps rows, replays only new pings. */
export class Runner {
  trip: TripRow;
  legs: LegRow[];
  pings: PingRow[] = [];
  events: NewEvent[] = [];
  lastTs = 0;
  hour12: boolean | null = false;
  constructor(legs: LegRow[], status: TripRow['status'] = 'active') {
    this.legs = legs;
    this.trip = mkTrip(status);
  }
  run(now: number, newPings: PingRow[] = []): NewEvent[] {
    this.pings.push(...newPings);
    this.pings.sort((a, b) => a.ts - b.ts);
    const out = evaluate({
      now, trip: this.trip, legs: this.legs, pings: this.pings, replayAfter: this.lastTs,
      traveler: { name: 'Sara Khan', shareStops: false }, hour12: this.hour12, everPinged: this.pings.length > 0,
    });
    this.lastTs = this.pings.length ? this.pings[this.pings.length - 1]!.ts : this.lastTs;
    this.legs = out.legs;
    this.trip = { ...this.trip, ...out.trip };
    this.events.push(...out.events);
    return out.events;
  }
  get types() { return this.events.map((e) => e.type); }
  leg(i = 0) { return this.legs[i]!; }
}

export function ping(ts: number, p: LatLon, extra: Partial<PingRow> = {}): PingRow {
  return { ts, lat: p[0], lon: p[1], accuracy: 10, speed: null, heading: null, altitude: null, battery: 0.8, ...extra };
}

/** Pings along a straight line at constant speed. */
export function drive(from: LatLon, bearing: number, speed: number, startTs: number, durationSec: number, everySec: number, extra: Partial<PingRow> = {}): PingRow[] {
  const out: PingRow[] = [];
  for (let s = 0; s <= durationSec; s += everySec) {
    out.push(ping(startTs + s * 1000, destinationPoint(from[0], from[1], bearing, speed * s), { speed, ...extra }));
  }
  return out;
}
