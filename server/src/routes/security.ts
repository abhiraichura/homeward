import type { FastifyRequest } from 'fastify';
import {
  CodeSchema, EmailVerifySchema, PasswordAndCodeSchema, PasswordOnlySchema,
  type SecurityEventKind, type SecurityOverview, type TwoFactorSetup,
} from '@homeward/shared';
import {
  addSecurityEvent, bumpEmailAttempts, clearEmailCode, countRecoveryCodes, deleteTotp, enableTotp, getEmailCode, getTotp, listSecurityEvents,
  markEmailVerified, replaceRecoveryCodes, savePendingTotp, setEmailCode, setTotpStep, spendRecoveryCode,
} from '../repo/security';
import { getUser, revokeAllRefresh, toUser, type UserRow } from '../repo/users';
import {
  base32Decode, base32Encode, hashEquals, isBreachedPassword, keyedHash, newRecoveryCodes, newTotpSecret, normalizeRecovery, otpauthUri, seal, unseal, verifyTotp,
} from '../security';
import { HttpError, bad, conflict, numericCode, tooMany, unauthorized, verifyPassword } from '../util';
import { authGuard, type Ctx, type Register } from './context';

// ------------------------------------------------------------------ helpers shared with the sign-in routes

export function record(ctx: Ctx, userId: string, kind: SecurityEventKind, req: Pick<FastifyRequest, 'ip' | 'headers'>) {
  try {
    addSecurityEvent(ctx.db, userId, kind, req.ip ?? null, String(req.headers['user-agent'] ?? '') || null);
  } catch {
    /* the log must never break the request */
  }
}

/** Tell the account owner about a sensitive change, by email, so a takeover cannot go unnoticed. Best effort. */
export function notifyOwner(ctx: Ctx, user: Pick<UserRow, 'email'>, subject: string, text: string) {
  void ctx.transports.email(user.email, subject, `${text}\n\nIf this was not you, change your password now and turn on two-step verification.`).catch(() => undefined);
}

/** Refuses passwords that appear in known breaches. Only a 5-character hash prefix is ever sent. */
export async function assertPasswordNotBreached(ctx: Ctx, password: string) {
  if (!ctx.cfg.pwnedCheck) return;
  if (await isBreachedPassword(password, (u, i) => ctx.fetchFn(u, i as RequestInit))) {
    throw bad('That password has appeared in a known data breach. Please choose a different one.', 'password_breached');
  }
}

function waitText(sec: number) {
  const m = Math.max(1, Math.ceil(sec / 60));
  return `${m} minute${m === 1 ? '' : 's'}`;
}

/** Re-asks for the password inside a signed-in session, with its own brake against guessing. */
export async function reauth(ctx: Ctx, user: UserRow, password: string) {
  const wait = ctx.throttles.reauth.retryAfter(user.id);
  if (wait > 0) throw tooMany(`Too many wrong passwords. Try again in ${waitText(wait)}.`);
  if (!(await verifyPassword(password, user.passHash))) {
    ctx.throttles.reauth.fail(user.id);
    throw unauthorized('Your password is incorrect', 'invalid_credentials');
  }
  ctx.throttles.reauth.clear(user.id);
}

export type SecondFactor = 'totp' | 'recovery';

/**
 * Checks a 6-digit authenticator code, or a recovery code. Wrong guesses count against the account, a used
 * authenticator code cannot be used again, and a recovery code works exactly once.
 */
export function checkSecondFactor(ctx: Ctx, userId: string, rawCode: string): SecondFactor | null {
  const wait = ctx.throttles.mfa.retryAfter(userId);
  if (wait > 0) throw tooMany(`Too many wrong codes. Try again in ${waitText(wait)}.`);
  const row = getTotp(ctx.db, userId);
  if (!row?.enabledAt) return null;
  const code = rawCode.replace(/\s/g, '');
  let result: SecondFactor | null = null;
  if (/^\d{6}$/.test(code)) {
    const secret = base32Decode(unseal(ctx.cfg.dataKey, row.secretEnc, userId));
    const step = verifyTotp(secret, code, ctx.clock.now(), row.lastStep);
    if (step !== null && setTotpStep(ctx.db, userId, step).changes === 1) result = 'totp';
  } else if (normalizeRecovery(code).length === 10) {
    if (spendRecoveryCode(ctx.db, userId, keyedHash(ctx.cfg.dataKey, 'recovery', normalizeRecovery(code)))) result = 'recovery';
  }
  if (result) ctx.throttles.mfa.clear(userId);
  else ctx.throttles.mfa.fail(userId);
  return result;
}

export async function sendVerificationCode(ctx: Ctx, user: UserRow): Promise<void> {
  const code = numericCode(6);
  setEmailCode(ctx.db, user.id, keyedHash(ctx.cfg.dataKey, `email:${user.id}`, code), 15);
  await ctx.transports.email(user.email, 'Confirm your Homeward email', `Your Homeward confirmation code is ${code}. It expires in 15 minutes.\n\nIf you did not create a Homeward account, you can ignore this email.`);
}

const invalidCode = () => new HttpError(400, 'invalid_code', 'That code is not right. Check the time on your phone and use the newest code.');

// ------------------------------------------------------------------ routes

export const securityRoutes: Register = (app, ctx) => {
  const { db, cfg } = ctx;
  const guard = { preHandler: authGuard(ctx) };
  const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });
  const me = (req: FastifyRequest) => getUser(db, req.userId)!;

  app.get('/api/me/security', guard, async (req): Promise<SecurityOverview> => {
    const u = me(req);
    return {
      emailVerified: !!u.emailVerifiedAt,
      twoFactor: { enabled: u.twoFactor, recoveryCodesLeft: u.twoFactor ? countRecoveryCodes(db, u.id) : 0 },
      events: listSecurityEvents(db, u.id, 30),
    };
  });

  // ---- two-step verification

  app.post('/api/me/2fa/setup', { ...guard, ...limit(8) }, async (req): Promise<TwoFactorSetup> => {
    const { password } = PasswordOnlySchema.parse(req.body);
    const u = me(req);
    await reauth(ctx, u, password);
    if (u.twoFactor) throw conflict('Two-step verification is already on.', 'already_enabled');
    const secret = newTotpSecret();
    savePendingTotp(db, u.id, seal(cfg.dataKey, base32Encode(secret), u.id));
    return { secret: base32Encode(secret), uri: otpauthUri('Homeward', u.email, secret) };
  });

  app.post('/api/me/2fa/enable', { ...guard, ...limit(10) }, async (req) => {
    const { code } = CodeSchema.parse(req.body);
    const u = me(req);
    const wait = ctx.throttles.mfa.retryAfter(u.id);
    if (wait > 0) throw tooMany(`Too many wrong codes. Try again in ${waitText(wait)}.`);
    const row = getTotp(db, u.id);
    if (!row || row.enabledAt) throw bad('Start the set-up again.', 'no_setup');
    const step = verifyTotp(base32Decode(unseal(cfg.dataKey, row.secretEnc, u.id)), code, ctx.clock.now(), 0);
    if (step === null) {
      ctx.throttles.mfa.fail(u.id);
      throw invalidCode();
    }
    ctx.throttles.mfa.clear(u.id);
    enableTotp(db, u.id, step);
    const codes = newRecoveryCodes(10);
    replaceRecoveryCodes(db, u.id, codes.map((c) => keyedHash(cfg.dataKey, 'recovery', normalizeRecovery(c))));
    record(ctx, u.id, 'twofactor_enabled', req);
    notifyOwner(ctx, u, 'Two-step verification is on', 'Two-step verification was turned on for your Homeward account.');
    return { recoveryCodes: codes, user: toUser(me(req)) };
  });

  app.post('/api/me/2fa/disable', { ...guard, ...limit(8) }, async (req) => {
    const { password, code } = PasswordAndCodeSchema.parse(req.body);
    const u = me(req);
    await reauth(ctx, u, password);
    if (!u.twoFactor) throw bad('Two-step verification is not on.', 'not_enabled');
    if (!checkSecondFactor(ctx, u.id, code)) throw invalidCode();
    deleteTotp(db, u.id);
    record(ctx, u.id, 'twofactor_disabled', req);
    notifyOwner(ctx, u, 'Two-step verification was turned off', 'Two-step verification was turned off for your Homeward account.');
    return { user: toUser(me(req)) };
  });

  app.post('/api/me/2fa/recovery-codes', { ...guard, ...limit(6) }, async (req) => {
    const { password, code } = PasswordAndCodeSchema.parse(req.body);
    const u = me(req);
    await reauth(ctx, u, password);
    if (!u.twoFactor) throw bad('Turn on two-step verification first.', 'not_enabled');
    if (!checkSecondFactor(ctx, u.id, code)) throw invalidCode();
    const codes = newRecoveryCodes(10);
    replaceRecoveryCodes(db, u.id, codes.map((c) => keyedHash(cfg.dataKey, 'recovery', normalizeRecovery(c))));
    record(ctx, u.id, 'recovery_codes_created', req);
    return { recoveryCodes: codes };
  });

  // ---- email confirmation

  app.post('/api/me/email/send', { ...guard, ...limit(5) }, async (req) => {
    const u = me(req);
    if (u.emailVerifiedAt) return { ok: true, alreadyVerified: true };
    const prev = getEmailCode(db, u.id);
    if (prev && Date.now() - Date.parse(prev.sentAt) < 30_000) throw tooMany('A code was just sent. Please wait half a minute before asking for another.', 'too_soon');
    await sendVerificationCode(ctx, u);
    return { ok: true, alreadyVerified: false };
  });

  app.post('/api/me/email/verify', { ...guard, ...limit(10) }, async (req) => {
    const { code } = EmailVerifySchema.parse(req.body);
    const u = me(req);
    if (u.emailVerifiedAt) return { user: toUser(u) };
    const row = getEmailCode(db, u.id);
    if (!row || Date.parse(row.expiresAt) < Date.now() || row.attempts >= 5) throw invalidCode();
    if (!hashEquals(row.codeHash, keyedHash(cfg.dataKey, `email:${u.id}`, code))) {
      bumpEmailAttempts(db, u.id);
      throw invalidCode();
    }
    markEmailVerified(db, u.id);
    clearEmailCode(db, u.id);
    record(ctx, u.id, 'email_verified', req);
    return { user: toUser(me(req)) };
  });

  // ---- sessions

  app.post('/api/me/sessions/revoke-all', { ...guard, ...limit(6) }, async (req) => {
    const u = me(req);
    revokeAllRefresh(db, u.id);
    record(ctx, u.id, 'sessions_revoked', req);
    return { ok: true };
  });
};
