// The question a stranger receives is shown in the language chosen for them, can be switched on the page, and is not lost when they answer.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOCALES, LOCALE_CODES, isLocale, localeDir, pickLocale, suggestLocale, toE164, type AuthResponse, type TripView } from '@homeward/shared';
import { CONSENT, consentText, fillText } from '@homeward/shared/consentText';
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
const answer = (path: string, fields: string) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: fields, redirect: 'manual' });
async function renew(u: AuthResponse) {
  const r = await call('POST', '/api/auth/refresh', { refreshToken: u.tokens.refreshToken });
  u.tokens = r.json.tokens;
}
const settle = async () => { await built.ctx.trips.idle(); await new Promise((r) => setTimeout(r, 20)); };

describe('the translations themselves', () => {
  const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  const english = CONSENT.en;
  it('has every language, with every sentence', () => {
    expect(Object.keys(CONSENT).sort()).toEqual([...LOCALE_CODES].sort());
    for (const l of LOCALES) {
      const t = CONSENT[l.code];
      expect(Object.keys(t).sort(), l.code).toEqual(Object.keys(english).sort());
      for (const [k, v] of Object.entries(t)) expect(v.trim().length, `${l.code}.${k}`).toBeGreaterThan(0);
    }
  });
  it('keeps the same placeholders in every language, so a name or link is never dropped or invented', () => {
    for (const l of LOCALES) {
      for (const k of Object.keys(english) as Array<keyof typeof english>) expect(placeholders(CONSENT[l.code][k]), `${l.code}.${k}`).toBe(placeholders(english[k]));
    }
  });
  it('always carries the link in the question, and never any live-trip link', () => {
    for (const l of LOCALES) {
      expect(CONSENT[l.code].ask).toContain('{link}');
      expect(CONSENT[l.code].ask).toContain('{name}');
      expect(CONSENT[l.code].ask).not.toMatch(/\/w\//);
    }
  });
  it('fills values once: a name that looks like a placeholder stays a name', () => {
    expect(fillText('Hi {name}, {link}', { name: '{link}', link: 'https://x' })).toBe('Hi {link}, https://x');
    expect(fillText('Hi {unknown}', { name: 'A' })).toBe('Hi {unknown}');
  });
  it('knows which languages read right to left, and falls back to English', () => {
    expect(localeDir('ar')).toBe('rtl');
    expect(localeDir('en')).toBe('ltr');
    expect(isLocale('xx')).toBe(false);
    expect(consentText(null).ask).toBe(english.ask);
    expect(consentText('xx' as any).ask).toBe(english.ask);
  });
  it('reads a browser language header', () => {
    expect(pickLocale('fr-CA,fr;q=0.9,en;q=0.8')).toBe('fr');
    expect(pickLocale('xx,pt-BR;q=0.8')).toBe('pt');
    expect(pickLocale('en;q=0.5, es;q=0.9')).toBe('es');
    expect(pickLocale('in-ID')).toBe('id');
    expect(pickLocale('ja,ko;q=0.8')).toBeNull();
    expect(pickLocale('es;q=0')).toBeNull();
    expect(pickLocale(undefined)).toBeNull();
  });
  it('suggests a language from the country code, and stays quiet where several are common', () => {
    expect(suggestLocale('+34 600 000 000')).toBe('es');
    expect(suggestLocale('+5511999999999')).toBe('pt');
    expect(suggestLocale('+971501234567')).toBe('ar');
    expect(suggestLocale('+351912345678')).toBe('pt');
    expect(suggestLocale('+91 98765 43210')).toBeNull();
    expect(suggestLocale('+44 7700 900111')).toBeNull();
    expect(suggestLocale('07700 900111')).toBeNull();
    expect(suggestLocale(null)).toBeNull();
  });
});

describe('asking in the language chosen for the person', () => {
  let ann: AuthResponse;
  const phone = '+34 600 111 222';
  let tripId = '';
  let watcherId = '';
  it('sends the question in that language, with the name and a choice link, and nothing else', async () => {
    ann = await person('Ann Traveller', 'ann@example.com');
    const created = await call<TripView>('POST', '/api/trips', trip([{ kind: 'link', label: 'Abuela', contactKind: 'sms', contact: phone, detail: 'key', lang: 'es' }]), ann.tokens.accessToken);
    expect(created.status).toBe(201);
    await settle();
    tripId = created.json.trip.id;
    watcherId = created.json.watchers![0]!.id;
    expect(created.json.watchers![0]!.lang).toBe('es');
    const m = sent.sms.at(-1)!;
    expect(m.body).toMatch(/^Ann Traveller quiere enviarte novedades de su viaje en Homeward/);
    expect(m.body).toMatch(/\/c\/[A-Za-z0-9_-]{20,}$/);
    expect(m.body).not.toMatch(/\/w\//);
    expect(m.body).not.toMatch(/\{/);
  });

  it('shows the page in that language, right to left only where the language needs it', async () => {
    const path = askLink(phone);
    const html = await (await fetch(`${base}${path}`)).text();
    expect(html).toMatch(/<html lang="es" dir="ltr">/);
    expect(html).toContain('Ann Traveller quiere enviarte novedades');
    expect(html).toContain('Sí, quiero recibir novedades');
    expect(html).toContain('<b>Visit</b>');
    expect(html).toMatch(/<title>Ann Traveller quiere enviarte novedades<\/title>/);
    const ar = await (await fetch(`${base}${path}?lang=ar`)).text();
    expect(ar).toMatch(/<html lang="ar" dir="rtl">/);
    expect(ar).toContain('نعم، أرسلوا لي التحديثات');
  });

  it('lets the person switch language, and offers every language without script', async () => {
    const path = askLink(phone);
    const html = await (await fetch(`${base}${path}?lang=fr`)).text();
    expect(html).toContain('Oui, envoyez-moi des nouvelles');
    for (const l of LOCALES) {
      if (l.code === 'fr') expect(html).toContain(`<b lang="fr">${l.name}</b>`);
      else expect(html).toContain(`<a lang="${l.code}" href="${path}?lang=${l.code}"`);
    }
    expect(html).not.toMatch(/<script/);
    // an unknown language is ignored rather than breaking the page
    expect(await (await fetch(`${base}${path}?lang=zz`)).text()).toContain('Sí, quiero recibir novedades');
  });

  it('uses the browser language when the traveller chose none, and the traveller’s choice over the browser otherwise', async () => {
    const b = await call<TripView>('POST', '/api/trips', trip([{ kind: 'link', label: 'Opa', contactKind: 'sms', contact: '+49 151 2345 6789', detail: 'arrival' }], 'Besuch'), ann.tokens.accessToken);
    await settle();
    expect(b.json.watchers![0]!.lang).toBeNull();
    expect(sent.sms.at(-1)!.body).toMatch(/^Ann Traveller would like to send you updates/);
    const path = askLink('+49 151 2345 6789');
    const german = await (await fetch(`${base}${path}`, { headers: { 'accept-language': 'de-DE,de;q=0.9' } })).text();
    expect(german).toContain('Ja, Neuigkeiten schicken');
    const none = await (await fetch(`${base}${path}`, { headers: { 'accept-language': 'ja' } })).text();
    expect(none).toContain('Yes, send me updates');
    const chosen = await (await fetch(`${base}${askLink(phone)}`, { headers: { 'accept-language': 'de' } })).text();
    expect(chosen).toContain('Sí, quiero recibir novedades');
  });

  it('keeps the language they were reading when they answer, and later messages use it', async () => {
    const path = askLink(phone);
    const r = await answer(path, 'action=accept&lang=pt');
    expect(r.status).toBe(303);
    await settle();
    const follow = sent.sms.at(-1)!;
    expect(follow.to).toBe(intl(phone));
    expect(follow.body).toMatch(/^Ann Traveller está compartilhando uma viagem com você no Homeward\./);
    expect(follow.body).toContain('Acompanhe (sem precisar de aplicativo): ');
    expect(follow.body).toContain('Parar estas mensagens: ');
    const view = await call<TripView>('GET', `/api/trips/${tripId}`, undefined, ann.tokens.accessToken);
    expect(view.json.watchers!.find((w) => w.id === watcherId)!.lang).toBe('pt');
    // the page they land on is in that language too
    expect(await (await fetch(`${base}${path}`)).text()).toContain('Você vai receber atualizações de Ann');
    // starting the trip sends an update with the labels in their language
    expect((await call('POST', `/api/trips/${tripId}/start`, undefined, ann.tokens.accessToken)).status).toBe(200);
    await settle();
    const update = sent.sms.at(-1)!.body;
    expect(update).toContain('Acompanhe: ');
    expect(update).toContain('Parar estas mensagens: ');
  });

  it('ignores a made-up language in a form', async () => {
    const b = await call<TripView>('POST', '/api/trips', trip([{ kind: 'link', label: 'Tio', contactKind: 'sms', contact: '+44 7700 900333', detail: 'arrival', lang: 'de' }], 'Fahrt'), ann.tokens.accessToken);
    await settle();
    const path = askLink('+44 7700 900333');
    await answer(path, 'action=stop&lang=zz');
    const v = await call<TripView>('GET', `/api/trips/${b.json.trip.id}`, undefined, ann.tokens.accessToken);
    expect(v.json.watchers![0]!.lang).toBe('de');
    expect(await (await fetch(`${base}${path}`)).text()).toContain('Es werden keine Neuigkeiten mehr gesendet');
  });

  it('rejects an unknown language from the app, and lets the traveller change it before the person answers', async () => {
    const bad = await call('POST', '/api/trips', trip([{ kind: 'link', label: 'X', contactKind: 'sms', contact: '+44 7700 900444', detail: 'arrival', lang: 'xx' }]), ann.tokens.accessToken);
    expect(bad.status).toBe(400);
    const c = await call<TripView>('POST', '/api/trips', trip([{ kind: 'link', label: 'Amma', contactKind: 'sms', contact: '+44 7700 900555', detail: 'arrival', lang: 'en' }], 'Trip'), ann.tokens.accessToken);
    await settle();
    const w = c.json.watchers![0]!;
    const patched = await call('PATCH', `/api/trips/${c.json.trip.id}/watchers/${w.id}`, { lang: 'hi' }, ann.tokens.accessToken);
    expect(patched.status).toBe(200);
    expect(patched.json.watcher.lang).toBe('hi');
    clock.t += 2 * 3600_000; // asking again is limited to once an hour
    await renew(ann);
    expect((await call('POST', `/api/trips/${c.json.trip.id}/watchers/${w.id}/resend`, undefined, ann.tokens.accessToken)).status).toBe(200);
    await settle();
    expect(sent.sms.at(-1)!.body).toContain('आपकी सहमति के बिना कुछ नहीं भेजा जाएगा');
  });

  it('asks by email in the same language, with the reason and a way to stop', async () => {
    const e = await call<TripView>('POST', '/api/trips', trip([{ kind: 'link', label: 'Maman', contactKind: 'email', contact: 'maman@example.org', detail: 'arrival', lang: 'fr' }], 'Visite'), ann.tokens.accessToken);
    expect(e.status).toBe(201);
    await settle();
    const m = sent.email.filter((x) => x.to === 'maman@example.org').at(-1)!;
    expect(m.subject).toBe('Ann Traveller souhaite partager un voyage avec vous');
    expect(m.body).toContain('Si vous ne connaissez pas Ann, ignorez ce message');
    expect(m.body).toMatch(/\/c\/[A-Za-z0-9_-]{20,}/);
  });

  it('does not keep a language for someone who is only given a link', async () => {
    const l = await call<TripView>('POST', '/api/trips', trip([{ kind: 'link', label: 'Neighbour', detail: 'key', lang: 'es' }], 'Neighbours'), ann.tokens.accessToken);
    expect(l.status).toBe(201);
    expect(l.json.watchers![0]!.lang).toBeNull();
  });
});
