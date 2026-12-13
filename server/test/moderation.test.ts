// Reports of misuse from people with no account, and what the operator can do about an account.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthResponse, TripView } from '@homeward/shared';
import { buildApp, type BuiltApp } from '../src/app';
import { loadConfig } from '../src/config';
import { collectStats } from '../src/cli';
import { addReport, findReport, listReports, replyToReporter, reportedAccount, suspendUser, unsuspendUser } from '../src/repo/moderation';
import type { ExpoMessage, Transports } from '../src/notify/channels';

const clock = { t: Date.parse('2026-10-26T10:00:00Z'), now() { return this.t; } };
const sent = { expo: [] as ExpoMessage[], email: [] as Array<{ to: string; subject: string; body: string }>, sms: [] as Array<{ to: string; body: string }> };
const transports: Transports = {
  async expo(m) { sent.expo.push(...m); return m.map(() => ({ ok: true })); },
  async webpush() { return { ok: true }; },
  async sms(to, body) { sent.sms.push({ to, body }); return { ok: true }; },
  async whatsapp() { return { ok: true }; },
  async email(to, subject, body) { sent.email.push({ to, subject, body }); return { ok: true }; },
};
let built: BuiltApp;
beforeAll(async () => {
  const cfg = loadConfig({ NODE_ENV: 'test', SUPPORT_CONTACT: 'help@example.org' } as any, { dataDir: ':memory:', refreshGraceSec: 0 });
  built = await buildApp({ cfg, clock, transports });
  await built.app.listen({ port: 0, host: '127.0.0.1' });
});
afterAll(async () => { await built.close(); });

async function call<T = any>(method: string, url: string, body?: unknown, token?: string) {
  const res = await built.app.inject({ method: method as any, url, payload: body as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
  let json: any = null;
  try { json = res.json(); } catch { /* empty */ }
  return { status: res.statusCode, json: json as T };
}
const form = (url: string, fields: Record<string, string>) =>
  built.app.inject({ method: 'POST', url, payload: new URLSearchParams(fields).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } });
async function person(name: string, email: string): Promise<AuthResponse> {
  const r = await call<AuthResponse>('POST', '/api/auth/signup', { name, email, password: 'correct horse battery', ageConfirmed: true });
  expect(r.status).toBe(201);
  const code = [...sent.email].reverse().find((e) => e.to === email && /confirmation code/.test(e.body))!.body.match(/code is (\d{6})/)![1];
  expect((await call('POST', '/api/me/email/verify', { code }, r.json.tokens.accessToken)).status).toBe(200);
  return r.json;
}
const from = { name: 'Chelmsford', lat: 51.7356, lon: 0.4685 };
const to = { name: 'London Bridge', lat: 51.5079, lon: -0.0877 };
const settle = async () => { await built.ctx.trips.idle(); await new Promise((r) => setTimeout(r, 20)); };
const db = () => built.ctx.db;

describe('reporting misuse', () => {
  let stalker: AuthResponse;
  let linkId = '';
  let linkToken = '';
  let tripId = '';

  it('has a public form that needs no account and no script', async () => {
    const res = await built.app.inject({ method: 'GET', url: '/report' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toContain('<form method="post" action="/report"');
    expect(res.body).not.toMatch(/<script/i);
    expect(res.body).toContain('help@example.org');
    expect(res.body).toMatch(/emergency number/);
  });

  it('is linked from the safety page, the follower page and the question page', async () => {
    stalker = await person('Sam Stalker', 'sam@example.com');
    const made = await call<TripView>('POST', '/api/trips', {
      title: 'Drive', legs: [{ mode: 'car', from, to, schedDep: new Date(clock.t + 60_000).toISOString() }],
      watchers: [{ kind: 'link', label: 'Her', detail: 'all' }], consent: true, startNow: true,
    }, stalker.tokens.accessToken);
    expect(made.status).toBe(201);
    tripId = made.json.trip.id;
    const w = made.json.watchers![0]!;
    linkId = w.id;
    linkToken = w.url!.split('/w/')[1]!;
    expect((await built.app.inject({ method: 'GET', url: '/safety' })).body).toMatch(/href="\/report"/);
    const follower = await built.app.inject({ method: 'GET', url: `/w/${linkToken}` });
    expect(follower.statusCode).toBe(200);
    expect(follower.body).toContain(`/report?ref=${linkId}`);
    const asked = await call<TripView>('POST', '/api/trips', {
      title: 'Text me', legs: [{ mode: 'car', from, to, schedDep: new Date(clock.t + 3600_000).toISOString() }],
      watchers: [{ kind: 'link', label: 'Gran', contactKind: 'sms', contact: '+44 7700 900333', detail: 'arrival' }], consent: true, startNow: false,
    }, stalker.tokens.accessToken);
    await settle();
    const consentUrl = sent.sms.at(-1)!.body.match(/\/c\/[A-Za-z0-9_-]{20,}/)![0];
    const ask = await built.app.inject({ method: 'GET', url: consentUrl });
    expect(ask.body).toMatch(/\/report\?ref=/);
    expect(asked.status).toBe(201);
  });

  it('keeps a report, and finds the account behind the link it came from', async () => {
    const r = await form('/report', { kind: 'watching_me', message: 'I got a link from a man I do not know and it shows where he is going.', replyTo: 'cara@example.org', ref: linkId, website: '' });
    expect(r.statusCode).toBe(303);
    expect(r.headers.location).toBe('/report?sent=1');
    const thanks = await built.app.inject({ method: 'GET', url: '/report?sent=1' });
    expect(thanks.body).toMatch(/Thank you/);
    const [rep] = listReports(db());
    expect(rep!.kind).toBe('watching_me');
    expect(rep!.replyTo).toBe('cara@example.org');
    expect(rep!.watcherId).toBe(linkId);
    expect(rep!.tripId).toBe(tripId);
    expect(rep!.travelerId).toBe(stalker.user.id);
    const who = reportedAccount(db(), rep!.travelerId)!;
    expect(who.email).toBe('sam@example.com');
    expect(who.tripsRunning).toBeGreaterThanOrEqual(1);
    expect(who.followersNow).toBeGreaterThanOrEqual(1);
    expect(findReport(db(), rep!.id.slice(0, 6))!.id).toBe(rep!.id);
  });

  it('still takes a report from someone who came from nowhere, and ignores a made-up reference', async () => {
    const before = listReports(db()).length;
    const r = await form('/report', { kind: 'other', message: 'Somebody keeps sending me these messages.', ref: 'not-a-real-watcher-id-123456' });
    expect(r.statusCode).toBe(303);
    const rows = listReports(db());
    expect(rows.length).toBe(before + 1);
    expect(rows[0]!.watcherId).toBeNull();
    expect(rows[0]!.travelerId).toBeNull();
  });

  it('emails the operator at once when SUPPORT_CONTACT is an email address, without naming the account', async () => {
    sent.email.length = 0;
    await form('/report', { kind: 'unwanted_messages', message: 'I keep getting texts from this service and I never signed up.', ref: linkId, replyTo: '+44 7700 900999' });
    await settle();
    const mail = sent.email.find((e) => e.to === 'help@example.org')!;
    expect(mail).toBeTruthy();
    expect(mail.subject).toMatch(/misuse report [0-9a-f]{8}/);
    expect(mail.body).toMatch(/never signed up/);
    expect(mail.body).toMatch(/\+44 7700 900999/);
    expect(mail.body).toMatch(/admin -- report [0-9a-f]{8}/);
    expect(mail.body).not.toContain('sam@example.com');
  });

  it('asks again, keeping what was typed, when the description is too short', async () => {
    const before = listReports(db()).length;
    const r = await form('/report', { kind: 'other', message: 'help' });
    expect(r.statusCode).toBe(400);
    expect(r.body).toMatch(/a little more/);
    expect(r.body).toContain('>help</textarea>');
    expect(listReports(db()).length).toBe(before);
  });

  it('says thanks to a robot but keeps nothing', async () => {
    const before = listReports(db()).length;
    const r = await form('/report', { kind: 'other', message: 'Buy cheap watches at example dot com now', website: 'http://spam.example' });
    expect(r.statusCode).toBe(303);
    expect(listReports(db()).length).toBe(before);
  });

  it('turns an unknown kind into "something else" and cannot be used to inject markup', async () => {
    await form('/report', { kind: '<script>', message: '<b>bold</b> and <script>alert(1)</script> in a long enough message' });
    const row = listReports(db())[0]!;
    expect(row.kind).toBe('other');
    const form2 = await built.app.inject({ method: 'GET', url: '/report?ref=<script>' });
    expect(form2.body).not.toContain('<script>');
    const bad = await form('/report', { kind: 'other', message: '<img src=x onerror=alert(1)>' });
    expect(bad.statusCode).toBe(303);
    const back = await form('/report', { kind: 'other', message: '<i>x</i>' });
    expect(back.body).not.toContain('<i>x</i>');
    expect(back.body).toContain('&lt;i&gt;x&lt;/i&gt;');
  });
});

describe('suspending an account', () => {
  let bad: AuthResponse;
  let friend: AuthResponse;
  let tripId = '';
  let linkToken = '';
  const FRIEND_PHONE = 'ExponentPushToken[friendphone00000]';

  it('sets up a running trip with a link and a friend who follows in the app', async () => {
    bad = await person('Bo Misuse', 'bo@example.com');
    friend = await person('Fran Friend', 'fran@example.com');
    const circle = await call('POST', '/api/circles', { name: 'Pals' }, bad.tokens.accessToken);
    await call('POST', '/api/circles/join', { code: circle.json.circle.inviteCode }, friend.tokens.accessToken);
    await call('POST', '/api/me/devices', { platform: 'ios', kind: 'expo', token: FRIEND_PHONE }, friend.tokens.accessToken);
    const made = await call<TripView>('POST', '/api/trips', {
      title: 'Out', legs: [{ mode: 'car', from, to, schedDep: new Date(clock.t + 60_000).toISOString() }],
      watchers: [{ kind: 'link', label: 'Link', detail: 'all' }, { kind: 'member', userId: friend.user.id, detail: 'all' }], consent: true, startNow: true,
    }, bad.tokens.accessToken);
    expect(made.status).toBe(201);
    tripId = made.json.trip.id;
    linkToken = made.json.watchers!.find((w) => w.kind === 'link')!.url!.split('/w/')[1]!;
    expect((await built.app.inject({ method: 'GET', url: `/w/${linkToken}` })).statusCode).toBe(200);
  });

  it('locks them out at once, ends their trips, switches off every link, and sends nobody a message', async () => {
    sent.expo.length = 0; sent.sms.length = 0; sent.email.length = 0;
    const res = suspendUser(db(), bad.user.id, 'used to follow someone who had not agreed')!;
    expect(res.trips).toBe(1);
    expect(res.followers).toBe(2);
    await settle();
    // an access token that has not expired yet no longer works
    expect((await call('GET', '/api/me', undefined, bad.tokens.accessToken)).status).toBe(401);
    expect((await call('GET', '/api/trips', undefined, bad.tokens.accessToken)).status).toBe(401);
    // the session cannot be renewed
    expect((await call('POST', '/api/auth/refresh', { refreshToken: bad.tokens.refreshToken })).status).toBe(401);
    // signing in again says why, but only to someone who knows the password
    const right = await call('POST', '/api/auth/login', { email: 'bo@example.com', password: 'correct horse battery' });
    expect(right.status).toBe(403);
    expect(right.json.error.code).toBe('account_suspended');
    expect(right.json.error.message).toMatch(/help@example\.org/);
    const wrong = await call('POST', '/api/auth/login', { email: 'bo@example.com', password: 'wrong password here' });
    expect(wrong.status).toBe(401);
    // the follower link is dead, and the friend no longer sees the trip
    expect((await built.app.inject({ method: 'GET', url: `/w/${linkToken}` })).statusCode).toBe(410);
    expect((await built.app.inject({ method: 'GET', url: `/w/${linkToken}/state.json` })).statusCode).toBe(410);
    expect((await call('GET', `/api/trips/${tripId}`, undefined, friend.tokens.accessToken)).status).toBe(404);
    const row = db().get<{ status: string; sharing: string }>('SELECT status, sharing FROM trips WHERE id = ?', tripId)!;
    expect(row).toMatchObject({ status: 'cancelled', sharing: 'ended' });
    // quiet: no push, text or email to anyone
    expect(sent.expo.filter((m) => (Array.isArray(m.to) ? m.to : [m.to]).includes(FRIEND_PHONE))).toHaveLength(0);
    expect(sent.sms).toHaveLength(0);
    expect(sent.email.filter((e) => e.to !== 'bo@example.com')).toHaveLength(0);
    // the new location points are refused, and the scheduler has nothing left to run for them
    const ping = await call('POST', `/api/trips/${tripId}/pings`, { pings: [{ ts: clock.t, lat: from.lat, lon: from.lon }] }, bad.tokens.accessToken);
    expect(ping.status).toBe(401);
    await built.ctx.trips.tick();
  });

  it('a websocket from a suspended account is refused', async () => {
    const WebSocket = (await import('ws')).default;
    const base = built.app.server.address() as { port: number };
    const ws = new WebSocket(`ws://127.0.0.1:${base.port}/api/ws`);
    const code = await new Promise<number>((resolve) => {
      ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token: bad.tokens.accessToken })));
      ws.on('close', (c) => resolve(c));
    });
    expect(code).toBe(4401);
  });

  it('counts in the stats, closes open reports for that account, and can be undone', async () => {
    const s = collectStats(db());
    expect(s.moderation.suspendedAccounts).toBe(1);
    const left = db().get<{ n: number }>("SELECT COUNT(*) n FROM abuse_reports WHERE traveler_id = ? AND status = 'open'", bad.user.id)!.n;
    expect(left).toBe(0);
    expect(unsuspendUser(db(), bad.user.id)).toBe(true);
    expect(unsuspendUser(db(), bad.user.id)).toBe(false);
    const again = await call('POST', '/api/auth/login', { email: 'bo@example.com', password: 'correct horse battery' });
    expect(again.status).toBe(200);
    // what was cancelled stays cancelled, and the old follower link does not come back
    expect(db().get<{ status: string }>('SELECT status FROM trips WHERE id = ?', tripId)!.status).toBe('cancelled');
    expect((await built.app.inject({ method: 'GET', url: `/w/${linkToken}` })).statusCode).toBe(410);
  });
});

describe('spam brakes', () => {
  it('limits how many reports one address can send in an hour', async () => {
    const cfg = loadConfig({ NODE_ENV: 'test' } as any, { dataDir: ':memory:' });
    const strict = await buildApp({ cfg, clock, transports, rateLimit: true });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 8; i++) {
        const r = await strict.app.inject({ method: 'POST', url: '/report', payload: new URLSearchParams({ kind: 'other', message: `Report number ${i} with enough words` }).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } });
        codes.push(r.statusCode);
      }
      expect(codes.slice(0, 6)).toEqual([303, 303, 303, 303, 303, 303]);
      expect(codes[7]).toBe(429);
    } finally {
      await strict.close();
    }
  });
});

describe('telling the person who reported what was done', () => {
  const mk = (replyTo: string | null) => {
    const db = built.ctx.db;
    return addReport(db, { kind: 'not_agreed', message: 'I was added to a trip and I do not know this person.', replyTo, watcherId: null });
  };
  const ok = async () => ({ ok: true });

  it('emails them, in the operator’s words, and notes that a reply went out', async () => {
    const r = mk('reporter@example.org');
    const mails: Array<{ to: string; subject: string; body: string }> = [];
    const res = await replyToReporter(built.ctx.db, r, 'Thank you. The account has been dealt with.', async (to, subject, body) => { mails.push({ to, subject, body }); return { ok: true }; });
    expect(res).toEqual({ sent: true, to: 'reporter@example.org' });
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toBe('About your report to Homeward');
    expect(mails[0]!.body).toContain('Thank you. The account has been dealt with.');
    expect(mails[0]!.body).toMatch(/sent a report to Homeward on \d{4}-\d{2}-\d{2}\. We will not email you again unless you write to us first\./);
    const saved = findReport(built.ctx.db, r.id)!;
    expect(saved.note).toMatch(/^replied by email \d{4}-\d{2}-\d{2}$/);
    expect(saved.note).not.toContain('dealt with'); // what was said is not kept
    expect(saved.status).toBe('open'); // closing is a separate decision
  });

  it('does not email something that is not a plain address, or when they left nothing', async () => {
    const calls: string[] = [];
    const send = async (to: string) => { calls.push(to); return { ok: true }; };
    for (const bad of ['0770 090 0111', 'a@b.co, c@d.co', 'x@y.z\nBcc: evil@example.com', '"quoted"@example.com', 'noat.example.com']) {
      const res = await replyToReporter(built.ctx.db, mk(bad), 'We looked into it.', send);
      expect(res.sent, bad).toBe(false);
    }
    const none = await replyToReporter(built.ctx.db, mk(null), 'We looked into it.', send);
    expect(none).toEqual({ sent: false, reason: 'They did not leave a way to reach them.' });
    expect(calls).toEqual([]);
  });

  it('needs something to say, and leaves no note when sending fails', async () => {
    const r = mk('reporter2@example.org');
    expect((await replyToReporter(built.ctx.db, r, '   ', ok)).sent).toBe(false);
    const failed = await replyToReporter(built.ctx.db, r, 'We looked into it.', async () => ({ ok: false, error: 'SMTP 550' }));
    expect(failed).toEqual({ sent: false, reason: 'The email could not be sent (SMTP 550).' });
    const thrown = await replyToReporter(built.ctx.db, r, 'We looked into it.', async () => { throw new Error('socket closed'); });
    expect(thrown.sent).toBe(false);
    expect(findReport(built.ctx.db, r.id)!.note).toBeNull();
  });
});
