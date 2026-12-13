import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { backupIfDue, backupNow, listBackups } from '../src/backup';
import { collectStats } from '../src/cli';
import { openDb } from '../src/db';

const dir = mkdtempSync(join(tmpdir(), 'homeward-backup-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('database snapshots', () => {
  const db = openDb(join(dir, 'live.db'));
  db.run("INSERT INTO users (id,email,name,pass_hash,color,prefs,created_at) VALUES ('u1','a@b.co','Ann','x','#000','{}',?)", new Date().toISOString());
  const out = join(dir, 'backups');

  it('writes a complete copy that opens on its own, readable only by the owner', () => {
    const file = backupNow(db, out, Date.UTC(2026, 0, 5, 3, 4), 7);
    expect(file).toMatch(/homeward-2026-01-05-0304\.sqlite$/);
    expect(statSync(file).mode & 0o077).toBe(0);
    const copy = openDb(file);
    expect(copy.get<{ c: number }>('SELECT COUNT(*) c FROM users')!.c).toBe(1);
    copy.close();
  });

  it('makes at most one a day and keeps only the newest few', () => {
    expect(backupIfDue(db, out, 3, Date.UTC(2026, 0, 5, 20, 0))).toBeNull();
    for (const d of [6, 7, 8, 9]) expect(backupIfDue(db, out, 3, Date.UTC(2026, 0, d, 1, 0))).toBeTruthy();
    expect(listBackups(out).map((b) => b.name)).toEqual(['homeward-2026-01-07-0100.sqlite', 'homeward-2026-01-08-0100.sqlite', 'homeward-2026-01-09-0100.sqlite']);
  });

  it('reports usage numbers for the owner', () => {
    const s = collectStats(db);
    expect(s.people.accounts).toBe(1);
    expect(s.trips.byStatus).toEqual({});
  });
});
