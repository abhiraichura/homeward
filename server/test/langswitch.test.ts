// The owner can switch languages off (LANGUAGES). Nothing unreviewed is offered, accepted, remembered or sent once it is off.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOCALES, parseLanguageList, pickLocale, toE164, type AuthResponse, type PublicConfig, type TripView } from '@homeward/shared';
import { buildApp, type BuiltApp } from '../src/app';
import { loadConfig } from '../src/config';
import type { Transports } from '../src/notify/channels';

const clock = { t: Date.parse('2026-10-26T10:00:00Z'), now() { return this.t; } };
const sent = { sms: [] as Array<{ to: string; body: string }>, email: [] as Array<{ to: string; subject: string; body: string }> };
const transports: Transports = {
  async expo(m) { return m.map(() => ({ ok: true })); },
  async webpush() { return { ok: true }; },
  async sms(to, body) { sent.sms.push({ to, body }); return { ok: true }; },
  async whatsapp() { return { ok: true }; },
  async email(to, subject, body) { sent.email.push({ to, subject, body }); return { ok: true }; },
};
let built: BuiltApp;
let base = '';
beforeAll(async () => {
  const cfg = loadConfig({ NODE_ENV: 'test', LANGUAGES: 'es, ar' } as any, { dataDir: ':memory:', refreshGraceSec: 0 });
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
  const code = [...sent.email].reverse().find((e) => e.to === email && /confirmation code/.test(e.body))!.body.match(/code is (\d{6})/)![1];
  expect((await call('POST', '/api/me/email/verify', { code }, r.json.tokens.accessToken)).status).toBe(200);
  return r.json;
}
const from = { name: 'Chelmsford', lat: 51.7356, lon: 0.4685 };
const to = { name: 'London Bridge', lat: 51.5079, lon: -0.0877 };
const trip = (watchers: unknown[], title = 'Visit') => ({ title, legs: [{ mode: 'car', from, to, schedDep: new Date(clock.t + 3600_000).toISOString() }], watchers, consent: true, startNow: false });
const intl = (phone: string) => { const r = toE164(phone, null); return r.ok ? r.e164 : phone; };
const askLink = (phone: string) => sent.sms.filter((m) => m.to === intl(phone)).at(-1)!.body.match(/\/c\/[A-Za-z0-9_-]{20,}/)![0];
const settle = async () => { await built.ctx.trips.idle(); await new Promise((r) => setTimeout(r, 20)); };

describe('reading the setting', () => {
  it('means every language when it is not set, and English plus the ones listed otherwise', () => {
    expect(parseLanguageList(undefined)).toEqual(LOCALES.map((l) => l.code));
    expect(parseLanguageList('')).toEqual(LOCALES.map((l) => l.code));
    expect(parseLanguageList('  ')).toEqual(LOCALES.map((l) => l.code));
    expect(parseLanguageList('es')).toEqual(['en', 'es']);
    expect(parseLanguageList('ar, es;FR  zz')).toEqual(['en', 'es', 'fr', 'ar']);
  });
  it('means English only when nothing in it is recognised, so a typo never switches everything on', () => {
    expect(parseLanguageList('spanish')).toEqual(['en']);
    expect(parseLanguageList('en')).toEqual(['en']);
  });
  it('only picks a browser language that is allowed', () => {
    expect(pickLocale('fr,es;q=0.8', ['en', 'es'])).toBe('es');
    expect(pickLocale('fr', ['en', 'es'])).toBeNull();
  });
});

describe('with only Spanish and Arabic switched on (besides English)', () => {
  let ann: AuthResponse;
  it('tells the app which languages are offered', async () => {
    const r = await call<PublicConfig>('GET', '/api/config');
    expect(r.json.languages).toEqual(['en', 'es', 'ar']);
  });

  it('refuses a language that is switched off, for a new person and for an existing one', async () => {
    ann = await person('Ann Traveller', 'ann@example.com');
    const bad = await call('POST', '/api/trips', trip([{ kind: 'link', label: 'Maman', contactKind: 'sms', contact: '+33 6 12 34 56 78', detail: 'arrival', lang: 'fr' }]), ann.tokens.accessToken);
    expect(bad.status).toBe(400);
    expect(bad.json.error?.code ?? bad.json.code).toBe('language_unavailable');
    const ok = await call<TripView>('POST', '/api/trips', trip([{ kind: 'link', label: 'Abuela', contactKind: 'sms', contact: '+34 600 111 222', detail: 'arrival', lang: 'es' }]), ann.tokens.accessToken);
    expect(ok.status).toBe(201);
    await settle();
    const w = ok.json.watchers![0]!;
    const patch = await call('PATCH', `/api/trips/${ok.json.trip.id}/watchers/${w.id}`, { lang: 'de' }, ann.tokens.accessToken);
    expect(patch.status).toBe(400);
    expect((await call('PATCH', `/api/trips/${ok.json.trip.id}/watchers/${w.id}`, { lang: 'ar' }, ann.tokens.accessToken)).status).toBe(200);
  });

  it('only offers the allowed languages on the page, and ignores one that is switched off', async () => {
    const path = askLink('+34 600 111 222');
    const html = await (await fetch(`${base}${path}`, { headers: { 'accept-language': 'de' } })).text();
    expect(html).toContain('lang="ar"'); // the traveller chose Arabic
    for (const code of ['en', 'es', 'ar']) expect(html).toMatch(new RegExp(`lang="${code}"`));
    for (const code of ['fr', 'de', 'hi', 'zh', 'sw', 'ru', 'tr', 'id', 'bn', 'pt']) expect(html, code).not.toContain(`href="${path}?lang=${code}"`);
    const forced = await (await fetch(`${base}${path}?lang=de`)).text();
    expect(forced).toContain('<html lang="ar"'); // ?lang=de is ignored; the traveller's choice stays
  });

  it('does not save a switched-off language chosen on the page', async () => {
    const path = askLink('+34 600 111 222');
    const r = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'action=stop&lang=pt', redirect: 'manual' });
    expect(r.status).toBe(303);
    const html = await (await fetch(`${base}${path}`)).text();
    expect(html).toContain('<html lang="ar"');
  });

  it('sends in English once a person’s language has been switched off', async () => {
    const created = await call<TripView>('POST', '/api/trips', trip([{ kind: 'link', label: 'Tante', contactKind: 'sms', contact: '+34 600 333 444', detail: 'arrival', lang: 'es' }], 'Besuch'), ann.tokens.accessToken);
    await settle();
    expect(sent.sms.at(-1)!.body).toMatch(/^Ann Traveller quiere enviarte novedades/);
    const cfg = built.ctx.cfg as { languages: string[] };
    const before = [...cfg.languages];
    cfg.languages = ['en', 'ar']; // the owner later switches Spanish off
    try {
      clock.t += 2 * 3600_000;
      const r = await call('POST', '/api/auth/refresh', { refreshToken: ann.tokens.refreshToken });
      ann.tokens = r.json.tokens;
      const w = created.json.watchers![0]!;
      expect((await call('POST', `/api/trips/${created.json.trip.id}/watchers/${w.id}/resend`, undefined, ann.tokens.accessToken)).status).toBe(200);
      await settle();
      expect(sent.sms.at(-1)!.body).toMatch(/^Ann Traveller would like to send you updates/);
      const html = await (await fetch(`${base}${askLink('+34 600 333 444')}`)).text();
      expect(html).toContain('<html lang="en"');
    } finally {
      cfg.languages = before;
    }
  });
});
