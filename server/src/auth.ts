import { SignJWT, jwtVerify } from 'jose';
import type { AuthTokens } from '@homeward/shared';
import type { Config } from './config';
import type { Db } from './db';
import { insertRefresh } from './repo/users';
import { randomToken, toIso, unauthorized, type Clock } from './util';

export class Auth {
  private key: Uint8Array;
  constructor(
    private cfg: Config,
    private db: Db,
    private clock: Clock,
  ) {
    this.key = new TextEncoder().encode(cfg.jwtSecret);
  }

  async issue(userId: string): Promise<AuthTokens> {
    const nowMs = this.clock.now();
    const exp = Math.floor(nowMs / 1000) + this.cfg.accessTtlSec;
    const accessToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuer('homeward')
      .setIssuedAt(Math.floor(nowMs / 1000))
      .setExpirationTime(exp)
      .sign(this.key);
    const refreshToken = randomToken(32);
    insertRefresh(this.db, userId, refreshToken, toIso(nowMs + this.cfg.refreshTtlDays * 86400_000));
    return { accessToken, refreshToken, accessExpiresAt: toIso(exp * 1000) };
  }

  /**
   * A short-lived proof that the password was correct, exchanged together with a second-step code for real tokens.
   * It has its own issuer, so it can never be used as an access token.
   */
  async issueChallenge(userId: string): Promise<string> {
    const nowS = Math.floor(this.clock.now() / 1000);
    return new SignJWT({ purpose: 'mfa' }).setProtectedHeader({ alg: 'HS256' }).setSubject(userId).setIssuer('homeward-mfa').setIssuedAt(nowS).setExpirationTime(nowS + 300).sign(this.key);
  }

  async verifyChallenge(token: string): Promise<string> {
    try {
      const { payload } = await jwtVerify(token, this.key, { issuer: 'homeward-mfa', algorithms: ['HS256'], currentDate: new Date(this.clock.now()) });
      if (!payload.sub || payload.purpose !== 'mfa') throw new Error('bad challenge');
      return payload.sub;
    } catch {
      throw unauthorized('That sign-in took too long. Please start again.', 'challenge_expired');
    }
  }

  /** Returns the user id and token expiry (epoch seconds) or throws 401. */
  async verify(token: string): Promise<{ userId: string; exp: number }> {
    try {
      const { payload } = await jwtVerify(token, this.key, { issuer: 'homeward', algorithms: ['HS256'], currentDate: new Date(this.clock.now()) });
      if (!payload.sub) throw new Error('no subject');
      return { userId: payload.sub, exp: payload.exp ?? 0 };
    } catch (e) {
      const expired = (e as { code?: string }).code === 'ERR_JWT_EXPIRED';
      throw unauthorized(expired ? 'Your session expired' : 'Please sign in', expired ? 'token_expired' : 'unauthorized');
    }
  }
}
