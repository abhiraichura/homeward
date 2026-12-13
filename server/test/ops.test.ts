import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { backupIfDue, backupNow, listBackups } from '../src/backup';
import { collectStats } from '../src/cli';
import { openDb } from '../src/db';

const dir = mkdtempSync(join(tmpdir(), 'hw-ops-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('backups', () => {
  it('writes a restorable snapshot, private to the server user, once per day, keeping only the newest few', () => {
    const db = openDb(join(dir, 'live.db'));
    db.run("INSERT INTO users (id,email,name,pass_hash,color,prefs,created_at) VALUES ('u1','a@b.c','A','x','#000000','{}','2026-01-01T00:00:00Z')");
    const bdir = join(dir, 'backups');

    const day1 = Date.parse('2026-03-01T10:00:00Z');
    const f = backupIfDue(db, bdir, 3, day1);
    expect(f).toBeTruthy();
    expect(statSync(f!).mode & 0o077).toBe(0); // nobody else can read it
    expect(backupIfDue(db, bdir, 3, day1 + 3600_000)).toBeNull(); // same day: nothing new

    // the copy is a real database with the data in it
    const copy = new DatabaseSync(f!, { readOnly: true });
    expect((copy.prepare('SELECT email FROM users').get() as { email: string }).email).toBe('a@b.c');
    copy.close();

    for (let d = 2; d <= 5; d++) backupNow(db, bdir, Date.parse(`2026-03-0${d}T10:00:00Z`), 3);
    const names = listBackups(bdir).map((b) => b.name);
    expect(names).toHaveLength(3);
    expect(names[0]).toContain('2026-03-03');
    expect(readdirSync(bdir)).toHaveLength(3);
    db.close();
  });
});

describe('operator stats', () => {
  it('counts people, trips and messages without throwing on an empty database', () => {
    const db = openDb(':memory:');
    const s = collectStats(db);
    expect(s.people.accounts).toBe(0);
    expect(s.trips.byStatus).toEqual({});
    expect(s.messagesLast30Days).toEqual({});
    db.run("INSERT INTO users (id,email,name,pass_hash,color,prefs,created_at) VALUES ('u1','a@b.c','A','x','#000000','{}',?)", new Date().toISOString());
    expect(collectStats(db).people).toMatchObject({ accounts: 1, signedUpLast7Days: 1 });
    db.close();
  });
});

describe('daily budget', () => {
  it('stops after the limit, starts over the next UTC day, and 0 means unlimited', async () => {
    const { DailyBudget } = await import('../src/util');
    let now = Date.parse('2026-05-01T23:59:00Z');
    const b = new DailyBudget(2, () => now);
    expect([b.take(), b.take(), b.take()]).toEqual([true, true, false]);
    expect(b.exhausted).toBe(true);
    now = Date.parse('2026-05-02T00:01:00Z');
    expect(b.take()).toBe(true);
    const free = new DailyBudget(0, () => now);
    for (let i = 0; i < 1000; i++) expect(free.take()).toBe(true);
  });
});
