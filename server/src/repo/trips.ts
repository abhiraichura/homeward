import type { DetailLevel, LatLon, LocaleCode, Place, QuietHours } from '@homeward/shared';
import { isLocale, simplify } from '@homeward/shared';
import type { Db } from '../db';
import type { FlightSnapshot, LegFlags, LegRow, NewEvent, PingRow, StoredRoute, TripCore, TripRow } from '../engine/types';
import { jsonParse, newId, nowIso, randomToken } from '../util';

// ---------------------------------------------------------------------- trips

export function rowToTrip(r: any): TripRow {
  return {
    id: r.id,
    travelerId: r.traveler_id,
    title: r.title,
    status: r.status,
    sharing: r.sharing,
    autoStart: !!r.auto_start,
    consentAt: r.consent_at ?? null,
    startedAt: r.started_at ?? null,
    endedAt: r.ended_at ?? null,
    createdAt: r.created_at,
    origin: jsonParse<Place | null>(r.origin, null),
    destination: jsonParse<Place | null>(r.destination, null),
    core: jsonParse<TripCore>(r.core, { currentLegId: null, progress: 0, eta: null, lastSeen: null, battery: null, updatedAt: r.created_at, flags: {} }),
    sosActive: !!r.sos_active,
    checkGraceMin: r.check_grace_min ?? null,
    expectedBy: r.expected_by ?? null,
  };
}

export function insertTrip(db: Db, t: TripRow, firstDep: string | null) {
  db.run(
    `INSERT INTO trips (id,traveler_id,title,status,sharing,auto_start,consent_at,started_at,ended_at,created_at,origin,destination,core,sos_active,first_dep,last_activity_at,check_grace_min,expected_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    t.id, t.travelerId, t.title, t.status, t.sharing, t.autoStart ? 1 : 0, t.consentAt, t.startedAt, t.endedAt, t.createdAt,
    JSON.stringify(t.origin), JSON.stringify(t.destination), JSON.stringify(t.core), t.sosActive ? 1 : 0, firstDep, t.createdAt, t.checkGraceMin, t.expectedBy,
  );
}

export function saveTrip(db: Db, t: TripRow, firstDep?: string | null) {
  db.run(
    `UPDATE trips SET title=?, status=?, sharing=?, auto_start=?, consent_at=?, started_at=?, ended_at=?, origin=?, destination=?, core=?, sos_active=?, check_grace_min=?, expected_by=?,
       first_dep=COALESCE(?, first_dep) WHERE id=?`,
    t.title, t.status, t.sharing, t.autoStart ? 1 : 0, t.consentAt, t.startedAt, t.endedAt, JSON.stringify(t.origin), JSON.stringify(t.destination),
    JSON.stringify(t.core), t.sosActive ? 1 : 0, t.checkGraceMin, t.expectedBy, firstDep ?? null, t.id,
  );
}

export const touchTrip = (db: Db, id: string, at = nowIso()) => db.run('UPDATE trips SET last_activity_at=? WHERE id=?', at, id);

export const getTrip = (db: Db, id: string): TripRow | null => {
  const r = db.get('SELECT * FROM trips WHERE id=?', id);
  return r ? rowToTrip(r) : null;
};

export const deleteTrip = (db: Db, id: string) => db.run('DELETE FROM trips WHERE id=?', id);

export function activeTripIds(db: Db): string[] {
  return db.all<{ id: string }>("SELECT id FROM trips WHERE status='active'").map((r) => r.id);
}

export function dueAutoStart(db: Db, beforeIso: string): TripRow[] {
  return db
    .all("SELECT * FROM trips WHERE status='planned' AND auto_start=1 AND first_dep IS NOT NULL AND first_dep <= ?", beforeIso)
    .map(rowToTrip);
}

/** Planned trips whose first departure was more than `hours` ago and never started. */
export function staleBeforeStart(db: Db, beforeIso: string): TripRow[] {
  return db.all("SELECT * FROM trips WHERE status='planned' AND first_dep IS NOT NULL AND first_dep < ?", beforeIso).map(rowToTrip);
}

export function idleActiveTrips(db: Db, beforeIso: string): TripRow[] {
  return db.all("SELECT * FROM trips WHERE status='active' AND last_activity_at < ?", beforeIso).map(rowToTrip);
}

export function tripsForUser(db: Db, userId: string, scope: 'current' | 'history'): Array<{ trip: TripRow; role: 'traveler' | 'watcher' }> {
  const rows = db.all(
    `SELECT t.*, 'traveler' AS role FROM trips t WHERE t.traveler_id=?
     UNION
     SELECT t.*, 'watcher' AS role FROM trips t JOIN watchers w ON w.trip_id=t.id WHERE w.user_id=? AND w.revoked_at IS NULL AND t.traveler_id<>?`,
    userId, userId, userId,
  );
  const cutoff = Date.now() - 12 * 3600_000;
  const out = rows.map((r) => ({ trip: rowToTrip(r), role: r.role as 'traveler' | 'watcher' }));
  if (scope === 'current') {
    return out
      .filter(({ trip }) => trip.status === 'planned' || trip.status === 'active' || ((trip.status === 'completed' || trip.status === 'cancelled') && Date.parse(trip.endedAt ?? trip.createdAt) > cutoff))
      .sort((a, b) => rank(a.trip) - rank(b.trip) || Date.parse(b.trip.createdAt) - Date.parse(a.trip.createdAt));
  }
  return out
    .filter(({ trip }) => (trip.status === 'completed' || trip.status === 'cancelled') && Date.parse(trip.endedAt ?? trip.createdAt) <= cutoff)
    .sort((a, b) => Date.parse(b.trip.endedAt ?? b.trip.createdAt) - Date.parse(a.trip.endedAt ?? a.trip.createdAt))
    .slice(0, 200);
}
const rank = (t: TripRow) => (t.status === 'active' ? 0 : t.status === 'planned' ? 1 : 2);

// ----------------------------------------------------------------------- legs

export function rowToLeg(r: any): LegRow {
  return {
    id: r.id,
    tripId: r.trip_id,
    idx: r.idx,
    mode: r.mode,
    carrier: r.carrier ?? null,
    number: r.number ?? null,
    from: jsonParse<Place>(r.from_place, { name: '', lat: 0, lon: 0 }),
    to: jsonParse<Place>(r.to_place, { name: '', lat: 0, lon: 0 }),
    schedDep: r.sched_dep ?? null,
    schedArr: r.sched_arr ?? null,
    estDep: r.est_dep ?? null,
    estArr: r.est_arr ?? null,
    actualDep: r.actual_dep ?? null,
    actualArr: r.actual_arr ?? null,
    status: r.status,
    progress: Number(r.progress),
    delayMin: Number(r.delay_min),
    confidence: Number(r.confidence),
    position: jsonParse(r.position, null),
    notes: r.notes ?? null,
    details: jsonParse(r.details, {}),
    feedKey: r.feed_key ?? null,
    route: jsonParse<StoredRoute | null>(r.route, null),
    manualDep: !!r.manual_dep,
    manualArr: !!r.manual_arr,
    announcedEta: r.announced_eta ?? null,
    announcedDelayMin: Number(r.announced_delay_min),
    distM: Number(r.dist_m),
    flags: jsonParse<LegFlags>(r.flags, {}),
    feed: jsonParse<FlightSnapshot | null>(r.feed, null),
    feedAt: r.feed_at ?? null,
  };
}

const LEG_COLS = `id,trip_id,idx,mode,carrier,number,from_place,to_place,sched_dep,sched_arr,est_dep,est_arr,actual_dep,actual_arr,status,progress,delay_min,confidence,position,notes,details,feed_key,route,manual_dep,manual_arr,announced_eta,announced_delay_min,dist_m,flags,feed,feed_at`;

function legParams(l: LegRow): unknown[] {
  return [
    l.id, l.tripId, l.idx, l.mode, l.carrier, l.number, JSON.stringify(l.from), JSON.stringify(l.to), l.schedDep, l.schedArr, l.estDep, l.estArr,
    l.actualDep, l.actualArr, l.status, l.progress, l.delayMin, l.confidence, JSON.stringify(l.position), l.notes, JSON.stringify(l.details),
    l.feedKey, JSON.stringify(l.route), l.manualDep ? 1 : 0, l.manualArr ? 1 : 0, l.announcedEta, l.announcedDelayMin, l.distM,
    JSON.stringify(l.flags), JSON.stringify(l.feed), l.feedAt,
  ];
}

export const saveLegFeed = (db: Db, id: string, feed: FlightSnapshot | null, feedAt: string) =>
  db.run('UPDATE legs SET feed=?, feed_at=? WHERE id=?', JSON.stringify(feed), feedAt, id);

export function insertLeg(db: Db, l: LegRow) {
  db.run(`INSERT INTO legs (${LEG_COLS}) VALUES (${LEG_COLS.split(',').map(() => '?').join(',')})`, ...legParams(l));
}

export function saveLeg(db: Db, l: LegRow) {
  const cols = LEG_COLS.split(',').slice(1);
  const p = legParams(l);
  db.run(`UPDATE legs SET ${cols.map((c) => `${c}=?`).join(',')} WHERE id=?`, ...p.slice(1), l.id);
}

export const getLegs = (db: Db, tripId: string): LegRow[] => db.all('SELECT * FROM legs WHERE trip_id=? ORDER BY idx', tripId).map(rowToLeg);
export const getLeg = (db: Db, id: string): LegRow | null => {
  const r = db.get('SELECT * FROM legs WHERE id=?', id);
  return r ? rowToLeg(r) : null;
};

export function deleteLegAndReindex(db: Db, tripId: string, legId: string) {
  db.tx(() => {
    db.run('DELETE FROM legs WHERE id=?', legId);
    const rest = db.all<{ id: string }>('SELECT id FROM legs WHERE trip_id=? ORDER BY idx', tripId);
    // two-phase renumber to dodge the UNIQUE(trip_id, idx) constraint
    rest.forEach((r, i) => db.run('UPDATE legs SET idx=? WHERE id=?', -(i + 1), r.id));
    rest.forEach((r, i) => db.run('UPDATE legs SET idx=? WHERE id=?', i, r.id));
  });
}

export function firstDepOf(legs: LegRow[]): string | null {
  const times = legs.map((l) => l.schedDep).filter(Boolean) as string[];
  return times.length ? times.sort()[0]! : null;
}

// ------------------------------------------------------------------- watchers

export interface WatcherRow {
  id: string;
  tripId: string;
  kind: 'member' | 'link';
  userId: string | null;
  label: string;
  contactKind: 'sms' | 'whatsapp' | 'email' | null;
  contact: string | null;
  detail: DetailLevel;
  quiet: QuietHours | null;
  token: string | null;
  tz: string | null;
  pushSub: string | null;
  createdAt: string;
  lastOpenedAt: string | null;
  revokedAt: string | null;
  /** Secret in the link sent to a text/WhatsApp/email recipient so they can accept, stop or block. Null for app members. */
  consentToken: string | null;
  consentAt: string | null;
  declinedAt: string | null;
  inviteSentAt: string | null;
  /** Keyed hash of the normalised phone number or email, for per-recipient limits and the block list. */
  contactHash: string | null;
  /** Language the consent question and page are shown in. Null means English. */
  lang: LocaleCode | null;
}

export function rowToWatcher(r: any): WatcherRow {
  return {
    id: r.id,
    tripId: r.trip_id,
    kind: r.kind,
    userId: r.user_id ?? null,
    label: r.label,
    contactKind: r.contact_kind ?? null,
    contact: r.contact ?? null,
    detail: r.detail,
    quiet: r.quiet_from && r.quiet_to ? { from: r.quiet_from, to: r.quiet_to } : null,
    token: r.token ?? null,
    tz: r.tz ?? null,
    pushSub: r.push_sub ?? null,
    createdAt: r.created_at,
    lastOpenedAt: r.last_opened_at ?? null,
    revokedAt: r.revoked_at ?? null,
    consentToken: r.consent_token ?? null,
    consentAt: r.consent_at ?? null,
    declinedAt: r.declined_at ?? null,
    inviteSentAt: r.invite_sent_at ?? null,
    contactHash: r.contact_hash ?? null,
    lang: isLocale(r.lang) ? r.lang : null,
  };
}

export type NewWatcher = Omit<WatcherRow, 'id' | 'createdAt' | 'lastOpenedAt' | 'revokedAt' | 'pushSub' | 'consentToken' | 'consentAt' | 'declinedAt' | 'inviteSentAt'>;

export function insertWatcher(db: Db, w: NewWatcher, consent: { alreadyAgreed?: boolean } = {}): WatcherRow {
  const id = newId();
  const outside = w.kind === 'link' && !!w.contactKind;
  const at = nowIso();
  db.run(
    `INSERT INTO watchers (id,trip_id,kind,user_id,label,contact_kind,contact,detail,quiet_from,quiet_to,token,tz,created_at,consent_token,consent_at,contact_hash,lang) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, w.tripId, w.kind, w.userId, w.label, w.contactKind, w.contact, w.detail, w.quiet?.from ?? null, w.quiet?.to ?? null, w.token, w.tz, at,
    outside ? randomToken(24) : null, outside && consent.alreadyAgreed ? at : null, w.contactHash ?? null, outside ? w.lang ?? null : null,
  );
  return getWatcher(db, id)!;
}

export const getWatcherByConsentToken = (db: Db, token: string): WatcherRow | null => {
  const r = db.get('SELECT * FROM watchers WHERE consent_token=?', token);
  return r ? rowToWatcher(r) : null;
};

/** True once the person has said yes (and not since stopped). People added from circles and plain links need no such step. */
export const hasConsent = (w: Pick<WatcherRow, 'kind' | 'contactKind' | 'consentAt' | 'declinedAt'>): boolean =>
  !(w.kind === 'link' && w.contactKind) || (!!w.consentAt && !w.declinedAt);

/** The person picks a language on the page itself. Saved so later messages to them use it too. */
export const setWatcherLang = (db: Db, id: string, lang: LocaleCode) => db.run('UPDATE watchers SET lang=? WHERE id=?', lang, id);

export const markInviteSent = (db: Db, id: string, atIso: string = nowIso()) => db.run('UPDATE watchers SET invite_sent_at=? WHERE id=?', atIso, id);

/** The recipient accepts or stops. Stopping applies to everything this traveller has sent to the same person. */
export function setConsent(db: Db, w: WatcherRow, answer: 'accept' | 'stop'): void {
  const at = nowIso();
  const ids = answer === 'stop' && w.contactHash
    ? db.all<{ id: string }>('SELECT w.id FROM watchers w JOIN trips t ON t.id = w.trip_id WHERE w.contact_hash = ? AND t.traveler_id = (SELECT traveler_id FROM trips WHERE id = ?)', w.contactHash, w.tripId).map((r) => r.id)
    : [w.id];
  for (const id of ids.length ? ids : [w.id]) {
    if (answer === 'accept') db.run('UPDATE watchers SET consent_at=?, declined_at=NULL WHERE id=?', at, id);
    else db.run('UPDATE watchers SET declined_at=? WHERE id=?', at, id);
  }
}

export const isContactBlocked = (db: Db, hash: string): boolean => !!db.get('SELECT 1 FROM contact_blocks WHERE hash=?', hash);
export function blockContact(db: Db, hash: string) {
  db.run('INSERT OR IGNORE INTO contact_blocks (hash, created_at) VALUES (?,?)', hash, nowIso());
  db.run('UPDATE watchers SET declined_at=COALESCE(declined_at, ?) WHERE contact_hash=?', nowIso(), hash);
}

/** Someone this traveller has already told, who agreed and has not stopped. Saves them accepting again for every trip. */
export const priorAgreement = (db: Db, travelerId: string, hash: string): boolean =>
  !!db.get(
    'SELECT 1 FROM watchers w JOIN trips t ON t.id = w.trip_id WHERE t.traveler_id = ? AND w.contact_hash = ? AND w.consent_at IS NOT NULL AND w.declined_at IS NULL AND w.revoked_at IS NULL LIMIT 1',
    travelerId, hash,
  );

/** New outside contacts this traveller added in the last day (guards against spam and SMS bills). */
export const outsideInvitesBy = (db: Db, travelerId: string, sinceIso: string): number =>
  Number(db.get<{ c: number }>('SELECT COUNT(*) c FROM watchers w JOIN trips t ON t.id = w.trip_id WHERE t.traveler_id = ? AND w.contact_hash IS NOT NULL AND w.created_at >= ?', travelerId, sinceIso)?.c ?? 0);

/** Invitations sent to one person, by anyone, since a moment ago (stops several people piling on one phone). */
export const invitesTo = (db: Db, hash: string, sinceIso: string): number =>
  Number(db.get<{ c: number }>('SELECT COUNT(*) c FROM watchers WHERE contact_hash = ? AND invite_sent_at >= ?', hash, sinceIso)?.c ?? 0);
export const getWatcher = (db: Db, id: string): WatcherRow | null => {
  const r = db.get('SELECT * FROM watchers WHERE id=?', id);
  return r ? rowToWatcher(r) : null;
};
export const getWatcherByToken = (db: Db, token: string): WatcherRow | null => {
  const r = db.get('SELECT * FROM watchers WHERE token=?', token);
  return r ? rowToWatcher(r) : null;
};
export const listWatchers = (db: Db, tripId: string, includeRevoked = false): WatcherRow[] =>
  db.all(`SELECT * FROM watchers WHERE trip_id=? ${includeRevoked ? '' : 'AND revoked_at IS NULL'} ORDER BY created_at`, tripId).map(rowToWatcher);
export const memberWatcher = (db: Db, tripId: string, userId: string): WatcherRow | null => {
  const r = db.get('SELECT * FROM watchers WHERE trip_id=? AND user_id=? AND revoked_at IS NULL', tripId, userId);
  return r ? rowToWatcher(r) : null;
};
export function updateWatcher(db: Db, id: string, patch: { detail?: string; quiet?: QuietHours | null; label?: string; lang?: LocaleCode | null }) {
  const w = getWatcher(db, id);
  if (!w) return null;
  const quiet = patch.quiet === undefined ? w.quiet : patch.quiet;
  const lang = patch.lang === undefined ? w.lang : patch.lang;
  db.run('UPDATE watchers SET detail=?, quiet_from=?, quiet_to=?, label=?, lang=? WHERE id=?', patch.detail ?? w.detail, quiet?.from ?? null, quiet?.to ?? null, patch.label ?? w.label, lang, id);
  return getWatcher(db, id);
}
export const revokeWatcher = (db: Db, id: string) => db.run('UPDATE watchers SET revoked_at=? WHERE id=? AND revoked_at IS NULL', nowIso(), id);
export const touchWatcher = (db: Db, id: string, tz?: string | null) =>
  db.run('UPDATE watchers SET last_opened_at=?, tz=COALESCE(?, tz) WHERE id=?', nowIso(), tz ?? null, id);
export const setWatcherPush = (db: Db, id: string, sub: string | null) => db.run('UPDATE watchers SET push_sub=? WHERE id=?', sub, id);

// --------------------------------------------------------------------- events

export interface EventRow {
  id: string;
  tripId: string;
  legId: string | null;
  type: NewEvent['type'];
  severity: NewEvent['severity'];
  message: string;
  data: Record<string, unknown>;
  at: string;
}

const rowToEvent = (r: any): EventRow => ({ id: r.id, tripId: r.trip_id, legId: r.leg_id ?? null, type: r.type, severity: r.severity, message: r.message, data: jsonParse(r.data, {}), at: r.at });

export function insertEvent(db: Db, tripId: string, e: NewEvent): EventRow {
  const id = newId();
  const at = new Date(e.at).toISOString();
  db.run('INSERT INTO events (id,trip_id,leg_id,type,severity,message,data,at) VALUES (?,?,?,?,?,?,?,?)', id, tripId, e.legId, e.type, e.severity, e.message, JSON.stringify(e.data), at);
  return { id, tripId, legId: e.legId, type: e.type, severity: e.severity, message: e.message, data: e.data, at };
}
export const listEvents = (db: Db, tripId: string, opts: { limit?: number; before?: string } = {}): EventRow[] =>
  db
    .all(`SELECT * FROM events WHERE trip_id=? ${opts.before ? 'AND at < ?' : ''} ORDER BY at DESC, rowid DESC LIMIT ?`, ...[tripId, ...(opts.before ? [opts.before] : []), opts.limit ?? 50])
    .map(rowToEvent);
export const getEvent = (db: Db, id: string): EventRow | null => {
  const r = db.get('SELECT * FROM events WHERE id=?', id);
  return r ? rowToEvent(r) : null;
};

// ---------------------------------------------------------------------- pings

export function insertPings(db: Db, tripId: string, pings: PingRow[], receivedAt: number) {
  db.tx(() => {
    for (const p of pings) {
      db.run(
        'INSERT INTO pings (trip_id,ts,lat,lon,accuracy,speed,heading,altitude,battery,received_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        tripId, p.ts, p.lat, p.lon, p.accuracy, p.speed, p.heading, p.altitude, p.battery, receivedAt,
      );
    }
  });
}

const rowToPing = (r: any): PingRow => ({ ts: Number(r.ts), lat: r.lat, lon: r.lon, accuracy: r.accuracy ?? null, speed: r.speed ?? null, heading: r.heading ?? null, altitude: r.altitude ?? null, battery: r.battery ?? null });

export const recentPings = (db: Db, tripId: string, limit = 60): PingRow[] =>
  db.all('SELECT * FROM pings WHERE trip_id=? ORDER BY ts DESC LIMIT ?', tripId, limit).map(rowToPing).reverse();
/** Every stored point of a trip, oldest first (for the user's own data export). */
export const allPings = (db: Db, tripId: string, limit = 250_000): PingRow[] => db.all('SELECT * FROM pings WHERE trip_id=? ORDER BY ts LIMIT ?', tripId, limit).map(rowToPing);
export const lastPingTs = (db: Db, tripId: string): number => Number(db.get<{ m: number | null }>('SELECT MAX(ts) m FROM pings WHERE trip_id=?', tripId)?.m ?? 0);
export const pingCount = (db: Db, tripId: string): number => Number(db.get<{ n: number }>('SELECT COUNT(*) n FROM pings WHERE trip_id=?', tripId)!.n);
export const hasPingAt = (db: Db, tripId: string, ts: number): boolean => !!db.get('SELECT 1 FROM pings WHERE trip_id=? AND ts=?', tripId, ts);

export function trackOf(db: Db, tripId: string, toleranceM = 25, maxPoints = 600): LatLon[] {
  const rows = db.all<{ lat: number; lon: number }>('SELECT lat,lon FROM pings WHERE trip_id=? AND (accuracy IS NULL OR accuracy<=150) ORDER BY ts', tripId);
  let pts: LatLon[] = rows.map((r) => [r.lat, r.lon]);
  if (pts.length > 2) pts = simplify(pts, toleranceM);
  if (pts.length > maxPoints) {
    const step = Math.ceil(pts.length / maxPoints);
    pts = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
  }
  return pts;
}

/** Remove detailed pings (keeping nothing) for trips that ended before the cutoff. */
export function purgePings(db: Db, endedBeforeIso: string): number {
  return db.run("DELETE FROM pings WHERE trip_id IN (SELECT id FROM trips WHERE status IN ('completed','cancelled') AND ended_at IS NOT NULL AND ended_at < ?)", endedBeforeIso).changes;
}

// ------------------------------------------------------------------------ sos

export interface SosRow {
  id: string;
  tripId: string;
  lat: number | null;
  lon: number | null;
  message: string | null;
  at: string;
  resolvedAt: string | null;
}
const rowToSos = (r: any): SosRow => ({ id: r.id, tripId: r.trip_id, lat: r.lat ?? null, lon: r.lon ?? null, message: r.message ?? null, at: r.at, resolvedAt: r.resolved_at ?? null });
export function insertSos(db: Db, tripId: string, lat: number | null, lon: number | null, message: string | null): SosRow {
  const id = newId();
  db.run('INSERT INTO sos (id,trip_id,lat,lon,message,at) VALUES (?,?,?,?,?,?)', id, tripId, lat, lon, message, nowIso());
  return rowToSos(db.get('SELECT * FROM sos WHERE id=?', id));
}
export const latestSos = (db: Db, tripId: string): SosRow | null => {
  const r = db.get('SELECT * FROM sos WHERE trip_id=? ORDER BY at DESC LIMIT 1', tripId);
  return r ? rowToSos(r) : null;
};
export const listSos = (db: Db, tripId: string): SosRow[] => db.all('SELECT * FROM sos WHERE trip_id=? ORDER BY at', tripId).map(rowToSos);
export const resolveSos = (db: Db, tripId: string) => db.run('UPDATE sos SET resolved_at=? WHERE trip_id=? AND resolved_at IS NULL', nowIso(), tripId);
