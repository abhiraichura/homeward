import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { openDb } from '../src/db';
import { OsmDiscovery } from '../src/providers/discovery';
import { FlightAwareProvider, OpenSkyProvider, callsignFor, createFlightService } from '../src/providers/flights';
import { NominatimGeocoder, ResilientGeocoder } from '../src/providers/geo';
import { Upstream, type FetchFn } from '../src/providers/http';
import { OsrmRouter } from '../src/providers/routing';

const clock = { t: Date.parse('2026-10-22T10:00:00Z'), now() { return this.t; } };

interface Call { url: string; init?: RequestInit }
let calls: Call[];
let routes: Array<{ match: RegExp; reply: () => { status?: number; body: unknown } }>;
const fetchFn: FetchFn = async (input, init) => {
  const url = String(input);
  calls.push({ url, init });
  const r = routes.find((x) => x.match.test(url));
  if (!r) return new Response('no route', { status: 404 });
  const { status = 200, body } = r.reply();
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
};
const on = (match: RegExp, body: unknown, status = 200) => routes.push({ match, reply: () => ({ status, body }) });

let up: Upstream;
beforeEach(() => {
  calls = [];
  routes = [];
  up = new Upstream(openDb(':memory:'), fetchFn, 'Homeward-Test/1.0 (test@example.com)', clock);
});

describe('Upstream', () => {
  it('sends a User-Agent, maps HTTP errors, and caches by key', async () => {
    on(/example\.test\/ok/, { n: 1 });
    on(/example\.test\/boom/, { error: 'x' }, 503);
    expect(await up.json('https://example.test/ok')).toEqual({ n: 1 });
    expect((calls[0]!.init!.headers as Record<string, string>)['User-Agent']).toContain('Homeward-Test');
    await expect(up.json('https://example.test/boom')).rejects.toMatchObject({ status: 503 });
    let runs = 0;
    const a = await up.cached('k', 1000, async () => ++runs);
    const b = await up.cached('k', 1000, async () => ++runs);
    expect([a.cached, b.cached, runs]).toEqual([false, true, 1]);
    clock.t += 2000;
    expect((await up.cached('k', 1000, async () => ++runs)).cached).toBe(false);
  });
});

describe('Nominatim geocoder', () => {
  const heathrow = { place_id: 1, osm_type: 'way', osm_id: 42, lat: '51.4700223', lon: '-0.4542955', display_name: 'London Heathrow Airport, Hounslow, England', name: 'London Heathrow Airport', category: 'aeroway', type: 'aerodrome', extratags: { iata: 'LHR' }, address: { city: 'London' } };
  const bar = { place_id: 2, osm_type: 'node', osm_id: 7, lat: '51.47', lon: '-0.45', display_name: 'Heathrow Bar, London', name: 'Heathrow Bar', category: 'amenity', type: 'bar' };

  it('maps results, filters airports, and caches', async () => {
    on(/\/search\?/, [bar, heathrow]);
    const g = new NominatimGeocoder(up, 'https://nominatim.test');
    const all = await g.search('Heathrow');
    expect(all).toHaveLength(2);
    expect(all[1]).toMatchObject({ name: 'London Heathrow Airport', iata: 'LHR', kind: 'aeroway:aerodrome' });
    expect(all[1]!.tz).toBe('Europe/London');
    const airports = await g.search('Heathrow', { airports: true });
    expect(airports.map((a) => a.iata)).toEqual(['LHR']);
    const n = calls.length;
    await g.search('Heathrow');
    expect(calls.length).toBe(n); // served from cache
  });

  it('reverse geocodes and returns the requested coordinates', async () => {
    on(/\/reverse\?/, { place_id: 3, osm_type: 'way', osm_id: 9, lat: '38.7', lon: '-9.1', display_name: 'Rua Augusta, Lisbon', name: 'Rua Augusta', address: { city: 'Lisbon' } });
    const g = new NominatimGeocoder(up, 'https://nominatim.test');
    const r = await g.reverse(38.7223, -9.1393);
    expect(r).toMatchObject({ lat: 38.7223, lon: -9.1393, name: 'Rua Augusta, Lisbon' });
  });

  it('falls back to the built-in gazetteer when the service is down, and always resolves airport codes', async () => {
    on(/\/search\?/, { error: 'down' }, 502);
    const g = new ResilientGeocoder(new NominatimGeocoder(up, 'https://nominatim.test'));
    const r = await g.search('Lisbon');
    expect(r[0]!.name).toMatch(/Lisbon/);
    on(/\/search\?/, [bar]);
    const lhr = await g.search('LHR');
    expect(lhr[0]!.iata).toBe('LHR');
  });
});

describe('OSRM router', () => {
  it('returns a simplified road geometry and falls back to an estimate on failure', async () => {
    const coords = Array.from({ length: 200 }, (_, i) => [0.4685 - i * 0.0028, 51.7356 - i * 0.0011]);
    on(/\/route\/v1\/driving\//, { code: 'Ok', routes: [{ distance: 60500, duration: 3000, geometry: { coordinates: coords } }] });
    const r = new OsrmRouter(up, 'https://osrm.test');
    const p = await r.route('car', { lat: 51.7356, lon: 0.4685 }, { lat: 51.5079, lon: -0.0877 });
    expect(p.source).toBe('osrm');
    expect(p.distanceM).toBe(60500);
    expect(p.polyline.length).toBeLessThan(200);
    expect(p.polyline[0]![0]).toBeCloseTo(51.7356, 3); // [lat, lon] order, not GeoJSON order
    expect(calls[0]!.url).toContain('0.4685,51.7356;-0.0877,51.5079');

    routes = [];
    on(/\/route\/v1\//, { code: 'NoRoute' });
    const f = await new OsrmRouter(up, 'https://osrm2.test').route('bus', { lat: 10, lon: 10 }, { lat: 10.5, lon: 10.5 });
    expect(f.source).toBe('estimate');
    expect((await r.route('flight', { lat: 51, lon: 0 }, { lat: 38.7, lon: -9.1 })).source).toBe('estimate');
  });
});

describe('OpenStreetMap + Wikipedia discovery', () => {
  const overpass = {
    elements: [
      { type: 'node', id: 1, lat: 51.5, lon: -0.101, tags: { amenity: 'restaurant', name: 'Green Fork', cuisine: 'vegan;indian', 'diet:vegan': 'yes', wheelchair: 'yes', opening_hours: 'Mo-Su 09:00-22:00', 'addr:street': 'High St', 'addr:housenumber': '4' } },
      { type: 'node', id: 2, lat: 51.502, lon: -0.1, tags: { amenity: 'restaurant', name: 'Steak Barn' } },
      { type: 'node', id: 3, lat: 51.5005, lon: -0.1, tags: { amenity: 'fuel', brand: 'Shell' } },
      { type: 'way', id: 4, center: { lat: 51.503, lon: -0.099 }, tags: { amenity: 'toilets' } },
      { type: 'node', id: 5, lat: 51.5, lon: -0.1, tags: { amenity: 'restaurant' } }, // no name: skipped
      { type: 'node', id: 6, lat: 51.5, lon: -0.101, tags: { amenity: 'restaurant', name: 'Green Fork' } }, // duplicate of id 1
    ],
  };
  const wiki = {
    query: {
      pages: [
        { pageid: 100, title: 'Far Castle', extract: 'A castle far away.', coordinates: [{ lat: 51.55, lon: -0.1 }], fullurl: 'https://en.wikipedia.org/wiki/Far_Castle' },
        { pageid: 101, title: 'Near Church', extract: 'A church nearby.', coordinates: [{ lat: 51.501, lon: -0.1 }], thumbnail: { source: 'https://upload.test/c.jpg' } },
        { pageid: 102, title: 'No coords', extract: 'x' },
      ],
    },
  };

  it('ranks by distance, flags diet matches, de-duplicates and cites sources', async () => {
    on(/overpass\.test/, overpass);
    on(/wiki\.test/, wiki);
    const d = new OsmDiscovery(up, 'https://overpass.test/api', 'https://wiki.test/w');
    const r = await d.around({ lat: 51.5, lon: -0.1, radius: 3000, kinds: null, diet: ['vegan'], label: 'London' });
    const names = r.places.map((p) => p.name);
    expect(names).toEqual(['Shell', 'Green Fork', 'Steak Barn', 'Public toilets']);
    expect(r.places.find((p) => p.name === 'Green Fork')).toMatchObject({ kind: 'food', dietMatch: true, accessible: true, cuisine: 'vegan, indian', address: '4 High St' });
    expect(r.places.find((p) => p.name === 'Steak Barn')!.dietMatch).toBe(false);
    expect(r.history.map((h) => h.title)).toEqual(['Near Church', 'Far Castle']);
    expect(r.history[0]!.thumbnail).toBe('https://upload.test/c.jpg');
    expect(r.attribution.join(' ')).toMatch(/OpenStreetMap/);
    expect(r.attribution.join(' ')).toMatch(/Wikipedia/);
    // overpass is queried with a POST body
    const op = calls.find((c) => c.url.includes('overpass.test'))!;
    expect(op.init!.method).toBe('POST');
    expect(String(op.init!.body)).toContain('around%3A3000');
    // second call is cached
    const n = calls.length;
    const again = await d.around({ lat: 51.5, lon: -0.1, radius: 3000, kinds: null, diet: [], label: 'London' });
    expect(calls.length).toBe(n);
    expect(again.cached).toBe(true);
  });

  it('survives Wikipedia being down', async () => {
    on(/overpass\.test/, overpass);
    on(/wiki\.test/, {}, 500);
    const d = new OsmDiscovery(up, 'https://overpass.test/api', 'https://wiki.test/w');
    const r = await d.around({ lat: 51.5, lon: -0.1, radius: 3000, kinds: ['food'], diet: [], label: 'x' });
    expect(r.history).toEqual([]);
    expect(r.places.length).toBeGreaterThan(0);
  });
});

describe('FlightAware AeroAPI', () => {
  const flight = {
    ident: 'BAW117', ident_iata: 'BA117', operator: 'BAW', operator_iata: 'BA', fa_flight_id: 'BAW117-1761000000-schedule-0001',
    origin: { code: 'EGLL', code_iata: 'LHR', name: 'London Heathrow', city: 'London', timezone: 'Europe/London' },
    destination: { code: 'LPPT', code_iata: 'LIS', name: 'Lisbon Humberto Delgado', city: 'Lisbon', timezone: 'Europe/Lisbon' },
    scheduled_out: '2026-10-23T07:15:00Z', estimated_out: '2026-10-23T07:30:00Z', scheduled_in: '2026-10-23T09:45:00Z', estimated_in: '2026-10-23T10:05:00Z',
    scheduled_off: '2026-10-23T07:25:00Z', status: 'Scheduled', cancelled: false, diverted: false, aircraft_type: 'A320',
    terminal_origin: '5', gate_origin: 'B32', terminal_destination: '1', baggage_claim: '4',
  };

  it('looks up a flight with airports and times and uses fa_flight_id as the feed key', async () => {
    on(/\/flights\/BA117\?/, { flights: [{ ...flight, fa_flight_id: 'other-day', scheduled_out: '2026-10-22T07:15:00Z' }, flight] });
    on(/\/airports\/EGLL/, { name: 'London Heathrow', city: 'London', code_iata: 'LHR', latitude: 51.4706, longitude: -0.4619, timezone: 'Europe/London' });
    on(/\/airports\/LPPT/, { name: 'Lisbon Humberto Delgado', city: 'Lisbon', code_iata: 'LIS', latitude: 38.7813, longitude: -9.1359, timezone: 'Europe/Lisbon' });
    const p = new FlightAwareProvider(up, 'https://fa.test/aeroapi', 'KEY');
    const f = await p.lookup('ba 117', '2026-10-23');
    expect(f).toMatchObject({ number: 'BA117', feedKey: 'BAW117-1761000000-schedule-0001', aircraft: 'A320', status: 'Scheduled' });
    expect(f!.from).toMatchObject({ iata: 'LHR', lat: 51.4706, tz: 'Europe/London' });
    expect(f!.to.iata).toBe('LIS');
    expect(f!.schedDep).toBe('2026-10-23T07:15:00Z');
    expect(f!.estArr).toBe('2026-10-23T10:05:00Z');
    expect(f!.details).toMatchObject({ depTerminal: '5', depGate: 'B32', baggage: '4' });
    expect((calls[0]!.init!.headers as Record<string, string>)['x-apikey']).toBe('KEY');
  });

  it('returns null for an unknown flight and propagates auth problems', async () => {
    on(/\/flights\/ZZ999\?/, { flights: [] });
    on(/\/flights\/BA117\?/, { title: 'Unauthorized' }, 401);
    const p = new FlightAwareProvider(up, 'https://fa.test/aeroapi', 'KEY');
    expect(await p.lookup('ZZ999', '2026-10-23')).toBeNull();
    await expect(p.lookup('BA117', '2026-10-23')).rejects.toMatchObject({ status: 401 });
  });

  it('remembers lookups and stops spending once the daily budget is used', async () => {
    on(/\/flights\/KL1001\?/, { flights: [] });
    const p = new FlightAwareProvider(up, 'https://fa.test/aeroapi', 'KEY', 3);
    expect(await p.lookup('KL1001', '2026-10-23')).toBeNull();
    expect(await p.lookup('kl 1001', '2026-10-23')).toBeNull();
    expect(calls.filter((c) => /KL1001/.test(c.url))).toHaveLength(1); // second answer came from memory, "not found" included

    on(/\/flights\/KL1002\?/, { flights: [] });
    on(/\/flights\/KL1003\?/, { flights: [] });
    on(/\/flights\/KL1004\?/, { flights: [] });
    await p.lookup('KL1002', '2026-10-23'); // calls 2 and 3 of 3
    await p.lookup('KL1003', '2026-10-23');
    const before = calls.length;
    await expect(p.lookup('KL1004', '2026-10-23')).rejects.toThrow(/budget/i);
    expect(calls.length).toBe(before); // nothing was sent to the paid service
    clock.t += 24 * 3600_000; // next UTC day
    expect(await p.lookup('KL1004', '2026-10-24')).toBeNull();
    clock.t -= 24 * 3600_000;
  });

  it('builds a live snapshot with converted position units when airborne, and detects landing and cancellation', async () => {
    const id = flight.fa_flight_id;
    on(/\/flights\/BAW117-1761000000-schedule-0001\/position/, { last_position: { latitude: 45.1, longitude: -4.2, altitude: 350, groundspeed: 450, heading: 215, timestamp: '2026-10-23T08:30:00Z' } });
    on(/\/flights\/BAW117-1761000000-schedule-0001$/, { flights: [{ ...flight, actual_off: '2026-10-23T07:40:00Z', status: 'En Route', progress_percent: 40 }] });
    const p = new FlightAwareProvider(up, 'https://fa.test/aeroapi', 'KEY');
    const q = { number: 'BA117', feedKey: id, schedDep: flight.scheduled_out, from: { name: 'a', lat: 51.47, lon: -0.46 }, to: { name: 'b', lat: 38.78, lon: -9.13 }, moving: true };
    const s = (await p.snapshot(q))!;
    expect(s.status).toBe('airborne');
    expect(s.progress).toBeCloseTo(0.4);
    expect(s.position).toMatchObject({ lat: 45.1, lon: -4.2, source: 'feed', heading: 215 });
    expect(s.position!.altitude).toBeCloseTo(350 * 30.48, 0);
    expect(s.position!.speed).toBeCloseTo(450 * 0.5144, 1);

    routes = [];
    on(/\/flights\/BAW117-1761000000-schedule-0001$/, { flights: [{ ...flight, actual_off: '2026-10-23T07:40:00Z', actual_on: '2026-10-23T09:50:00Z', actual_in: '2026-10-23T09:58:00Z', status: 'Arrived' }] });
    const landed = (await p.snapshot(q))!;
    expect(landed.status).toBe('landed');
    expect(landed.actualArr).toBe('2026-10-23T09:50:00Z');

    routes = [];
    on(/\/flights\/BAW117-1761000000-schedule-0001$/, { flights: [{ ...flight, cancelled: true, status: 'Cancelled' }] });
    const c = (await p.snapshot(q))!;
    expect(c.cancelled).toBe(true);
    expect(c.status).toBe('cancelled');
  });
});

describe('OpenSky live position', () => {
  it('maps BA117 to the BAW117 callsign and finds the aircraft in the box', async () => {
    expect(callsignFor('BA117')).toBe('BAW117');
    expect(callsignFor('ba 0117')).toBe('BAW117');
    expect(callsignFor('XX1')).toBeNull();
    const now = clock.now();
    on(/\/states\/all\?/, {
      time: Math.floor(now / 1000),
      states: [
        ['abc123', 'RYR22AB ', 'Ireland', 1, 1, -5, 44, 11000, false, 230, 180, 0, null, 11100],
        ['def456', 'BAW117  ', 'United Kingdom', Math.floor(now / 1000) - 5, Math.floor(now / 1000), -4.1, 45.2, 10500, false, 240, 212, 0, null, 10600],
      ],
    });
    const p = new OpenSkyProvider(up, 'https://opensky.test/api', 'https://auth.test/token', null, null);
    const s = (await p.snapshot({ number: 'BA117', feedKey: null, schedDep: new Date(now - 3600_000).toISOString(), from: { name: 'a', lat: 51.47, lon: -0.46 }, to: { name: 'b', lat: 38.78, lon: -9.13 }, moving: true }))!;
    expect(s.status).toBe('airborne');
    expect(s.position).toMatchObject({ lat: 45.2, lon: -4.1, source: 'feed', heading: 212, speed: 240, altitude: 10500 });
    expect(await p.snapshot({ number: 'BA117', feedKey: null, schedDep: null, from: { name: 'a', lat: 0, lon: 0 }, to: { name: 'b', lat: 1, lon: 1 }, moving: false })).toBeNull();
  });

  it('is chosen for live tracking even without a FlightAware key, and lookup says "none"', () => {
    const cfg = loadConfig({ NODE_ENV: 'production' } as any, { dataDir: ':memory:' });
    const svc = createFlightService(cfg, up, () => clock.now());
    expect(svc.lookupName).toBe('none');
    expect(svc.live).toBe(true);
    const withKey = createFlightService({ ...cfg, flightawareKey: 'k' }, up, () => clock.now());
    expect(withKey.lookupName).toBe('flightaware');
  });
});
