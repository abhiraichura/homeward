import { DatabaseSync, type StatementSync } from 'node:sqlite';

export type Row = Record<string, any>;

export class Db {
  readonly raw: DatabaseSync;
  private cache = new Map<string, StatementSync>();
  private depth = 0;

  constructor(path: string) {
    this.raw = new DatabaseSync(path);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  }

  private stmt(sql: string): StatementSync {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.raw.prepare(sql);
      this.cache.set(sql, s);
    }
    return s;
  }

  run(sql: string, ...params: unknown[]): { changes: number; lastId: number } {
    const r = this.stmt(sql).run(...(params as never[]));
    return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
  }
  get<T = Row>(sql: string, ...params: unknown[]): T | undefined {
    return this.stmt(sql).get(...(params as never[])) as T | undefined;
  }
  all<T = Row>(sql: string, ...params: unknown[]): T[] {
    return this.stmt(sql).all(...(params as never[])) as T[];
  }

  tx<T>(fn: () => T): T {
    const name = `sp${this.depth}`;
    if (this.depth === 0) this.raw.exec('BEGIN IMMEDIATE');
    else this.raw.exec(`SAVEPOINT ${name}`);
    this.depth++;
    try {
      const r = fn();
      this.depth--;
      if (this.depth === 0) this.raw.exec('COMMIT');
      else this.raw.exec(`RELEASE ${name}`);
      return r;
    } catch (e) {
      this.depth--;
      if (this.depth === 0) this.raw.exec('ROLLBACK');
      else this.raw.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
      throw e;
    }
  }

  close() {
    this.cache.clear();
    this.raw.close();
  }
}

const MIGRATIONS: string[] = [
  /* 1 */ `
  CREATE TABLE users (
    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, pass_hash TEXT NOT NULL,
    phone TEXT, color TEXT NOT NULL, prefs TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE refresh_tokens (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, created_at TEXT NOT NULL,
    revoked_at TEXT, replaced_by TEXT
  );
  CREATE INDEX idx_refresh_user ON refresh_tokens(user_id);
  CREATE TABLE reset_codes (
    email TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE devices (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform TEXT NOT NULL, kind TEXT NOT NULL, token TEXT NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT,
    UNIQUE(kind, token)
  );
  CREATE INDEX idx_devices_user ON devices(user_id);
  CREATE TABLE circles (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    invite_code TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
  );
  CREATE TABLE circle_members (
    circle_id TEXT NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL, joined_at TEXT NOT NULL, PRIMARY KEY (circle_id, user_id)
  );
  CREATE INDEX idx_members_user ON circle_members(user_id);
  CREATE TABLE trips (
    id TEXT PRIMARY KEY, traveler_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL, status TEXT NOT NULL, sharing TEXT NOT NULL, auto_start INTEGER NOT NULL DEFAULT 0,
    consent_at TEXT, started_at TEXT, ended_at TEXT, created_at TEXT NOT NULL,
    origin TEXT, destination TEXT, core TEXT NOT NULL, sos_active INTEGER NOT NULL DEFAULT 0,
    first_dep TEXT, last_activity_at TEXT
  );
  CREATE INDEX idx_trips_traveler ON trips(traveler_id, status);
  CREATE INDEX idx_trips_status ON trips(status);
  CREATE TABLE legs (
    id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, idx INTEGER NOT NULL,
    mode TEXT NOT NULL, carrier TEXT, number TEXT, from_place TEXT NOT NULL, to_place TEXT NOT NULL,
    sched_dep TEXT, sched_arr TEXT, est_dep TEXT, est_arr TEXT, actual_dep TEXT, actual_arr TEXT,
    status TEXT NOT NULL, progress REAL NOT NULL DEFAULT 0, delay_min INTEGER NOT NULL DEFAULT 0,
    confidence REAL NOT NULL DEFAULT 0, position TEXT, notes TEXT, details TEXT NOT NULL DEFAULT '{}',
    feed_key TEXT, route TEXT, manual_dep INTEGER NOT NULL DEFAULT 0, manual_arr INTEGER NOT NULL DEFAULT 0,
    announced_eta TEXT, announced_delay_min INTEGER NOT NULL DEFAULT 0, dist_m REAL NOT NULL DEFAULT 0,
    flags TEXT NOT NULL DEFAULT '{}', feed TEXT, feed_at TEXT,
    UNIQUE(trip_id, idx)
  );
  CREATE TABLE watchers (
    id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, user_id TEXT REFERENCES users(id) ON DELETE CASCADE, label TEXT NOT NULL,
    contact_kind TEXT, contact TEXT, detail TEXT NOT NULL, quiet_from TEXT, quiet_to TEXT,
    token TEXT UNIQUE, tz TEXT, push_sub TEXT, created_at TEXT NOT NULL, last_opened_at TEXT, revoked_at TEXT
  );
  CREATE INDEX idx_watchers_trip ON watchers(trip_id);
  CREATE INDEX idx_watchers_user ON watchers(user_id);
  CREATE TABLE events (
    id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, leg_id TEXT,
    type TEXT NOT NULL, severity TEXT NOT NULL, message TEXT NOT NULL, data TEXT, at TEXT NOT NULL
  );
  CREATE INDEX idx_events_trip ON events(trip_id, at);
  CREATE TABLE pings (
    id INTEGER PRIMARY KEY AUTOINCREMENT, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    ts INTEGER NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, accuracy REAL, speed REAL, heading REAL,
    altitude REAL, battery REAL, received_at INTEGER NOT NULL
  );
  CREATE INDEX idx_pings_trip ON pings(trip_id, ts);
  CREATE TABLE deliveries (
    id TEXT PRIMARY KEY, event_id TEXT NOT NULL, trip_id TEXT NOT NULL, leg_id TEXT, watcher_id TEXT, user_id TEXT,
    type TEXT NOT NULL, severity TEXT NOT NULL, channel TEXT NOT NULL, status TEXT NOT NULL, error TEXT, at TEXT NOT NULL
  );
  CREATE INDEX idx_deliveries_watcher ON deliveries(watcher_id, leg_id, at);
  CREATE INDEX idx_deliveries_trip ON deliveries(trip_id);
  CREATE TABLE outbox (
    id TEXT PRIMARY KEY, channel TEXT NOT NULL, to_addr TEXT NOT NULL, subject TEXT, body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE sos (
    id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    lat REAL, lon REAL, message TEXT, at TEXT NOT NULL, resolved_at TEXT
  );
  CREATE TABLE cache (
    key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE INDEX idx_cache_exp ON cache(expires_at);
  `,
  /* 2 */ `
  ALTER TABLE users ADD COLUMN email_verified_at TEXT;
  CREATE TABLE totp (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    secret_enc TEXT NOT NULL, enabled_at TEXT, last_step INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  );
  CREATE TABLE recovery_codes (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL, used_at TEXT
  );
  CREATE INDEX idx_recovery_user ON recovery_codes(user_id);
  CREATE TABLE email_codes (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL, expires_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, sent_at TEXT NOT NULL
  );
  CREATE TABLE security_events (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, ip TEXT, ua TEXT, at TEXT NOT NULL
  );
  CREATE INDEX idx_secevents_user ON security_events(user_id, at);
  `,
  // 3: the person on the receiving end of a text, WhatsApp or email says yes before anything else is sent to them
  `
  ALTER TABLE watchers ADD COLUMN consent_token TEXT;
  ALTER TABLE watchers ADD COLUMN consent_at TEXT;
  ALTER TABLE watchers ADD COLUMN declined_at TEXT;
  ALTER TABLE watchers ADD COLUMN invite_sent_at TEXT;
  ALTER TABLE watchers ADD COLUMN contact_hash TEXT;
  CREATE UNIQUE INDEX idx_watchers_consent ON watchers(consent_token) WHERE consent_token IS NOT NULL;
  CREATE INDEX idx_watchers_contact ON watchers(contact_hash) WHERE contact_hash IS NOT NULL;
  CREATE TABLE contact_blocks (hash TEXT PRIMARY KEY, created_at TEXT NOT NULL);
  UPDATE watchers SET consent_token = lower(hex(randomblob(24))), consent_at = created_at WHERE kind = 'link' AND contact_kind IS NOT NULL;
  `,
  // 4: an optional safe-arrival check on a trip
  `
  ALTER TABLE trips ADD COLUMN check_grace_min INTEGER;
  `,
  // 5: reports of misuse from people with no account, and a way for the operator to suspend an account
  `
  ALTER TABLE users ADD COLUMN suspended_at TEXT;
  ALTER TABLE users ADD COLUMN suspended_reason TEXT;
  CREATE TABLE abuse_reports (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    kind TEXT NOT NULL,
    message TEXT NOT NULL,
    reply_to TEXT,
    watcher_id TEXT,
    trip_id TEXT,
    traveler_id TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    note TEXT,
    handled_at TEXT
  );
  CREATE INDEX idx_reports_status ON abuse_reports(status, created_at);
  CREATE INDEX idx_reports_traveler ON abuse_reports(traveler_id) WHERE traveler_id IS NOT NULL;
  `,
  // 6: a count of paid messages (text, WhatsApp) per traveller, so one account cannot run up the bill
  `
  CREATE TABLE message_log (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    channel TEXT NOT NULL, at TEXT NOT NULL
  );
  CREATE INDEX idx_message_log ON message_log(user_id, channel, at);
  `,
  // 7: the language the question and the page behind it are shown in for a person who is texted, WhatsApped or emailed
  `
  ALTER TABLE watchers ADD COLUMN lang TEXT;
  `,
  // 8: a time the traveller sets themselves for the safe-arrival check ("I should be there by 6")
  `
  ALTER TABLE trips ADD COLUMN expected_by TEXT;
  `,
];

export function migrate(db: Db) {
  const cur = Number((db.get<{ user_version: number }>('PRAGMA user_version') ?? { user_version: 0 }).user_version);
  for (let v = cur; v < MIGRATIONS.length; v++) {
    db.tx(() => {
      db.raw.exec(MIGRATIONS[v]!);
      db.raw.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}

export function openDb(path: string): Db {
  const db = new Db(path);
  migrate(db);
  return db;
}
