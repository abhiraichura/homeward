import type { Circle, CircleMember } from '@homeward/shared';
import type { Db } from '../db';
import { conflict, forbidden, inviteCode, newId, notFound, nowIso } from '../util';

const callNameOf = (prefs: unknown): string | null => {
  try {
    return (JSON.parse(String(prefs)) as { callName?: string | null }).callName?.trim() || null;
  } catch {
    return null;
  }
};

function members(db: Db, circleId: string): CircleMember[] {
  return db
    .all(
      `SELECT u.id, u.name, u.color, u.prefs, m.role, m.joined_at FROM circle_members m JOIN users u ON u.id = m.user_id WHERE m.circle_id=? ORDER BY m.joined_at`,
      circleId,
    )
    .map((r) => ({ user: { id: r.id, name: r.name, color: r.color, callName: callNameOf(r.prefs) }, role: r.role, joinedAt: r.joined_at }));
}

function toCircle(db: Db, r: any): Circle {
  return { id: r.id, name: r.name, ownerId: r.owner_id, inviteCode: r.invite_code, createdAt: r.created_at, members: members(db, r.id) };
}

export function createCircle(db: Db, userId: string, name: string): Circle {
  const id = newId();
  const at = nowIso();
  db.tx(() => {
    let code = inviteCode();
    while (db.get('SELECT 1 FROM circles WHERE invite_code=?', code)) code = inviteCode();
    db.run('INSERT INTO circles (id,name,owner_id,invite_code,created_at) VALUES (?,?,?,?,?)', id, name, userId, code, at);
    db.run('INSERT INTO circle_members (circle_id,user_id,role,joined_at) VALUES (?,?,?,?)', id, userId, 'owner', at);
  });
  return getCircle(db, id)!;
}

export function getCircle(db: Db, id: string): Circle | null {
  const r = db.get('SELECT * FROM circles WHERE id=?', id);
  return r ? toCircle(db, r) : null;
}

export function listCircles(db: Db, userId: string): Circle[] {
  return db
    .all('SELECT c.* FROM circles c JOIN circle_members m ON m.circle_id=c.id WHERE m.user_id=? ORDER BY c.created_at', userId)
    .map((r) => toCircle(db, r));
}

export function isMember(db: Db, circleId: string, userId: string): boolean {
  return !!db.get('SELECT 1 FROM circle_members WHERE circle_id=? AND user_id=?', circleId, userId);
}

export function joinByCode(db: Db, userId: string, code: string): Circle {
  const c = db.get('SELECT * FROM circles WHERE invite_code=?', code.toUpperCase());
  if (!c) throw notFound('That invite code is not valid or has been replaced', 'invalid_invite');
  if (isMember(db, c.id, userId)) throw conflict("You're already in this circle", 'already_member');
  const count = db.get<{ n: number }>('SELECT COUNT(*) n FROM circle_members WHERE circle_id=?', c.id)!.n;
  if (count >= 50) throw conflict('This circle is full', 'circle_full');
  db.run('INSERT INTO circle_members (circle_id,user_id,role,joined_at) VALUES (?,?,?,?)', c.id, userId, 'member', nowIso());
  return toCircle(db, c);
}

export function invitePreview(db: Db, code: string) {
  const c = db.get('SELECT c.name, u.name AS owner, (SELECT COUNT(*) FROM circle_members m WHERE m.circle_id=c.id) AS n FROM circles c JOIN users u ON u.id=c.owner_id WHERE c.invite_code=?', code.toUpperCase());
  if (!c) throw notFound('That invite code is not valid or has been replaced', 'invalid_invite');
  return { circleName: c.name as string, ownerName: c.owner as string, memberCount: Number(c.n) };
}

export function renameCircle(db: Db, userId: string, id: string, name: string): Circle {
  const c = db.get('SELECT * FROM circles WHERE id=?', id);
  if (!c) throw notFound('Circle not found');
  if (c.owner_id !== userId) throw forbidden('Only the circle owner can rename it');
  db.run('UPDATE circles SET name=? WHERE id=?', name, id);
  return getCircle(db, id)!;
}

export function rotateCode(db: Db, userId: string, id: string): Circle {
  const c = db.get('SELECT * FROM circles WHERE id=?', id);
  if (!c) throw notFound('Circle not found');
  if (c.owner_id !== userId) throw forbidden('Only the circle owner can change the invite code');
  let code = inviteCode();
  while (db.get('SELECT 1 FROM circles WHERE invite_code=?', code)) code = inviteCode();
  db.run('UPDATE circles SET invite_code=? WHERE id=?', code, id);
  return getCircle(db, id)!;
}

export function removeMember(db: Db, actorId: string, circleId: string, userId: string) {
  const c = db.get('SELECT * FROM circles WHERE id=?', circleId);
  if (!c) throw notFound('Circle not found');
  if (!isMember(db, circleId, userId)) throw notFound('That person is not in this circle');
  if (actorId !== userId && c.owner_id !== actorId) throw forbidden('Only the circle owner can remove people');
  if (userId === c.owner_id) {
    // owner leaving: hand over to the longest-standing member, or delete the circle when alone
    const next = db.get<{ user_id: string }>('SELECT user_id FROM circle_members WHERE circle_id=? AND user_id<>? ORDER BY joined_at LIMIT 1', circleId, userId);
    if (!next) {
      db.run('DELETE FROM circles WHERE id=?', circleId);
      return;
    }
    db.tx(() => {
      db.run('UPDATE circles SET owner_id=? WHERE id=?', next.user_id, circleId);
      db.run("UPDATE circle_members SET role='owner' WHERE circle_id=? AND user_id=?", circleId, next.user_id);
      db.run('DELETE FROM circle_members WHERE circle_id=? AND user_id=?', circleId, userId);
    });
    return;
  }
  db.run('DELETE FROM circle_members WHERE circle_id=? AND user_id=?', circleId, userId);
}

export function deleteCircle(db: Db, userId: string, id: string) {
  const c = db.get('SELECT * FROM circles WHERE id=?', id);
  if (!c) throw notFound('Circle not found');
  if (c.owner_id !== userId) throw forbidden('Only the circle owner can delete the circle');
  db.run('DELETE FROM circles WHERE id=?', id);
}

/** Users who share at least one circle with `userId` (excluding the user). */
export function circleMateIds(db: Db, userId: string): Set<string> {
  return new Set(
    db
      .all<{ user_id: string }>('SELECT DISTINCT m2.user_id FROM circle_members m1 JOIN circle_members m2 ON m1.circle_id=m2.circle_id WHERE m1.user_id=? AND m2.user_id<>?', userId, userId)
      .map((r) => r.user_id),
  );
}
