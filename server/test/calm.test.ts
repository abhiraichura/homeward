// "Tell me only if something is wrong": for relatives who worry less than they are told to.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthResponse, TripView } from '@homeward/shared';
import { buildApp, type BuiltApp } from '../src/app';
import { loadConfig } from '../src/config';
import type { ExpoMessage, Transports } from '../src/notify/channels';

const T0 = Date.parse('2026-10-26T10:00:00Z');
const clock = { t: T0, now() { return this.t; } };
const sent = { expo: [] as ExpoMessage[], email: [] as Array<{ to: string; subject: string; body: string }> };
const transports: Transports = {
  async expo(m) { sent.expo.push(...m); return m.map(() => ({ ok: true })); },
  async webpush() { return { ok: true }; },
  async sms() { return { ok: true }; },
  async whatsapp() { return { ok: true }; },
  async email(to, subject, body) { sent.email.push({ to, subject, body }); return { ok: true }; },
};
let built: BuiltApp;
beforeAll(async () => {
  const cfg = loadConfig({ NODE_ENV: 'test' } as any, { dataDir: ':memory:', refreshGraceSec: 0 });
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
async function renew(u: AuthResponse) {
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
const to = (phone: string) => sent.expo.filter((m) => (Array.isArray(m.to) ? m.to : [m.to]).includes(phone));
const from = { name: 'Chelmsford', lat: 51.7356, lon: 0.4685 };
const dest = { name: 'London Bridge', lat: 51.5079, lon: -0.0877 };

describe('problems only', () => {
  let tess: AuthResponse, calm: AuthResponse, quiet: AuthResponse, all: AuthResponse;
  const P = { calm: 'ExponentPushToken[calmphone000000000]', quiet: 'ExponentPushToken[quietphone00000000]', all: 'ExponentPushToken[allphone00000000000]' };
  let tripId = '';

  it('is accepted as a level, and is not the same as arrival-only', async () => {
    tess = await person('Tess Calm', 'tess.calm@example.com');
    calm = await person('Cal Calm', 'cal@example.com');
    quiet = await person('Quin Quiet', 'quin.q@example.com');
    all = await person('Al Everything', 'al@example.com');
    const circle = await call('POST', '/api/circles', { name: 'Family' }, tess.tokens.accessToken);
    for (const u of [calm, quiet, all]) await call('POST', '/api/circles/join', { code: circle.json.circle.inviteCode }, u.tokens.accessToken);
    for (const [k, u] of [['calm', calm], ['quiet', quiet], ['all', all]] as const) await call('POST', '/api/me/devices', { platform: 'ios', kind: 'expo', token: P[k] }, u.tokens.accessToken);
    const made = await call<TripView>('POST', '/api/trips', {
      title: 'Home', legs: [{ mode: 'car', from, to: dest, schedDep: new Date(T0 + 60_000).toISOString(), schedArr: new Date(T0 + 3600_000).toISOString() }],
      watchers: [
        { kind: 'member', userId: calm.user.id, detail: 'alerts' },
        { kind: 'member', userId: quiet.user.id, detail: 'arrival' },
        { kind: 'member', userId: all.user.id, detail: 'all' },
      ],
      consent: true, startNow: false,
    }, tess.tokens.accessToken);
    expect(made.status).toBe(201);
    expect(made.json.watchers!.find((w) => w.user?.id === calm.user.id)!.detail).toBe('alerts');
    tripId = made.json.trip.id;
    expect((await call('POST', '/api/trips', { title: 'x', legs: [{ mode: 'car', from, to: dest }], watchers: [{ kind: 'member', userId: calm.user.id, detail: 'nonsense' }], consent: true }, tess.tokens.accessToken)).status).toBe(400);
  });

  it('stays silent for departures and routine news, but not for the people who asked for them', async () => {
    sent.expo.length = 0;
    await call('POST', `/api/trips/${tripId}/start`, undefined, await renew(tess));
    await settle();
    expect(to(P.calm)).toHaveLength(0);
    expect(to(P.all).length).toBeGreaterThan(0);
  });

  it('can still open the trip and see where the person is, unlike arrival-only', async () => {
    clock.t = T0 + 5 * 60_000;
    const ping = (i: number) => ({ lat: from.lat - i * 0.002, lon: from.lon - i * 0.004, ts: T0 + 60_000 + i * 30_000, accuracy: 10, speed: 18, battery: 0.8 });
    expect((await call('POST', `/api/trips/${tripId}/pings`, { pings: [0, 1, 2, 3, 4, 5].map(ping) }, await renew(tess))).status).toBe(200);
    await settle();
    const c = await call<TripView>('GET', `/api/trips/${tripId}`, undefined, await renew(calm));
    const q = await call<TripView>('GET', `/api/trips/${tripId}`, undefined, await renew(quiet));
    expect(c.json.state.lastSeen).toBeTruthy();
    expect(c.json.events.some((e) => e.type === 'trip_started')).toBe(true);
    expect(q.json.state.lastSeen?.lat ?? null).toBeNull();
  });

  it('tells them when something goes wrong, and when it is over', async () => {
    sent.expo.length = 0;
    expect((await call('POST', `/api/trips/${tripId}/sos`, { message: 'Car trouble' }, await renew(tess))).status).toBe(201);
    await settle();
    expect(to(P.calm).some((m) => /SOS/i.test(m.title ?? ''))).toBe(true);
    sent.expo.length = 0;
    await call('POST', `/api/trips/${tripId}/sos/resolve`, undefined, await renew(tess));
    await settle();
    expect(to(P.calm)).toHaveLength(1);
    sent.expo.length = 0;
    expect((await call('POST', `/api/trips/${tripId}/cancel`, undefined, await renew(tess))).status).toBe(200);
    await settle();
    expect(to(P.calm).some((m) => /cancel/i.test(`${m.title} ${m.body}`))).toBe(true);
  });

  it('is not told about arrival', async () => {
    const made = await call<TripView>('POST', '/api/trips', {
      title: 'Short', legs: [{ mode: 'car', from, to: dest, schedDep: new Date(clock.t + 60_000).toISOString() }],
      watchers: [{ kind: 'member', userId: calm.user.id, detail: 'alerts' }, { kind: 'member', userId: quiet.user.id, detail: 'arrival' }], consent: true, startNow: true,
    }, await renew(tess));
    sent.expo.length = 0;
    await call('POST', `/api/trips/${made.json.trip.id}/complete`, undefined, await renew(tess));
    await settle();
    expect(to(P.calm)).toHaveLength(0);
    expect(to(P.quiet).length).toBeGreaterThan(0);
  });
});
