import { distanceM, greatCircleInterpolate, localDate, type FlightInfo, type LivePosition, type Place } from '@homeward/shared';
import type { Config } from '../config';
import type { FlightSnapshot } from '../engine/types';
import { AIRLINE_ICAO, GAZETTEER } from './gazetteer';
import { tzOf } from './geo';
import { UpstreamError, type Upstream } from './http';

export interface SnapshotQuery {
  number: string | null;
  feedKey: string | null;
  schedDep: string | null;
  from: Place;
  to: Place;
  moving: boolean;
}

export interface FlightProvider {
  name: string;
  /** Can answer schedule lookups ("BA117 on 2026-10-21")? */
  canLookup: boolean;
  lookup(number: string, date: string): Promise<FlightInfo | null>;
  snapshot(q: SnapshotQuery): Promise<Partial<FlightSnapshot> | null>;
}

const iso = (ms: number) => new Date(ms).toISOString();
const emptySnap = (source: string): FlightSnapshot => ({
  status: null, cancelled: false, diverted: false, schedDep: null, schedArr: null, estDep: null, estArr: null,
  actualDep: null, actualArr: null, position: null, progress: null, details: {}, source,
});

/** Combines providers: first one that can look up answers lookups; snapshots are merged (schedule first, live position second). */
export class FlightService {
  constructor(
    readonly providers: FlightProvider[],
    readonly lookupName: 'flightaware' | 'mock' | 'none',
    readonly live: boolean,
  ) {}

  async lookup(number: string, date: string): Promise<FlightInfo | null> {
    for (const p of this.providers) {
      if (!p.canLookup) continue;
      const r = await p.lookup(number, date);
      if (r) return r;
    }
    return null;
  }

  async snapshot(q: SnapshotQuery): Promise<FlightSnapshot | null> {
    let merged = null as FlightSnapshot | null;
    for (const p of this.providers) {
      try {
        const s = await p.snapshot(q);
        if (!s) continue;
        if (!merged) merged = { ...emptySnap(p.name), ...s };
        else {
          merged = {
            ...merged,
            position: merged.position ?? s.position ?? null,
            status: merged.status ?? s.status ?? null,
            details: { ...(s.details ?? {}), ...merged.details },
            source: `${merged.source}+${p.name}`,
          };
        }
      } catch (e) {
        if (!(e instanceof UpstreamError)) throw e;
        // a provider outage must never break tracking: carry on with what we have
      }
    }
    return merged;
  }
}

// ---------------------------------------------------------------------------
// FlightAware AeroAPI (requires FLIGHTAWARE_API_KEY)
// ---------------------------------------------------------------------------

interface FaFlight {
  ident: string;
  ident_iata?: string | null;
  operator_iata?: string | null;
  operator?: string | null;
  fa_flight_id: string;
  origin?: { code?: string; code_iata?: string | null; name?: string; city?: string; timezone?: string } | null;
  destination?: { code?: string; code_iata?: string | null; name?: string; city?: string; timezone?: string } | null;
  scheduled_out?: string | null;
  estimated_out?: string | null;
  actual_out?: string | null;
  scheduled_off?: string | null;
  estimated_off?: string | null;
  actual_off?: string | null;
  scheduled_on?: string | null;
  estimated_on?: string | null;
  actual_on?: string | null;
  scheduled_in?: string | null;
  estimated_in?: string | null;
  actual_in?: string | null;
  cancelled?: boolean;
  diverted?: boolean;
  status?: string;
  progress_percent?: number;
  aircraft_type?: string | null;
  gate_origin?: string | null;
  gate_destination?: string | null;
  terminal_origin?: string | null;
  terminal_destination?: string | null;
  baggage_claim?: string | null;
}

interface FaAirport {
  name?: string;
  city?: string;
  code_iata?: string | null;
  latitude?: number;
  longitude?: number;
  timezone?: string;
}

export class FlightAwareProvider implements FlightProvider {
  name = 'flightaware';
  canLookup = true;
  constructor(
    private up: Upstream,
    private base: string,
    private key: string,
    /** Calls allowed per UTC day. FlightAware bills per call, so this is the owner's safety net against a runaway bill. */
    private dailyBudget = 5000,
  ) {}

  /** Counts today's calls (kept in the database so a restart does not reset it) and refuses once the budget is gone. */
  private spend() {
    const key = `fa:calls:${new Date(this.up.clock.now()).toISOString().slice(0, 10)}`;
    const used = this.up.cacheGet<number>(key) ?? 0;
    if (used >= this.dailyBudget) {
      if (used === this.dailyBudget) console.warn(`[flights] daily budget of ${this.dailyBudget} FlightAware calls reached; using phone and schedule data until tomorrow (UTC)`);
      this.up.cacheSet(key, used + 1, 2 * 86400_000);
      throw new UpstreamError('Daily flight-data budget reached');
    }
    this.up.cacheSet(key, used + 1, 2 * 86400_000);
  }

  private get<T>(path: string): Promise<T> {
    this.spend();
    return this.up.json<T>(`${this.base}${path}`, { headers: { 'x-apikey': this.key }, timeoutMs: 10000 });
  }

  private async airport(code: string, fallback: { name?: string; iata?: string | null }): Promise<Place> {
    const { value } = await this.up.cached<FaAirport | null>(`fa:airport:${code}`, 90 * 86400_000, async () => {
      try {
        return await this.get<FaAirport>(`/airports/${encodeURIComponent(code)}`);
      } catch {
        return null;
      }
    });
    const lat = value?.latitude;
    const lon = value?.longitude;
    if (lat == null || lon == null) {
      const g = GAZETTEER.find((x) => x.iata === (fallback.iata ?? code));
      if (g) return { name: g.name, lat: g.lat, lon: g.lon, tz: tzOf(g.lat, g.lon), iata: g.iata };
      throw new UpstreamError(`No coordinates for airport ${code}`);
    }
    return { name: value?.name ?? fallback.name ?? code, address: value?.city ?? null, lat, lon, tz: value?.timezone ?? tzOf(lat, lon), iata: value?.code_iata ?? fallback.iata ?? null };
  }

  private times(f: FaFlight) {
    return {
      schedDep: f.scheduled_out ?? f.scheduled_off ?? null,
      schedArr: f.scheduled_in ?? f.scheduled_on ?? null,
      estDep: f.estimated_out ?? f.estimated_off ?? null,
      // gate times for estimates (what tickets show); wheels-down for the actual "landed" moment
      estArr: f.estimated_in ?? f.estimated_on ?? null,
      actualDep: f.actual_off ?? null,
      actualArr: f.actual_on ?? f.actual_in ?? null,
    };
  }

  private details(f: FaFlight) {
    return {
      depTerminal: f.terminal_origin ?? null,
      depGate: f.gate_origin ?? null,
      arrTerminal: f.terminal_destination ?? null,
      arrGate: f.gate_destination ?? null,
      baggage: f.baggage_claim ?? null,
    };
  }

  /** The same flight is looked up again and again (edits, retries, family adding it too), so remember answers for a while, including "not found". */
  async lookup(number: string, date: string): Promise<FlightInfo | null> {
    const ident = number.replace(/\s+/g, '').toUpperCase();
    const { value } = await this.up.cached<{ f: FlightInfo | null }>(`fa:lookup:${ident}:${date}`, 10 * 60_000, async () => ({ f: await this.lookupUncached(ident, date) }));
    return value.f;
  }

  private async lookupUncached(ident: string, date: string): Promise<FlightInfo | null> {
    const day = Date.parse(`${date}T00:00:00Z`);
    const start = iso(day - 12 * 3600_000);
    const end = iso(day + 36 * 3600_000);
    const j = await this.get<{ flights?: FaFlight[] }>(`/flights/${encodeURIComponent(ident)}?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`);
    const flights = (j.flights ?? []).filter((f) => f.origin?.code && f.destination?.code);
    if (!flights.length) return null;
    // choose the one departing on the requested local date
    let pick = flights[0]!;
    for (const f of flights) {
      const sd = f.scheduled_out ?? f.scheduled_off;
      if (sd && localDate(sd, f.origin?.timezone ?? 'UTC') === date) {
        pick = f;
        break;
      }
    }
    const [from, to] = await Promise.all([
      this.airport(pick.origin!.code!, { name: pick.origin!.name, iata: pick.origin!.code_iata }),
      this.airport(pick.destination!.code!, { name: pick.destination!.name, iata: pick.destination!.code_iata }),
    ]);
    const t = this.times(pick);
    return {
      carrier: pick.operator ?? pick.operator_iata ?? null,
      number: pick.ident_iata ?? ident,
      from,
      to,
      ...t,
      actualDep: t.actualDep,
      actualArr: t.actualArr,
      status: pick.status ?? null,
      aircraft: pick.aircraft_type ?? null,
      details: this.details(pick),
      feedKey: pick.fa_flight_id,
      source: 'flightaware',
    };
  }

  async snapshot(q: SnapshotQuery): Promise<Partial<FlightSnapshot> | null> {
    const id = q.feedKey ?? q.number?.replace(/\s+/g, '').toUpperCase();
    if (!id) return null;
    const j = await this.get<{ flights?: FaFlight[] }>(`/flights/${encodeURIComponent(id)}`);
    const f = q.feedKey ? j.flights?.find((x) => x.fa_flight_id === q.feedKey) ?? j.flights?.[0] : j.flights?.[0];
    if (!f) return null;
    const status = (f.status ?? '').toLowerCase();
    const t = this.times(f);
    const airborne = !!t.actualDep && !t.actualArr;
    const snap: Partial<FlightSnapshot> = {
      status: f.cancelled ? 'cancelled' : t.actualArr || /arrived|landed/.test(status) ? 'landed' : airborne || /en route/.test(status) ? 'airborne' : 'scheduled',
      cancelled: !!f.cancelled,
      diverted: !!f.diverted,
      ...t,
      progress: typeof f.progress_percent === 'number' ? f.progress_percent / 100 : null,
      details: this.details(f),
      position: null,
      source: 'flightaware',
    };
    if (airborne) {
      try {
        const pos = await this.get<{ last_position?: { latitude: number; longitude: number; altitude?: number; groundspeed?: number; heading?: number; timestamp?: string } }>(`/flights/${encodeURIComponent(f.fa_flight_id)}/position`);
        const lp = pos.last_position;
        if (lp) {
          snap.position = {
            lat: lp.latitude,
            lon: lp.longitude,
            at: lp.timestamp ?? iso(this.up.clock.now()),
            source: 'feed',
            altitude: lp.altitude != null ? lp.altitude * 30.48 : null, // hundreds of feet → metres
            speed: lp.groundspeed != null ? lp.groundspeed * 0.5144 : null, // knots → m/s
            heading: lp.heading ?? null,
          };
        }
      } catch {
        /* position is a bonus */
      }
    }
    return snap;
  }
}

// ---------------------------------------------------------------------------
// OpenSky live positions (free; anonymous or OAuth2 client credentials)
// ---------------------------------------------------------------------------

export function callsignFor(number: string): string | null {
  const m = number.replace(/\s+/g, '').toUpperCase().match(/^([A-Z0-9]{2})0*(\d{1,4})[A-Z]?$/);
  if (!m) return null;
  const icao = AIRLINE_ICAO[m[1]!];
  return icao ? `${icao}${m[2]}` : null;
}

export class OpenSkyProvider implements FlightProvider {
  name = 'opensky';
  canLookup = false;
  private token: { value: string; exp: number } | null = null;
  constructor(
    private up: Upstream,
    private base: string,
    private authUrl: string,
    private clientId: string | null,
    private clientSecret: string | null,
  ) {}

  async lookup(): Promise<FlightInfo | null> {
    return null;
  }

  private async headers(): Promise<Record<string, string>> {
    if (!this.clientId || !this.clientSecret) return {};
    const now = this.up.clock.now();
    if (!this.token || this.token.exp < now + 30_000) {
      const res = await this.up.fetchFn(this.authUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: this.clientId, client_secret: this.clientSecret }),
      });
      if (!res.ok) throw new UpstreamError(`OpenSky auth ${res.status}`, res.status);
      const j = (await res.json()) as { access_token: string; expires_in: number };
      this.token = { value: j.access_token, exp: now + j.expires_in * 1000 };
    }
    return { Authorization: `Bearer ${this.token.value}` };
  }

  async snapshot(q: SnapshotQuery): Promise<Partial<FlightSnapshot> | null> {
    if (!q.number || !q.moving) return null;
    const callsign = callsignFor(q.number);
    if (!callsign) return null;
    // look around where the aircraft should be by now
    const now = this.up.clock.now();
    const dep = q.schedDep ? Date.parse(q.schedDep) : now;
    const total = (distanceM(q.from.lat, q.from.lon, q.to.lat, q.to.lon) / 230) * 1000;
    const f = Math.min(1, Math.max(0, (now - dep) / Math.max(total, 1)));
    const [la, lo] = greatCircleInterpolate([q.from.lat, q.from.lon], [q.to.lat, q.to.lon], f);
    const d = 3;
    const url = `${this.base}/states/all?lamin=${(la - d).toFixed(2)}&lomin=${(lo - d).toFixed(2)}&lamax=${(la + d).toFixed(2)}&lomax=${(lo + d).toFixed(2)}`;
    const j = await this.up.json<{ time: number; states: Array<Array<unknown>> | null }>(url, { headers: await this.headers(), timeoutMs: 8000 });
    const s = (j.states ?? []).find((x) => String(x[1] ?? '').trim().toUpperCase() === callsign);
    if (!s) return null;
    const onGround = !!s[8];
    const lon = s[5] as number | null;
    const lat = s[6] as number | null;
    if (lat == null || lon == null) return null;
    const pos: LivePosition = {
      lat, lon, at: iso(((s[3] as number | null) ?? j.time) * 1000), source: 'feed',
      altitude: (s[7] as number | null) ?? (s[13] as number | null), speed: s[9] as number | null, heading: s[10] as number | null,
    };
    return { status: onGround ? 'on_ground' : 'airborne', position: pos, source: 'opensky' };
  }
}

// ---------------------------------------------------------------------------
// Deterministic demo provider (demo mode and tests only)
// ---------------------------------------------------------------------------

export class MockFlightProvider implements FlightProvider {
  name = 'demo';
  canLookup = true;
  constructor(private now: () => number) {}

  private plan(number: string, date: string) {
    const id = number.replace(/\s+/g, '').toUpperCase();
    let h = 7;
    for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const airports = GAZETTEER.filter((g) => g.kind === 'airport');
    const from = airports[h % airports.length]!;
    let to = airports[(h >>> 5) % airports.length]!;
    if (to === from) to = airports[(airports.indexOf(from) + 7) % airports.length]!;
    const km = distanceM(from.lat, from.lon, to.lat, to.lon) / 1000;
    const durMin = Math.round((km / 820) * 60 + 25);
    const depMs = Date.parse(`${date}T00:00:00Z`) + (6 + (h % 14)) * 3600_000 + ((h >>> 3) % 4) * 15 * 60_000;
    const delayMin = id.endsWith('9') ? 40 : 0;
    const place = (g: typeof from): Place => ({ name: g.name, lat: g.lat, lon: g.lon, tz: tzOf(g.lat, g.lon), iata: g.iata });
    return { id, from: place(from), to: place(to), depMs, arrMs: depMs + durMin * 60_000, delayMin };
  }

  async lookup(number: string, date: string): Promise<FlightInfo | null> {
    if (!/^[A-Z0-9]{2,3}\s?\d{1,4}[A-Z]?$/i.test(number)) return null;
    const p = this.plan(number, date);
    return {
      carrier: 'Demo Air', number: p.id, from: p.from, to: p.to, schedDep: iso(p.depMs), schedArr: iso(p.arrMs),
      estDep: iso(p.depMs + p.delayMin * 60_000), estArr: iso(p.arrMs + p.delayMin * 60_000), actualDep: null, actualArr: null,
      status: 'Scheduled', aircraft: 'A320', details: { depGate: 'B12', depTerminal: '2' }, feedKey: `demo:${p.id}:${date}`, source: 'demo',
    };
  }

  async snapshot(q: SnapshotQuery): Promise<Partial<FlightSnapshot> | null> {
    const key = q.feedKey;
    if (!key?.startsWith('demo:')) return null;
    const [, id, date] = key.split(':') as [string, string, string];
    const p = this.plan(id, date);
    const now = this.now();
    const dep = p.depMs + p.delayMin * 60_000;
    const arr = p.arrMs + p.delayMin * 60_000;
    const base: Partial<FlightSnapshot> = {
      cancelled: false, diverted: false, schedDep: iso(p.depMs), schedArr: iso(p.arrMs), estDep: iso(dep), estArr: iso(arr),
      details: { depGate: 'B12', depTerminal: '2' }, source: 'demo',
    };
    if (now < dep) return { ...base, status: 'scheduled' };
    if (now < arr) {
      const f = (now - dep) / (arr - dep);
      const [lat, lon] = greatCircleInterpolate([p.from.lat, p.from.lon], [p.to.lat, p.to.lon], f);
      return { ...base, status: 'airborne', actualDep: iso(dep), progress: f, position: { lat, lon, at: iso(now), source: 'feed', altitude: 10500, speed: 230, heading: null } };
    }
    return { ...base, status: 'landed', actualDep: iso(dep), actualArr: iso(arr), progress: 1 };
  }
}

export function createFlightService(cfg: Config, up: Upstream, now: () => number): FlightService {
  const list: FlightProvider[] = [];
  let lookupName: 'flightaware' | 'mock' | 'none' = 'none';
  const mode = cfg.providers.flights;
  if ((mode === 'auto' || mode === 'flightaware') && cfg.flightawareKey) {
    list.push(new FlightAwareProvider(up, cfg.urls.flightaware, cfg.flightawareKey, cfg.flightawareDailyCalls));
    lookupName = 'flightaware';
  } else if (mode === 'mock') {
    list.push(new MockFlightProvider(now));
    lookupName = 'mock';
  }
  if (cfg.providers.opensky && mode !== 'mock') {
    list.push(new OpenSkyProvider(up, cfg.urls.opensky, cfg.urls.openskyAuth, cfg.openskyClientId, cfg.openskyClientSecret));
  }
  return new FlightService(list, lookupName, list.some((p) => p.name === 'opensky' || p.name === 'flightaware' || p.name === 'demo'));
}
