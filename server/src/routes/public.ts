// Unauthenticated routes: public config, health, the family watcher link (page, JSON, live stream, push, leave) and the map embed.

import { createReadStream, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import type { PublicConfig } from '@homeward/shared';
import { getTrip, getWatcherByToken, hasConsent, revokeWatcher, setWatcherPush, touchWatcher, type WatcherRow } from '../repo/trips';
import { buildView, linkViewer } from '../serialize';
import { VERSION, APP_NAME } from '../version';
import { embedMapPage, messagePage, safetyPage, watcherPage } from '../web/pages';
import { type Ctx, type Register } from './context';

const TOKEN_RE = /^[A-Za-z0-9_-]{16,100}$/;

type LinkLookup = { ok: true; watcher: WatcherRow } | { ok: false; status: 404 | 410 };

export function lookupLink(ctx: Ctx, token: string): LinkLookup {
  if (!TOKEN_RE.test(token)) return { ok: false, status: 404 };
  const w = getWatcherByToken(ctx.db, token);
  if (!w || w.kind !== 'link') return { ok: false, status: 404 };
  if (w.revokedAt) return { ok: false, status: 410 };
  // a person who is texted or emailed gets the live page only after saying yes, so a mistyped number shows a stranger nothing
  if (!hasConsent(w)) return { ok: false, status: w.declinedAt ? 410 : 404 };
  const trip = getTrip(ctx.db, w.tripId);
  if (!trip) return { ok: false, status: 404 };
  if (trip.endedAt && ctx.clock.now() - Date.parse(trip.endedAt) > ctx.cfg.linkGraceHours * 3_600_000) return { ok: false, status: 410 };
  return { ok: true, watcher: w };
}

const PushSubSchema = z.object({
  subscription: z.object({
    endpoint: z.string().url().max(1000).refine((u) => u.startsWith('https://'), 'must be https'),
    expirationTime: z.number().nullish(),
    keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(10).max(100) }),
  }),
});

const noStore = (reply: FastifyReply) =>
  reply.header('cache-control', 'no-store').header('x-robots-tag', 'noindex, nofollow, noarchive').header('referrer-policy', 'no-referrer');

export const publicRoutes: Register = (app, ctx) => {
  const { cfg, db, hub, providers, clock } = ctx;

  app.get('/api/config', async (): Promise<PublicConfig> => ({
    name: APP_NAME,
    version: VERSION,
    features: {
      webPushKey: cfg.vapid?.publicKey ?? null,
      expoPush: true,
      sms: !!cfg.twilio?.smsFrom,
      whatsapp: !!cfg.twilio?.whatsappFrom,
      email: !!cfg.smtp,
      flightLookup: providers.flights.lookupName,
      liveFlights: providers.flights.live,
      discovery: true,
      registration: cfg.registration,
    },
    tileUrl: cfg.tileUrl,
    tileAttribution: cfg.tileAttribution,
    watcherBase: `${cfg.publicUrl}/w`,
    languages: cfg.languages,
    demo: cfg.demo,
  }));

  // For anyone who got a message they did not expect, or who fears being followed: readable with no account and no app.
  app.get('/safety', async (_req, reply) => reply.type('text/html; charset=utf-8').header('cache-control', 'public, max-age=3600').send(safetyPage(ctx.cfg)));

  app.get('/healthz', async () => ({ ok: true, version: VERSION, time: new Date(clock.now()).toISOString(), realtime: hub.stats() }));

  // ---------------------------------------------------------------- watcher link
  app.get('/w/sw.js', async (_req, reply) => {
    const file = join(ctx.publicDir, 'sw.js');
    if (!existsSync(file)) return reply.status(404).send('');
    return reply.header('content-type', 'text/javascript; charset=utf-8').header('service-worker-allowed', '/w/').header('cache-control', 'no-cache').send(createReadStream(file));
  });

  app.get('/w/:token', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const token = (req.params as { token: string }).token;
    noStore(reply);
    const r = lookupLink(ctx, token);
    if (!r.ok) {
      return reply
        .status(r.status)
        .type('text/html; charset=utf-8')
        .send(
          r.status === 410
            ? messagePage('This link is no longer active', 'The person sharing this trip has turned it off, or the trip ended a while ago.')
            : messagePage('Link not found', 'Check that you copied the whole link. Ask the person who sent it to share it again.'),
        );
    }
    touchWatcher(db, r.watcher.id);
    const view = buildView(db, cfg, r.watcher.tripId, linkViewer(r.watcher), clock.now())!;
    return reply.type('text/html; charset=utf-8').send(watcherPage(cfg, token, view, r.watcher.id));
  });

  app.get('/w/:token/state.json', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    noStore(reply);
    const r = lookupLink(ctx, (req.params as { token: string }).token);
    if (!r.ok) return reply.status(r.status).send({ error: { code: r.status === 410 ? 'gone' : 'not_found', message: 'Link is not active' } });
    return buildView(db, cfg, r.watcher.tripId, linkViewer(r.watcher), clock.now());
  });

  app.get('/w/:token/stream', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const r = lookupLink(ctx, (req.params as { token: string }).token);
    if (!r.ok) return reply.status(r.status).send({ error: { code: r.status === 410 ? 'gone' : 'not_found', message: 'Link is not active' } });
    const w = r.watcher;
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex, nofollow',
      'referrer-policy': 'no-referrer',
    });
    res.write('retry: 5000\n\n');
    const send = (event: string, data: unknown) => {
      if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    send('view', buildView(db, cfg, w.tripId, linkViewer(w), clock.now()));
    const off = hub.addLink(w.id, { send });
    const token = (req.params as { token: string }).token;
    const beat = setInterval(() => {
      // a link switched off from outside this process (the operator suspending an account) must not keep showing a location
      if (!lookupLink(ctx, token).ok) {
        send('ended', { tripId: w.tripId });
        return done();
      }
      if (!res.writableEnded) res.write(': ping\n\n');
    }, 25_000);
    const done = () => {
      clearInterval(beat);
      off();
      if (!res.writableEnded) res.end();
    };
    req.raw.on('close', done);
    req.raw.on('error', done);
  });

  app.post('/w/:token/push', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const r = lookupLink(ctx, (req.params as { token: string }).token);
    if (!r.ok) return reply.status(r.status).send({ error: { code: 'gone', message: 'Link is not active' } });
    const body = PushSubSchema.parse(req.body);
    setWatcherPush(db, r.watcher.id, JSON.stringify(body.subscription));
    return { ok: true };
  });

  app.post('/w/:token/leave', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const r = lookupLink(ctx, (req.params as { token: string }).token);
    if (!r.ok) return reply.status(r.status).send({ error: { code: 'gone', message: 'Link is not active' } });
    revokeWatcher(db, r.watcher.id);
    setWatcherPush(db, r.watcher.id, null);
    hub.sendLink(r.watcher.id, 'ended', { tripId: r.watcher.tripId });
    ctx.trips.publish(r.watcher.tripId, []);
    return { ok: true };
  });

  // ----------------------------------------------------------------- map embed
  app.get('/embed/map', async (_req, reply) => {
    return reply.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(embedMapPage(cfg));
  });
};
