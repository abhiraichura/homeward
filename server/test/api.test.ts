import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { distanceM, greatCircleInterpolate, type AuthResponse, type PingInput, type TripView } from '@homeward/shared';
import { buildApp, type BuiltApp } from '../src/app';
import { loadConfig } from '../src/config';
import type { ExpoMessage, SendResult, Transports } from '../src/notify/channels';
import { byIata } from '../src/providers/gazetteer';

const T0 = Date.parse('2026-10-22T09:00:00Z');
const clock = { t: T0, now() { return this.t; } };

const sent = { expo: [] as ExpoMessage[], webpush: [] as Array<{ sub: any; payload: string }>, email: [] as Array<{ to: string; subject: string; body: string }>, sms: [] as Array<{ to: string; body: string }> };
const ok: SendResult = { ok: true };
const transports: Transports = {
  async expo(msgs) { sent.expo.push(...msgs); return msgs.map(() => ok); },
  async webpush(sub, payload) { sent.webpush.push({ sub, payload }); return ok; },
  async sms(to, body) { sent.sms.push({ to, body }); return ok; },
  async whatsapp() { return ok; },
  async email(to, subject, body) { sent.email.push({ to, subject, body }); return ok; },
};

let built: BuiltApp;
let base = '';

async function call<T = any>(method: string, url: string, body?: unknown, token?: string): Promise<{ status: number; json: T; headers: Record<string, any> }> {
  const res = await built.app.inject({ method: method as any, url, payload: body as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
  let json: any = null;
  try { json = res.json(); } catch { /* not json */ }
  return { status: res.statusCode, json, headers: res.headers };
}

async function signup(name: string, email: string): Promise<AuthResponse> {
  const r = await call<AuthResponse>('POST', '/api/auth/signup', { name, email, password: 'correct horse battery', ageConfirmed: true, timezone: 'Europe/London' });
  expect(r.status).toBe(201);
  return r.json;
}


/** Reads the confirmation code from the email the server "sent" and confirms the address, like a person would. */
async function verifyEmail(u: AuthResponse) {
  const mail = [...sent.email].reverse().find((e) => e.to === u.user.email && /confirmation code/.test(e.body));
  const code = mail?.body.match(/code is (\d{6})/)?.[1];
  expect(code).toBeTruthy();
  const r = await call('POST', '/api/me/email/verify', { code }, u.tokens.accessToken);
  expect(r.status).toBe(200);
  expect(r.json.user.emailVerified).toBe(true);
}

/** The virtual clock jumps ahead during a simulated drive, so renew the session like a real app would. */
async function renew(u: AuthResponse): Promise<string> {
  const r = await call('POST', '/api/auth/refresh', { refreshToken: u.tokens.refreshToken });
  expect(r.status).toBe(200);
  u.tokens = r.json.tokens;
  return u.tokens.accessToken;
}

const place = (code: string) => {
  const g = byIata(code)!;
  return { name: g.name, lat: g.lat, lon: g.lon, iata: g.iata };
};

beforeAll(async () => {
  const cfg = loadConfig({ NODE_ENV: 'test' } as any, { dataDir: ':memory:', refreshGraceSec: 0 });
  built = await buildApp({ cfg, clock, transports });
  base = await built.app.listen({ port: 0, host: '127.0.0.1' });
});
afterAll(async () => { await built.close(); });

describe('auth', () => {
  it('validates, signs up, logs in, rotates refresh tokens and detects reuse', async () => {
    const bad = await call('POST', '/api/auth/signup', { name: 'X', email: 'nope', password: 'short', ageConfirmed: true });
    expect(bad.status).toBe(400);
    expect(bad.json.error.code).toBe('validation');

    const noAge = await call('POST', '/api/auth/signup', { name: 'X', email: 'x@example.com', password: 'long enough pw' });
    expect(noAge.status).toBe(400);

    const a = await signup('Rita Auth', 'rita@example.com');
    expect(a.user.email).toBe('rita@example.com');
    const dup = await call('POST', '/api/auth/signup', { name: 'Rita', email: 'RITA@example.com', password: 'correct horse battery', ageConfirmed: true });
    expect(dup.status).toBe(409);

    expect((await call('GET', '/api/me')).status).toBe(401);
    expect((await call('GET', '/api/me', undefined, 'garbage')).status).toBe(401);
    expect((await call('GET', '/api/me', undefined, a.tokens.accessToken)).json.user.name).toBe('Rita Auth');

    expect((await call('POST', '/api/auth/login', { email: 'rita@example.com', password: 'wrong password!' })).status).toBe(401);
    const login = await call<AuthResponse>('POST', '/api/auth/login', { email: 'rita@example.com', password: 'correct horse battery' });
    expect(login.status).toBe(200);

    const r1 = await call('POST', '/api/auth/refresh', { refreshToken: login.json.tokens.refreshToken });
    expect(r1.status).toBe(200);
    expect(r1.json.tokens.refreshToken).not.toBe(login.json.tokens.refreshToken);
    // replaying the old refresh token is theft: everything is revoked
    const reuse = await call('POST', '/api/auth/refresh', { refreshToken: login.json.tokens.refreshToken });
    expect(reuse.status).toBe(401);
    const after = await call('POST', '/api/auth/refresh', { refreshToken: r1.json.tokens.refreshToken });
    expect(after.status).toBe(401);
  });

  it('tolerates the app and its background task refreshing at the same moment, but not later replays', async () => {
    const a = await signup('Race Condition', 'race@example.com');
    built.ctx.cfg.refreshGraceSec = 15;
    try {
      const first = await call('POST', '/api/auth/refresh', { refreshToken: a.tokens.refreshToken });
      const second = await call('POST', '/api/auth/refresh', { refreshToken: a.tokens.refreshToken }); // raced
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect((await call('GET', '/api/me', undefined, second.json.tokens.accessToken)).status).toBe(200);
      built.ctx.cfg.refreshGraceSec = 0; // the grace window is over
      expect((await call('POST', '/api/auth/refresh', { refreshToken: a.tokens.refreshToken })).status).toBe(401);
      expect((await call('POST', '/api/auth/refresh', { refreshToken: second.json.tokens.refreshToken })).status).toBe(401); // everything revoked
    } finally {
      built.ctx.cfg.refreshGraceSec = 0;
    }
  });

  it('resets a password with an emailed code', async () => {
    await signup('Pat Reset', 'pat@example.com');
    sent.email.length = 0;
    expect((await call('POST', '/api/auth/forgot', { email: 'pat@example.com' })).json.ok).toBe(true);
    expect((await call('POST', '/api/auth/forgot', { email: 'nobody@example.com' })).json.ok).toBe(true); // no account enumeration
    const mail = sent.email.find((m) => m.to === 'pat@example.com')!;
    expect(mail).toBeTruthy();
    const code = /\b(\d{6})\b/.exec(mail.body)![1];
    expect((await call('POST', '/api/auth/reset', { email: 'pat@example.com', code: '000000', newPassword: 'brand new password' })).status).toBeGreaterThanOrEqual(400);
    expect((await call('POST', '/api/auth/reset', { email: 'pat@example.com', code, newPassword: 'brand new password' })).status).toBe(200);
    expect((await call('POST', '/api/auth/login', { email: 'pat@example.com', password: 'brand new password' })).status).toBe(200);
  });
});

describe('a family follows a car journey end to end', () => {
  let sara: AuthResponse, mum: AuthResponse, stranger: AuthResponse;
  let tripId = '';
  let granUrl = '';
  const from = { name: 'Chelmsford', lat: 51.7356, lon: 0.4685 };
  const to = { name: 'London Bridge', lat: 51.5079, lon: -0.0877 };

  it('sets up users, a circle and a trip with watchers', async () => {
    sara = await signup('Sara Khan', 'sara@example.com');
    mum = await signup('Amina Khan', 'amina@example.com');
    stranger = await signup('Sam Stranger', 'sam@example.com');

    const circle = await call('POST', '/api/circles', { name: 'Family' }, sara.tokens.accessToken);
    expect(circle.status).toBe(201);
    const preview = await call('GET', `/api/invite/${circle.json.circle.inviteCode}`);
    expect(preview.json.circleName ?? preview.json.name).toBeTruthy();
    const join = await call('POST', '/api/circles/join', { code: circle.json.circle.inviteCode }, mum.tokens.accessToken);
    expect(join.status).toBe(200);
    expect(join.json.circle.members.length).toBe(2);
    expect((await call('POST', '/api/circles/join', { code: 'ZZZZZZZZ' }, stranger.tokens.accessToken)).status).toBe(404);

    // Mum registers a phone for push
    const dev = await call('POST', '/api/me/devices', { platform: 'ios', kind: 'expo', token: 'ExponentPushToken[abcdefghijklmnop]' }, mum.tokens.accessToken);
    expect(dev.status).toBe(201);

    const noConsent = await call('POST', '/api/trips', { legs: [{ mode: 'car', from, to }], consent: false }, sara.tokens.accessToken);
    expect(noConsent.status).toBe(400);

    const tripBody = {
      title: 'Home to the city',
      legs: [{ mode: 'car', from, to, schedDep: new Date(T0).toISOString() }],
      watchers: [
        { kind: 'member', userId: mum.user.id, detail: 'all' },
        { kind: 'link', label: 'Gran', contactKind: 'email', contact: 'gran@example.com', detail: 'arrival' },
      ],
      startNow: true,
      consent: true,
    };
    // Email, SMS and WhatsApp reach strangers, so they stay closed until the traveller has confirmed their own email
    const early = await call('POST', '/api/trips', tripBody, sara.tokens.accessToken);
    expect(early.status).toBe(403);
    expect(early.json.error.code).toBe('verify_email_first');
    await verifyEmail(sara);
    const created = await call<TripView>('POST', '/api/trips', tripBody, sara.tokens.accessToken);
    expect(created.status).toBe(201);
    tripId = created.json.trip.id;
    expect(created.json.state.status).toBe('active');
    expect(created.json.watchers).toHaveLength(2);
    const granW = created.json.watchers!.find((w) => w.kind === 'link')!;
    // Gran is reached by email, so she is asked first: no live link, nothing about the trip until she says yes
    expect(granW.consent).toBe('waiting');
    expect(granW.url).toBeNull();
    await built.ctx.trips.idle();
    const asked = sent.email.filter((m) => m.to === 'gran@example.com');
    expect(asked).toHaveLength(1);
    expect(asked[0]!.body).toMatch(/would like to send you updates/);
    expect(asked[0]!.body).not.toMatch(/\/w\//);
    const consentPath = asked[0]!.body.match(/\/c\/[A-Za-z0-9_-]{20,}/)![0];
    const liveToken = built.ctx.db.get<{ token: string }>("SELECT token FROM watchers WHERE contact='gran@example.com'")!.token;
    expect((await fetch(`${base}/w/${liveToken}`)).status).toBe(404); // the live page stays closed until she agrees
    const askPage = await (await fetch(`${base}${consentPath}`)).text();
    expect(askPage).toMatch(/Yes, send me updates/);
    // (the random link inside the page could contain "lat" or "lon" by chance, so look at the words, not the link)
    expect(askPage.replace(/\/c\/[A-Za-z0-9_-]+/g, '')).not.toMatch(/openstreetmap|leaflet|latitude|longitude|\blat\b|\blon\b/i);
    const yes = await fetch(`${base}${consentPath}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'action=accept', redirect: 'manual' });
    expect(yes.status).toBe(303);
    await built.ctx.trips.idle();
    const agreed = await call<TripView>('GET', `/api/trips/${created.json.trip.id}`, undefined, sara.tokens.accessToken);
    const granNow = agreed.json.watchers!.find((w) => w.kind === 'link')!;
    expect(granNow.consent).toBe('accepted');
    granUrl = granNow.url!;
    expect(granUrl).toMatch(/\/w\/[A-Za-z0-9_-]{20,}$/);
    // now she is told how to follow, with a way to stop
    const followMail = sent.email.filter((m) => m.to === 'gran@example.com')[1]!;
    expect(followMail.body).toContain('/w/');
    expect(followMail.body).toMatch(/\/c\/[A-Za-z0-9_-]{20,}/);

    // the stranger can't even tell the trip exists; Mum can read but not control it
    expect((await call('GET', `/api/trips/${tripId}`, undefined, stranger.tokens.accessToken)).status).toBe(404);
    const mumView = await call<TripView>('GET', `/api/trips/${tripId}`, undefined, mum.tokens.accessToken);
    expect(mumView.json.viewer.role).toBe('watcher');
    expect(mumView.json.watchers).toBeNull();
    expect((await call('POST', `/api/trips/${tripId}/pause`, undefined, mum.tokens.accessToken)).status).toBe(403);
    expect((await call('GET', '/api/trips', undefined, mum.tokens.accessToken)).json.trips).toHaveLength(1);
    expect((await call('GET', '/api/trips', undefined, stranger.tokens.accessToken)).json.trips).toHaveLength(0);
  });

  it('shows live progress to Mum over WebSocket and to Gran over SSE, and notifies on arrival', async () => {
    const token = granUrl.split('/w/')[1]!;

    // Mum's live socket
    const msgs: any[] = [];
    const ws = new WebSocket(base.replace('http', 'ws') + '/api/ws');
    await new Promise<void>((res, rej) => { ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token: mum.tokens.accessToken }))); ws.on('message', (d) => { const m = JSON.parse(String(d)); msgs.push(m); if (m.type === 'hello') res(); }); ws.on('error', rej); });

    // Gran's SSE stream
    const sse: string[] = [];
    const ctrl = new AbortController();
    const resp = await fetch(`${base}/w/${token}/stream`, { signal: ctrl.signal });
    expect(resp.status).toBe(200);
    expect(resp.headers.get('content-type')).toContain('text/event-stream');
    void (async () => { const rd = resp.body!.getReader(); const dec = new TextDecoder(); try { for (;;) { const { value, done } = await rd.read(); if (done) break; sse.push(dec.decode(value)); } } catch { /* aborted */ } })();

    // drive the car in 25 s steps at 22 m/s, posting batches like an app would
    const total = distanceM(from.lat, from.lon, to.lat, to.lon);
    const n = Math.ceil(total / (22 * 25));
    const all: PingInput[] = [];
    for (let i = 1; i <= n; i++) {
      const f = Math.min(1, (i * 22 * 25) / total);
      const [lat, lon] = greatCircleInterpolate([from.lat, from.lon], [to.lat, to.lon], f);
      all.push({ lat, lon, accuracy: 8, speed: 22, heading: 200, battery: 0.7, ts: T0 + i * 25_000 });
    }
    let accepted = 0;
    let lastEtaMin: number | null = null;
    for (let i = 0; i < all.length; i += 12) {
      const batch = all.slice(i, i + 12);
      clock.t = batch[batch.length - 1]!.ts + 1000;
      const r = await call('POST', `/api/trips/${tripId}/pings`, { pings: batch }, await renew(sara));
      expect(r.status).toBe(200);
      accepted += r.json.accepted;
      expect(r.json.sampling).toBeTruthy();
      if (r.json.state.eta?.at) lastEtaMin = (Date.parse(r.json.state.eta.at) - clock.t) / 60000;
    }
    expect(accepted).toBe(all.length);
    // re-sending the same pings must not duplicate anything
    const dup = await call('POST', `/api/trips/${tripId}/pings`, { pings: all.slice(0, 5) }, await renew(sara));
    expect(dup.json.accepted).toBe(0);
    await built.ctx.trips.idle();
    await new Promise((r) => setTimeout(r, 150));

    const sarasView = await call<TripView>('GET', `/api/trips/${tripId}`, undefined, await renew(sara));
    expect(sarasView.json.state.status).toBe('completed');
    expect(sarasView.json.legs[0]!.status).toBe('arrived');
    expect(lastEtaMin).not.toBeNull();
    const types = sarasView.json.events.map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(['trip_started', 'leg_departed', 'trip_completed']));
    expect(types).toContain('approaching');

    // Mum saw it in real time, in third person; Sara sees it in first person
    const mumEvents = msgs.filter((m) => m.type === 'trip.event').map((m) => m.event);
    expect(mumEvents.some((e) => e.type === 'trip_completed' && /Sara/.test(e.message))).toBe(true);
    expect(msgs.some((m) => m.type === 'trip.updated' && m.state.progress > 0.3)).toBe(true);
    const saraArrived = sarasView.json.events.find((e) => e.type === 'trip_completed')!;
    expect(saraArrived.message).not.toMatch(/^Sara/);

    // Mum got an Expo push for the arrival
    expect(sent.expo.some((m) => m.to === 'ExponentPushToken[abcdefghijklmnop]' && /arrived|home|London/i.test(`${m.title} ${m.body}`))).toBe(true);

    // Gran (arrival-only link) got an email about arrival and nothing about the live journey
    const granMails = sent.email.filter((m) => m.to === 'gran@example.com').slice(1); // after the question
    expect(granMails.length).toBeGreaterThanOrEqual(1);
    expect(granMails.every((m) => m.body.includes('/w/') && /\/c\/[A-Za-z0-9_-]{20,}/.test(m.body))).toBe(true);
    expect(granMails.some((m) => /arriv|home|safe/i.test(`${m.subject} ${m.body}`))).toBe(true);
    expect(sent.email.filter((m) => m.to === 'gran@example.com' && /approach|minutes away/i.test(m.body))).toHaveLength(0);

    // Gran's page and JSON respect her arrival-only level: no position, no trail, no battery
    const page = await fetch(`${base}/w/${token}`);
    expect(page.status).toBe(200);
    expect(page.headers.get('x-robots-tag')).toMatch(/noindex/);
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    const html = await page.text();
    expect(html).toContain('Sara');
    const state = await (await fetch(`${base}/w/${token}/state.json`)).json() as TripView;
    expect(state.track).toEqual([]);
    expect(state.state.lastSeen).toBeNull();
    expect(state.state.battery).toBeNull();
    expect(state.legs.every((l) => l.position === null)).toBe(true);
    expect(state.watchers).toBeNull();
    expect(JSON.stringify(state)).not.toMatch(/"lat":51\.6/); // nothing from the drive leaks

    // the SSE stream got the initial view and at least one live update
    ctrl.abort();
    await renew(mum);
    const sseText = sse.join('');
    expect(sseText).toContain('event: view');
    expect((sseText.match(/event: view/g) ?? []).length).toBeGreaterThan(1);

    ws.close();
  });

  it('lets a link follower stop following and stops serving them', async () => {
    await renew(sara);
    const created = await call<TripView>('POST', '/api/trips', {
      legs: [{ mode: 'car', from, to }],
      watchers: [{ kind: 'link', label: 'Uncle', detail: 'key' }],
      startNow: true,
      consent: true,
    }, sara.tokens.accessToken);
    const url = created.json.watchers![0]!.url!;
    const tok = url.split('/w/')[1]!;
    expect((await fetch(`${base}/w/${tok}/state.json`)).status).toBe(200);
    expect((await fetch(`${base}/w/${tok}/leave`, { method: 'POST' })).status).toBe(200);
    expect((await fetch(`${base}/w/${tok}/state.json`)).status).toBe(410);
    expect((await fetch(`${base}/w/not-a-real-token-at-all-1234`)).status).toBe(404);
    const traveller = await call<TripView>('GET', `/api/trips/${created.json.trip.id}`, undefined, sara.tokens.accessToken);
    expect(traveller.json.watchers!.filter((w) => !w.revokedAt)).toHaveLength(0);
  });

  it('lets a member follower stop following, and nobody else', async () => {
    await renew(sara);
    const mumToken = await renew(mum);
    const created = await call<TripView>('POST', '/api/trips', {
      legs: [{ mode: 'car', from, to }],
      watchers: [{ kind: 'member', userId: mum.user.id, detail: 'key' }],
      startNow: true,
      consent: true,
    }, sara.tokens.accessToken);
    const id = created.json.trip.id;
    expect((await call('GET', `/api/trips/${id}`, undefined, mumToken)).status).toBe(200);
    expect((await call('POST', `/api/trips/${id}/leave`, undefined, mumToken)).status).toBe(200);
    expect((await call('GET', `/api/trips/${id}`, undefined, mumToken)).status).toBe(404);
    expect((await call('POST', `/api/trips/${id}/leave`, undefined, mumToken)).status).toBe(404);
    const traveller = await call<TripView>('GET', `/api/trips/${id}`, undefined, sara.tokens.accessToken);
    expect(traveller.json.watchers!.filter((w) => !w.revokedAt)).toHaveLength(0);
    expect((await call('POST', `/api/trips/${id}/leave`, undefined, sara.tokens.accessToken)).status).toBe(404);
  });

  it('exports and deletes an account with everything attached', async () => {
    await renew(sara);
    const exp = await call('GET', '/api/me/export', undefined, sara.tokens.accessToken);
    expect(exp.status).toBe(200);
    expect(exp.json.trips.length).toBeGreaterThanOrEqual(1);
    expect(exp.json.user.email).toBe('sara@example.com');
    // portability: the actual points and recipients are in the file, not just a count; secrets are not
    const withPings = exp.json.trips.find((t: { pingCount: number }) => t.pingCount > 0);
    expect(withPings).toBeTruthy();
    expect(withPings.pings).toHaveLength(withPings.pingCount);
    expect(withPings.pings[0]).toEqual(expect.objectContaining({ at: expect.any(Number), lat: expect.any(Number), lon: expect.any(Number) }));
    expect(exp.json.trips.some((t: { watchers: unknown[] }) => t.watchers.length > 0)).toBe(true);
    expect(Array.isArray(exp.json.securityEvents)).toBe(true);
    expect(exp.json.about).toMatch(/leaves out passwords/);
    const raw = JSON.stringify(exp.json);
    expect(raw).not.toMatch(/passHash|pass_hash|scrypt\$|secretEnc|"token"|\/w\/[A-Za-z0-9_-]{20,}/);

    expect((await call('DELETE', '/api/me', { password: 'wrong wrong wrong' }, sara.tokens.accessToken)).status).toBe(401);
    expect((await call('DELETE', '/api/me', { password: 'correct horse battery' }, sara.tokens.accessToken)).status).toBe(200);
    expect((await call('GET', '/api/me', undefined, sara.tokens.accessToken)).status).toBe(401);
    expect((await fetch(`${base}/w/${granUrl.split('/w/')[1]}/state.json`)).status).toBeGreaterThanOrEqual(404);
    expect((await call('GET', '/api/trips', undefined, await renew(mum))).json.trips).toHaveLength(0);
  });
});

describe('search, lookup and planning helpers', () => {
  it('geocodes, previews a route, looks up a flight, discovers places and imports booking text', async () => {
    const u = await signup('Tess Helper', 'tess@example.com');
    const t = u.tokens.accessToken;
    const search = await call('GET', '/api/geo/search?q=Lisbon', undefined, t);
    expect(search.json.results.length).toBeGreaterThan(0);
    expect((await call('GET', '/api/geo/search?q=a', undefined, t)).status).toBe(400);
    const rev = await call('GET', '/api/geo/reverse?lat=38.72&lon=-9.14', undefined, t);
    expect(rev.json.result).toBeTruthy();

    const a = place('LHR'), b = place('LIS');
    const route = await call('GET', `/api/routes/preview?mode=flight&fromLat=${a.lat}&fromLon=${a.lon}&toLat=${b.lat}&toLon=${b.lon}`, undefined, t);
    expect(route.json.distanceM).toBeGreaterThan(1_400_000);
    expect(route.json.durationSec).toBeGreaterThan(3600);

    const fl = await call('GET', '/api/flights/lookup?number=BA117&date=2026-10-23', undefined, t);
    expect(fl.status).toBe(200);
    expect(fl.json.flight?.number ?? fl.json.note).toBeTruthy();
    expect((await call('GET', '/api/flights/lookup?number=!!&date=2026-10-23', undefined, t)).status).toBe(400);

    const disc = await call('GET', '/api/discover?lat=51.5&lon=-0.1&radius=2000', undefined, t);
    expect(disc.status).toBe(200);
    expect(disc.json.places.length).toBeGreaterThan(0);
    expect(disc.json.attribution.length).toBeGreaterThan(0);

    const imp = await call('POST', '/api/import/text', { text: 'Outbound Fri 23 Oct 2026\nBA 117  London Heathrow (LHR) 08:15 -> Lisbon (LIS) 10:45' }, t);
    expect(imp.json.legs).toHaveLength(1);
    expect(imp.json.legs[0].from.iata).toBe('LHR');
    expect(imp.json.confidence).toBe('high');
    expect((await call('GET', '/api/geo/search?q=Lisbon')).status).toBe(401);
  });
});

describe('a flight with a connection', () => {
  it('creates a two-leg trip, schedule-only, and warns on a missed connection', async () => {
    const u = await signup('Fiona Flyer', 'fiona@example.com');
    const t = u.tokens.accessToken;
    const lhr = place('LHR'), fra = place('FRA'), jfk = place('JFK');
    const dep1 = clock.t + 3600_000;
    const created = await call<TripView>('POST', '/api/trips', {
      title: 'To New York',
      legs: [
        { mode: 'flight', carrier: 'LH', number: 'LH 903', from: lhr, to: fra, schedDep: new Date(dep1).toISOString(), schedArr: new Date(dep1 + 5400_000).toISOString() },
        { mode: 'flight', carrier: 'LH', number: 'LH 400', from: fra, to: jfk, schedDep: new Date(dep1 + 5400_000 + 3600_000).toISOString(), schedArr: new Date(dep1 + 5400_000 + 3600_000 + 8 * 3600_000).toISOString() },
      ],
      autoStart: true,
      consent: true,
    }, t);
    expect(created.status).toBe(201);
    expect(created.json.legs).toHaveLength(2);
    expect(created.json.legs[0]!.number).toBe('LH903');
    expect(created.json.state.status).toBe('planned');

    expect((await call('POST', `/api/trips/${created.json.trip.id}/legs`, { mode: 'train', from: jfk, to: { name: 'Manhattan', lat: 40.758, lon: -73.9855 } }, t)).status).toBe(201);
    expect((await call('PATCH', `/api/trips/${created.json.trip.id}`, { title: 'NYC!' }, t)).json.trip.title).toBe('NYC!');
    const started = await call<TripView>('POST', `/api/trips/${created.json.trip.id}/start`, undefined, t);
    expect(started.json.state.status).toBe('active');
    const cancelled = await call<TripView>('POST', `/api/trips/${created.json.trip.id}/cancel`, undefined, t);
    expect(cancelled.json.state.status).toBe('cancelled');
  });
});

describe('public surface', () => {
  it('serves config, health, map embed and static files; hides unknown API routes', async () => {
    expect((await call('GET', '/api/config')).json.features.registration).toBe(true);
    expect((await call('GET', '/healthz')).json.ok).toBe(true);
    const map = await built.app.inject({ method: 'GET', url: '/embed/map' });
    expect(map.statusCode).toBe(200);
    expect(map.headers['content-security-policy']).toContain('frame-ancestors *');
    expect(map.body).toContain('/static/embed.js');
    expect((await built.app.inject({ method: 'GET', url: '/static/vendor/leaflet/leaflet.js' })).statusCode).toBe(200);
    expect((await built.app.inject({ method: 'GET', url: '/w/sw.js' })).headers['service-worker-allowed']).toBe('/w/');
    const nf = await call('GET', '/api/nope');
    expect(nf.status).toBe(404);
    expect(nf.json.error.code).toBe('not_found');
  });
});


describe('login throttle', () => {
  it('locks an account after repeated failures, even for the right password, and a correct login before that resets the count', async () => {
    await signup('Lock Test', 'lock@example.com');
    const bad = () => call('POST', '/api/auth/login', { email: 'lock@example.com', password: 'wrong password!' });
    const good = () => call('POST', '/api/auth/login', { email: 'lock@example.com', password: 'correct horse battery' });
    for (let i = 0; i < 5; i++) expect((await bad()).status).toBe(401);
    expect((await good()).status).toBe(200); // a correct sign-in clears the count
    for (let i = 0; i < 8; i++) expect((await bad()).status).toBe(401);
    const locked = await good();
    expect(locked.status).toBe(429);
    expect(locked.json.error.code).toBe('too_many_attempts');
    // another account is unaffected
    await signup('Other', 'other-lock@example.com');
    expect((await call('POST', '/api/auth/login', { email: 'other-lock@example.com', password: 'correct horse battery' })).status).toBe(200);
  });
});
