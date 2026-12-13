import type { TransportMode } from '@homeward/shared';

export interface ModeConfig {
  /** Typical cruising speed in m/s, used as a prior for ETA. */
  cruise: number;
  /** Clamp for observed speed in m/s. */
  minSpeed: number;
  maxSpeed: number;
  /** Radius around the destination that counts as arrived. */
  arriveM: number;
  /** Distance from the origin that counts as having left. */
  departM: number;
  /** Seconds without a phone update before the traveller is considered unreachable. */
  staleSec: number;
  /** Straight-line to road/track distance multiplier when no route is known. */
  detour: number;
  /** Whether to report "stopped for a while" events. */
  reportStops: boolean;
}

export const MODES: Record<TransportMode, ModeConfig> = {
  car: { cruise: 22, minSpeed: 3, maxSpeed: 45, arriveM: 150, departM: 150, staleSec: 15 * 60, detour: 1.25, reportStops: true },
  // Typical speeds for ETA before the phone has moved; the real speed measured from the phone takes over quickly.
  taxi: { cruise: 12, minSpeed: 2, maxSpeed: 35, arriveM: 120, departM: 100, staleSec: 15 * 60, detour: 1.3, reportStops: false },
  motorbike: { cruise: 14, minSpeed: 2, maxSpeed: 40, arriveM: 120, departM: 100, staleSec: 15 * 60, detour: 1.25, reportStops: true },
  bicycle: { cruise: 4.5, minSpeed: 0.8, maxSpeed: 14, arriveM: 80, departM: 60, staleSec: 15 * 60, detour: 1.2, reportStops: false },
  bus: { cruise: 16, minSpeed: 3, maxSpeed: 35, arriveM: 250, departM: 200, staleSec: 20 * 60, detour: 1.3, reportStops: false },
  train: { cruise: 35, minSpeed: 5, maxSpeed: 90, arriveM: 500, departM: 300, staleSec: 30 * 60, detour: 1.15, reportStops: false },
  ferry: { cruise: 9, minSpeed: 2, maxSpeed: 20, arriveM: 500, departM: 300, staleSec: 30 * 60, detour: 1.1, reportStops: false },
  walk: { cruise: 1.35, minSpeed: 0.5, maxSpeed: 3, arriveM: 50, departM: 40, staleSec: 10 * 60, detour: 1.2, reportStops: false },
  other: { cruise: 14, minSpeed: 1, maxSpeed: 60, arriveM: 200, departM: 200, staleSec: 20 * 60, detour: 1.3, reportStops: false },
  flight: { cruise: 230, minSpeed: 60, maxSpeed: 330, arriveM: 4000, departM: 5000, staleSec: 6 * 3600, detour: 1.0, reportStops: false },
};

/** Minimum minutes needed between arriving on one leg and leaving on the next. */
export function minTransferMin(prev: TransportMode, next: TransportMode): number {
  if (prev === 'flight' && next === 'flight') return 45;
  if (next === 'flight') return 60; // get to the airport and check in
  if (prev === 'flight') return 30; // deplane and leave the terminal
  if (prev === 'car' || prev === 'walk' || prev === 'taxi' || prev === 'motorbike' || prev === 'bicycle') return 0;
  return 8; // platform / stop change
}

/** How often (seconds) a flight leg's provider feed should be refreshed (kept modest: paid APIs bill per query). */
export function feedRefreshSec(msToDeparture: number, moving: boolean): number {
  if (moving) return 180;
  const h = msToDeparture / 3_600_000;
  if (h < 3) return 300;
  if (h < 12) return 900;
  return 3600;
}
