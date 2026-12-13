import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Alerts } from '../alerts';
import type { Auth } from '../auth';
import type { Config } from '../config';
import type { Db } from '../db';
import type { Notifier } from '../notify/dispatcher';
import type { Transports } from '../notify/channels';
import type { Providers } from '../providers';
import type { Hub } from '../realtime';
import { getUser } from '../repo/users';
import type { TripService } from '../service';
import { unauthorized, type Clock, type LoginThrottle } from '../util';
import type { FetchFn } from '../providers/http';

declare module 'fastify' {
  interface FastifyRequest {
    userId: string;
  }
}

export interface Ctx {
  cfg: Config;
  db: Db;
  clock: Clock;
  hub: Hub;
  auth: Auth;
  providers: Providers;
  notifier: Notifier;
  transports: Transports;
  trips: TripService;
  alerts: Alerts;
  /** Directory with the server's own static files (watcher page, map, leaflet). */
  publicDir: string;
  fetchFn: FetchFn;
  /** Brakes on guessing: passwords per email address, passwords re-typed inside a session, and second-step codes. */
  throttles: { login: LoginThrottle; reauth: LoginThrottle; mfa: LoginThrottle };
}

export function authGuard(ctx: Ctx) {
  return async (req: FastifyRequest, _reply: FastifyReply) => {
    const h = req.headers.authorization;
    if (!h || !h.startsWith('Bearer ')) throw unauthorized();
    const { userId } = await ctx.auth.verify(h.slice(7));
    const u = getUser(ctx.db, userId);
    // a suspended account is treated like a signed-out one at once, even while its access token is still valid
    if (!u || u.suspendedAt) throw unauthorized('Please sign in', 'unauthorized');
    req.userId = userId;
  };
}

export type Register = (app: FastifyInstance, ctx: Ctx) => void;
