// Small, dependency-free geodesy helpers. Distances are metres, angles degrees.

import type { LatLon } from './types';

export const EARTH_RADIUS_M = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export function distanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function distanceLL(a: LatLon, b: LatLon): number {
  return distanceM(a[0], a[1], b[0], b[1]);
}

export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const y = Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2));
  const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

export function destinationPoint(lat: number, lon: number, bearing: number, distM: number): LatLon {
  const d = distM / EARTH_RADIUS_M;
  const b = rad(bearing);
  const p1 = rad(lat);
  const l1 = rad(lon);
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [deg(p2), ((deg(l2) + 540) % 360) - 180];
}

export function polylineLengthM(line: LatLon[]): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += distanceLL(line[i - 1]!, line[i]!);
  return total;
}

export interface Projection {
  /** Distance from the start of the line to the projected point. */
  alongM: number;
  /** Distance from the input point to the line. */
  offM: number;
  /** Index of the segment start. */
  idx: number;
  point: LatLon;
  totalM: number;
}

/**
 * Project a point onto a polyline using a local equirectangular approximation
 * (accurate to well under 1 % for the segment lengths we deal with).
 */
export function projectOnPolyline(pt: LatLon, line: LatLon[]): Projection | null {
  if (line.length === 0) return null;
  if (line.length === 1) {
    const d = distanceLL(pt, line[0]!);
    return { alongM: 0, offM: d, idx: 0, point: line[0]!, totalM: 0 };
  }
  let best: Projection | null = null;
  let acc = 0;
  let total = 0;
  const segLens: number[] = [];
  for (let i = 1; i < line.length; i++) {
    const l = distanceLL(line[i - 1]!, line[i]!);
    segLens.push(l);
    total += l;
  }
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const cosLat = Math.cos(rad((a[0] + b[0]) / 2));
    const ax = 0;
    const ay = 0;
    const bx = (b[1] - a[1]) * cosLat;
    const by = b[0] - a[0];
    const px = (pt[1] - a[1]) * cosLat;
    const py = pt[0] - a[0];
    const len2 = bx * bx + by * by;
    let t = len2 === 0 ? 0 : ((px - ax) * bx + (py - ay) * by) / len2;
    t = Math.max(0, Math.min(1, t));
    const proj: LatLon = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    const off = distanceLL(pt, proj);
    if (!best || off < best.offM) {
      best = { alongM: acc + t * segLens[i]!, offM: off, idx: i, point: proj, totalM: total };
    }
    acc += segLens[i]!;
  }
  return best;
}

/** Point `f` (0..1) of the way along the great circle from a to b. */
export function greatCircleInterpolate(a: LatLon, b: LatLon, f: number): LatLon {
  const p1 = rad(a[0]);
  const l1 = rad(a[1]);
  const p2 = rad(b[0]);
  const l2 = rad(b[1]);
  const d = 2 * Math.asin(Math.sqrt(Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin((l2 - l1) / 2) ** 2));
  if (d < 1e-9) return [a[0], a[1]];
  const A = Math.sin((1 - f) * d) / Math.sin(d);
  const B = Math.sin(f * d) / Math.sin(d);
  const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
  const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
  const z = A * Math.sin(p1) + B * Math.sin(p2);
  return [deg(Math.atan2(z, Math.sqrt(x * x + y * y))), deg(Math.atan2(y, x))];
}

/** Great-circle arc sampled into `n` segments (for drawing flight paths). */
export function greatCircleArc(a: LatLon, b: LatLon, n = 48): LatLon[] {
  const out: LatLon[] = [];
  for (let i = 0; i <= n; i++) out.push(greatCircleInterpolate(a, b, i / n));
  return out;
}

/** Perpendicular distance in metres from p to the segment a-b (local approximation). */
function perpDistM(p: LatLon, a: LatLon, b: LatLon): number {
  const proj = projectOnPolyline(p, [a, b]);
  return proj ? proj.offM : 0;
}

/** Douglas-Peucker simplification (iterative, safe for long tracks). */
export function simplify(points: LatLon[], toleranceM: number): LatLon[] {
  if (points.length <= 2) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let maxD = 0;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = perpDistM(points[i]!, points[s]!, points[e]!);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx !== -1 && maxD > toleranceM) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  const out: LatLon[] = [];
  for (let i = 0; i < points.length; i++) if (keep[i]) out.push(points[i]!);
  return out;
}

export function boundsOf(points: LatLon[]): { south: number; west: number; north: number; east: number } | null {
  if (!points.length) return null;
  let s = 90;
  let n = -90;
  let w = 180;
  let e = -180;
  for (const [la, lo] of points) {
    if (la < s) s = la;
    if (la > n) n = la;
    if (lo < w) w = lo;
    if (lo > e) e = lo;
  }
  return { south: s, west: w, north: n, east: e };
}
