import { buildApp } from './app';
import { backupIfDue } from './backup';
import { loadConfig } from './config';
import { startScheduler } from './scheduler';
import { VERSION } from './version';
import { join } from 'node:path';

const cfg = loadConfig();
const { app, ctx, close } = await buildApp({ cfg });
const stop = cfg.schedulerEnabled ? startScheduler(ctx.trips, 30_000, ctx.alerts) : () => {};

await app.listen({ port: cfg.port, host: cfg.host });

// One consistent snapshot per day (and one at start-up if today has none yet). Copy DATA_DIR/backups off this machine.
const backupDir = join(cfg.dataDir, 'backups');
const snapshot = () => {
  if (cfg.backupKeep <= 0) return;
  try {
    const f = backupIfDue(ctx.db, backupDir, cfg.backupKeep);
    if (f) console.log(`[backup] wrote ${f}`);
  } catch (e) {
    console.error('[backup] failed:', e);
  }
};
snapshot();
const backupTimer = setInterval(snapshot, 3600_000);
backupTimer.unref();
console.log(`Homeward ${VERSION} (${cfg.env}${cfg.demo ? ', demo' : ''}) listening on ${cfg.publicUrl}`);
if (cfg.demo) console.log('Demo mode: places, flights and routes are simulated. Nothing leaves this machine.');

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  console.log(`${signal} received, shutting down`);
  stop();
  const t = setTimeout(() => process.exit(1), 10_000);
  t.unref();
  await close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
