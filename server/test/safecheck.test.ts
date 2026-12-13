// The optional safe-arrival check: ask the traveller first, and tell the people following only if there is no answer.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthResponse, TripView } from '@homeward/shared';
import { buildApp, type BuiltApp } from '../src/app';
import { loadConfig } from '../src/config';
import type { ExpoMessage, Transports } from '../src/notify/channels';

const T0 = Date.parse('2026-10-26T10:00:00Z');
const MIN = 60_000;
const clock = { t: T0, now() { return this.t; } };
const sent = { expo: [] as ExpoMessage[], email: [] as Array<{ to: string; subject: string; body: string }>, sms: [] as Array<{ to: string; body: string }> };
const transports: Transports = {
  async expo(m) { sent.expo.push(...m); return m.map(() => ({ ok: true })); },
  async webpush() { return { ok: true }; },
  async sms(to, body) { sent.sms.push({ to, body }); return { ok: true }; },
  async whatsapp() { return { ok: true }; },
  async email(to, subject, body) { sent.email.push({ to, subject, body }); return { ok: true }; },
};
let built: BuiltApp;
let base = '';
beforeAll(async () => {
  const cfg = loadConfig({ NODE_ENV: 'test' } as any, { dataDir: ':memory:', refreshGraceSec: 0 });
  built = await buildApp({ cfg, clock, transports });
  base = await built.app.listen({ port: 0, host: '127.0.0.1' });
});
afterAll(async () => { await built.close(); });

async function call<T = any>(method: string, url: string, body?: unknown, token?: string) {
  const res = await built.app.inject({ method: method as any, url, payload: body as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
  let json: any = null;
  try { json = res.json(); } catch { /* empty */ }
  return { status: res.statusCode, json: json as T };
}
/** The virtual clock jumps, so renew the session like a real app would. */
async function token(u: AuthResponse) {
  const r = await call('POST', '/api/auth/refresh', { refreshToken: u.tokens.refreshToken });
  u.tokens = r.json.tokens;
  return u.tokens.accessToken;
}
async function person(name: string, email: string): Promise<AuthResponse> {
  const r = await call<AuthResponse>('POST', '/api/auth/signup', { name, email, password: 'correct horse battery', ageConfirmed: true });
  expect(r.status).toBe(201);
  return r.json;
}
const settle = async () => { await built.ctx.trips.idle(); await new Promise((r) => setTimeout(r, 20)); };
const pushesTo = (tokenText: string) => sent.expo.filter((m) => (Array.isArray(m.to) ? m.to : [m.to]).includes(tokenText));
const A = { lat: 51.7356, lon: 0.4685 };
const B = { lat: 51.5079, lon: -0.0877 };
const place = (name: string, p: { lat: number; lon: number }) => ({ name, ...p });

describe('are you OK?', () => {
  let tess: AuthResponse, mum: AuthResponse;
  let tripId = '';
  const TESS_PHONE = 'ExponentPushToken[tessphone0000000]';
  const MUM_PHONE = 'ExponentPushToken[mumphone00000000]';

  it('sets up a trip with the check switched on and Mum following', async () => {
    tess = await person('Tess Walker', 'tess@example.com');
    mum = await person('Mum Walker', 'mum@example.com');
    const circle = await call('POST', '/api/circles', { name: 'Family' }, tess.tokens.accessToken);
    await call('POST', '/api/circles/join', { code: circle.json.circle.inviteCode }, mum.tokens.accessToken);
    await call('POST', '/api/me/devices', { platform: 'ios', kind: 'expo', token: TESS_PHONE }, tess.tokens.accessToken);
    await call('POST', '/api/me/devices', { platform: 'ios', kind: 'expo', token: MUM_PHONE }, mum.tokens.accessToken);
    const made = await call<TripView>('POST', '/api/trips', {
      title: 'Home to the city',
      legs: [{ mode: 'car', from: place('Chelmsford', A), to: place('London Bridge', B), schedDep: new Date(T0).toISOString(), schedArr: new Date(T0 + 60 * MIN).toISOString() }],
      watchers: [{ kind: 'member', userId: mum.user.id, detail: 'arrival' }],
      startNow: true, consent: true, checkGraceMin: 30,
    }, tess.tokens.accessToken);
    expect(made.status).toBe(201);
    expect(made.json.trip.checkGraceMin).toBe(30);
    tripId = made.json.trip.id;
    // a few minutes of driving, then the phone goes quiet and nothing more is heard
    clock.t = T0 + 5 * MIN;
    const ping = (i: number) => ({ lat: A.lat + i * 0.002, lon: A.lon - i * 0.004, ts: T0 + i * 30_000, accuracy: 10, speed: 18, battery: 0.09 });
    const r = await call('POST', `/api/trips/${tripId}/pings`, { pings: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(ping) }, await token(tess));
    expect(r.status).toBe(200);
    await settle();
  });

  it('asks only the traveller when they are late, and shows nobody else the question', async () => {
    sent.expo.length = 0;
    clock.t = T0 + 91 * MIN; // 60 minutes expected + 30 minutes grace + 1
    await built.ctx.trips.tick();
    await settle();
    const q = pushesTo(TESS_PHONE).find((m) => m.title === 'Are you OK?');
    expect(q).toBeTruthy();
    expect(q!.body).toMatch(/Open Homeward and tap “I'm OK”/);
    expect(pushesTo(MUM_PHONE)).toHaveLength(0);
    const mine = await call<TripView>('GET', `/api/trips/${tripId}`, undefined, await token(tess));
    expect(mine.json.state.check).toBe('asked');
    expect(mine.json.events.some((e) => e.type === 'check_in')).toBe(true);
    const hers = await call<TripView>('GET', `/api/trips/${tripId}`, undefined, await token(mum));
    expect(hers.json.state.check).toBeNull();
    expect(hers.json.events.some((e) => e.type === 'check_in')).toBe(false);
  });

  it('tells the people following when there is no answer, with what is known', async () => {
    sent.expo.length = 0;
    clock.t += 14 * MIN;
    await built.ctx.trips.tick();
    await settle();
    expect(pushesTo(MUM_PHONE)).toHaveLength(0); // still inside the time to answer
    clock.t += 2 * MIN;
    await built.ctx.trips.tick();
    await settle();
    const told = pushesTo(MUM_PHONE).find((m) => m.title === `Tess hasn't arrived`);
    expect(told).toBeTruthy();
    expect(told!.body).toMatch(/hasn't answered a check from Homeward/);
    expect(told!.body).toMatch(/battery 9%/);
    expect(told!.body).toMatch(/call them/);
    expect(pushesTo(TESS_PHONE).some((m) => m.title === 'Your followers have been told')).toBe(true);
    const mine = await call<TripView>('GET', `/api/trips/${tripId}`, undefined, await token(tess));
    expect(mine.json.state.check).toBe('alerted');
    // a second tick does not repeat it
    sent.expo.length = 0;
    clock.t += 5 * MIN;
    await built.ctx.trips.tick();
    await settle();
    expect(pushesTo(MUM_PHONE).filter((m) => m.title === `Tess hasn't arrived`)).toHaveLength(0);
  });

  it('lets only the traveller answer, and tells Mum the good news', async () => {
    expect((await call('POST', `/api/trips/${tripId}/check`, { againInMin: 30 }, await token(mum))).status).toBe(403);
    expect((await call('POST', `/api/trips/${tripId}/check`, { againInMin: 7 }, await token(tess))).status).toBe(400);
    sent.expo.length = 0;
    const ok = await call<TripView>('POST', `/api/trips/${tripId}/check`, { againInMin: 30 }, await token(tess));
    expect(ok.status).toBe(200);
    expect(ok.json.state.check).toBeNull();
    await settle();
    expect(pushesTo(MUM_PHONE).some((m) => m.title === 'Tess is OK' && /Tess says they're OK/.test(m.body))).toBe(true);
    // answering again while nobody has been alerted tells no one anything
    sent.expo.length = 0;
    await call('POST', `/api/trips/${tripId}/check`, { againInMin: 60 }, await token(tess));
    await settle();
    expect(pushesTo(MUM_PHONE)).toHaveLength(0);
  });

  it('asks again only after the time they chose, and can be switched off', async () => {
    sent.expo.length = 0;
    clock.t += 50 * MIN; // snoozed for 60
    await built.ctx.trips.tick();
    await settle();
    expect(pushesTo(TESS_PHONE).filter((m) => m.title === 'Are you OK?')).toHaveLength(0);
    clock.t += 15 * MIN;
    await built.ctx.trips.tick();
    await settle();
    expect(pushesTo(TESS_PHONE).filter((m) => m.title === 'Are you OK?')).toHaveLength(1);
    const off = await call<TripView>('PATCH', `/api/trips/${tripId}`, { checkGraceMin: null }, await token(tess));
    expect(off.status).toBe(200);
    expect(off.json.trip.checkGraceMin).toBeNull();
    expect(off.json.state.check).toBeNull();
    sent.expo.length = 0;
    clock.t += 5 * 3600_000;
    await built.ctx.trips.tick();
    await settle();
    expect(pushesTo(TESS_PHONE).filter((m) => m.title === 'Are you OK?')).toHaveLength(0);
    expect(pushesTo(MUM_PHONE).filter((m) => m.title === `Tess hasn't arrived`)).toHaveLength(0);
  });

  it('refuses an answer for a trip that is not under way', async () => {
    const planned = await call<TripView>('POST', '/api/trips', {
      legs: [{ mode: 'car', from: place('A', A), to: place('B', B), schedDep: new Date(clock.t + 3600_000).toISOString() }],
      consent: true, startNow: false,
    }, await token(tess));
    const r = await call('POST', `/api/trips/${planned.json.trip.id}/check`, { againInMin: 30 }, await token(tess));
    expect(r.status).toBe(409);
    expect(base).toBeTruthy();
  });
});
