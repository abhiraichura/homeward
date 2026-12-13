// The operator hears about unexpected errors by email, without being flooded and without anyone's data in the message.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthResponse } from '@homeward/shared';
import { Alerts } from '../src/alerts';
import { buildApp, type BuiltApp } from '../src/app';
import { loadConfig } from '../src/config';
import type { Transports } from '../src/notify/channels';

const clock = { t: Date.parse('2026-10-26T10:00:00Z'), now() { return this.t; } };
const mail: Array<{ to: string; subject: string; body: string }> = [];
const transports: Transports = {
  async expo(m) { return m.map(() => ({ ok: true })); },
  async webpush() { return { ok: true }; },
  async sms() { return { ok: true }; },
  async whatsapp() { return { ok: true }; },
  async email(to, subject, body) { mail.push({ to, subject, body }); return { ok: true }; },
};

describe('Alerts', () => {
  it('is silent without an address', () => {
    const sent: string[] = [];
    new Alerts(null, async (_t, s) => void sent.push(s)).report('x', new Error('boom'));
    expect(sent).toHaveLength(0);
  });
  it('mentions the same problem once per half hour, and never more than the daily limit', () => {
    let t = 0;
    const sent: string[] = [];
    const a = new Alerts('ops@example.org', async (_to, s) => void sent.push(s), () => t, 30 * 60_000, 3);
    a.report('GET /a', new Error('same'));
    a.report('GET /a', new Error('same'));
    expect(sent).toHaveLength(1);
    t += 31 * 60_000;
    a.report('GET /a', new Error('same'));
    expect(sent).toHaveLength(2);
    a.report('GET /b', new Error('other'));
    a.report('GET /c', new Error('third'));
    expect(sent).toHaveLength(3); // the daily limit
    t += 25 * 3600_000;
    a.report('GET /d', new Error('next day'));
    expect(sent).toHaveLength(4);
  });
});

describe('through the server', () => {
  let built: BuiltApp;
  let user: AuthResponse;
  beforeAll(async () => {
    const cfg = loadConfig({ NODE_ENV: 'test', ALERT_EMAIL: 'ops@example.org' } as any, { dataDir: ':memory:' });
    expect(cfg.alertEmail).toBe('ops@example.org');
    built = await buildApp({ cfg, clock, transports });
    const r = await built.app.inject({ method: 'POST', url: '/api/auth/signup', payload: { name: 'Err User', email: 'err@example.com', password: 'correct horse battery', ageConfirmed: true } });
    user = r.json();
  });
  afterAll(async () => { await built.close(); });

  it('emails an unexpected error with the route pattern, but nothing a person typed', async () => {
    (built.ctx.trips as any).list = () => { throw new Error('database exploded'); };
    mail.length = 0;
    const res = await built.app.inject({ method: 'GET', url: '/api/trips', headers: { authorization: `Bearer ${user.tokens.accessToken}` } });
    expect(res.statusCode).toBe(500);
    expect(res.json().error.message).not.toMatch(/exploded/); // the person is told nothing internal
    await new Promise((r) => setTimeout(r, 20));
    expect(mail).toHaveLength(1);
    expect(mail[0]!.to).toBe('ops@example.org');
    expect(mail[0]!.body).toMatch(/GET \/api\/trips/);
    expect(mail[0]!.body).toMatch(/database exploded/);
    expect(mail[0]!.body).not.toContain(user.tokens.accessToken);
    expect(mail[0]!.body).not.toContain('err@example.com');
    // the same thing again does not send another
    await built.app.inject({ method: 'GET', url: '/api/trips', headers: { authorization: `Bearer ${user.tokens.accessToken}` } });
    await new Promise((r) => setTimeout(r, 20));
    expect(mail).toHaveLength(1);
  });

  it('does not email for ordinary refusals', async () => {
    mail.length = 0;
    await built.app.inject({ method: 'GET', url: '/api/trips' }); // 401
    await built.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'nobody@example.com', password: 'x' } }); // 401
    await built.app.inject({ method: 'POST', url: '/api/auth/signup', payload: {} }); // 400
    await new Promise((r) => setTimeout(r, 20));
    expect(mail).toHaveLength(0);
  });
});
