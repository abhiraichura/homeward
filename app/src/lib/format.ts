import { formatClock, formatDayTime, formatDay, formatDayLong, formatDistance, formatDuration, timeAgo } from '@homeward/shared';
import { useMemo } from 'react';
import { useSession } from './session';

/** Formatters bound to the signed-in user's preferences (12/24 h, units). */
export function useFmt() {
  const { user } = useSession();
  const hour12 = user?.prefs.hour12 ?? null;
  const units = user?.prefs.units ?? 'metric';
  return useMemo(
    () => ({
      clock: (iso: string | null | undefined, tz?: string | null) => formatClock(iso, tz, hour12),
      dayTime: (iso: string | null | undefined, tz?: string | null) => formatDayTime(iso, tz, hour12),
      day: (iso: string | null | undefined, tz?: string | null) => formatDay(iso, tz),
      dayLong: (iso: string | null | undefined, tz?: string | null) => formatDayLong(iso, tz),
      dist: (m: number) => formatDistance(m, units),
      dur: (min: number) => formatDuration(min),
      ago: (iso: string | null | undefined) => timeAgo(iso),
    }),
    [hour12, units],
  );
}
