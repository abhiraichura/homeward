// Small helpers for presenting trips.
import { distanceM, type Leg, type TripState } from '@homeward/shared';
import type { ChipTone } from '@/components/ui/Chip';

export function stateChip(s: TripState, ago: (iso: string | null | undefined) => string): { label: string; tone: ChipTone; dot?: boolean } {
  if (s.sosActive) return { label: 'SOS', tone: 'danger' };
  if (s.status === 'completed') return { label: 'Complete', tone: 'success' };
  if (s.status === 'cancelled') return { label: 'Cancelled', tone: 'danger' };
  if (s.status === 'planned') return { label: 'Planned', tone: 'neutral' };
  if (s.sharing === 'paused') return { label: 'Sharing paused', tone: 'warning' };
  switch (s.liveness) {
    case 'live': return { label: 'Live', tone: 'success', dot: true };
    case 'recent': return { label: s.lastSeen ? `Updated ${ago(s.lastSeen.at)}` : 'Recent', tone: 'neutral' };
    case 'stale': return { label: s.lastSeen ? `Last seen ${ago(s.lastSeen.at)}` : 'No signal', tone: 'warning' };
    default: return { label: 'On schedule', tone: 'info' };
  }
}

/** Relative weight of each leg for progress bars (by distance, never tiny). */
export function legWeights<T extends { from: { lat: number; lon: number }; to: { lat: number; lon: number } }>(legs: T[]): number[] {
  const d = legs.map((l) => distanceM(l.from.lat, l.from.lon, l.to.lat, l.to.lon));
  const total = d.reduce((a, b) => a + b, 0) || 1;
  return d.map((x) => Math.max(0.08, x / total) * 100);
}

export const legTitle = (l: Pick<Leg, 'from' | 'to'>) => `${shortPlace(l.from.name)} → ${shortPlace(l.to.name)}`;

export function shortPlace(name: string): string {
  return name.replace(/ (International |Intl\.? )?Airport$/i, '').replace(/,.*$/, '');
}

export function modeLabel(l: Pick<Leg, 'mode' | 'number' | 'carrier'>, labels: Record<string, { label: string }>): string {
  const base = labels[l.mode]?.label ?? l.mode;
  return l.number ? `${base} ${l.number}` : base;
}
