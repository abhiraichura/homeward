// Consistent database snapshots. SQLite's VACUUM INTO writes a complete, compact copy while the server keeps running.
import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './db';

const NAME = /^homeward-(\d{4}-\d{2}-\d{2})-(\d{4})\.sqlite$/;

export interface BackupFile {
  file: string;
  name: string;
  bytes: number;
}

export function listBackups(dir: string): BackupFile[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => NAME.test(n))
    .sort()
    .map((name) => ({ file: join(dir, name), name, bytes: statSync(join(dir, name)).size }));
}

/** Writes one snapshot (readable only by the server's user) and deletes the oldest beyond `keep`. Returns the new file. */
export function backupNow(db: Db, dir: string, now: number = Date.now(), keep = 7): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const iso = new Date(now).toISOString();
  const file = join(dir, `homeward-${iso.slice(0, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}.sqlite`);
  if (existsSync(file)) unlinkSync(file); // VACUUM INTO refuses to overwrite
  db.raw.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  chmodSync(file, 0o600);
  const all = listBackups(dir);
  for (const old of all.slice(0, Math.max(0, all.length - Math.max(1, keep)))) unlinkSync(old.file);
  return file;
}

/** At most one snapshot per UTC day. Returns the file written, or null when today already has one. */
export function backupIfDue(db: Db, dir: string, keep: number, now: number = Date.now()): string | null {
  const today = new Date(now).toISOString().slice(0, 10);
  if (listBackups(dir).some((b) => b.name.includes(`-${today}-`))) return null;
  return backupNow(db, dir, now, keep);
}
