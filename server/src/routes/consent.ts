// The page behind "X would like to send you updates". The person on the other end has no account, so the secret in the link
// is their only credential. It can only answer yes, stop, or block; it never shows location.
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { DEFAULT_LOCALE, isLocale, pickLocale, type LocaleCode } from '@homeward/shared';
import { blockContact, getTrip, getWatcherByConsentToken, setWatcherLang, type WatcherRow } from '../repo/trips';
import { keyedHash } from '../security';
import { normaliseContact } from '../util';
import { consentPage, messagePage, type ConsentState } from '../web/pages';
import type { Ctx, Register } from './context';

const TOKEN_RE = /^[A-Za-z0-9_-]{16,100}$/;
const Form = z.object({ action: z.enum(['accept', 'stop', 'block']), lang: z.string().max(8).optional() });

const page = (reply: FastifyReply) =>
  reply.type('text/html; charset=utf-8').header('cache-control', 'no-store').header('x-robots-tag', 'noindex, nofollow, noarchive').header('referrer-policy', 'no-referrer');

function stateOf(ctx: Ctx, w: WatcherRow, tripEndedLongAgo: boolean): ConsentState {
  if (tripEndedLongAgo && !w.consentAt) return 'ended';
  if (w.contactHash && ctx.db.get('SELECT 1 FROM contact_blocks WHERE hash=?', w.contactHash)) return 'blocked';
  if (w.declinedAt) return 'stopped';
  return w.consentAt ? 'accepted' : 'ask';
}

export const consentRoutes: Register = (app, ctx) => {
  const find = (token: string) => {
    if (!TOKEN_RE.test(token)) return null;
    const w = getWatcherByConsentToken(ctx.db, token);
    if (!w || w.revokedAt) return null;
    const trip = getTrip(ctx.db, w.tripId);
    return trip ? { w, trip } : null;
  };
  const notFound = (reply: FastifyReply) => page(reply).status(404).send(messagePage('Link not found', 'Check that you opened the whole link from the message. Nothing is being sent to you unless you agree.'));

  app.get('/c/:token', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const found = find((req.params as { token: string }).token);
    if (!found) return notFound(reply);
    const { w, trip } = found;
    const ended = !!trip.endedAt && ctx.clock.now() - Date.parse(trip.endedAt) > ctx.cfg.linkGraceHours * 3_600_000;
    const traveler = ctx.trips.travelerName(trip.travelerId);
    const call = ctx.trips.travelerCall(trip.travelerId);
    const state = stateOf(ctx, w, ended);
    // ?lang= (they chose it on this page) beats what the traveller chose for them, which beats what their browser asks for
    // Only languages the owner has switched on count; a language that was switched off since falls back to the next choice.
    const allowed = ctx.cfg.languages;
    const asked = (req.query as { lang?: string }).lang;
    const lang: LocaleCode = (isLocale(asked) && allowed.includes(asked) ? asked : null) ?? (w.lang && allowed.includes(w.lang) ? w.lang : null) ?? pickLocale(req.headers['accept-language'], allowed) ?? DEFAULT_LOCALE;
    return page(reply).send(consentPage((req.params as { token: string }).token, state, lang, allowed, traveler, call, trip.title, state === 'accepted' && w.token ? `${ctx.cfg.publicUrl}/w/${w.token}` : null, w.id));
  });

  app.post('/c/:token', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const token = (req.params as { token: string }).token;
    const found = find(token);
    if (!found) return notFound(reply);
    const parsed = Form.safeParse(req.body);
    if (!parsed.success) return reply.redirect(`/c/${encodeURIComponent(token)}`, 303);
    const { w } = found;
    // Remember the language they were reading, so the messages that follow use it as well.
    if (isLocale(parsed.data.lang) && ctx.cfg.languages.includes(parsed.data.lang) && parsed.data.lang !== w.lang) {
      setWatcherLang(ctx.db, w.id, parsed.data.lang);
      w.lang = parsed.data.lang;
    }
    if (parsed.data.action === 'block') {
      const hash = w.contactHash ?? (w.contact && w.contactKind ? keyedHash(ctx.cfg.dataKey, 'contact', normaliseContact(w.contactKind, w.contact)) : null);
      if (hash) blockContact(ctx.db, hash);
      ctx.trips.recipientAnswered(w, 'stop');
    } else {
      ctx.trips.recipientAnswered(w, parsed.data.action);
    }
    return reply.redirect(`/c/${encodeURIComponent(token)}`, 303);
  });
};
