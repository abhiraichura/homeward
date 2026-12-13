// "I should be there by 6": a time the traveller sets for the safe-arrival check, over the API.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthResponse, TripView } from '@homeward/shared';
import { buildApp, type BuiltApp } from '../src/app';
import { loadConfig } from '../src/config';
import type { ExpoMessage, Transports } from '../src/notify/channels';

const T0 = Date.parse('2026-10-26T10:00:00Z');
const MIN = 60_000;
const clock = { t: T0, now() { return this.t; } };
const sent = { expo: [] as ExpoMessage[] };
const transports: Transports = {
  async expo(m) { sent.expo.push(...m); return m.map(() => ({ ok: true })); },
  async webpush() { return { ok: true }; },
  async sms() { return { ok: true }; },
  async whatsapp() { return { ok: true }; },
  async email() { return { ok: true }; },
};
let built: BuiltApp;
beforeAll(async () => {
  const cfg = loadConfig({ NODE_ENV: 'test' } as any, { dataDir: ':memory:', refreshGraceSec: 0 });
  built = await buildApp({ cfg, clock, transports });
});
afterAll(async () => { await built.close(); });

async function call<T = any>(method: string, url: string, body?: unknown, token?: string) {
  const res = await built.app.inject({ method: method as any, url, payload: body as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
  let json: any = null;
  try { json = res.json(); } catch { /* empty */ }
  return { status: res.statusCode, json: json as T };
}
async function token(u: AuthResponse) {
  const r = await call('POST', '/api/auth/refresh', { refreshToken: u.tokens.refreshToken });
  u.tokens = r.json.tokens;
  return u.tokens.accessToken;
}
const settle = async () => { await built.ctx.trips.idle(); await new Promise((r) => setTimeout(r, 20)); };
const A = { lat: 51.7356, lon: 0.4685 };
const B = { lat: 51.5079, lon: -0.0877 };
const PHONE = 'ExponentPushToken[ownphone00000000]';
const asked = () => sent.expo.filter((m) => m.title === 'Are you OK?').length;
const at = (min: number) => new Date(T0 + min * MIN).toISOString();

describe('a time the traveller chooses for the safe-arrival check', () => {
  let me: AuthResponse;
  let tripId = '';
  it('is set up: a trip with no ticket time, the check on, and the phone gone quiet', async () => {
    const r = await call<AuthResponse>('POST', '/api/auth/signup', { name: 'Ola Bello', email: 'ola@example.com', password: 'correct horse battery', ageConfirmed: true });
    me = r.json;
    await call('POST', '/api/me/devices', { platform: 'ios', kind: 'expo', token: PHONE }, me.tokens.accessToken);
    const made = await call<TripView>('POST', '/api/trips', {
      title: 'Drive to the city', legs: [{ mode: 'car', from: { name: 'Chelmsford', ...A }, to: { name: 'London Bridge', ...B } }],
      watchers: [], startNow: true, consent: true, checkGraceMin: 30,
    }, me.tokens.accessToken);
    expect(made.status).toBe(201);
    expect(made.json.trip.expectedBy).toBeNull();
    tripId = made.json.trip.id;
    const ping = (i: number) => ({ lat: A.lat + i * 0.002, lon: A.lon - i * 0.004, ts: T0 + i * 30_000, accuracy: 10, speed: 18, battery: 0.5 });
    expect((await call('POST', `/api/trips/${tripId}/pings`, { pings: [0, 1, 2, 3, 4, 5].map(ping) }, await token(me))).status).toBe(200);
    await settle();
  });

  it('takes a time and shows it back, and refuses one that is past or far away', async () => {
    clock.t = T0 + 10 * MIN;
    const ok = await call<TripView>('PATCH', `/api/trips/${tripId}`, { expectedBy: at(240) }, await token(me));
    expect(ok.status).toBe(200);
    expect(ok.json.trip.expectedBy).toBe(at(240));
    const past = await call('PATCH', `/api/trips/${tripId}`, { expectedBy: at(-120) }, await token(me));
    expect(past.status).toBe(400);
    const far = await call('PATCH', `/api/trips/${tripId}`, { expectedBy: new Date(T0 + 30 * 86_400_000).toISOString() }, await token(me));
    expect(far.status).toBe(400);
    const junk = await call('PATCH', `/api/trips/${tripId}`, { expectedBy: 'half past six' }, await token(me));
    expect(junk.status).toBe(400);
    // a refused change leaves the earlier one as it was
    const still = await call<TripView>('GET', `/api/trips/${tripId}`, undefined, await token(me));
    expect(still.json.trip.expectedBy).toBe(at(240));
  });

  it('does not ask before that time plus the wait, even though the estimate has long passed', async () => {
    sent.expo.length = 0;
    clock.t = T0 + 120 * MIN;
    await built.ctx.trips.tick();
    await settle();
    expect(asked()).toBe(0);
    clock.t = T0 + 260 * MIN; // 240 + 30 = 270 is the moment
    await built.ctx.trips.tick();
    await settle();
    expect(asked()).toBe(0);
    clock.t = T0 + 272 * MIN;
    await built.ctx.trips.tick();
    await settle();
    expect(asked()).toBe(1);
  });

  it('can be cleared, and switching the check off forgets it', async () => {
    const cleared = await call<TripView>('PATCH', `/api/trips/${tripId}`, { expectedBy: null }, await token(me));
    expect(cleared.status).toBe(200);
    expect(cleared.json.trip.expectedBy).toBeNull();
    await call('PATCH', `/api/trips/${tripId}`, { expectedBy: at(600) }, await token(me));
    const off = await call<TripView>('PATCH', `/api/trips/${tripId}`, { checkGraceMin: null }, await token(me));
    expect(off.json.trip.checkGraceMin).toBeNull();
    expect(off.json.trip.expectedBy).toBeNull();
  });

  it('is not something a follower can set', async () => {
    const other = await call<AuthResponse>('POST', '/api/auth/signup', { name: 'Else Where', email: 'else@example.com', password: 'correct horse battery', ageConfirmed: true });
    const r = await call('PATCH', `/api/trips/${tripId}`, { expectedBy: at(700) }, other.json.tokens.accessToken);
    expect([403, 404]).toContain(r.status);
  });
});
