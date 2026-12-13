import { destinationPoint, distanceM, DIET_PREFS, type DietPref, type Discovery, type HistoryCard, type PlaceKind, type PlaceSuggestion } from '@homeward/shared';
import type { Upstream } from './http';

export interface DiscoveryRequest {
  lat: number;
  lon: number;
  radius: number;
  kinds: PlaceKind[] | null;
  diet: DietPref[];
  label: string;
}

export interface DiscoveryProvider {
  around(req: DiscoveryRequest): Promise<Discovery>;
}

interface RawPlace extends Omit<PlaceSuggestion, 'dietMatch'> {
  diets: DietPref[];
}

const ALL_KINDS: PlaceKind[] = ['food', 'cafe', 'fuel', 'toilet', 'rest', 'sight', 'pharmacy'];
export const ATTRIBUTION = ['Places © OpenStreetMap contributors', 'History cards from Wikipedia (CC BY-SA)'];

function round(n: number, step: number) {
  return (Math.round(n / step) * step).toFixed(3);
}

const OVERPASS_FILTERS: Record<PlaceKind, string[]> = {
  food: ['["amenity"~"^(restaurant|fast_food|food_court)$"]'],
  cafe: ['["amenity"="cafe"]'],
  fuel: ['["amenity"~"^(fuel|charging_station)$"]'],
  toilet: ['["amenity"="toilets"]'],
  rest: ['["highway"~"^(rest_area|services)$"]'],
  sight: ['["tourism"~"^(attraction|viewpoint|museum|gallery)$"]', '["historic"~"^(castle|monument|memorial|ruins|archaeological_site)$"]'],
  lodging: ['["tourism"~"^(hotel|hostel|guest_house|motel)$"]'],
  pharmacy: ['["amenity"="pharmacy"]'],
  transport: [],
  other: [],
};

function kindOf(tags: Record<string, string>): PlaceKind | null {
  const a = tags.amenity;
  if (a === 'restaurant' || a === 'fast_food' || a === 'food_court') return 'food';
  if (a === 'cafe') return 'cafe';
  if (a === 'fuel' || a === 'charging_station') return 'fuel';
  if (a === 'toilets') return 'toilet';
  if (a === 'pharmacy') return 'pharmacy';
  if (tags.highway === 'rest_area' || tags.highway === 'services') return 'rest';
  if (tags.tourism && ['attraction', 'viewpoint', 'museum', 'gallery'].includes(tags.tourism)) return 'sight';
  if (tags.historic) return 'sight';
  if (tags.tourism && ['hotel', 'hostel', 'guest_house', 'motel'].includes(tags.tourism)) return 'lodging';
  return null;
}

function dietsOf(tags: Record<string, string>): DietPref[] {
  const out: DietPref[] = [];
  const yes = (k: string) => tags[k] === 'yes' || tags[k] === 'only';
  const cuisine = (tags.cuisine ?? '').toLowerCase();
  if (yes('diet:vegetarian') || yes('diet:vegan') || cuisine.includes('vegetarian') || cuisine.includes('vegan')) out.push('vegetarian');
  if (yes('diet:vegan') || cuisine.includes('vegan')) out.push('vegan');
  if (yes('diet:halal') || cuisine.includes('halal')) out.push('halal');
  if (yes('diet:kosher') || cuisine.includes('kosher')) out.push('kosher');
  if (yes('diet:gluten_free')) out.push('gluten_free');
  if (yes('diet:lactose_free')) out.push('lactose_free');
  return out;
}

const finish = (raw: RawPlace[], diet: DietPref[]): PlaceSuggestion[] =>
  raw.map(({ diets, ...p }) => ({ ...p, dietMatch: diet.length > 0 && diet.some((d) => diets.includes(d) || (d === 'vegetarian' && diets.includes('vegan'))) }));

interface OverpassEl {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

interface WikiPage {
  pageid: number;
  title: string;
  extract?: string;
  thumbnail?: { source: string };
  coordinates?: Array<{ lat: number; lon: number }>;
  fullurl?: string;
}

export class OsmDiscovery implements DiscoveryProvider {
  constructor(
    private up: Upstream,
    private overpassUrl: string,
    private wikiUrl: string,
  ) {}

  private async places(req: DiscoveryRequest, kinds: PlaceKind[]): Promise<{ raw: RawPlace[]; cached: boolean }> {
    const key = `disc:p:${round(req.lat, 0.01)},${round(req.lon, 0.01)}:${req.radius}:${[...kinds].sort().join('+')}`;
    const { value, cached } = await this.up.cached<RawPlace[]>(key, 24 * 3600_000, async () => {
      const filters = kinds.flatMap((k) => OVERPASS_FILTERS[k]);
      const around = `(around:${req.radius},${req.lat},${req.lon})`;
      const body = `[out:json][timeout:20];(${filters.map((f) => `node${f}${around};way${f}${around};`).join('')});out center tags 150;`;
      const j = await this.up.json<{ elements: OverpassEl[] }>(this.overpassUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(body)}`,
        timeoutMs: 25000,
      });
      const seen = new Set<string>();
      const out: RawPlace[] = [];
      for (const e of j.elements) {
        const tags = e.tags ?? {};
        const kind = kindOf(tags);
        const lat = e.lat ?? e.center?.lat;
        const lon = e.lon ?? e.center?.lon;
        if (!kind || lat == null || lon == null) continue;
        const name = tags.name ?? tags.brand ?? tags.operator;
        if (!name && kind !== 'toilet' && kind !== 'rest') continue;
        const dedupe = `${kind}:${(name ?? '').toLowerCase()}:${lat.toFixed(3)}:${lon.toFixed(3)}`;
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);
        const addr = [tags['addr:housenumber'], tags['addr:street'], tags['addr:city']].filter(Boolean).join(' ');
        out.push({
          id: `osm:${e.type}${e.id}`,
          name: name ?? (kind === 'toilet' ? 'Public toilets' : 'Rest area'),
          kind,
          lat,
          lon,
          distanceM: Math.round(distanceM(req.lat, req.lon, lat, lon)),
          address: addr || null,
          cuisine: tags.cuisine ? tags.cuisine.split(';').map((c) => c.replace(/_/g, ' ')).join(', ') : null,
          openingHours: tags.opening_hours ?? null,
          website: tags.website ?? tags['contact:website'] ?? null,
          phone: tags.phone ?? tags['contact:phone'] ?? null,
          accessible: tags.wheelchair === 'yes' ? true : tags.wheelchair === 'no' ? false : null,
          diets: dietsOf(tags),
        });
      }
      return out;
    });
    return { raw: value, cached };
  }

  private async history(req: DiscoveryRequest): Promise<{ cards: HistoryCard[]; cached: boolean }> {
    const radius = Math.min(10000, Math.max(1000, req.radius));
    const key = `disc:w:${round(req.lat, 0.02)},${round(req.lon, 0.02)}:${radius}`;
    try {
      const { value, cached } = await this.up.cached<HistoryCard[]>(key, 7 * 86400_000, async () => {
        const params = new URLSearchParams({
          action: 'query', format: 'json', generator: 'geosearch', ggscoord: `${req.lat}|${req.lon}`, ggsradius: String(radius), ggslimit: '10',
          prop: 'extracts|pageimages|coordinates|info', exintro: '1', explaintext: '1', exchars: '320', piprop: 'thumbnail', pithumbsize: '240',
          colimit: '10', inprop: 'url', formatversion: '2',
        });
        const j = await this.up.json<{ query?: { pages?: WikiPage[] } }>(`${this.wikiUrl}?${params}`);
        const pages = j.query?.pages ?? [];
        return pages
          .filter((p) => p.extract && p.coordinates?.[0])
          .map((p) => ({
            id: `wiki:${p.pageid}`,
            title: p.title,
            extract: p.extract!.trim(),
            lat: p.coordinates![0]!.lat,
            lon: p.coordinates![0]!.lon,
            distanceM: Math.round(distanceM(req.lat, req.lon, p.coordinates![0]!.lat, p.coordinates![0]!.lon)),
            url: p.fullurl ?? `https://en.wikipedia.org/?curid=${p.pageid}`,
            thumbnail: p.thumbnail?.source ?? null,
          }))
          .sort((a, b) => a.distanceM - b.distanceM);
      });
      return { cards: value, cached };
    } catch {
      return { cards: [], cached: false };
    }
  }

  async around(req: DiscoveryRequest): Promise<Discovery> {
    const kinds = req.kinds?.length ? req.kinds : ALL_KINDS;
    const [p, h] = await Promise.all([this.places(req, kinds), this.history(req)]);
    const perKind = new Map<PlaceKind, number>();
    const picked = p.raw
      .sort((a, b) => a.distanceM - b.distanceM)
      .filter((x) => {
        const n = perKind.get(x.kind) ?? 0;
        if (n >= 10) return false;
        perKind.set(x.kind, n + 1);
        return true;
      });
    return {
      around: { lat: req.lat, lon: req.lon, label: req.label },
      places: finish(picked, req.diet),
      history: kinds.includes('sight') || !req.kinds ? h.cards : [],
      attribution: ATTRIBUTION,
      cached: p.cached && h.cached,
    };
  }
}

/** Deterministic fake neighbourhood for demo mode and tests. */
export class MockDiscovery implements DiscoveryProvider {
  async around(req: DiscoveryRequest): Promise<Discovery> {
    const spec: Array<[string, PlaceKind, string | null, DietPref[]]> = [
      ['Café Aurora', 'cafe', null, ['vegetarian']],
      ['Casa do Mar', 'food', 'seafood', []],
      ['Green Fork', 'food', 'vegan', ['vegan', 'vegetarian']],
      ['Halal Grill House', 'food', 'halal', ['halal']],
      ['Fuel & Go', 'fuel', null, []],
      ['Riverside Rest Area', 'rest', null, []],
      ['Public toilets', 'toilet', null, []],
      ['Old Castle Viewpoint', 'sight', null, []],
      ['City Pharmacy', 'pharmacy', null, []],
    ];
    const kinds = req.kinds?.length ? req.kinds : ALL_KINDS;
    const raw: RawPlace[] = spec
      .map(([name, kind, cuisine, diets], i) => {
        const [lat, lon] = destinationPoint(req.lat, req.lon, (i * 47) % 360, Math.min(req.radius * 0.8, 400 + i * 350));
        return {
          id: `demo:${i}`, name, kind, lat, lon, distanceM: Math.round(distanceM(req.lat, req.lon, lat, lon)), address: null, cuisine,
          openingHours: kind === 'toilet' ? null : 'Mo-Su 08:00-22:00', website: null, phone: null, accessible: i % 2 === 0 ? true : null, diets,
        } satisfies RawPlace;
      })
      .filter((p) => kinds.includes(p.kind));
    const history: HistoryCard[] = [
      { id: 'demo:h1', title: 'Old Castle', extract: 'A demonstration history card: a hill fort first recorded in the 12th century, rebuilt in stone and later used as a market hall.', lat: req.lat + 0.004, lon: req.lon + 0.004, distanceM: 620, url: 'https://en.wikipedia.org/wiki/Castle', thumbnail: null },
    ];
    return { around: { lat: req.lat, lon: req.lon, label: req.label }, places: finish(raw, req.diet), history, attribution: ['Demo data (no real places)'], cached: false };
  }
}

export const isDiet = (s: string): s is DietPref => (DIET_PREFS as readonly string[]).includes(s);
export const ALL_PLACE_KINDS = ALL_KINDS;
