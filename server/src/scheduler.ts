import type { Alerts } from './alerts';
import type { TripService } from './service';

/** Runs the trip tick (auto-start, flight feed refresh, engine, expiry, retention) every 30 seconds, never overlapping. */
export function startScheduler(trips: TripService, intervalMs = 30_000, alerts?: Alerts): () => void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await trips.tick();
    } catch (e) {
      console.error('[scheduler]', e);
      alerts?.report('scheduler', e);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(run, intervalMs);
  timer.unref?.();
  void run();
  return () => clearInterval(timer);
}
