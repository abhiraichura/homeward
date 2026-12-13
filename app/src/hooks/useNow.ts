import { useEffect, useState } from 'react';

/** Re-renders every `everyMs` so relative times ("in 12 min") stay fresh. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}
