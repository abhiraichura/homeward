import { ChangePasswordSchema, DeleteAccountSchema, RegisterDeviceSchema, UpdateMeSchema, type DataExport } from '@homeward/shared';
import { listCircles } from '../repo/circles';
import { allPings, getLegs, listEvents, listSos, listWatchers, pingCount, tripsForUser } from '../repo/trips';
import { listSecurityEvents } from '../repo/security';
import { getUser, listDevices, removeDevice, revokeAllRefresh, toDeviceWire, toUser, updateUser, upsertDevice, deleteUser } from '../repo/users';
import { eventToWire, legToWire, resolveViewer, tripToWire } from '../serialize';
import { bad, notFound, hashPassword, nowIso } from '../util';
import { authGuard, type Register } from './context';
import { assertPasswordNotBreached, checkSecondFactor, notifyOwner, record, reauth } from './security';

export const meRoutes: Register = (app, ctx) => {
  const { db } = ctx;
  const guard = { preHandler: authGuard(ctx) };

  app.get('/api/me', guard, async (req) => ({ user: toUser(getUser(db, req.userId)!) }));

  app.patch('/api/me', guard, async (req) => {
    const body = UpdateMeSchema.parse(req.body);
    const u = updateUser(db, req.userId, { name: body.name, phone: body.phone, prefs: body.prefs });
    return { user: toUser(u!) };
  });

  app.post('/api/me/password', { ...guard, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const body = ChangePasswordSchema.parse(req.body);
    const u = getUser(db, req.userId)!;
    await reauth(ctx, u, body.currentPassword);
    await assertPasswordNotBreached(ctx, body.newPassword);
    updateUser(db, u.id, { passHash: await hashPassword(body.newPassword) });
    // every other device is signed out; this one keeps going with a fresh session
    revokeAllRefresh(db, u.id);
    record(ctx, u.id, 'password_changed', req);
    notifyOwner(ctx, u, 'Your Homeward password was changed', 'The password for your Homeward account was just changed.');
    return { ok: true, tokens: await ctx.auth.issue(u.id) };
  });

  app.delete('/api/me', { ...guard, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    const body = DeleteAccountSchema.parse(req.body);
    const u = getUser(db, req.userId)!;
    await reauth(ctx, u, body.password);
    if (u.twoFactor && !checkSecondFactor(ctx, u.id, body.code ?? '')) throw bad('Enter a code from your authenticator app (or a recovery code) to delete the account.', 'invalid_code');
    // everything (trips, pings, watchers, circles you own, devices, sessions) is removed by cascade
    deleteUser(db, u.id);
    return { ok: true };
  });

  app.get('/api/me/export', { ...guard, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req): Promise<DataExport> => {
    const u = getUser(db, req.userId)!;
    const trips = [...tripsForUser(db, u.id, 'current'), ...tripsForUser(db, u.id, 'history')].filter((t) => t.role === 'traveler');
    return {
      exportedAt: nowIso(),
      about:
        'Everything Homeward stores about you: your profile, circles, devices, sign-in activity, and every trip you shared with its legs, events, location points, the people you chose to tell, and SOS alerts. ' +
        'It leaves out passwords, security secrets and push tokens, and it does not include trips of other people that you only follow. Detailed location points are deleted automatically after the retention period.',
      user: toUser(u),
      circles: listCircles(db, u.id),
      devices: listDevices(db, u.id).map(toDeviceWire),
      securityEvents: listSecurityEvents(db, u.id, 500),
      trips: trips.map(({ trip }) => {
        const viewer = resolveViewer(db, trip, u.id)!;
        return {
          trip: tripToWire(trip),
          legs: getLegs(db, trip.id).map((l) => legToWire(l, false)),
          events: listEvents(db, trip.id, { limit: 1000 }).map((e) => eventToWire(e, viewer)),
          pings: allPings(db, trip.id).map((p) => ({ at: p.ts, lat: p.lat, lon: p.lon, accuracyM: p.accuracy, speedMps: p.speed, heading: p.heading, altitudeM: p.altitude, battery: p.battery })),
          pingCount: pingCount(db, trip.id),
          watchers: listWatchers(db, trip.id, true).map((w) => ({ label: w.label, kind: w.kind, contactKind: w.contactKind, contact: w.contact, detail: w.detail, addedAt: w.createdAt, revokedAt: w.revokedAt })),
          sos: listSos(db, trip.id).map((s) => ({ at: s.at, lat: s.lat, lon: s.lon, message: s.message, resolvedAt: s.resolvedAt })),
        };
      }),
    };
  });

  app.get('/api/me/devices', guard, async (req) => ({ devices: listDevices(db, req.userId).map(toDeviceWire) }));

  app.post('/api/me/devices', { ...guard, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = RegisterDeviceSchema.parse(req.body);
    if (body.kind === 'expo' && !/^(Expo|Exponent)PushToken\[.+\]$/.test(body.token)) throw bad('That does not look like an Expo push token', 'invalid_token');
    if (body.kind === 'webpush') {
      try {
        const sub = JSON.parse(body.token);
        if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) throw new Error('incomplete');
        if (!/^https:\/\//.test(sub.endpoint)) throw new Error('not https');
      } catch {
        throw bad('That is not a valid web push subscription', 'invalid_token');
      }
    }
    return reply.status(201).send({ device: toDeviceWire(upsertDevice(db, req.userId, body.platform, body.kind, body.token)) });
  });

  app.delete('/api/me/devices/:id', guard, async (req) => {
    const { id } = req.params as { id: string };
    if (!removeDevice(db, req.userId, id).changes) throw notFound('Device not found');
    return { ok: true };
  });

  app.post('/api/me/devices/test', { ...guard, config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
    const sent = await ctx.notifier.sendTest(req.userId);
    return { sent };
  });
};
