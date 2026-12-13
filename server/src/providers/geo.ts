import tzlookup from 'tz-lookup';
import type { GeoResult } from '@homeward/shared';
import { GAZETTEER, byIata, searchGazetteer, type GazEntry } from './gazetteer';
import { Throttle, type Upstream, UpstreamError } from './http';

export function tzOf(lat: number, lon: number): string | null {
  try {
    return tzlookup(lat, lon);
  } catch {
    return null;
  }
}

export interface Geocoder {
  search(q: string, opts?: { near?: { lat: number; lon: number }; airports?: boolean }): Promise<GeoResult[]>;
  reverse(lat: number, lon: number): Promise<GeoResult | null>;
}

const fromGaz = (g: GazEntry): GeoResult => ({
  id: `gaz:${g.iata ?? g.name}`,
  name: g.name,
  address: g.country ? `${g.name}, ${g.country}` : g.name,
  lat: g.lat,
  lon: g.lon,
  tz: tzOf(g.lat, g.lon),
  iata: g.iata ?? null,
  kind: g.kind === 'airport' ? 'aeroway:aerodrome' : 'place:city',
});

/** Offline geocoder over the built-in gazetteer. Used for demo mode, tests and as a fallback. */
export class GazetteerGeocoder implements Geocoder {
  async search(q: string, opts: { airports?: boolean } = {}): Promise<GeoResult[]> {
    return searchGazetteer(q, opts.airports).map(fromGaz);
  }
  async reverse(lat: number, lon: number): Promise<GeoResult | null> {
    let best: GazEntry | null = null;
    let bestD = Infinity;
    for (const g of GAZETTEER) {
      const d = (g.lat - lat) ** 2 + (g.lon - lon) ** 2;
      if (d < bestD) {
        bestD = d;
        best = g;
      }
    }
    if (!best || bestD > 4) return { id: `pt:${lat.toFixed(4)},${lon.toFixed(4)}`, name: `${lat.toFixed(3)}, ${lon.toFixed(3)}`, address: null, lat, lon, tz: tzOf(lat, lon), iata: null, kind: null };
    return { ...fromGaz(best), lat, lon, name: `Near ${best.name}` };
  }
}

interface NominatimItem {
  place_id: number;
  osm_type?: string;
  osm_id?: number;
  lat: string;
  lon: string;
  display_name: string;
  name?: string;
  category?: string;
  class?: string;
  type?: string;
  extratags?: Record<string, string>;
  address?: Record<string, string>;
}

/** OpenStreetMap Nominatim (or any compatible server via GEOCODER_URL). Throttled to 1 request/second per the usage policy. */
export class NominatimGeocoder implements Geocoder {
  private throttle = new Throttle(1100);
  constructor(
    private up: Upstream,
    private baseUrl: string,
  ) {}

  private map(i: NominatimItem): GeoResult {
    const lat = Number(i.lat);
    const lon = Number(i.lon);
    const first = i.name || i.display_name.split(',')[0]!.trim();
    const a = i.address ?? {};
    const locality = a.city ?? a.town ?? a.village ?? a.municipality ?? a.county ?? '';
    const name = locality && first !== locality && !first.includes(locality) ? `${first}, ${locality}` : first;
    return {
      id: `osm:${i.osm_type ?? 'x'}${i.osm_id ?? i.place_id}`,
      name,
      address: i.display_name,
      lat,
      lon,
      tz: tzOf(lat, lon),
      iata: i.extratags?.iata ?? null,
      kind: `${i.category ?? i.class ?? ''}:${i.type ?? ''}`,
    };
  }

  async search(q: string, opts: { near?: { lat: number; lon: number }; airports?: boolean } = {}): Promise<GeoResult[]> {
    const params = new URLSearchParams({ q, format: 'jsonv2', addressdetails: '1', extratags: '1', limit: '8', 'accept-language': 'en' });
    if (opts.near) {
      const d = 1.5;
      params.set('viewbox', `${opts.near.lon - d},${opts.near.lat + d},${opts.near.lon + d},${opts.near.lat - d}`);
    }
    const key = `geo:s:${params.toString()}:${opts.airports ? 'a' : ''}`;
    const { value } = await this.up.cached(key, 30 * 86400_000, async () => {
      let items = await this.throttle.run(() => this.up.json<NominatimItem[]>(`${this.baseUrl}/search?${params}`));
      if (opts.airports) {
        let airports = items.filter((i) => (i.category ?? i.class) === 'aeroway' && i.type === 'aerodrome');
        if (!airports.length && !/airport/i.test(q)) {
          params.set('q', `${q} airport`);
          items = await this.throttle.run(() => this.up.json<NominatimItem[]>(`${this.baseUrl}/search?${params}`));
          airports = items.filter((i) => (i.category ?? i.class) === 'aeroway' && i.type === 'aerodrome');
        }
        items = airports;
      }
      return items.map((i) => this.map(i));
    });
    return value;
  }

  async reverse(lat: number, lon: number): Promise<GeoResult | null> {
    const key = `geo:r:${lat.toFixed(3)},${lon.toFixed(3)}`;
    try {
      const { value } = await this.up.cached(key, 30 * 86400_000, async () => {
        const item = await this.throttle.run(() => this.up.json<NominatimItem & { error?: string }>(`${this.baseUrl}/reverse?lat=${lat}&lon=${lon}&format=jsonv2&zoom=16&addressdetails=1&accept-language=en`));
        if ((item as { error?: string }).error) return null;
        return { ...this.map(item), lat, lon };
      });
      return value;
    } catch (e) {
      if (e instanceof UpstreamError) return null;
      throw e;
    }
  }
}

/** Wrap a real geocoder so airport codes resolve offline and outages degrade to the gazetteer. */
export class ResilientGeocoder implements Geocoder {
  private gaz = new GazetteerGeocoder();
  constructor(private inner: Geocoder) {}
  async search(q: string, opts: { near?: { lat: number; lon: number }; airports?: boolean } = {}): Promise<GeoResult[]> {
    const code = q.trim().toUpperCase();
    const local = /^[A-Z]{3}$/.test(code) ? byIata(code) : undefined;
    try {
      const r = await this.inner.search(q, opts);
      if (local && !r.some((x) => x.iata === code)) return [fromGaz(local), ...r];
      return r;
    } catch (e) {
      const fallback = await this.gaz.search(q, opts);
      if (fallback.length) return fallback;
      throw e;
    }
  }
  reverse(lat: number, lon: number) {
    return this.inner.reverse(lat, lon).catch(() => null);
  }
}
