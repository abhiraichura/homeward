import { CheckInSchema, CreateTripSchema, LegInputSchema, NoteSchema, PingBatchSchema, SosSchema, UpdateLegSchema, UpdateTripSchema, UpdateWatcherSchema, WatcherInputSchema } from '@homeward/shared';
import { authGuard, type Register } from './context';

export const tripRoutes: Register = (app, ctx) => {
  const guard = { preHandler: authGuard(ctx) };
  const svc = ctx.trips;
  const id = (req: { params: unknown }) => (req.params as { id: string }).id;

  app.get('/api/trips', guard, async (req) => {
    const scope = (req.query as { scope?: string }).scope === 'history' ? 'history' : 'current';
    return { trips: svc.list(req.userId, scope) };
  });

  app.post('/api/trips', { ...guard, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = CreateTripSchema.parse(req.body);
    return reply.status(201).send(await svc.createTrip(req.userId, body));
  });

  app.get('/api/trips/:id', guard, async (req) => svc.viewFor(req.userId, id(req)));
  app.patch('/api/trips/:id', guard, async (req) => svc.updateTrip(req.userId, id(req), UpdateTripSchema.parse(req.body)));
  app.delete('/api/trips/:id', guard, async (req) => {
    svc.removeTrip(req.userId, id(req));
    return { ok: true };
  });

  app.post('/api/trips/:id/start', guard, async (req) => svc.startTrip(req.userId, id(req)));
  app.post('/api/trips/:id/pause', guard, async (req) => svc.pauseTrip(req.userId, id(req)));
  app.post('/api/trips/:id/resume', guard, async (req) => svc.resumeTrip(req.userId, id(req)));
  app.post('/api/trips/:id/complete', guard, async (req) => svc.completeTrip(req.userId, id(req)));
  app.post('/api/trips/:id/check', guard, async (req) => svc.checkIn(req.userId, id(req), CheckInSchema.parse(req.body ?? {}).againInMin));
  app.post('/api/trips/:id/cancel', guard, async (req) => svc.cancelTrip(req.userId, id(req)));

  app.post('/api/trips/:id/legs', guard, async (req, reply) => reply.status(201).send(await svc.addLeg(req.userId, id(req), LegInputSchema.parse(req.body))));
  app.patch('/api/trips/:id/legs/:legId', guard, async (req) => svc.updateLeg(req.userId, id(req), (req.params as { legId: string }).legId, UpdateLegSchema.parse(req.body)));
  app.delete('/api/trips/:id/legs/:legId', guard, async (req) => svc.deleteLeg(req.userId, id(req), (req.params as { legId: string }).legId));
  app.post('/api/trips/:id/legs/:legId/depart', guard, async (req) => svc.markLeg(req.userId, id(req), (req.params as { legId: string }).legId, 'depart'));
  app.post('/api/trips/:id/legs/:legId/arrive', guard, async (req) => svc.markLeg(req.userId, id(req), (req.params as { legId: string }).legId, 'arrive'));

  app.post('/api/trips/:id/pings', { ...guard, config: { rateLimit: { max: 240, timeWindow: '1 minute' } }, bodyLimit: 512 * 1024 }, async (req) => {
    const { pings } = PingBatchSchema.parse(req.body);
    return svc.ingestPings(req.userId, id(req), pings);
  });

  app.get('/api/trips/:id/events', guard, async (req) => ({ events: svc.eventsFor(req.userId, id(req), (req.query as { before?: string }).before) }));

  app.post('/api/trips/:id/watchers', guard, async (req, reply) => reply.status(201).send({ watcher: svc.addWatcher(req.userId, id(req), WatcherInputSchema.parse(req.body)) }));
  app.patch('/api/trips/:id/watchers/:wid', guard, async (req) => ({
    watcher: svc.updateWatcher(req.userId, id(req), (req.params as { wid: string }).wid, UpdateWatcherSchema.parse(req.body)),
  }));
  app.post('/api/trips/:id/watchers/:wid/resend', { ...guard, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => ({
    watcher: svc.resendInvite(req.userId, id(req), (req.params as { wid: string }).wid),
  }));
  app.delete('/api/trips/:id/watchers/:wid', guard, async (req) => {
    svc.removeWatcher(req.userId, id(req), (req.params as { wid: string }).wid);
    return { ok: true };
  });

  app.post('/api/trips/:id/leave', guard, async (req) => {
    svc.leaveTrip(req.userId, id(req));
    return { ok: true };
  });

  app.post('/api/trips/:id/sos', { ...guard, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => reply.status(201).send({ sos: svc.sos(req.userId, id(req), SosSchema.parse(req.body ?? {})) }));
  app.post('/api/trips/:id/sos/resolve', guard, async (req) => {
    svc.resolveSos(req.userId, id(req));
    return { ok: true };
  });
  app.post('/api/trips/:id/note', { ...guard, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => reply.status(201).send({ event: svc.postNote(req.userId, id(req), NoteSchema.parse(req.body).text) }));
};
