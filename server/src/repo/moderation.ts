// Reports of misuse, and what the operator can do about an account. Reports come from people with no account (someone who
// got a message they did not agree to, someone who fears being watched), so nothing here needs a sign-in.
import type { Db } from '../db';
import { newId, nowIso } from '../util';
import { addSecurityEvent } from './security';
import { revokeAllRefresh } from './users';

export const REPORT_KINDS = ['not_agreed', 'watching_me', 'unwanted_messages', 'other'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const REPORT_KIND_LABEL: Record<ReportKind, string> = {
  not_agreed: 'I was added to a trip I did not agree to follow',
  watching_me: 'I think someone is using Homeward to watch or follow me',
  unwanted_messages: 'I keep getting Homeward messages I did not ask for',
  other: 'Something else',
};

export interface ReportRow {
  id: string;
  createdAt: string;
  kind: ReportKind;
  message: string;
  replyTo: string | null;
  watcherId: string | null;
  tripId: string | null;
  travelerId: string | null;
  status: 'open' | 'closed';
  note: string | null;
  handledAt: string | null;
}

const rowToReport = (r: any): ReportRow => ({
  id: r.id,
  createdAt: r.created_at,
  kind: r.kind,
  message: r.message,
  replyTo: r.reply_to ?? null,
  watcherId: r.watcher_id ?? null,
  tripId: r.trip_id ?? null,
  travelerId: r.traveler_id ?? null,
  status: r.status,
  note: r.note ?? null,
  handledAt: r.handled_at ?? null,
});

/**
 * Stores a report. `watcherId` is where the person came from (the follower page or the consent page). It is looked up here so
 * that the operator can find the account being reported without the reporter having to know anything about it.
 */
export function addReport(db: Db, a: { kind: ReportKind; message: string; replyTo: string | null; watcherId: string | null }): ReportRow {
  const id = newId();
  const ctx = a.watcherId
    ? db.get<{ trip_id: string; traveler_id: string }>('SELECT w.trip_id AS trip_id, t.traveler_id AS traveler_id FROM watchers w JOIN trips t ON t.id = w.trip_id WHERE w.id = ?', a.watcherId)
    : undefined;
  db.run(
    'INSERT INTO abuse_reports (id,created_at,kind,message,reply_to,watcher_id,trip_id,traveler_id,status) VALUES (?,?,?,?,?,?,?,?,?)',
    id, nowIso(), a.kind, a.message, a.replyTo, ctx ? a.watcherId : null, ctx?.trip_id ?? null, ctx?.traveler_id ?? null, 'open',
  );
  return rowToReport(db.get('SELECT * FROM abuse_reports WHERE id = ?', id));
}

export const countReportsSince = (db: Db, sinceIso: string): number => Number(db.get<{ c: number }>('SELECT COUNT(*) c FROM abuse_reports WHERE created_at >= ?', sinceIso)?.c ?? 0);
export const countOpenReports = (db: Db): number => Number(db.get<{ c: number }>("SELECT COUNT(*) c FROM abuse_reports WHERE status = 'open'")?.c ?? 0);

export const listReports = (db: Db, includeClosed = false): ReportRow[] =>
  db.all(`SELECT * FROM abuse_reports ${includeClosed ? '' : "WHERE status = 'open'"} ORDER BY created_at DESC LIMIT 200`).map(rowToReport);

/** Accepts the full id or the first characters of it, as long as they point at exactly one report. */
export function findReport(db: Db, idOrPrefix: string): ReportRow | null {
  const q = idOrPrefix.trim();
  if (q.length < 4) return null;
  const rows = db.all('SELECT * FROM abuse_reports WHERE id = ? OR id LIKE ? ESCAPE \'\\\' LIMIT 2', q, `${q.replace(/[\\%_]/g, '\\$&')}%`);
  return rows.length === 1 ? rowToReport(rows[0]) : null;
}

const PLAIN_EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

/**
 * Tells the person who reported something what was done, in the operator's own words. Only possible when they left an email address;
 * otherwise the operator is told what they wrote, to answer another way. Nothing about the reported account should be in `message`:
 * the person writing may be someone the reported account is close to. The report's note records that a reply went out, not what it said.
 */
export async function replyToReporter(
  db: Db,
  report: ReportRow,
  message: string,
  send: (to: string, subject: string, body: string) => Promise<{ ok: boolean; error?: string }>,
  appName = 'Homeward',
): Promise<{ sent: true; to: string } | { sent: false; reason: string }> {
  const text = message.trim();
  if (text.length < 5) return { sent: false, reason: 'Write what you want to tell them.' };
  const to = report.replyTo?.trim() ?? '';
  if (!PLAIN_EMAIL.test(to)) {
    return { sent: false, reason: report.replyTo ? `They left "${report.replyTo.slice(0, 80)}", which is not an email address. Reply to them another way.` : 'They did not leave a way to reach them.' };
  }
  const when = report.createdAt.slice(0, 10);
  const body = `${text}\n\n--\nYou are getting this because you sent a report to ${appName} on ${when}. We will not email you again unless you write to us first.`;
  const r = await send(to, `About your report to ${appName}`, body).catch((e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  if (!r.ok) return { sent: false, reason: `The email could not be sent (${r.error ?? 'unknown error'}).` };
  db.run("UPDATE abuse_reports SET note = COALESCE(note || '; ', '') || ? WHERE id = ?", `replied by email ${nowIso().slice(0, 10)}`, report.id);
  return { sent: true, to };
}

export const closeReport = (db: Db, id: string, note: string | null) =>
  db.run("UPDATE abuse_reports SET status = 'closed', note = ?, handled_at = ? WHERE id = ? AND status = 'open'", note, nowIso(), id).changes === 1;

/** Who is behind a report, for the operator: the traveller, how many open trips they have, and how many people follow. */
export function reportedAccount(db: Db, travelerId: string | null, exceptReportId: string | null = null) {
  if (!travelerId) return null;
  const u = db.get<{ id: string; email: string; name: string; suspended_at: string | null; created_at: string }>('SELECT id,email,name,suspended_at,created_at FROM users WHERE id = ?', travelerId);
  if (!u) return null;
  const n = (sql: string) => Number(db.get<{ c: number }>(sql, travelerId)?.c ?? 0);
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    suspendedAt: u.suspended_at,
    createdAt: u.created_at,
    tripsRunning: n("SELECT COUNT(*) c FROM trips WHERE traveler_id = ? AND status IN ('active','planned')"),
    tripsTotal: n('SELECT COUNT(*) c FROM trips WHERE traveler_id = ?'),
    followersNow: n('SELECT COUNT(*) c FROM watchers w JOIN trips t ON t.id = w.trip_id WHERE t.traveler_id = ? AND w.revoked_at IS NULL'),
    otherReports: Number(db.get<{ c: number }>("SELECT COUNT(*) c FROM abuse_reports WHERE traveler_id = ? AND status = 'open' AND id <> ?", travelerId, exceptReportId ?? '')?.c ?? 0),
  };
}

export const countSuspended = (db: Db): number => Number(db.get<{ c: number }>('SELECT COUNT(*) c FROM users WHERE suspended_at IS NOT NULL')?.c ?? 0);

/**
 * Switches an account off. Done in one step, quietly:
 *  - nobody can sign in, and every session ends (the sign-in check also refuses a token that is still valid);
 *  - every trip that is planned or running is cancelled, so the engine stops handling it;
 *  - every follower link and follower row on all of their trips stops working, and stored browser-push subscriptions are dropped.
 * Nobody is sent a message about it. People who were being watched without agreeing should not get one more notice from this.
 */
export function suspendUser(db: Db, userId: string, reason: string | null): { trips: number; followers: number } | null {
  const u = db.get<{ id: string; suspended_at: string | null }>('SELECT id, suspended_at FROM users WHERE id = ?', userId);
  if (!u) return null;
  return db.tx(() => {
    const at = nowIso();
    db.run('UPDATE users SET suspended_at = COALESCE(suspended_at, ?), suspended_reason = ? WHERE id = ?', at, reason, userId);
    revokeAllRefresh(db, userId);
    const trips = db.run("UPDATE trips SET status = 'cancelled', sharing = 'ended', ended_at = COALESCE(ended_at, ?), sos_active = 0 WHERE traveler_id = ? AND status IN ('planned','active')", at, userId).changes;
    const followers = db.run('UPDATE watchers SET revoked_at = ?, push_sub = NULL WHERE revoked_at IS NULL AND trip_id IN (SELECT id FROM trips WHERE traveler_id = ?)', at, userId).changes;
    db.run("UPDATE abuse_reports SET status = 'closed', note = COALESCE(note, 'account suspended'), handled_at = ? WHERE traveler_id = ? AND status = 'open'", at, userId);
    addSecurityEvent(db, userId, 'account_suspended', null, reason ?? 'operator command');
    return { trips, followers };
  });
}

/** Lets the person sign in again. Trips that were cancelled stay cancelled and follower links stay off: they start again from scratch. */
export function unsuspendUser(db: Db, userId: string): boolean {
  const r = db.run('UPDATE users SET suspended_at = NULL, suspended_reason = NULL WHERE id = ? AND suspended_at IS NOT NULL', userId);
  if (r.changes === 1) addSecurityEvent(db, userId, 'account_restored', null, 'operator command');
  return r.changes === 1;
}
