import { distanceM, greatCircleArc, polylineLengthM, ROAD_MODES, simplify, type LatLon, type RoutePreview, type TransportMode } from '@homeward/shared';
import { MODES } from '../engine/modes';
import type { Upstream } from './http';

export interface Router {
  route(mode: TransportMode, from: { lat: number; lon: number }, to: { lat: number; lon: number }): Promise<RoutePreview>;
}

export function estimateRoute(mode: TransportMode, from: { lat: number; lon: number }, to: { lat: number; lon: number }): RoutePreview {
  const mc = MODES[mode];
  const straight = distanceM(from.lat, from.lon, to.lat, to.lon);
  const a: LatLon = [from.lat, from.lon];
  const b: LatLon = [to.lat, to.lon];
  const polyline = mode === 'flight' ? greatCircleArc(a, b, 48) : [a, b];
  const distance = mode === 'flight' ? polylineLengthM(polyline) : straight * mc.detour;
  return { distanceM: Math.round(distance), durationSec: Math.round(distance / mc.cruise), polyline, source: 'estimate' };
}

export class EstimateRouter implements Router {
  async route(mode: TransportMode, from: { lat: number; lon: number }, to: { lat: number; lon: number }) {
    return estimateRoute(mode, from, to);
  }
}

/** OSRM for road modes (car, bus, taxi, motorbike, all routed as driving); everything else uses the estimate. */
export class OsrmRouter implements Router {
  constructor(
    private up: Upstream,
    private baseUrl: string,
  ) {}

  async route(mode: TransportMode, from: { lat: number; lon: number }, to: { lat: number; lon: number }): Promise<RoutePreview> {
    if (!ROAD_MODES.includes(mode)) return estimateRoute(mode, from, to);
    const r = (n: number) => n.toFixed(4);
    const key = `route:${r(from.lat)},${r(from.lon)}:${r(to.lat)},${r(to.lon)}`;
    try {
      const { value } = await this.up.cached<RoutePreview>(key, 7 * 86400_000, async () => {
        const url = `${this.baseUrl}/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson&alternatives=false&steps=false`;
        const j = await this.up.json<{ code: string; routes?: Array<{ distance: number; duration: number; geometry: { coordinates: Array<[number, number]> } }> }>(url, { timeoutMs: 6000 });
        const route = j.routes?.[0];
        if (j.code !== 'Ok' || !route) throw new Error('No route');
        let line: LatLon[] = route.geometry.coordinates.map(([lon, lat]) => [lat, lon]);
        line = simplify(line, 15);
        if (line.length > 600) line = simplify(line, 60);
        return { distanceM: Math.round(route.distance), durationSec: Math.round(route.duration), polyline: line, source: 'osrm' as const };
      });
      return value;
    } catch {
      return estimateRoute(mode, from, to);
    }
  }
}
