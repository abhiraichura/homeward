import { ForgotSchema, LoginSchema, RefreshSchema, ResetSchema, SignupSchema, TwoFactorLoginSchema, type AuthResponse, type TwoFactorRequired } from '@homeward/shared';
import {
  bumpResetAttempts, clearResetCode, createUser, findRefresh, getResetCode, getUser, getUserByEmail, resetHash, revokeAllRefresh, revokeRefresh, setResetCode, toUser, updateUser,
} from '../repo/users';
import { markEmailVerified } from '../repo/security';
import { HttpError, bad, conflict, dummyPasswordHash, forbidden, hashPassword, numericCode, passwordNeedsRehash, tooMany, unauthorized, verifyPassword } from '../util';
import type { Register } from './context';
import { assertPasswordNotBreached, checkSecondFactor, notifyOwner, record, sendVerificationCode } from './security';

export const authRoutes: Register = (app, ctx) => {
  const { cfg, db, auth, throttles } = ctx;
  /** Said only to someone who has just proved they know the password, so it does not tell a stranger which emails have accounts. */
  const suspended = () =>
    forbidden(`This account has been suspended${cfg.supportContact ? `. If you think that is a mistake, contact ${cfg.supportContact}` : '. If you think that is a mistake, contact whoever runs this service'}.`, 'account_suspended');
  const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });
  const minutes = (sec: number) => Math.max(1, Math.ceil(sec / 60));

  app.post('/api/auth/signup', limit(10), async (req, reply) => {
    if (!cfg.registration) throw forbidden('Sign-ups are closed on this server', 'registration_closed');
    const body = SignupSchema.parse(req.body);
    if (getUserByEmail(db, body.email)) throw conflict('An account with this email already exists. Try signing in.', 'email_taken');
    await assertPasswordNotBreached(ctx, body.password);
    const user = createUser(db, { email: body.email, name: body.name, passHash: await hashPassword(body.password), timezone: body.timezone ?? null });
    record(ctx, user.id, 'signup', req);
    void sendVerificationCode(ctx, user).catch(() => undefined); // a mail problem must not stop someone joining
    const tokens = await auth.issue(user.id);
    const res: AuthResponse = { user: toUser(getUser(db, user.id)!), tokens };
    return reply.status(201).send(res);
  });

  app.post('/api/auth/login', limit(10), async (req): Promise<AuthResponse | TwoFactorRequired> => {
    const body = LoginSchema.parse(req.body);
    const wait = throttles.login.retryAfter(body.email);
    if (wait > 0) {
      throw tooMany(`Too many failed attempts. Try again in ${minutes(wait)} minute${minutes(wait) === 1 ? '' : 's'}, or reset your password.`);
    }
    const user = getUserByEmail(db, body.email);
    const ok = await verifyPassword(body.password, user?.passHash ?? (await dummyPasswordHash()));
    if (!user || !ok) {
      throttles.login.fail(body.email);
      if (user) record(ctx, user.id, 'login_failed', req);
      throw unauthorized('Email or password is incorrect', 'invalid_credentials');
    }
    throttles.login.clear(body.email);
    if (user.suspendedAt) throw suspended();
    // hashes made with weaker settings are upgraded the moment we hold the real password
    if (passwordNeedsRehash(user.passHash)) updateUser(db, user.id, { passHash: await hashPassword(body.password) });
    if (user.twoFactor) return { twoFactorRequired: true, challenge: await auth.issueChallenge(user.id) };
    record(ctx, user.id, 'login', req);
    return { user: toUser(user), tokens: await auth.issue(user.id) };
  });

  app.post('/api/auth/login/2fa', limit(10), async (req): Promise<AuthResponse> => {
    const body = TwoFactorLoginSchema.parse(req.body);
    const userId = await auth.verifyChallenge(body.challenge);
    const user = getUser(db, userId);
    if (!user || !user.twoFactor) throw unauthorized('Please sign in again', 'challenge_expired');
    if (user.suspendedAt) throw suspended();
    const how = checkSecondFactor(ctx, userId, body.code);
    if (!how) {
      record(ctx, userId, 'login_2fa_failed', req);
      throw new HttpError(401, 'invalid_code', 'That code is not right. Use the newest code from your authenticator app, or a recovery code.');
    }
    record(ctx, userId, 'login', req);
    if (how === 'recovery') {
      record(ctx, userId, 'recovery_code_used', req);
      notifyOwner(ctx, user, 'A recovery code was used', 'A recovery code was used to sign in to your Homeward account. Each recovery code works only once.');
    }
    return { user: toUser(user), tokens: await auth.issue(userId) };
  });

  app.post('/api/auth/refresh', limit(60), async (req) => {
    const { refreshToken } = RefreshSchema.parse(req.body);
    const row = findRefresh(db, refreshToken);
    if (!row) throw unauthorized('Please sign in again', 'invalid_refresh');
    if (row.revoked_at) {
      // Signed out on purpose (sign-out, password change, "sign out everywhere"): that device is simply told to sign in again.
      // It must not take the person's other, healthy sessions down with it.
      if (!row.replaced_by) throw unauthorized('Please sign in again', 'invalid_refresh');
      // Replaying a token that was *just* rotated is what happens when the app and its background
      // location task refresh at the same moment, so allow that for a few seconds. Later replays look like theft.
      const justRotated = !!row.replaced_by && Date.now() - Date.parse(row.revoked_at) < cfg.refreshGraceSec * 1000;
      if (!justRotated) {
        revokeAllRefresh(db, row.user_id);
        record(ctx, row.user_id, 'token_reuse', req);
        throw unauthorized('Please sign in again', 'token_reuse');
      }
    } else if (Date.parse(row.expires_at) < Date.now()) {
      throw unauthorized('Please sign in again', 'invalid_refresh');
    }
    const owner = getUser(db, row.user_id);
    if (!owner || owner.suspendedAt) throw unauthorized('Please sign in again', 'invalid_refresh');
    const tokens = await auth.issue(row.user_id);
    const next = findRefresh(db, tokens.refreshToken)!;
    if (!row.revoked_at) revokeRefresh(db, row.id, next.id);
    return { tokens };
  });

  app.post('/api/auth/logout', limit(60), async (req) => {
    const { refreshToken } = RefreshSchema.parse(req.body);
    const row = findRefresh(db, refreshToken);
    if (row) revokeRefresh(db, row.id);
    return { ok: true };
  });

  app.post('/api/auth/forgot', limit(5), async (req) => {
    const { email } = ForgotSchema.parse(req.body);
    const user = getUserByEmail(db, email);
    if (user) {
      const code = numericCode(6);
      setResetCode(db, email, code);
      await ctx.transports.email(email, 'Your Homeward reset code', `Your Homeward password reset code is ${code}. It expires in 15 minutes.\n\nIf you didn't ask for this, you can ignore this email.`);
    }
    return { ok: true }; // never reveal whether the account exists
  });

  app.post('/api/auth/reset', limit(10), async (req) => {
    const body = ResetSchema.parse(req.body);
    const row = getResetCode(db, body.email);
    const invalid = new HttpError(400, 'invalid_code', 'That code is not valid or has expired');
    if (!row || Date.parse(row.expires_at) < Date.now() || row.attempts >= 5) throw invalid;
    if (row.code_hash !== resetHash(body.email, body.code)) {
      bumpResetAttempts(db, body.email);
      throw invalid;
    }
    const user = getUserByEmail(db, body.email);
    if (!user) throw invalid;
    await assertPasswordNotBreached(ctx, body.newPassword);
    updateUser(db, user.id, { passHash: await hashPassword(body.newPassword) });
    revokeAllRefresh(db, user.id);
    clearResetCode(db, body.email);
    markEmailVerified(db, user.id); // the code went to that inbox, so they own it
    throttles.login.clear(body.email);
    record(ctx, user.id, 'password_reset', req);
    notifyOwner(ctx, user, 'Your Homeward password was reset', 'The password for your Homeward account was just reset with an emailed code.');
    return { ok: true };
  });
  void bad;
};
