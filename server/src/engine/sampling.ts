import type { SamplingHint } from '@homeward/shared';
import type { LegRow, TripCore, TripRow } from './types';

/** Tell the phone how often it needs to report, so batteries last and accuracy rises near stops. */
export function samplingHint(trip: Pick<TripRow, 'status' | 'sharing'>, legs: LegRow[], core: Pick<TripCore, 'currentLegId'>, now: number): SamplingHint {
  const off: SamplingHint = { intervalSec: 600, distanceM: 1000, accuracy: 'low', track: false };
  if (trip.status !== 'active' || trip.sharing !== 'on') return off;
  const cur = legs.find((l) => l.id === core.currentLegId);
  if (!cur) return off;

  if (cur.mode === 'flight') {
    if (cur.status === 'moving') return { intervalSec: 600, distanceM: 5000, accuracy: 'low', track: true };
    const dep = Date.parse(cur.estDep ?? cur.schedDep ?? '') || now;
    return dep - now > 6 * 3600_000
      ? { intervalSec: 300, distanceM: 500, accuracy: 'low', track: true }
      : { intervalSec: 60, distanceM: 100, accuracy: 'balanced', track: true };
  }

  if (cur.status !== 'moving') {
    const dep = Date.parse(cur.estDep ?? cur.schedDep ?? '');
    if (Number.isFinite(dep) && dep - now > 2 * 3600_000) return { intervalSec: 300, distanceM: 500, accuracy: 'low', track: true };
    return { intervalSec: 60, distanceM: 100, accuracy: 'balanced', track: true };
  }

  const remSec = cur.estArr ? (Date.parse(cur.estArr) - now) / 1000 : Infinity;
  if (remSec < 600) return { intervalSec: 10, distanceM: 25, accuracy: 'high', track: true };
  switch (cur.mode) {
    case 'walk':
      return { intervalSec: 15, distanceM: 20, accuracy: 'high', track: true };
    case 'bicycle':
      return { intervalSec: 15, distanceM: 30, accuracy: 'high', track: true };
    case 'car':
    case 'taxi':
    case 'motorbike':
      return { intervalSec: 20, distanceM: 75, accuracy: 'balanced', track: true };
    case 'bus':
      return { intervalSec: 30, distanceM: 100, accuracy: 'balanced', track: true };
    case 'train':
      return { intervalSec: 45, distanceM: 200, accuracy: 'balanced', track: true };
    default:
      return { intervalSec: 60, distanceM: 200, accuracy: 'balanced', track: true };
  }
}
