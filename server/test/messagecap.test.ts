// Texts and WhatsApp cost money per message, so each traveller has a daily allowance. Emergencies get through past it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthResponse, TripView } from '@homeward/shared';
import { buildApp, type BuiltApp } from '../src/app';
import { loadConfig } from '../src/config';
import { countPaidSince } from '../src/repo/quota';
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
  const cfg = loadConfig({ NODE_ENV: 'test' } as any, { dataDir: ':memory:', refreshGraceSec: 0, messagesPerDay: 5 });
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
  const code = [...sent.email].reverse().find((e) => e.to === email && /confirmation code/.test(e.body))!.body.match(/code is (\d{6})/)![1];
  await call('POST', '/api/me/email/verify', { code }, r.json.tokens.accessToken);
  return r.json;
}
const from = { name: 'Chelmsford', lat: 51.7356, lon: 0.4685 };
const to = { name: 'London Bridge', lat: 51.5079, lon: -0.0877 };
const settle = async () => { await built.ctx.trips.idle(); await new Promise((r) => setTimeout(r, 20)); };
const db = () => built.ctx.db;
const used = (u: AuthResponse) => countPaidSince(db(), u.user.id, new Date(clock.t - 24 * 3600_000).toISOString());
let seq = 0;
const fill = (u: AuthResponse, n: number) => { for (let i = 0; i < n; i++) db().run("INSERT INTO message_log (id,user_id,channel,at) VALUES (?,?,'sms',?)", `fill-${++seq}`, u.user.id, new Date(clock.t).toISOString()); };

describe('daily allowance for texts', () => {
  let tess: AuthResponse;
  let tripId = '';
  let legId = '';
  const TESS_PHONE = 'ExponentPushToken[capphone0000000]';

  it('sends texts normally while the allowance lasts, and counts them', async () => {
    tess = await person('Tess Cap', 'tess.cap@example.com');
    await call('POST', '/api/me/devices', { platform: 'ios', kind: 'expo', token: TESS_PHONE }, tess.tokens.accessToken);
    const made = await call<TripView>('POST', '/api/trips', {
      title: 'Cap trip', legs: [{ mode: 'car', from, to, schedDep: new Date(clock.t + 3600_000).toISOString() }],
      watchers: [{ kind: 'link', label: 'Gran', contactKind: 'sms', contact: '+44 7700 900444', detail: 'all' }], consent: true, startNow: false,
    }, tess.tokens.accessToken);
    expect(made.status).toBe(201);
    tripId = made.json.trip.id;
    legId = made.json.legs[0]!.id;
    await settle();
    // the question to Gran was one paid message
    expect(sent.sms).toHaveLength(1);
    expect(used(tess)).toBe(1);
    const consent = sent.sms[0]!.body.match(/\/c\/[A-Za-z0-9_-]{20,}/)![0];
    const ans = await built.app.inject({ method: 'POST', url: consent, payload: 'action=accept', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(ans.statusCode).toBe(303);
    await settle();
  });

  it('stops texting at the allowance, says so once, and still updates everyone for free', async () => {
    db().run("DELETE FROM message_log WHERE user_id = ?", tess.user.id);
    fill(tess, 4); // one left today
    sent.sms.length = 0; sent.expo.length = 0;
    expect((await call('POST', `/api/trips/${tripId}/start`, undefined, await renew(tess))).status).toBe(200);
    await settle();
    expect(sent.sms).toHaveLength(1); // trip started: the last one
    expect(used(tess)).toBe(5);
    sent.sms.length = 0;
    expect((await call('POST', `/api/trips/${tripId}/legs/${legId}/depart`, undefined, await renew(tess))).status).toBe(200);
    await settle();
    expect(sent.sms).toHaveLength(0); // over the allowance: not sent
    const rows = db().all<{ status: string }>("SELECT status FROM deliveries WHERE trip_id = ? AND channel = 'sms' ORDER BY at", tripId);
    expect(rows.map((r) => r.status)).toContain('capped');
    const notice = sent.expo.filter((m) => m.title === 'Texts paused for now');
    expect(notice).toHaveLength(1);
    expect(notice[0]!.body).toMatch(/limit of 5/);
    // a second blocked message does not repeat the notice
    sent.expo.length = 0;
    await call('POST', `/api/trips/${tripId}/note`, { text: 'Stuck in traffic' }, await renew(tess));
    await call('POST', `/api/trips/${tripId}/pause`, undefined, await renew(tess));
    await call('POST', `/api/trips/${tripId}/resume`, undefined, await renew(tess));
    await settle();
    expect(sent.expo.filter((m) => m.title === 'Texts paused for now')).toHaveLength(0);
  });

  it('refuses to add another person by text, with a reason, but allows email and links', async () => {
    const text = await call('POST', `/api/trips/${tripId}/watchers`, { kind: 'link', label: 'Dad', contactKind: 'sms', contact: '+44 7700 900555', detail: 'arrival' }, await renew(tess));
    expect(text.status).toBe(429);
    expect(text.json.error.code).toBe('message_cap');
    expect(text.json.error.message).toMatch(/limit for texts and WhatsApp/);
    expect((await call('POST', `/api/trips/${tripId}/watchers`, { kind: 'link', label: 'Mum', contactKind: 'email', contact: 'mum.cap@example.com', detail: 'arrival' }, await renew(tess))).status).toBe(201);
    expect((await call('POST', `/api/trips/${tripId}/watchers`, { kind: 'link', label: 'Neighbour', detail: 'arrival' }, await renew(tess))).status).toBe(201);
  });

  it('lets an SOS through past the allowance, up to three times as many', async () => {
    sent.sms.length = 0;
    const sos = await call('POST', `/api/trips/${tripId}/sos`, { message: 'Need help' }, await renew(tess));
    expect(sos.status).toBe(201);
    await settle();
    expect(sent.sms.some((m) => /SOS/i.test(m.body))).toBe(true);
    // but not without end: at three times the allowance, even that stops
    fill(tess, 15);
    sent.sms.length = 0;
    await call('POST', `/api/trips/${tripId}/sos/resolve`, undefined, await renew(tess));
    await settle();
    expect(sent.sms).toHaveLength(0);
  });

  it('gives the allowance back after a day', async () => {
    clock.t += 25 * 3600_000;
    expect(used(tess)).toBe(0);
    const ok = await call('POST', `/api/trips/${tripId}/watchers`, { kind: 'link', label: 'Aunt', contactKind: 'sms', contact: '+44 7700 900666', detail: 'arrival' }, await renew(tess));
    expect(ok.status).toBe(201);
  });

  it('counts each traveller on their own', async () => {
    const other = await person('Una Other', 'una.other@example.com');
    fill(tess, 20);
    const made = await call<TripView>('POST', '/api/trips', {
      title: 'Una', legs: [{ mode: 'car', from, to, schedDep: new Date(clock.t + 3600_000).toISOString() }],
      watchers: [{ kind: 'link', label: 'Her gran', contactKind: 'sms', contact: '+44 7700 900777', detail: 'arrival' }], consent: true, startNow: false,
    }, other.tokens.accessToken);
    expect(made.status).toBe(201);
  });

  it('has no limit when switched off', async () => {
    const cfg = loadConfig({ NODE_ENV: 'test' } as any, { dataDir: ':memory:', messagesPerDay: 0 });
    expect(cfg.messagesPerDay).toBe(0);
    expect(loadConfig({ NODE_ENV: 'test' } as any, { dataDir: ':memory:' }).messagesPerDay).toBe(60);
    expect(loadConfig({ NODE_ENV: 'test', MESSAGES_PER_TRAVELLER_PER_DAY: '25' } as any, { dataDir: ':memory:' }).messagesPerDay).toBe(25);
  });
});
