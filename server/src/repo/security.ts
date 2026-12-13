import type { SecurityEvent, SecurityEventKind } from '@homeward/shared';
import type { Db } from '../db';
import { newId, nowIso } from '../util';

// ------------------------------------------------------------------ two-step verification

export interface TotpRow {
  userId: string;
  secretEnc: string;
  enabledAt: string | null;
  lastStep: number;
}

export function getTotp(db: Db, userId: string): TotpRow | null {
  const r = db.get('SELECT * FROM totp WHERE user_id=?', userId);
  return r ? { userId: r.user_id, secretEnc: r.secret_enc, enabledAt: r.enabled_at ?? null, lastStep: Number(r.last_step) } : null;
}
/** Starts (or restarts) set-up. A pending secret is replaced; an enabled one is never overwritten here. */
export const savePendingTotp = (db: Db, userId: string, secretEnc: string) =>
  db.run(
    'INSERT INTO totp (user_id,secret_enc,enabled_at,last_step,created_at) VALUES (?,?,NULL,0,?) ON CONFLICT(user_id) DO UPDATE SET secret_enc=excluded.secret_enc, last_step=0, created_at=excluded.created_at WHERE enabled_at IS NULL',
    userId, secretEnc, nowIso(),
  );
export const enableTotp = (db: Db, userId: string, step: number) => db.run('UPDATE totp SET enabled_at=?, last_step=? WHERE user_id=? AND enabled_at IS NULL', nowIso(), step, userId);
export const setTotpStep = (db: Db, userId: string, step: number) => db.run('UPDATE totp SET last_step=? WHERE user_id=? AND last_step<?', step, userId, step);
export function deleteTotp(db: Db, userId: string) {
  db.tx(() => {
    db.run('DELETE FROM totp WHERE user_id=?', userId);
    db.run('DELETE FROM recovery_codes WHERE user_id=?', userId);
  });
}

export function replaceRecoveryCodes(db: Db, userId: string, hashes: string[]) {
  db.tx(() => {
    db.run('DELETE FROM recovery_codes WHERE user_id=?', userId);
    for (const h of hashes) db.run('INSERT INTO recovery_codes (id,user_id,code_hash,used_at) VALUES (?,?,?,NULL)', newId(), userId, h);
  });
}
/** True only for the one request that actually spends the code. */
export const spendRecoveryCode = (db: Db, userId: string, hash: string): boolean =>
  db.run('UPDATE recovery_codes SET used_at=? WHERE user_id=? AND code_hash=? AND used_at IS NULL', nowIso(), userId, hash).changes === 1;
export const countRecoveryCodes = (db: Db, userId: string): number => Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id=? AND used_at IS NULL', userId)?.n ?? 0);

// ------------------------------------------------------------------ email verification

export interface EmailCodeRow {
  codeHash: string;
  expiresAt: string;
  attempts: number;
  sentAt: string;
}
export function getEmailCode(db: Db, userId: string): EmailCodeRow | null {
  const r = db.get('SELECT * FROM email_codes WHERE user_id=?', userId);
  return r ? { codeHash: r.code_hash, expiresAt: r.expires_at, attempts: Number(r.attempts), sentAt: r.sent_at } : null;
}
export const setEmailCode = (db: Db, userId: string, codeHash: string, ttlMin: number) =>
  db.run(
    'INSERT INTO email_codes (user_id,code_hash,expires_at,attempts,sent_at) VALUES (?,?,?,0,?) ON CONFLICT(user_id) DO UPDATE SET code_hash=excluded.code_hash, expires_at=excluded.expires_at, attempts=0, sent_at=excluded.sent_at',
    userId, codeHash, new Date(Date.now() + ttlMin * 60_000).toISOString(), nowIso(),
  );
export const bumpEmailAttempts = (db: Db, userId: string) => db.run('UPDATE email_codes SET attempts=attempts+1 WHERE user_id=?', userId);
export const clearEmailCode = (db: Db, userId: string) => db.run('DELETE FROM email_codes WHERE user_id=?', userId);
export const markEmailVerified = (db: Db, userId: string) => db.run('UPDATE users SET email_verified_at=COALESCE(email_verified_at,?) WHERE id=?', nowIso(), userId);

// ------------------------------------------------------------------ security activity

export const addSecurityEvent = (db: Db, userId: string, kind: SecurityEventKind, ip: string | null, ua: string | null) =>
  db.run('INSERT INTO security_events (id,user_id,kind,ip,ua,at) VALUES (?,?,?,?,?,?)', newId(), userId, kind, ip, ua ? ua.slice(0, 200) : null, nowIso());

export const listSecurityEvents = (db: Db, userId: string, limit = 30): SecurityEvent[] =>
  db.all('SELECT * FROM security_events WHERE user_id=? ORDER BY at DESC, rowid DESC LIMIT ?', userId, limit).map((r) => ({ id: r.id, kind: r.kind, at: r.at, ip: r.ip ?? null, device: describeDevice(r.ua) }));

export const purgeSecurityEvents = (db: Db, beforeIso: string) => db.run('DELETE FROM security_events WHERE at < ?', beforeIso);

/** "Chrome on macOS" instead of a 150-character user-agent string. */
export function describeDevice(ua: string | null): string | null {
  if (!ua) return null;
  if (/Homeward|okhttp|CFNetwork|Expo/i.test(ua)) return /Android|okhttp/i.test(ua) ? 'Homeward app (Android)' : /CFNetwork|iPhone|iPad|Darwin/i.test(ua) ? 'Homeward app (iOS)' : 'Homeward app';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad|iOS/.test(ua) ? 'iOS' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? 'Unknown device';
}
