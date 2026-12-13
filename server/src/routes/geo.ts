import { DiscoverQuerySchema, FlightLookupQuerySchema, GeoSearchQuerySchema, ImportTextSchema, RoutePreviewQuerySchema, type Place, type PlaceKind } from '@homeward/shared';
import { parseBookingText } from '../importer';
import { ALL_PLACE_KINDS } from '../providers/discovery';
import { byIata } from '../providers/gazetteer';
import { tzOf } from '../providers/geo';
import { getUser } from '../repo/users';
import { authGuard, type Register } from './context';

const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

export const geoRoutes: Register = (app, ctx) => {
  const guard = { preHandler: authGuard(ctx) };
  const { providers } = ctx;

  app.get('/api/geo/search', { ...guard, config: limit(60) }, async (req) => {
    const q = GeoSearchQuerySchema.parse(req.query);
    const near = q.lat != null && q.lon != null ? { lat: q.lat, lon: q.lon } : undefined;
    const results = await providers.geocoder.search(q.q, { near, airports: q.airports === '1' });
    return { results };
  });

  app.get('/api/geo/reverse', { ...guard, config: limit(60) }, async (req) => {
    const q = req.query as { lat?: string; lon?: string };
    const lat = Number(q.lat);
    const lon = Number(q.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return { result: null };
    return { result: await providers.geocoder.reverse(lat, lon) };
  });

  app.get('/api/flights/lookup', { ...guard, config: limit(30) }, async (req) => {
    const q = FlightLookupQuerySchema.parse(req.query);
    if (providers.flights.lookupName === 'none') {
      return { flight: null, note: 'Flight lookup is not set up on this server, so enter the times yourself. Live flight tracking still works from your phone.' };
    }
    try {
      const flight = await providers.flights.lookup(q.number.replace(/\s+/g, ''), q.date);
      return { flight, note: flight ? null : 'No flight found with that number on that date. Check them, or enter the details manually.' };
    } catch {
      return { flight: null, note: 'Flight lookup is unavailable right now. You can enter the details manually.' };
    }
  });

  app.get('/api/routes/preview', { ...guard, config: limit(60) }, async (req) => {
    const q = RoutePreviewQuerySchema.parse(req.query);
    return providers.router.route(q.mode, { lat: q.fromLat, lon: q.fromLon }, { lat: q.toLat, lon: q.toLon });
  });

  app.get('/api/discover', { ...guard, config: limit(30) }, async (req) => {
    const q = DiscoverQuerySchema.parse(req.query);
    const kinds = q.kinds
      ? (q.kinds.split(',').map((s) => s.trim()).filter((k): k is PlaceKind => (ALL_PLACE_KINDS as string[]).includes(k)) as PlaceKind[])
      : null;
    const user = getUser(ctx.db, req.userId);
    return providers.discovery.around({
      lat: q.lat,
      lon: q.lon,
      radius: q.radius,
      kinds: kinds && kinds.length ? kinds : null,
      diet: user?.prefs.diet ?? [],
      label: q.label?.trim() || 'this area',
    });
  });

  app.post('/api/import/text', { ...guard, config: limit(20) }, async (req) => {
    const body = ImportTextSchema.parse(req.body);
    const cache = new Map<string, Place | null>();
    const resolve = async (code: string): Promise<Place | null> => {
      if (cache.has(code)) return cache.get(code)!;
      let place: Place | null = null;
      const g = byIata(code);
      if (g) place = { name: g.name, lat: g.lat, lon: g.lon, iata: g.iata, tz: tzOf(g.lat, g.lon) };
      else {
        const found = await providers.geocoder.search(`${code} airport`, { airports: true }).catch(() => []);
        const hit = found.find((r) => r.iata?.toUpperCase() === code) ?? null;
        if (hit) place = { name: hit.name, address: hit.address, lat: hit.lat, lon: hit.lon, iata: code, tz: hit.tz ?? tzOf(hit.lat, hit.lon) };
      }
      cache.set(code, place);
      return place;
    };
    return parseBookingText(body.text, { defaultYear: body.defaultYear, now: ctx.clock.now(), resolve });
  });
};
