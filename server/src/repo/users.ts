import { colorForId, type Device, type PublicUser, type User, type UserPrefs } from '@homeward/shared';
import type { Db } from '../db';
import { jsonParse, newId, nowIso, sha256 } from '../util';

export const defaultPrefs = (timezone: string | null = null): UserPrefs => ({
  diet: [],
  hour12: null,
  units: 'metric',
  battery: 'balanced',
  timezone,
  quietHours: null,
  shareStops: false,
  callName: null,
});

export interface UserRow {
  id: string;
  email: string;
  name: string;
  passHash: string;
  phone: string | null;
  color: string;
  prefs: UserPrefs;
  createdAt: string;
  emailVerifiedAt: string | null;
  twoFactor: boolean;
  /** Set by the operator when an account is used to watch someone who did not agree. */
  suspendedAt: string | null;
}

function rowToUser(r: any): UserRow {
  return {
    id: r.id,
    email: r.email,
    name: r.name,
    passHash: r.pass_hash,
    phone: r.phone ?? null,
    color: r.color,
    prefs: { ...defaultPrefs(), ...jsonParse<Partial<UserPrefs>>(r.prefs, {}) },
    createdAt: r.created_at,
    emailVerifiedAt: r.email_verified_at ?? null,
    twoFactor: !!r.tfa,
    suspendedAt: r.suspended_at ?? null,
  };
}

export const toUser = (u: UserRow): User => ({ id: u.id, name: u.name, color: u.color, email: u.email, phone: u.phone, prefs: u.prefs, createdAt: u.createdAt, emailVerified: !!u.emailVerifiedAt, twoFactor: u.twoFactor });
export const toPublic = (u: Pick<UserRow, 'id' | 'name' | 'color'> & { prefs?: Pick<UserPrefs, 'callName'> }): PublicUser => ({ id: u.id, name: u.name, color: u.color, callName: u.prefs?.callName ?? null });

const callNameOf = (prefsJson: unknown): string | null => jsonParse<Partial<UserPrefs>>(prefsJson, {}).callName?.trim() || null;

export function createUser(db: Db, a: { email: string; name: string; passHash: string; timezone?: string | null }): UserRow {
  const id = newId();
  const prefs = defaultPrefs(a.timezone ?? null);
  db.run('INSERT INTO users (id,email,name,pass_hash,color,prefs,created_at) VALUES (?,?,?,?,?,?,?)', id, a.email, a.name, a.passHash, colorForId(id), JSON.stringify(prefs), nowIso());
  return getUser(db, id)!;
}

const USER_SQL = 'SELECT u.*, (SELECT 1 FROM totp t WHERE t.user_id=u.id AND t.enabled_at IS NOT NULL) AS tfa FROM users u';

export const getUser = (db: Db, id: string): UserRow | null => {
  const r = db.get(`${USER_SQL} WHERE u.id=?`, id);
  return r ? rowToUser(r) : null;
};
export const getUserByEmail = (db: Db, email: string): UserRow | null => {
  const r = db.get(`${USER_SQL} WHERE u.email=?`, email.toLowerCase());
  return r ? rowToUser(r) : null;
};
export const getPublicUsers = (db: Db, ids: string[]): Map<string, PublicUser> => {
  const map = new Map<string, PublicUser>();
  if (!ids.length) return map;
  const q = ids.map(() => '?').join(',');
  for (const r of db.all(`SELECT id,name,color,prefs FROM users WHERE id IN (${q})`, ...ids)) map.set(r.id, { id: r.id, name: r.name, color: r.color, callName: callNameOf(r.prefs) });
  return map;
};

export function updateUser(db: Db, id: string, patch: { name?: string; phone?: string | null; prefs?: Partial<UserPrefs>; passHash?: string }) {
  const cur = getUser(db, id);
  if (!cur) return null;
  const prefs = patch.prefs ? { ...cur.prefs, ...patch.prefs } : cur.prefs;
  db.run(
    'UPDATE users SET name=?, phone=?, prefs=?, pass_hash=? WHERE id=?',
    patch.name ?? cur.name,
    patch.phone === undefined ? cur.phone : patch.phone,
    JSON.stringify(prefs),
    patch.passHash ?? cur.passHash,
    id,
  );
  return getUser(db, id);
}

export const deleteUser = (db: Db, id: string) => db.run('DELETE FROM users WHERE id=?', id);

// ------------------------------------------------------------ refresh tokens

export function insertRefresh(db: Db, userId: string, token: string, expiresAt: string): string {
  const id = newId();
  db.run('INSERT INTO refresh_tokens (id,user_id,token_hash,expires_at,created_at) VALUES (?,?,?,?,?)', id, userId, sha256(token), expiresAt, nowIso());
  return id;
}
export const findRefresh = (db: Db, token: string) =>
  db.get<{ id: string; user_id: string; expires_at: string; revoked_at: string | null; replaced_by: string | null }>('SELECT id,user_id,expires_at,revoked_at,replaced_by FROM refresh_tokens WHERE token_hash=?', sha256(token));
export const revokeRefresh = (db: Db, id: string, replacedBy: string | null = null) =>
  db.run('UPDATE refresh_tokens SET revoked_at=?, replaced_by=? WHERE id=? AND revoked_at IS NULL', nowIso(), replacedBy, id);
export const revokeAllRefresh = (db: Db, userId: string) => db.run('UPDATE refresh_tokens SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL', nowIso(), userId);
export const purgeExpiredRefresh = (db: Db) => db.run('DELETE FROM refresh_tokens WHERE expires_at < ?', new Date(Date.now() - 7 * 86400_000).toISOString());

// ------------------------------------------------------------- reset codes

export const setResetCode = (db: Db, email: string, code: string, ttlMin = 15) =>
  db.run('INSERT INTO reset_codes (email,code_hash,expires_at,attempts) VALUES (?,?,?,0) ON CONFLICT(email) DO UPDATE SET code_hash=excluded.code_hash, expires_at=excluded.expires_at, attempts=0', email, sha256(`${email}:${code}`), new Date(Date.now() + ttlMin * 60000).toISOString());
export const getResetCode = (db: Db, email: string) => db.get<{ code_hash: string; expires_at: string; attempts: number }>('SELECT * FROM reset_codes WHERE email=?', email);
export const bumpResetAttempts = (db: Db, email: string) => db.run('UPDATE reset_codes SET attempts=attempts+1 WHERE email=?', email);
export const clearResetCode = (db: Db, email: string) => db.run('DELETE FROM reset_codes WHERE email=?', email);
export const resetHash = (email: string, code: string) => sha256(`${email}:${code}`);

// ----------------------------------------------------------------- devices

export interface DeviceRow extends Device {
  token: string;
  userId: string;
}

export function upsertDevice(db: Db, userId: string, platform: Device['platform'], kind: Device['kind'], token: string): DeviceRow {
  const existing = db.get<any>('SELECT * FROM devices WHERE kind=? AND token=?', kind, token);
  if (existing) {
    db.run('UPDATE devices SET user_id=?, platform=?, last_used_at=? WHERE id=?', userId, platform, nowIso(), existing.id);
    return { id: existing.id, platform, kind, createdAt: existing.created_at, token, userId };
  }
  const id = newId();
  const createdAt = nowIso();
  db.run('INSERT INTO devices (id,user_id,platform,kind,token,created_at,last_used_at) VALUES (?,?,?,?,?,?,?)', id, userId, platform, kind, token, createdAt, createdAt);
  return { id, platform, kind, createdAt, token, userId };
}
export const listDevices = (db: Db, userId: string): DeviceRow[] =>
  db.all('SELECT * FROM devices WHERE user_id=? ORDER BY created_at', userId).map((r) => ({ id: r.id, platform: r.platform, kind: r.kind, createdAt: r.created_at, token: r.token, userId: r.user_id }));
export const removeDevice = (db: Db, userId: string, id: string) => db.run('DELETE FROM devices WHERE id=? AND user_id=?', id, userId);
export const removeDeviceByToken = (db: Db, kind: string, token: string) => db.run('DELETE FROM devices WHERE kind=? AND token=?', kind, token);
export const toDeviceWire = (d: DeviceRow): Device => ({ id: d.id, platform: d.platform, kind: d.kind, createdAt: d.createdAt });
