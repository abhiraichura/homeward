import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import compress from '@fastify/compress';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { Auth } from './auth';
import type { Config } from './config';
import { openDb, type Db } from './db';
import { Notifier } from './notify/dispatcher';
import { createTransports, type Transports } from './notify/channels';
import { createProviders, type FetchFn, type Providers } from './providers';
import { Hub } from './realtime';
import { authRoutes } from './routes/auth';
import { circleRoutes } from './routes/circles';
import type { Ctx } from './routes/context';
import { Alerts } from './alerts';
import { registerErrorHandling } from './routes/errors';
import { geoRoutes } from './routes/geo';
import { meRoutes } from './routes/me';
import { consentRoutes } from './routes/consent';
import { registerFormParser } from './routes/forms';
import { reportRoutes } from './routes/report';
import { publicRoutes } from './routes/public';
import { securityRoutes } from './routes/security';
import { tripRoutes } from './routes/trips';
import { wsRoutes } from './routes/ws';
import { TripService } from './service';
import { LoginThrottle, systemClock, type Clock } from './util';
import { landingPage } from './web/pages';

export interface AppOptions {
  cfg: Config;
  clock?: Clock;
  fetchFn?: FetchFn;
  /** Inject fakes in tests. */
  transports?: Transports;
  providers?: Providers;
  db?: Db;
  rateLimit?: boolean;
  logger?: boolean;
}

export interface BuiltApp {
  app: FastifyInstance;
  ctx: Ctx;
  close(): Promise<void>;
}

const here = dirname(fileURLToPath(import.meta.url));

function csp(frameAncestors: string): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss:",
    "frame-src 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors}`,
  ].join('; ');
}

/** Removes secrets that travel in URLs (watcher tokens, invite codes) before a line is logged. */
export function scrubUrl(url: string): string {
  return url.replace(/(\/w\/)[^/?#]+/, '$1[redacted]').replace(/(\/api\/invite\/)[^/?#]+/, '$1[redacted]').replace(/([?&]code=)[^&#]*/, '$1[redacted]');
}

export async function buildApp(opts: AppOptions): Promise<BuiltApp> {
  const { cfg } = opts;
  const clock = opts.clock ?? systemClock;
  const fetchFn: FetchFn = opts.fetchFn ?? ((u, i) => fetch(u, i));
  const db = opts.db ?? openDb(cfg.dbPath);
  const hub = new Hub();
  const providers = opts.providers ?? createProviders(cfg, db, clock, fetchFn);
  const transports = opts.transports ?? createTransports(cfg, db, fetchFn);
  const notifier = new Notifier(cfg, db, clock, transports);
  const trips = new TripService({ cfg, db, clock, hub, providers, notifier });
  const auth = new Auth(cfg, db, clock);
  const publicDir = resolve(here, '../public');
  const throttles = { login: new LoginThrottle(), reauth: new LoginThrottle(8, 15 * 60_000, 10 * 60_000), mfa: new LoginThrottle(6, 15 * 60_000, 10 * 60_000) };
  const alerts = new Alerts(cfg.alertEmail, (to, subject, body) => transports.email(to, subject, body), () => clock.now());
  const ctx: Ctx = { cfg, db, clock, hub, auth, providers, notifier, transports, trips, alerts, publicDir, fetchFn, throttles };

  const app = Fastify({
    logger:
      (opts.logger ?? cfg.env === 'production')
        ? {
            level: 'info',
            redact: ['req.headers.authorization'],
            serializers: {
              // watcher links and invite codes act like passwords, so they never reach the logs
              req: (r: { method: string; url: string; host?: string; ip?: string }) => ({ method: r.method, url: scrubUrl(r.url), host: r.host, remoteAddress: r.ip }),
            },
          }
        : false,
    trustProxy: cfg.trustProxy,
    bodyLimit: 256 * 1024,
    forceCloseConnections: true,
    routerOptions: { maxParamLength: 200 },
  });

  const webIndex = join(cfg.webDir, 'index.html');
  const hasWeb = existsSync(webIndex);
  registerErrorHandling(app, (_req, reply) => {
    if (hasWeb) return reply.status(200).type('text/html; charset=utf-8').header('cache-control', 'no-cache').sendFile('index.html', cfg.webDir);
    return reply.status(200).type('text/html; charset=utf-8').send(landingPage(cfg));
  }, alerts);

  await app.register(helmet, {
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    frameguard: false,
    hsts: cfg.publicUrl.startsWith('https://') ? { maxAge: 15552000 } : false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });
  // Bearer tokens, not cookies: reflecting the origin is safe and lets the web app run on another host in development.
  await app.register(cors, { origin: true, methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'], maxAge: 86400 });
  await app.register(rateLimit, {
    global: true,
    max: 900,
    timeWindow: '1 minute',
    allowList: opts.rateLimit === false || (opts.rateLimit === undefined && cfg.env === 'test') ? () => true : undefined,
  });
  await app.register(compress, { global: true, threshold: 1024, encodings: ['br', 'gzip'] });
  await app.register(websocket, { options: { maxPayload: 16 * 1024 } });

  app.addHook('onSend', async (req, reply, payload) => {
    const type = String(reply.getHeader('content-type') ?? '');
    if (type.startsWith('text/html')) {
      reply.header('content-security-policy', csp(req.url.startsWith('/embed/map') ? '*' : "'none'"));
      reply.header('permissions-policy', 'geolocation=(self), camera=(), microphone=(), payment=()');
    }
    return payload;
  });

  // The server's own static files (watcher page, map, Leaflet).
  if (existsSync(publicDir)) {
    await app.register(fastifyStatic, {
      root: publicDir,
      prefix: '/static/',
      decorateReply: false,
      cacheControl: true,
      maxAge: '1h',
      index: false,
      dotfiles: 'deny',
    });
  } else {
    console.warn(`Static files not found at ${publicDir}. Run "npm run build -w @homeward/server" first.`);
  }

  authRoutes(app, ctx);
  securityRoutes(app, ctx);
  meRoutes(app, ctx);
  circleRoutes(app, ctx);
  tripRoutes(app, ctx);
  geoRoutes(app, ctx);
  wsRoutes(app, ctx);
  publicRoutes(app, ctx);
  registerFormParser(app);
  consentRoutes(app, ctx);
  reportRoutes(app, ctx);

  // The web app (Expo web export), if it has been built.
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: cfg.webDir,
      prefix: '/',
      decorateReply: true,
      index: ['index.html'],
      dotfiles: 'deny',
      wildcard: false,
      setHeaders(res, path) {
        if (path.includes('/_expo/') || /\.[0-9a-f]{8,}\./.test(path)) res.header('cache-control', 'public, max-age=31536000, immutable');
        else if (path.endsWith('.html') || path.endsWith('/sw.js') || path.endsWith('.webmanifest')) res.header('cache-control', 'no-cache');
        else res.header('cache-control', 'public, max-age=3600');
      },
    });
  }

  await app.ready();

  return {
    app,
    ctx,
    async close() {
      await trips.idle();
      await app.close();
      db.close?.();
    },
  };
}
