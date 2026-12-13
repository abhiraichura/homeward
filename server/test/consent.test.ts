// People who are texted, WhatsApped or emailed about someone else's trip must agree first, can stop, and can block.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toE164, type AuthResponse, type TripView } from '@homeward/shared';
import { buildApp, type BuiltApp } from '../src/app';
import { loadConfig } from '../src/config';
import type { Transports } from '../src/notify/channels';

const clock = { t: Date.parse('2026-10-26T10:00:00Z'), now() { return this.t; } };
const sent = { sms: [] as Array<{ to: string; body: string }>, email: [] as Array<{ to: string; subject: string; body: string }>, whatsapp: [] as Array<{ to: string; body: string }> };
const transports: Transports = {
  async expo(m) { return m.map(() => ({ ok: true })); },
  async webpush() { return { ok: true }; },
  async sms(to, body) { sent.sms.push({ to, body }); return { ok: true }; },
  async whatsapp(to, body) { sent.whatsapp.push({ to, body }); return { ok: true }; },
  async email(to, subject, body) { sent.email.push({ to, subject, body }); return { ok: true }; },
};
let built: BuiltApp;
let base = '';
beforeAll(async () => {
  const cfg = loadConfig({ NODE_ENV: 'test', SUPPORT_CONTACT: 'help@example.org' } as any, { dataDir: ':memory:', refreshGraceSec: 0 });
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
async function person(name: string, email: string): Promise<AuthResponse> {
  const r = await call<AuthResponse>('POST', '/api/auth/signup', { name, email, password: 'correct horse battery', ageConfirmed: true });
  expect(r.status).toBe(201);
  const code = [...sent.email].reverse().find((e) => e.to === email && /confirmation code/.test(e.body))!.body.match(/code is (\d{6})/)![1];
  expect((await call('POST', '/api/me/email/verify', { code }, r.json.tokens.accessToken)).status).toBe(200);
  return r.json;
}
const from = { name: 'Chelmsford', lat: 51.7356, lon: 0.4685 };
const to = { name: 'London Bridge', lat: 51.5079, lon: -0.0877 };
const trip = (watchers: unknown[], title = 'Visit') => ({ title, legs: [{ mode: 'car', from, to, schedDep: new Date(clock.t + 3600_000).toISOString() }], watchers, consent: true, startNow: false });
const sms = (phone: string, label = 'Gran') => ({ kind: 'link', label, contactKind: 'sms', contact: phone, detail: 'arrival' });
/** Messages go to the number in international form, however it was typed. */
const intl = (phone: string) => { const r = toE164(phone, null); return r.ok ? r.e164 : phone; };
const askLink = (list: Array<{ to: string; body: string }>, phone: string) => list.filter((m) => m.to === intl(phone)).at(-1)!.body.match(/\/c\/[A-Za-z0-9_-]{20,}/)![0];
const answer = (path: string, action: string) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `action=${action}`, redirect: 'manual' });
async function renew(u: AuthResponse) {
  const r = await call('POST', '/api/auth/refresh', { refreshToken: u.tokens.refreshToken });
  u.tokens = r.json.tokens;
  return u.tokens.accessToken;
}
const settle = async () => { await built.ctx.trips.idle(); await new Promise((r) => setTimeout(r, 20)); };

describe('asking before messaging', () => {
  let ann: AuthResponse;
  it('sends one question by text, with no live link, and nothing else until the person agrees', async () => {
    ann = await person('Ann Traveller', 'ann@example.com');
    const created = await call<TripView>('POST', '/api/trips', trip([sms('+44 7700 900111')]), ann.tokens.accessToken);
    expect(created.status).toBe(201);
    await settle();
    expect(sent.sms).toHaveLength(1);
    expect(sent.sms[0]!.body).toMatch(/would like to send you updates/);
    expect(sent.sms[0]!.body).not.toMatch(/\/w\//);
    const w = created.json.watchers![0]!;
    expect(w.consent).toBe('waiting');
    expect(w.url).toBeNull();
    const reread = await call<TripView>('GET', `/api/trips/${created.json.trip.id}`, undefined, ann.tokens.accessToken);
    expect(reread.json.watchers![0]!.inviteSentAt).toBeTruthy();
    // an event (the trip starting) reaches nobody who has not agreed
    expect((await call('POST', `/api/trips/${created.json.trip.id}/start`, undefined, ann.tokens.accessToken)).status).toBe(200);
    await settle();
    expect(sent.sms).toHaveLength(1);
  });

  it('opens the question page for anyone with the link, and nothing for a made-up link', async () => {
    const path = askLink(sent.sms, '+44 7700 900111');
    const page = await fetch(`${base}${path}`);
    expect(page.status).toBe(200);
    expect(page.headers.get('cache-control')).toBe('no-store');
    expect(await page.text()).toMatch(/Ann Traveller would like to send you updates/);
    expect((await fetch(`${base}/c/${'x'.repeat(30)}`)).status).toBe(404);
    expect((await fetch(`${base}/c/short`)).status).toBe(404);
    expect((await answer(`/c/${'x'.repeat(30)}`, 'accept')).status).toBe(404);
  });

  it('starts messages after yes, and each one carries a way to stop', async () => {
    const path = askLink(sent.sms, '+44 7700 900111');
    expect((await answer(path, 'accept')).status).toBe(303);
    await settle();
    const follow = sent.sms.at(-1)!;
    expect(follow.body).toMatch(/\/w\/[A-Za-z0-9_-]{20,}/);
    expect(follow.body).toContain(path);
    const after = await (await fetch(`${base}${path}`)).text();
    expect(after).toMatch(/You will get updates/);
    expect(after).toMatch(/Stop sending me updates/);
  });

  it('stops everything for that person, shows the traveller, and closes the live page', async () => {
    const path = askLink(sent.sms, '+44 7700 900111');
    const before = sent.sms.length;
    expect((await answer(path, 'stop')).status).toBe(303);
    await settle();
    const list = await call('GET', '/api/trips', undefined, ann.tokens.accessToken);
    const id = list.json.trips[0].trip.id;
    const view = await call<TripView>('GET', `/api/trips/${id}`, undefined, ann.tokens.accessToken);
    expect(view.json.watchers![0]!.consent).toBe('declined');
    const token = built.ctx.db.get<{ token: string }>("SELECT token FROM watchers WHERE label='Gran'")!.token;
    expect((await fetch(`${base}/w/${token}`)).status).toBe(410);
    await call('POST', `/api/trips/${id}/note`, { text: 'Running a little late' }, ann.tokens.accessToken);
    await settle();
    expect(sent.sms.length).toBe(before);
    // she can change her mind
    await answer(path, 'accept');
    await settle();
    expect((await fetch(`${base}/w/${token}`)).status).toBe(200);
  });

  it('does not ask again on the next trip, and one stop covers every trip from that traveller', async () => {
    const asked = sent.sms.length;
    const second = await call<TripView>('POST', '/api/trips', trip([sms('0044 7700 900111')], 'Second visit'), ann.tokens.accessToken);
    expect(second.status).toBe(201);
    await settle();
    expect(second.json.watchers![0]!.consent).toBe('accepted'); // same person, written differently
    expect(sent.sms.slice(asked).some((m) => /would like to send you updates/.test(m.body))).toBe(false);
    const path = askLink(sent.sms, '+44 7700 900111');
    await answer(path, 'stop');
    const states = built.ctx.db.all<{ declined_at: string | null }>("SELECT declined_at FROM watchers WHERE contact_hash IS NOT NULL");
    expect(states.length).toBeGreaterThanOrEqual(2);
    expect(states.every((s) => s.declined_at)).toBe(true);
  });
});

describe('blocking, limits and asking again', () => {
  it('lets a person block everyone, in any way they write the number', async () => {
    const bea = await person('Bea Sender', 'bea@example.com');
    const cal = await person('Cal Sender', 'cal@example.com');
    const made = await call<TripView>('POST', '/api/trips', trip([sms('+34 612 345 678', 'Abuela')]), bea.tokens.accessToken);
    expect(made.status).toBe(201);
    await settle();
    const path = askLink(sent.sms, '+34 612 345 678');
    expect((await answer(path, 'block')).status).toBe(303);
    expect(await (await fetch(`${base}${path}`)).text()).toMatch(/will not hear from Homeward/);
    const again = await call('POST', '/api/trips', trip([sms('0034612345678', 'Abuela')]), cal.tokens.accessToken);
    expect(again.status).toBe(400);
    expect(again.json.error.code).toBe('recipient_blocked');
    // even the same sender cannot add her back
    expect((await call('POST', `/api/trips/${made.json.trip.id}/watchers`, sms('+34 612 345 678'), bea.tokens.accessToken)).status).toBe(400);
  });

  it('stops several people piling onto one phone in a day', async () => {
    const results: number[] = [];
    for (let i = 0; i < 4; i++) {
      const u = await person(`Pile ${i}`, `pile${i}@example.com`);
      results.push((await call('POST', '/api/trips', trip([sms('+91 98765 43210', 'Dadi')]), u.tokens.accessToken)).status);
    }
    expect(results).toEqual([201, 201, 201, 429]);
  });

  it('caps how many new contacts one traveller can add in a day', async () => {
    const dee = await person('Dee Many', 'dee@example.com');
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await call('POST', '/api/trips', trip([sms(`+1 555 010 ${String(100 + i)}`, `P${i}`)]), dee.tokens.accessToken)).status;
    expect(last).toBe(429);
  });

  it('lets the traveller ask again, but not more than once an hour, and not after an answer', async () => {
    const eli = await person('Eli Asker', 'eli@example.com');
    const made = await call<TripView>('POST', '/api/trips', trip([{ kind: 'link', label: 'Aunt', contactKind: 'whatsapp', contact: '+55 11 91234 5678', detail: 'arrival' }]), eli.tokens.accessToken);
    await settle();
    expect(sent.whatsapp.filter((m) => m.to === intl('+55 11 91234 5678'))).toHaveLength(1);
    const wid = made.json.watchers![0]!.id;
    const url = `/api/trips/${made.json.trip.id}/watchers/${wid}/resend`;
    expect((await call('POST', url, {}, eli.tokens.accessToken)).status).toBe(429);
    clock.t += 3601_000;
    expect((await call('POST', url, {}, await renew(eli))).status).toBe(200);
    await settle();
    expect(sent.whatsapp.filter((m) => m.to === intl('+55 11 91234 5678'))).toHaveLength(2);
    await answer(askLink(sent.whatsapp, '+55 11 91234 5678'), 'accept');
    clock.t += 3601_000;
    expect((await call('POST', url, {}, await renew(eli))).status).toBe(409);
  });

  it('keeps people in a circle and plain links exactly as before', async () => {
    const fay = await person('Fay Plain', 'fay@example.com');
    const made = await call<TripView>('POST', '/api/trips', trip([{ kind: 'link', label: 'Neighbour', detail: 'arrival' }]), fay.tokens.accessToken);
    expect(made.json.watchers![0]!.consent).toBe('not_needed');
    expect(made.json.watchers![0]!.url).toMatch(/\/w\//);
  });
});

describe('phone numbers', () => {
  it('refuses a local-format number instead of texting the wrong place, and says what to do', async () => {
    const u = await person('Pia Local', 'pia@example.com');
    const r = await call('POST', '/api/trips', trip([sms('07700 900123')]), u.tokens.accessToken);
    expect(r.status).toBe(400);
    expect(r.json.error.code).toBe('invalid_contact');
    expect(r.json.error.message).toMatch(/country code/);
    expect((await call('POST', '/api/trips', trip([sms('hello')]), u.tokens.accessToken)).status).toBe(400);
  });

  it('sends to the international form, however the number was typed', async () => {
    const u = await person('Quin Typist', 'quin@example.com');
    const before = sent.sms.length;
    const r = await call('POST', '/api/trips', trip([sms('0044 (0) 7700 900222')]), u.tokens.accessToken);
    expect(r.status).toBe(201);
    await settle();
    expect(sent.sms.slice(before).map((m) => m.to)).toEqual(['+447700900222']);
  });
});

describe('help page', () => {
  it('is public, readable without an account, and linked from the question a stranger receives', async () => {
    const page = await fetch(`${base}/safety`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toMatch(/Staying safe with Homeward/);
    expect(html).toMatch(/You got a message and you do not know why/);
    expect(html).toMatch(/emergency number/);
    expect(html).toMatch(/Or contact us:<\/b> help@example\.org/);
    expect(html).toMatch(/href="\/report"/);
    const u = await person('Rae Linker', 'rae@example.com');
    await call('POST', '/api/trips', trip([sms('+44 7700 900333')]), u.tokens.accessToken);
    await settle();
    const ask = await (await fetch(`${base}${askLink(sent.sms, '+44 7700 900333')}`)).text();
    expect(ask).toMatch(/href="\/safety"/);
  });
});

describe('what a family calls someone', () => {
  it('uses the name the person chose, not the first word of their name', async () => {
    const u = await person('Zhang Wei', 'wei@example.com');
    // family name first, as written in China, Japan, Korea, Vietnam and Hungary: "Zhang" is not what anyone calls him
    expect((await call('PATCH', '/api/me', { prefs: { callName: 'Wei' } }, u.tokens.accessToken)).status).toBe(200);
    const before = sent.sms.length;
    const made = await call<TripView>('POST', '/api/trips', trip([sms('+44 7700 900444')], 'Dinner'), u.tokens.accessToken);
    expect(made.status).toBe(201);
    await settle();
    // a stranger being asked is told the full name, so they can recognise who it is
    const asked = sent.sms.slice(before).map((m) => m.body).join('\n');
    expect(asked).toMatch(/Zhang Wei would like to send you updates/);
    const path = askLink(sent.sms, '+44 7700 900444');
    const ask = await (await fetch(`${base}${path}`)).text();
    expect(ask).toMatch(/Zhang Wei would like to send you updates/);
    expect(ask).toMatch(/If you do not know Wei, choose/);
    // once they have agreed, everything said about the trip uses the name the family uses
    await answer(path, 'accept');
    const view = await call<TripView>('GET', `/api/trips/${made.json.trip.id}`, undefined, u.tokens.accessToken);
    const live = await (await fetch(`${view.json.watchers![0]!.url!.replace(/^https?:\/\/[^/]+/, base)}/state.json`)).json() as any;
    expect(live.state.headline).toMatch(/^Wei/);
    expect(live.state.headline).not.toMatch(/Zhang/);
    // and when it is not set, the first word is still used
    const plain = await person('Mary Jones', 'mary@example.com');
    const b2 = sent.sms.length;
    await call('POST', '/api/trips', trip([sms('+44 7700 900445')]), plain.tokens.accessToken);
    await settle();
    expect(sent.sms.slice(b2).map((m) => m.body).join('\n')).toMatch(/Mary Jones would like/);
  });
});
