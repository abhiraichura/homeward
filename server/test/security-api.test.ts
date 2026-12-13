import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthResponse, SecurityOverview } from '@homeward/shared';
import { buildApp, type BuiltApp } from '../src/app';
import { loadConfig } from '../src/config';
import type { Transports } from '../src/notify/channels';
import { base32Decode, totpCode } from '../src/security';

const clock = { t: Date.parse('2026-10-26T10:00:00Z'), now() { return this.t; } };
const sent = { email: [] as Array<{ to: string; subject: string; body: string }> };
const transports: Transports = {
  async expo(m) { return m.map(() => ({ ok: true })); },
  async webpush() { return { ok: true }; },
  async sms() { return { ok: true }; },
  async whatsapp() { return { ok: true }; },
  async email(to, subject, body) { sent.email.push({ to, subject, body }); return { ok: true }; },
};
const BREACHED = 'Summer2020!breached';
const sha = (p: string) => createHash('sha1').update(p).digest('hex').toUpperCase();
const fetchLog: string[] = [];
const fetchFn = async (url: any) => {
  fetchLog.push(String(url));
  const prefix = String(url).split('/').pop()!;
  const body = sha(BREACHED).startsWith(prefix) ? `${sha(BREACHED).slice(5)}:51234\r\n` : '0000000000000000000000000000000000A:0\r\n';
  return new Response(body, { status: 200 });
};

let built: BuiltApp;
beforeAll(async () => {
  const cfg = loadConfig({ NODE_ENV: 'test' } as any, { dataDir: ':memory:', refreshGraceSec: 0, pwnedCheck: true });
  built = await buildApp({ cfg, clock, transports, fetchFn: fetchFn as any });
});
afterAll(async () => { await built.close(); });

async function call<T = any>(method: string, url: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const res = await built.app.inject({ method: method as any, url, payload: body as any, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });
  let json: any = null;
  try { json = res.json(); } catch { /* empty */ }
  return { status: res.statusCode, json: json as T };
}
const PW = 'correct horse battery';
async function signup(name: string, email: string, password = PW): Promise<AuthResponse> {
  const r = await call<AuthResponse>('POST', '/api/auth/signup', { name, email, password, ageConfirmed: true }, undefined, { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0 Safari/537.36' });
  expect(r.status).toBe(201);
  return r.json;
}
const lastMail = (to: string, re: RegExp) => [...sent.email].reverse().find((e) => e.to === to && re.test(e.body));
const tick = (sec: number) => { clock.t += sec * 1000; };
async function fresh(u: AuthResponse) {
  const r = await call('POST', '/api/auth/refresh', { refreshToken: u.tokens.refreshToken });
  u.tokens = r.json.tokens;
  return u.tokens.accessToken;
}

describe('email confirmation', () => {
  it('sends a code at sign-up, locks after wrong guesses, accepts the right one', async () => {
    const u = await signup('Eve Mail', 'eve@example.com');
    expect(u.user.emailVerified).toBe(false);
    const code = lastMail('eve@example.com', /confirmation code/)!.body.match(/code is (\d{6})/)![1]!;
    for (let i = 0; i < 5; i++) {
      const wrong = code === '000000' ? '111111' : '000000';
      const r = await call('POST', '/api/me/email/verify', { code: wrong }, u.tokens.accessToken);
      expect(r.status).toBe(400);
      expect(r.json.error.code).toBe('invalid_code');
    }
    // after 5 wrong tries even the right code is refused until a new one is sent
    expect((await call('POST', '/api/me/email/verify', { code }, u.tokens.accessToken)).status).toBe(400);
    expect((await call('POST', '/api/me/email/verify', { code: 'abc' }, u.tokens.accessToken)).status).toBe(400);
  });

  it('can be re-sent (not too fast) and then confirmed', async () => {
    const u = await signup('Ann Mail', 'ann@example.com');
    const tooSoon = await call('POST', '/api/me/email/send', undefined, u.tokens.accessToken);
    expect(tooSoon.status).toBe(429);
    // the code is stored with its send time in real time; wait it out by rewinding the stored send time
    (built.ctx.db as any).run("UPDATE email_codes SET sent_at='2020-01-01T00:00:00.000Z' WHERE user_id=?", u.user.id);
    expect((await call('POST', '/api/me/email/send', undefined, u.tokens.accessToken)).status).toBe(200);
    const code = lastMail('ann@example.com', /confirmation code/)!.body.match(/code is (\d{6})/)![1]!;
    const ok = await call('POST', '/api/me/email/verify', { code }, u.tokens.accessToken);
    expect(ok.status).toBe(200);
    expect(ok.json.user.emailVerified).toBe(true);
    expect((await call('POST', '/api/me/email/send', undefined, u.tokens.accessToken)).json.alreadyVerified).toBe(true);
  });

  it('resetting a password by emailed code also proves the address', async () => {
    const u = await signup('Rae Reset', 'rae@example.com');
    await call('POST', '/api/auth/forgot', { email: 'rae@example.com' });
    const code = lastMail('rae@example.com', /reset code/)!.body.match(/code is (\d{6})/)![1];
    const r = await call('POST', '/api/auth/reset', { email: 'rae@example.com', code, newPassword: 'a brand new passphrase 77' });
    expect(r.status).toBe(200);
    const me = await call('POST', '/api/auth/login', { email: 'rae@example.com', password: 'a brand new passphrase 77' });
    expect(me.json.user.emailVerified).toBe(true);
    expect(lastMail('rae@example.com', /was just reset/)).toBeTruthy(); // the owner is told
    void u;
  });
});

describe('two-step verification', () => {
  let u: AuthResponse;
  let secret: Buffer;
  let recovery: string[] = [];

  it('needs the password to start and the right code to finish', async () => {
    u = await signup('Tom Two', 'tom@example.com');
    expect((await call('POST', '/api/me/2fa/setup', { password: 'wrong wrong wrong' }, u.tokens.accessToken)).status).toBe(401);
    expect((await call('POST', '/api/me/2fa/setup', {}, u.tokens.accessToken)).status).toBe(400);
    const setup = await call('POST', '/api/me/2fa/setup', { password: PW }, u.tokens.accessToken);
    expect(setup.status).toBe(200);
    expect(setup.json.uri).toContain('otpauth://totp/Homeward');
    secret = base32Decode(setup.json.secret);
    // the secret is not stored in the clear
    const stored = (built.ctx.db as any).get('SELECT secret_enc FROM totp WHERE user_id=?', u.user.id).secret_enc as string;
    expect(stored).not.toContain(setup.json.secret);
    expect((await call('POST', '/api/me/2fa/enable', { code: '000000' }, u.tokens.accessToken)).status).toBe(400);
    const on = await call('POST', '/api/me/2fa/enable', { code: totpCode(secret, clock.now()) }, u.tokens.accessToken);
    expect(on.status).toBe(200);
    expect(on.json.recoveryCodes).toHaveLength(10);
    expect(on.json.user.twoFactor).toBe(true);
    recovery = on.json.recoveryCodes;
    expect(lastMail('tom@example.com', /turned on/)).toBeTruthy();
    expect((await call('POST', '/api/me/2fa/setup', { password: PW }, u.tokens.accessToken)).status).toBe(409);
  });

  it('sign-in now stops after the password and asks for a code', async () => {
    const r = await call('POST', '/api/auth/login', { email: 'tom@example.com', password: PW });
    expect(r.status).toBe(200);
    expect(r.json.twoFactorRequired).toBe(true);
    expect(r.json.tokens).toBeUndefined();
    expect(r.json.user).toBeUndefined();
    const challenge = r.json.challenge as string;
    // the challenge is not a session
    expect((await call('GET', '/api/me', undefined, challenge)).status).toBe(401);
    // wrong code
    expect((await call('POST', '/api/auth/login/2fa', { challenge, code: '123456' })).status).toBe(401);
    // an authenticator code that was already used (at set-up) cannot be replayed
    expect((await call('POST', '/api/auth/login/2fa', { challenge, code: totpCode(secret, clock.now()) })).status).toBe(401);
    tick(31);
    const ok = await call<AuthResponse>('POST', '/api/auth/login/2fa', { challenge, code: totpCode(secret, clock.now()) });
    expect(ok.status).toBe(200);
    expect(ok.json.user.twoFactor).toBe(true);
    expect((await call('GET', '/api/me', undefined, ok.json.tokens.accessToken)).status).toBe(200);
    // the same code cannot be used a second time
    expect((await call('POST', '/api/auth/login/2fa', { challenge, code: totpCode(secret, clock.now()) })).status).toBe(401);
    u = ok.json;
  });

  it('a recovery code works once, and the owner is told', async () => {
    const login = await call('POST', '/api/auth/login', { email: 'tom@example.com', password: PW });
    const spaced = recovery[0]!.toLowerCase().replace('-', ' ');
    const ok = await call('POST', '/api/auth/login/2fa', { challenge: login.json.challenge, code: spaced });
    expect(ok.status).toBe(200);
    expect(lastMail('tom@example.com', /recovery code was used/)).toBeTruthy();
    const again = await call('POST', '/api/auth/login', { email: 'tom@example.com', password: PW });
    expect((await call('POST', '/api/auth/login/2fa', { challenge: again.json.challenge, code: recovery[0] })).status).toBe(401);
    const ov = await call<SecurityOverview>('GET', '/api/me/security', undefined, ok.json.tokens.accessToken);
    expect(ov.json.twoFactor).toEqual({ enabled: true, recoveryCodesLeft: 9 });
    u = ok.json;
  });

  it('refuses a stolen challenge after repeated wrong codes', async () => {
    const x = await signup('Lia Lock', 'lia@example.com');
    const setup = await call('POST', '/api/me/2fa/setup', { password: PW }, x.tokens.accessToken);
    const sec = base32Decode(setup.json.secret);
    await call('POST', '/api/me/2fa/enable', { code: totpCode(sec, clock.now()) }, x.tokens.accessToken);
    const login = await call('POST', '/api/auth/login', { email: 'lia@example.com', password: PW });
    for (let i = 0; i < 6; i++) expect((await call('POST', '/api/auth/login/2fa', { challenge: login.json.challenge, code: String(100000 + i) })).status).toBe(401);
    tick(31);
    const blocked = await call('POST', '/api/auth/login/2fa', { challenge: login.json.challenge, code: totpCode(sec, clock.now()) });
    expect(blocked.status).toBe(429);
  });

  it('challenges expire', async () => {
    const login = await call('POST', '/api/auth/login', { email: 'tom@example.com', password: PW });
    tick(301);
    const r = await call('POST', '/api/auth/login/2fa', { challenge: login.json.challenge, code: totpCode(secret, clock.now()) });
    expect(r.status).toBe(401);
    expect(r.json.error.code).toBe('challenge_expired');
  });

  it('deleting the account needs a code, and turning it off needs password and code', async () => {
    const at = await fresh(u);
    const noCode = await call('DELETE', '/api/me', { password: PW }, at);
    expect(noCode.status).toBe(400);
    tick(31);
    const regen = await call('POST', '/api/me/2fa/recovery-codes', { password: PW, code: totpCode(secret, clock.now()) }, at);
    expect(regen.status).toBe(200);
    expect(regen.json.recoveryCodes).toHaveLength(10);
    expect((await call('POST', '/api/me/2fa/disable', { password: PW, code: '000000' }, at)).status).toBe(400);
    tick(31);
    const off = await call('POST', '/api/me/2fa/disable', { password: PW, code: totpCode(secret, clock.now()) }, at);
    expect(off.status).toBe(200);
    expect(off.json.user.twoFactor).toBe(false);
    expect(lastMail('tom@example.com', /turned off/)).toBeTruthy();
    const login = await call('POST', '/api/auth/login', { email: 'tom@example.com', password: PW });
    expect(login.json.tokens.accessToken).toBeTruthy();
  });
});

describe('passwords and sessions', () => {
  it('refuses a password that appears in a known breach, without sending the password anywhere', async () => {
    fetchLog.length = 0;
    const r = await call('POST', '/api/auth/signup', { name: 'Bad Pw', email: 'badpw@example.com', password: BREACHED, ageConfirmed: true });
    expect(r.status).toBe(400);
    expect(r.json.error.code).toBe('password_breached');
    expect(fetchLog.length).toBe(1);
    expect(fetchLog[0]).toMatch(/^https:\/\/api\.pwnedpasswords\.com\/range\/[0-9A-F]{5}$/);
    const ok = await signup('Good Pw', 'goodpw@example.com', 'this is a fresh, unusual phrase 4821');
    expect(ok.user.email).toBe('goodpw@example.com');
  });

  it('changing the password signs out other devices but keeps this one going, and tells the owner', async () => {
    const a = await signup('Pat Pass', 'pat@example.com');
    const other = await call<AuthResponse>('POST', '/api/auth/login', { email: 'pat@example.com', password: PW });
    expect((await call('POST', '/api/me/password', { currentPassword: 'nope nope nope', newPassword: 'another good phrase 99' }, a.tokens.accessToken)).status).toBe(401);
    expect((await call('POST', '/api/me/password', { currentPassword: PW, newPassword: BREACHED }, a.tokens.accessToken)).json.error.code).toBe('password_breached');
    const r = await call('POST', '/api/me/password', { currentPassword: PW, newPassword: 'another good phrase 99' }, a.tokens.accessToken);
    expect(r.status).toBe(200);
    expect(r.json.tokens.refreshToken).toBeTruthy();
    expect((await call('POST', '/api/auth/refresh', { refreshToken: other.json.tokens.refreshToken })).status).toBe(401);
    const again = await call('POST', '/api/auth/refresh', { refreshToken: r.json.tokens.refreshToken });
    expect(again.status).toBe(200);
    expect(lastMail('pat@example.com', /was just changed/)).toBeTruthy();
  });

  it('"sign out everywhere" ends every session', async () => {
    const a = await signup('Sid Out', 'sid@example.com');
    const b = await call<AuthResponse>('POST', '/api/auth/login', { email: 'sid@example.com', password: PW });
    expect((await call('POST', '/api/me/sessions/revoke-all', undefined, a.tokens.accessToken)).status).toBe(200);
    expect((await call('POST', '/api/auth/refresh', { refreshToken: a.tokens.refreshToken })).status).toBe(401);
    expect((await call('POST', '/api/auth/refresh', { refreshToken: b.json.tokens.refreshToken })).status).toBe(401);
  });

  it('keeps a readable activity log of sign-ins and changes, with no secrets in it', async () => {
    const a = await signup('Lou Log', 'lou@example.com');
    await call('POST', '/api/auth/login', { email: 'lou@example.com', password: 'wrong wrong wrong' });
    await call('POST', '/api/auth/login', { email: 'lou@example.com', password: PW }, undefined, { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Safari/604.1' });
    const ov = await call<SecurityOverview>('GET', '/api/me/security', undefined, a.tokens.accessToken);
    const kinds = ov.json.events.map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(['signup', 'login_failed', 'login']));
    expect(ov.json.events.find((e) => e.kind === 'signup')!.device).toBe('Chrome on macOS');
    expect(ov.json.events.find((e) => e.kind === 'login')!.device).toBe('Safari on iOS');
    expect(JSON.stringify(ov.json)).not.toContain(PW);
    expect(ov.json.emailVerified).toBe(false);
  });

  it('the account throttle protects an account but not other accounts', async () => {
    await signup('Mia Many', 'mia@example.com');
    for (let i = 0; i < 8; i++) await call('POST', '/api/auth/login', { email: 'mia@example.com', password: 'wrong wrong wrong' });
    const locked = await call('POST', '/api/auth/login', { email: 'mia@example.com', password: PW });
    expect(locked.status).toBe(429);
    expect((await call('POST', '/api/auth/login', { email: 'someone-else-xyz@example.com', password: 'whatever whatever' })).status).toBe(401);
  });
});
