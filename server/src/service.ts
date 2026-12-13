// Business logic for trips: creation, lifecycle, ping ingestion, engine runs, realtime publishing, notifications.

import {
  distanceM,
  callName,
  PHONE_PROBLEM,
  ROAD_MODES,
  toE164,
  type CreateTripBody,
  type LocaleCode,
  type LegInput,
  type PingInput,
  type PingResponse,
  type SosInfo,
  type TripEvent,
  type TripView,
  type Watcher,
  type WatcherInput,
} from '@homeward/shared';
import type { Config } from './config';
import type { Db } from './db';
import { evaluate } from './engine/evaluate';
import { feedRefreshSec } from './engine/modes';
import { samplingHint } from './engine/sampling';
import { cityName, msg, both } from './engine/story';
import type { LegRow, PingRow, TripRow } from './engine/types';
import type { Notifier } from './notify/dispatcher';
import type { Providers } from './providers';
import { tzOf } from './providers/geo';
import type { Hub } from './realtime';
import { circleMateIds } from './repo/circles';
import {
  activeTripIds, deleteLegAndReindex, deleteTrip, dueAutoStart, firstDepOf, getEvent, getLeg, getLegs, getTrip, getWatcher, hasPingAt, idleActiveTrips,
  insertEvent, invitesTo, isContactBlocked, listEvents, insertLeg, insertPings, insertSos, insertTrip, insertWatcher, lastPingTs, listWatchers, memberWatcher, pingCount, purgePings, recentPings,
  outsideInvitesBy, priorAgreement, resolveSos, revokeWatcher, setConsent, saveLeg, saveLegFeed, saveTrip, staleBeforeStart, touchTrip, tripsForUser, updateWatcher as repoUpdateWatcher,
  type EventRow, type WatcherRow,
} from './repo/trips';
import { getPublicUsers, getUser, purgeExpiredRefresh, type UserRow } from './repo/users';
import { purgeSecurityEvents } from './repo/security';
import { countPaidSince, purgeMessageLog } from './repo/quota';
import { buildSummary, buildView, consentOf, eventToWire, legToWire, linkViewer, resolveViewer, stateFor, tripToWire, visibleEvents, watcherToWire, type Viewer } from './serialize';
import { keyedHash } from './security';
import { DailyBudget, bad, conflict, forbidden, newId, notFound, normaliseContact, nowIso, randomToken, toIso, tooMany, type Clock } from './util';

export interface Deps {
  cfg: Config;
  db: Db;
  clock: Clock;
  hub: Hub;
  providers: Providers;
  notifier: Notifier;
}

const iso = toIso;

/** Most new text/WhatsApp/email contacts one traveller can add in a day, and most invitations one person can be sent in a day. */
const MAX_NEW_CONTACTS_PER_DAY = 10;
const MAX_INVITES_TO_ONE_PERSON_PER_DAY = 3;

export class TripService {
  private pending = new Set<Promise<unknown>>();
  constructor(readonly d: Deps) {
    this.flightBudget = new DailyBudget(d.cfg.flightCallsPerDay, () => d.clock.now());
  }

  /** Wait for background work (notifications) to finish. Used by tests and graceful shutdown. */
  async idle() {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }
  private bg(p: Promise<unknown>) {
    const q = p.catch((e) => console.error('[background]', e)).finally(() => this.pending.delete(q));
    this.pending.add(q);
  }

  // ------------------------------------------------------------------ lookups

  private ownedTrip(userId: string, tripId: string): TripRow {
    const t = getTrip(this.d.db, tripId);
    if (!t) throw notFound('Trip not found');
    if (t.travelerId !== userId) {
      if (memberWatcher(this.d.db, tripId, userId)) throw forbidden('Only the traveller can do that');
      throw notFound('Trip not found');
    }
    return t;
  }

  viewFor(userId: string, tripId: string): TripView {
    const trip = getTrip(this.d.db, tripId);
    if (!trip) throw notFound('Trip not found');
    const viewer = resolveViewer(this.d.db, trip, userId);
    if (!viewer) throw notFound('Trip not found');
    return buildView(this.d.db, this.d.cfg, tripId, viewer, this.d.clock.now())!;
  }

  list(userId: string, scope: 'current' | 'history') {
    const now = this.d.clock.now();
    return tripsForUser(this.d.db, userId, scope).map(({ trip, role }) => {
      const viewer = resolveViewer(this.d.db, trip, userId)!;
      return buildSummary(this.d.db, trip, role, viewer, now);
    });
  }

  // ----------------------------------------------------------------- creation

  private async buildLeg(tripId: string, idx: number, input: LegInput): Promise<LegRow> {
    const from = { ...input.from, tz: input.from.tz ?? tzOf(input.from.lat, input.from.lon) };
    const to = { ...input.to, tz: input.to.tz ?? tzOf(input.to.lat, input.to.lon) };
    if (input.schedDep && input.schedArr && Date.parse(input.schedArr) <= Date.parse(input.schedDep)) {
      throw bad('A leg must arrive after it departs', 'invalid_times');
    }
    const distM = distanceM(from.lat, from.lon, to.lat, to.lon);
    if (distM < 50 && input.mode !== 'other') throw bad('The start and end of a leg are the same place', 'same_place');
    let route: LegRow['route'] = null;
    if (ROAD_MODES.includes(input.mode)) {
      const r = await this.d.providers.router.route(input.mode, from, to).catch(() => null);
      if (r && r.source === 'osrm') route = { polyline: r.polyline, distanceM: r.distanceM, durationSec: r.durationSec, source: 'osrm' };
    }
    let feedKey = input.feedKey ?? null;
    let details = (input.details ?? {}) as LegRow['details'];
    if (input.mode === 'flight' && !feedKey && input.number && input.schedDep) {
      try {
        const info = await this.d.providers.flights.lookup(input.number, input.schedDep.slice(0, 10));
        if (info) {
          feedKey = info.feedKey;
          details = { ...info.details, ...details };
        }
      } catch {
        /* lookup is a convenience, never a blocker */
      }
    }
    return {
      id: newId(), tripId, idx, mode: input.mode, carrier: input.carrier ?? null, number: input.number ? input.number.toUpperCase().replace(/\s+/g, '') : null,
      from, to, schedDep: input.schedDep ?? null, schedArr: input.schedArr ?? null, estDep: null, estArr: null, actualDep: null, actualArr: null,
      status: 'scheduled', progress: 0, delayMin: 0, confidence: 0, position: null, notes: input.notes ?? null, details, feedKey, route,
      manualDep: false, manualArr: false, announcedEta: null, announcedDelayMin: 0, distM, flags: {}, feed: null, feedAt: null,
    };
  }

  async createTrip(userId: string, body: CreateTripBody): Promise<TripView> {
    const { db } = this.d;
    const user = getUser(db, userId);
    if (!user) throw notFound('User not found');
    this.assertMayContactOutsiders(user, body.watchers);
    const mates = circleMateIds(db, userId);
    const seen = new Set<string>();
    for (const w of body.watchers) {
      if (w.kind !== 'member') continue;
      if (w.userId === userId) throw bad("You don't need to add yourself", 'invalid_watcher');
      if (!mates.has(w.userId)) throw bad('You can only share with people in your circles', 'not_in_circle');
      if (seen.has(w.userId)) throw bad('Someone is listed twice', 'duplicate_watcher');
      seen.add(w.userId);
    }
    const tripId = newId();
    const legs: LegRow[] = [];
    for (let i = 0; i < body.legs.length; i++) legs.push(await this.buildLeg(tripId, i, body.legs[i]!));
    const last = legs[legs.length - 1]!;
    const now = nowIso();
    const trip: TripRow = {
      id: tripId, travelerId: userId, title: body.title?.trim() || `Trip to ${cityName(last.to)}`, status: 'planned', sharing: 'on', autoStart: body.autoStart,
      consentAt: now, startedAt: null, endedAt: null, createdAt: now, origin: legs[0]!.from, destination: last.to,
      core: { currentLegId: null, progress: 0, eta: null, lastSeen: null, battery: null, updatedAt: now, flags: {} }, sosActive: false,
      checkGraceMin: body.checkGraceMin ?? null, expectedBy: null,
    };
    const created: WatcherRow[] = [];
    db.tx(() => {
      insertTrip(db, trip, firstDepOf(legs));
      legs.forEach((l) => insertLeg(db, l));
      for (const w of body.watchers) created.push(this.insertWatcherRow(userId, tripId, w));
    });
    await this.refreshFeeds(tripId, true).catch(() => undefined);
    this.runEngine(tripId);
    if (body.startNow) {
      await this.startTrip(userId, tripId);
      // people who must agree first still need to be asked, even though the trip is already under way
      const view = this.viewFor(userId, tripId);
      const sentence = this.thirdPerson(view.state.headline, user);
      for (const w of created) if (w.contactKind && !w.consentAt) this.bg(this.d.notifier.inviteWatcher(getTrip(db, tripId)!, w, sentence));
    } else {
      // let people know a trip is planned
      const view = this.viewFor(userId, tripId);
      const sentence = this.thirdPerson(view.state.headline, user);
      for (const w of created) this.bg(this.d.notifier.inviteWatcher(getTrip(db, tripId)!, w, sentence));
      this.publish(tripId, []);
    }
    return this.viewFor(userId, tripId);
  }

  /** Convert a second-person headline ("You're driving…") into third person for people we invite. */
  private thirdPerson(headline: string, who: { name: string; prefs?: { callName?: string | null } }): string {
    const n = callName(who);
    return headline.replace(/^You're /, `${n} is `).replace(/^Your /, `${n}'s `).replace(/^You have /, `${n} has `).replace(/^You /, `${n} `);
  }

  /**
   * Email, SMS and WhatsApp go to people who never agreed to receive them from this service. Until the traveller has proved
   * they own their email address, that door stays closed, so throw-away accounts cannot be used to spam strangers or run up SMS bills.
   */
  private assertMayContactOutsiders(user: UserRow, watchers: WatcherInput[]) {
    if (user.emailVerifiedAt) return;
    if (watchers.some((w) => w.kind === 'link' && w.contactKind)) {
      throw forbidden('Confirm your email address first. After that Homeward can send updates by email, text or WhatsApp.', 'verify_email_first');
    }
  }

  private insertWatcherRow(travelerId: string, tripId: string, w: WatcherInput): WatcherRow {
    const { db, cfg, clock } = this.d;
    if (w.kind === 'member') {
      const u = getUser(db, w.userId);
      if (!u) throw bad('That person does not exist', 'invalid_watcher');
      return insertWatcher(db, { tripId, kind: 'member', userId: u.id, label: u.name, contactKind: null, contact: null, detail: w.detail, quiet: null, token: null, tz: u.prefs.timezone, contactHash: null, lang: null });
    }
    if (w.contactKind && !w.contact) throw bad('Add a phone number or email for this person', 'missing_contact');
    if (w.contact && w.contactKind === 'email' && !/^\S+@\S+\.\S+$/.test(w.contact)) throw bad('That email address does not look right', 'invalid_contact');
    // Text and WhatsApp need the full international number. A local one ("07700 900123") would fail without a sound, or reach a stranger.
    let contact = w.contact ?? null;
    if (contact && (w.contactKind === 'sms' || w.contactKind === 'whatsapp')) {
      const phone = toE164(contact, null);
      if (!phone.ok) throw bad(phone.reason === 'needs_country' ? 'Phone numbers need the country code, like +44 7700 900123.' : PHONE_PROBLEM[phone.reason], 'invalid_contact');
      contact = phone.e164;
    }
    let contactHash: string | null = null;
    let agreed = false;
    if (w.contact && w.contactKind) {
      contactHash = keyedHash(cfg.dataKey, 'contact', normaliseContact(w.contactKind, contact!));
      if (isContactBlocked(db, contactHash)) throw bad('That person has asked not to receive trip updates from Homeward.', 'recipient_blocked');
      const since = new Date(clock.now() - 24 * 3600_000).toISOString();
      this.assertCanText(travelerId, w.contactKind);
      if (outsideInvitesBy(db, travelerId, since) >= MAX_NEW_CONTACTS_PER_DAY) throw tooMany('You have added a lot of new contacts today. Please try again tomorrow.', 'too_many_invites');
      agreed = priorAgreement(db, travelerId, contactHash);
      if (!agreed && invitesTo(db, contactHash, since) >= MAX_INVITES_TO_ONE_PERSON_PER_DAY) throw tooMany('That person has already been invited several times today. Please try again tomorrow.', 'recipient_busy');
    }
    if (w.lang && !cfg.languages.includes(w.lang)) throw bad('That language is not available here.', 'language_unavailable');
    return insertWatcher(
      db,
      { tripId, kind: 'link', userId: null, label: w.label, contactKind: w.contactKind ?? null, contact, detail: w.detail, quiet: w.quiet ?? null, token: randomToken(24), tz: null, contactHash, lang: w.lang ?? null },
      { alreadyAgreed: agreed },
    );
  }

  // ---------------------------------------------------------------- lifecycle

  async startTrip(userId: string, tripId: string): Promise<TripView> {
    const trip = this.ownedTrip(userId, tripId);
    return this.activate(trip);
  }

  private async activate(trip: TripRow): Promise<TripView> {
    const { db } = this.d;
    if (trip.status === 'active') return this.viewFor(trip.travelerId, trip.id);
    if (trip.status !== 'planned') throw conflict('This trip has already ended', 'trip_ended');
    const traveler = getUser(db, trip.travelerId)!;
    const legs = getLegs(db, trip.id);
    const at = this.d.clock.now();
    trip.status = 'active';
    trip.startedAt = iso(at);
    trip.sharing = 'on';
    trip.core.flags.startedAnnounced = true;
    saveTrip(db, trip);
    const m = both(traveler, (w) => msg.tripStarted(w, trip, legs));
    const evt = insertEvent(db, trip.id, { type: 'trip_started', severity: 'info', legId: null, at, message: m.message, data: { self: m.self } });
    touchTrip(db, trip.id);
    await this.refreshFeeds(trip.id, true).catch(() => undefined);
    this.runEngine(trip.id, [], undefined, [evt]);
    return this.viewFor(trip.travelerId, trip.id);
  }

  private setSharing(userId: string, tripId: string, to: 'on' | 'paused'): TripView {
    const { db, clock } = this.d;
    const trip = this.ownedTrip(userId, tripId);
    if (trip.status !== 'active') throw conflict('Sharing can only be paused during an active trip', 'not_active');
    if (trip.sharing === to) return this.viewFor(userId, tripId);
    trip.sharing = to;
    saveTrip(db, trip);
    const traveler = getUser(db, userId)!;
    const m = both(traveler, (w) => (to === 'paused' ? msg.paused(w) : msg.resumedSharing(w)));
    const evt = insertEvent(db, tripId, { type: to === 'paused' ? 'sharing_paused' : 'sharing_resumed', severity: 'notice', legId: null, at: clock.now(), message: m.message, data: { self: m.self } });
    this.runEngine(tripId, [], undefined, [evt]);
    return this.viewFor(userId, tripId);
  }
  pauseTrip(userId: string, tripId: string) {
    return this.setSharing(userId, tripId, 'paused');
  }
  resumeTrip(userId: string, tripId: string) {
    return this.setSharing(userId, tripId, 'on');
  }

  completeTrip(userId: string, tripId: string): TripView {
    const { db, clock } = this.d;
    const trip = this.ownedTrip(userId, tripId);
    if (trip.status === 'planned') throw conflict('Start the trip first, or cancel it', 'not_active');
    if (trip.status !== 'active') return this.viewFor(userId, tripId);
    const at = iso(clock.now());
    for (const l of getLegs(db, tripId)) {
      if (l.status === 'arrived' || l.status === 'skipped') continue;
      l.status = 'arrived';
      l.manualDep = true;
      l.manualArr = true;
      l.actualDep = l.actualDep ?? at;
      l.actualArr = at;
      l.estArr = at;
      l.progress = 1;
      saveLeg(db, l);
    }
    this.runEngine(tripId);
    return this.viewFor(userId, tripId);
  }

  cancelTrip(userId: string, tripId: string): TripView {
    const { db, clock } = this.d;
    const trip = this.ownedTrip(userId, tripId);
    if (trip.status === 'completed' || trip.status === 'cancelled') return this.viewFor(userId, tripId);
    const wasPlanned = trip.status === 'planned';
    trip.status = 'cancelled';
    trip.sharing = 'ended';
    trip.endedAt = iso(clock.now());
    saveTrip(db, trip);
    const traveler = getUser(db, userId)!;
    const m = both(traveler, (w) => msg.cancelledTrip(w));
    const evt = insertEvent(db, tripId, { type: 'trip_cancelled', severity: 'warning', legId: null, at: clock.now(), message: m.message, data: { self: m.self } });
    this.afterChange(tripId, wasPlanned ? [] : [evt]);
    return this.viewFor(userId, tripId);
  }

  updateTrip(userId: string, tripId: string, patch: { title?: string; autoStart?: boolean; checkGraceMin?: number | null; expectedBy?: string | null }): TripView {
    const trip = this.ownedTrip(userId, tripId);
    if (trip.status === 'completed' || trip.status === 'cancelled') throw conflict('This trip has ended', 'trip_ended');
    if (patch.title !== undefined && patch.title.trim()) trip.title = patch.title.trim();
    if (patch.autoStart !== undefined) trip.autoStart = patch.autoStart;
    if (patch.checkGraceMin !== undefined) {
      trip.checkGraceMin = patch.checkGraceMin;
      // turning it off, or changing it, starts the check afresh
      trip.core.flags.checkAskedAt = null;
      trip.core.flags.checkAlerted = false;
      trip.core.flags.checkSnoozeUntil = null;
      trip.core.flags.checkExpectAt = null;
      if (patch.checkGraceMin === null) trip.expectedBy = null; // switching the check off forgets the time too
    }
    if (patch.expectedBy !== undefined) {
      if (patch.expectedBy !== null) {
        // Not in the past (a slip of the finger would ask "are you OK?" at once) and not weeks away (nothing could be late for that long).
        const at = Date.parse(patch.expectedBy);
        const now = this.d.clock.now();
        if (at < now - 10 * 60_000) throw bad('That time has already passed. Choose a time that is still to come.', 'expected_by_past');
        if (at > now + 14 * 86_400_000) throw bad('Choose a time within the next two weeks.', 'expected_by_far');
      }
      trip.expectedBy = patch.expectedBy;
      trip.core.flags.checkAskedAt = null;
      trip.core.flags.checkAlerted = false;
      trip.core.flags.checkSnoozeUntil = null;
    }
    saveTrip(this.d.db, trip);
    this.publish(tripId, []);
    return this.viewFor(userId, tripId);
  }

  /**
   * The traveller answers "are you OK?". Followers are told only if they had already been alerted: otherwise this is between
   * the traveller and their phone. The check then waits `againInMin` before asking again, if they still have not arrived.
   */
  checkIn(userId: string, tripId: string, againInMin: number): TripView {
    const { db, clock } = this.d;
    const trip = this.ownedTrip(userId, tripId);
    if (trip.status !== 'active') throw conflict('This trip is not under way', 'trip_not_active');
    const flags = trip.core.flags;
    const wasAlerted = !!flags.checkAlerted;
    flags.checkAskedAt = null;
    flags.checkAlerted = false;
    flags.checkSnoozeUntil = clock.now() + againInMin * 60_000;
    saveTrip(db, trip);
    const events: EventRow[] = [];
    if (wasAlerted) {
      const traveler = getUser(db, userId)!;
      const m = both(traveler, (w) => msg.checkOk(w));
      events.push(insertEvent(db, tripId, { type: 'check_ok', severity: 'notice', legId: null, at: clock.now(), message: m.message, data: { self: m.self } }));
    }
    this.afterChange(tripId, events);
    return this.viewFor(userId, tripId);
  }

  removeTrip(userId: string, tripId: string) {
    const { db, hub } = this.d;
    const trip = this.ownedTrip(userId, tripId);
    const watchers = listWatchers(db, tripId, true);
    deleteTrip(db, trip.id);
    for (const w of watchers) {
      if (w.userId) hub.sendUser(w.userId, { type: 'trip.removed', tripId });
      else hub.sendLink(w.id, 'ended', { tripId });
    }
    hub.sendUser(userId, { type: 'trip.removed', tripId });
  }

  // --------------------------------------------------------------------- legs

  private editable(userId: string, tripId: string): TripRow {
    const trip = this.ownedTrip(userId, tripId);
    if (trip.status === 'completed' || trip.status === 'cancelled') throw conflict('This trip has ended', 'trip_ended');
    return trip;
  }

  private afterLegEdit(tripId: string, force: boolean) {
    const { db } = this.d;
    const legs = getLegs(db, tripId);
    const trip = getTrip(db, tripId)!;
    const last = legs[legs.length - 1];
    if (last) {
      trip.origin = legs[0]!.from;
      trip.destination = last.to;
      saveTrip(db, trip, firstDepOf(legs));
    }
    return force ? this.refreshFeeds(tripId, true).catch(() => undefined).then(() => this.runEngine(tripId)) : Promise.resolve(this.runEngine(tripId));
  }

  async addLeg(userId: string, tripId: string, input: LegInput): Promise<TripView> {
    const { db } = this.d;
    this.editable(userId, tripId);
    const legs = getLegs(db, tripId);
    if (legs.length >= 10) throw bad('A trip can have up to 10 legs', 'too_many_legs');
    insertLeg(db, await this.buildLeg(tripId, legs.length, input));
    await this.afterLegEdit(tripId, input.mode === 'flight');
    return this.viewFor(userId, tripId);
  }

  async updateLeg(userId: string, tripId: string, legId: string, patch: Partial<LegInput>): Promise<TripView> {
    const { db } = this.d;
    this.editable(userId, tripId);
    const leg = getLeg(db, legId);
    if (!leg || leg.tripId !== tripId) throw notFound('Leg not found');
    if (leg.status === 'arrived') throw conflict('This leg is already complete', 'leg_done');
    if (leg.status === 'moving' && (patch.from || patch.mode)) throw conflict("You can't change where or how a journey started from once it is underway", 'leg_underway');
    const merged: LegInput = {
      mode: patch.mode ?? leg.mode, carrier: patch.carrier === undefined ? leg.carrier : patch.carrier, number: patch.number === undefined ? leg.number : patch.number,
      from: patch.from ?? leg.from, to: patch.to ?? leg.to, schedDep: patch.schedDep === undefined ? leg.schedDep : patch.schedDep,
      schedArr: patch.schedArr === undefined ? leg.schedArr : patch.schedArr, notes: patch.notes === undefined ? leg.notes : patch.notes,
      feedKey: patch.feedKey === undefined ? leg.feedKey : patch.feedKey, details: (patch.details ?? leg.details) as LegInput['details'],
    };
    const rebuilt = await this.buildLeg(tripId, leg.idx, merged);
    const next: LegRow = {
      ...leg, ...rebuilt, id: leg.id, idx: leg.idx, status: leg.status, actualDep: leg.actualDep, manualDep: leg.manualDep, flags: leg.flags,
      feed: patch.feedKey !== undefined || patch.number !== undefined ? null : leg.feed, feedAt: patch.number !== undefined ? null : leg.feedAt,
      announcedEta: null, route: rebuilt.route ?? leg.route,
    };
    saveLeg(db, next);
    await this.afterLegEdit(tripId, next.mode === 'flight');
    return this.viewFor(userId, tripId);
  }

  async deleteLeg(userId: string, tripId: string, legId: string): Promise<TripView> {
    const { db } = this.d;
    this.editable(userId, tripId);
    const legs = getLegs(db, tripId);
    const leg = legs.find((l) => l.id === legId);
    if (!leg) throw notFound('Leg not found');
    if (legs.length <= 1) throw bad('A trip needs at least one leg. Cancel the trip instead.', 'last_leg');
    if (leg.status === 'arrived') throw conflict('This leg is already complete', 'leg_done');
    deleteLegAndReindex(db, tripId, legId);
    await this.afterLegEdit(tripId, false);
    return this.viewFor(userId, tripId);
  }

  markLeg(userId: string, tripId: string, legId: string, what: 'depart' | 'arrive'): TripView {
    const { db, clock } = this.d;
    const trip = this.editable(userId, tripId);
    if (trip.status !== 'active') throw conflict('Start the trip first', 'not_active');
    const legs = getLegs(db, tripId);
    const leg = legs.find((l) => l.id === legId);
    if (!leg) throw notFound('Leg not found');
    const current = legs.find((l) => l.status !== 'arrived' && l.status !== 'skipped');
    if (!current || current.id !== leg.id) throw conflict('That is not the current leg', 'not_current');
    const at = iso(clock.now());
    if (what === 'depart') {
      if (leg.status === 'moving') return this.viewFor(userId, tripId);
      leg.manualDep = true;
      leg.actualDep = at;
    } else {
      leg.manualDep = true;
      leg.manualArr = true;
      leg.actualDep = leg.actualDep ?? at;
      leg.actualArr = at;
    }
    saveLeg(db, leg);
    this.runEngine(tripId);
    return this.viewFor(userId, tripId);
  }

  // ------------------------------------------------------------------- pings

  ingestPings(userId: string, tripId: string, inputs: PingInput[]): PingResponse {
    const { db, clock } = this.d;
    const trip = this.ownedTrip(userId, tripId);
    const now = clock.now();
    const viewer = resolveViewer(db, trip, userId)!;
    const legsNow = () => getLegs(db, tripId);
    if (trip.status !== 'active' || trip.sharing !== 'on') {
      const t = getTrip(db, tripId)!;
      return { accepted: 0, state: stateFor(t, legsNow(), getPublicUsers(db, [userId]).get(userId)!, viewer, now), sampling: samplingHint(t, legsNow(), t.core, now) };
    }
    const seen = new Set<number>();
    const rows: PingRow[] = inputs
      .filter((p) => p.ts <= now + 120_000 && p.ts >= now - 24 * 3600_000)
      .sort((a, b) => a.ts - b.ts)
      .filter((p) => {
        if (seen.has(p.ts) || hasPingAt(db, tripId, p.ts)) return false;
        seen.add(p.ts);
        return true;
      })
      .map((p) => ({ ts: p.ts, lat: p.lat, lon: p.lon, accuracy: p.accuracy ?? null, speed: p.speed != null && p.speed >= 0 ? p.speed : null, heading: p.heading != null && p.heading >= 0 ? p.heading : null, altitude: p.altitude ?? null, battery: p.battery ?? null }));
    if (rows.length) {
      const before = lastPingTs(db, tripId);
      insertPings(db, tripId, rows, now);
      this.runEngine(tripId, rows, Math.min(before, rows[0]!.ts - 1));
    }
    const t = getTrip(db, tripId)!;
    const legs = legsNow();
    const traveler = getPublicUsers(db, [userId]).get(userId)!;
    return { accepted: rows.length, state: stateFor(t, legs, traveler, viewer, now), sampling: samplingHint(t, legs, t.core, now) };
  }

  // ------------------------------------------------------------------ engine

  /** Evaluate one trip and persist the result. Returns the events that were created. */
  runEngine(tripId: string, newPings: PingRow[] = [], replayAfter?: number, preEvents: EventRow[] = []): { events: EventRow[] } {
    const { db, clock } = this.d;
    const now = clock.now();
    const created: EventRow[] = [...preEvents];
    db.tx(() => {
      const trip = getTrip(db, tripId);
      if (!trip) return;
      const legs = getLegs(db, tripId);
      const traveler = getUser(db, trip.travelerId);
      if (!traveler) return;
      const out = evaluate({
        now,
        trip,
        legs,
        pings: recentPings(db, tripId, 80),
        replayAfter: replayAfter ?? lastPingTs(db, tripId),
        traveler: { name: traveler.name, callName: traveler.prefs.callName, shareStops: traveler.prefs.shareStops },
        hour12: traveler.prefs.hour12,
        everPinged: pingCount(db, tripId) > 0,
      });
      out.legs.forEach((l) => saveLeg(db, l));
      trip.status = out.trip.status;
      trip.sharing = out.trip.sharing;
      trip.endedAt = out.trip.endedAt;
      trip.core = out.trip.core;
      saveTrip(db, trip);
      for (const e of out.events) created.push(insertEvent(db, tripId, e));
      if (newPings.length) touchTrip(db, tripId);
    });
    this.afterChange(tripId, created);
    return { events: created };
  }

  private afterChange(tripId: string, events: EventRow[]) {
    this.publish(tripId, events);
    if (events.length) {
      const trip = getTrip(this.d.db, tripId);
      if (trip) this.bg(this.d.notifier.dispatch(trip, getLegs(this.d.db, tripId), events));
    }
  }

  /** Push the latest state to everyone currently connected. */
  publish(tripId: string, events: EventRow[]) {
    const { db, cfg, hub, clock } = this.d;
    const trip = getTrip(db, tripId);
    if (!trip) return;
    const now = clock.now();
    const legs = getLegs(db, tripId);
    const watchers = listWatchers(db, tripId);
    const audience = new Set<string>([trip.travelerId, ...watchers.map((w) => w.userId).filter(Boolean) as string[]]);
    const traveler = getPublicUsers(db, [trip.travelerId]).get(trip.travelerId)!;
    for (const uid of audience) {
      if (!hub.hasUser(uid)) continue;
      const viewer = resolveViewer(db, trip, uid);
      if (!viewer) continue;
      const hide = (viewer.role === 'traveler' ? 'all' : viewer.watcher?.detail) === 'arrival';
      hub.sendUser(uid, { type: 'trip.updated', tripId, trip: tripToWire(trip), state: stateFor(trip, legs, traveler, viewer, now), legs: legs.map((l) => legToWire(l, hide)) });
      for (const e of visibleEvents(events, viewer)) hub.sendUser(uid, { type: 'trip.event', tripId, event: eventToWire(e, viewer) });
    }
    for (const w of watchers) {
      if (w.kind !== 'link' || !hub.hasLink(w.id)) continue;
      hub.sendLink(w.id, 'view', buildView(db, cfg, tripId, linkViewer(w), now));
    }
  }

  // ------------------------------------------------------------------- feeds

  private readonly flightBudget: DailyBudget;
  private budgetWarned = false;

  async refreshFeeds(tripId: string, force = false): Promise<boolean> {
    const { db, clock, providers } = this.d;
    const trip = getTrip(db, tripId);
    if (!trip || trip.status === 'completed' || trip.status === 'cancelled') return false;
    const now = clock.now();
    let changed = false;
    for (const leg of getLegs(db, tripId)) {
      if (leg.mode !== 'flight' || (!leg.number && !leg.feedKey)) continue;
      if (leg.status === 'arrived' || leg.status === 'cancelled' || leg.status === 'skipped') continue;
      const dep = Date.parse(leg.estDep ?? leg.schedDep ?? '') || now;
      if (trip.status === 'planned' && dep - now > 24 * 3600_000) continue;
      const interval = feedRefreshSec(dep - now, leg.status === 'moving') * 1000;
      if (!force && leg.feedAt && now - Date.parse(leg.feedAt) < interval) continue;
      if (!force) {
        if (!this.flightBudget.take()) {
          if (!this.budgetWarned) console.warn(`[flights] daily limit of ${this.d.cfg.flightCallsPerDay} automatic lookups reached; flight status refreshes pause until midnight UTC`);
          this.budgetWarned = true;
          continue;
        }
        this.budgetWarned = false;
      }
      const snap = await providers.flights.snapshot({ number: leg.number, feedKey: leg.feedKey, schedDep: leg.schedDep, from: leg.from, to: leg.to, moving: leg.status === 'moving' }).catch(() => null);
      saveLegFeed(db, leg.id, snap ?? leg.feed, iso(now));
      if (snap) changed = true;
    }
    return changed;
  }

  /** Periodic work: auto-start, feed refresh, time-based evaluation, expiry, retention. */
  async tick(): Promise<void> {
    const { db, clock, cfg } = this.d;
    const now = clock.now();
    for (const t of dueAutoStart(db, iso(now + 3 * 3600_000))) {
      try {
        await this.activate(t);
      } catch (e) {
        console.error('[autostart]', e);
      }
    }
    for (const id of activeTripIds(db)) {
      try {
        await this.refreshFeeds(id);
        this.runEngine(id);
      } catch (e) {
        console.error('[tick]', id, e);
      }
    }
    // planned trips that never started
    for (const t of staleBeforeStart(db, iso(now - 24 * 3600_000))) {
      t.status = 'cancelled';
      t.sharing = 'ended';
      t.endedAt = iso(now);
      saveTrip(db, t);
      this.publish(t.id, []);
    }
    // active trips nobody has touched for a long time
    for (const t of idleActiveTrips(db, iso(now - 18 * 3600_000))) {
      const legs = getLegs(db, t.id);
      const lastArr = Math.max(...legs.map((l) => Date.parse(l.estArr ?? l.schedArr ?? '') || 0));
      if (lastArr && now - lastArr < 12 * 3600_000) continue;
      t.status = 'completed';
      t.sharing = 'ended';
      t.endedAt = iso(now);
      saveTrip(db, t);
      this.publish(t.id, []);
    }
    if (Math.floor(now / 3600_000) !== this.lastHour) {
      this.lastHour = Math.floor(now / 3600_000);
      purgePings(db, iso(now - cfg.retentionDays * 86400_000));
      purgeExpiredRefresh(db);
      purgeSecurityEvents(db, iso(now - 180 * 86400_000));
      purgeMessageLog(db, iso(now - 3 * 86400_000));
      this.d.providers.upstream.purgeCache();
    }
  }
  private lastHour = -1;

  // ---------------------------------------------------------------- watchers

  travelerName(userId: string): string {
    return getUser(this.d.db, userId)?.name ?? 'Someone';
  }

  /** What the traveller's family calls them. */
  travelerCall(userId: string): string | null {
    const u = getUser(this.d.db, userId);
    return u ? callName(u) : null;
  }

  /** The person who was texted, WhatsApped or emailed said yes or stopped. */
  recipientAnswered(w: WatcherRow, answer: 'accept' | 'stop') {
    const { db } = this.d;
    setConsent(db, w, answer);
    const trip = getTrip(db, w.tripId);
    if (!trip) return;
    if (answer === 'accept' && trip.status !== 'completed' && trip.status !== 'cancelled') {
      const fresh = getWatcher(db, w.id);
      const traveler = getUser(db, trip.travelerId);
      if (fresh && traveler) {
        const view = this.viewFor(trip.travelerId, trip.id);
        this.bg(this.d.notifier.inviteWatcher(trip, fresh, this.thirdPerson(view.state.headline, traveler)));
      }
    }
    this.publish(w.tripId, []);
  }

  /** Texts and WhatsApp cost money, so a traveller who has used the day's allowance cannot add more people that way. Email, links and the app are free. */
  private assertCanText(travelerId: string, kind: string | null) {
    const { db, cfg, clock } = this.d;
    if ((kind !== 'sms' && kind !== 'whatsapp') || cfg.messagesPerDay <= 0) return;
    if (countPaidSince(db, travelerId, new Date(clock.now() - 24 * 3600_000).toISOString()) >= cfg.messagesPerDay) {
      throw tooMany('You have reached today’s limit for texts and WhatsApp messages. Share a link or add them by email instead, or try again tomorrow. Everyone you already added still gets updates in the app or by link.', 'message_cap');
    }
  }

  /** The traveller asks again (for example the first message was missed). At most once an hour. */
  resendInvite(userId: string, tripId: string, watcherId: string): Watcher {
    const { db, cfg, clock } = this.d;
    const trip = this.editable(userId, tripId);
    const w = getWatcher(db, watcherId);
    if (!w || w.tripId !== tripId || w.revokedAt) throw notFound('Watcher not found');
    if (consentOf(w) !== 'waiting') throw conflict('This person has already answered.', 'already_answered');
    if (w.inviteSentAt && clock.now() - Date.parse(w.inviteSentAt) < 3600_000) throw tooMany('You asked a moment ago. Please wait an hour before asking again.', 'too_soon');
    if (w.contactHash && invitesTo(db, w.contactHash, new Date(clock.now() - 24 * 3600_000).toISOString()) >= MAX_INVITES_TO_ONE_PERSON_PER_DAY) throw tooMany('That person has already been asked several times today.', 'recipient_busy');
    this.assertCanText(userId, w.contactKind);
    const view = this.viewFor(userId, tripId);
    this.bg(this.d.notifier.inviteWatcher(trip, w, this.thirdPerson(view.state.headline, getUser(db, userId)!)).then(() => this.publish(tripId, [])));
    return watcherToWire(getWatcher(db, watcherId)!, cfg, true, getPublicUsers(db, []));
  }

  addWatcher(userId: string, tripId: string, input: WatcherInput): Watcher {
    const { db, cfg } = this.d;
    const trip = this.editable(userId, tripId);
    this.assertMayContactOutsiders(getUser(db, userId)!, [input]);
    if (listWatchers(db, tripId).length >= 25) throw bad('You can share a trip with up to 25 people', 'too_many_watchers');
    if (input.kind === 'member') {
      if (input.userId === userId) throw bad("You don't need to add yourself", 'invalid_watcher');
      if (!circleMateIds(db, userId).has(input.userId)) throw bad('You can only share with people in your circles', 'not_in_circle');
      if (memberWatcher(db, tripId, input.userId)) throw conflict('That person can already follow this trip', 'duplicate_watcher');
    }
    const w = this.insertWatcherRow(userId, tripId, input);
    const view = buildView(db, cfg, tripId, resolveViewer(db, trip, userId)!, this.d.clock.now())!;
    const sentence = this.thirdPerson(view.state.headline, getUser(db, userId)!);
    this.bg(this.d.notifier.inviteWatcher(trip, w, sentence));
    this.publish(tripId, []);
    const users = getPublicUsers(db, w.userId ? [w.userId] : []);
    return watcherToWire(w, cfg, true, users);
  }

  updateWatcher(userId: string, tripId: string, watcherId: string, patch: { detail?: string; quiet?: { from: string; to: string } | null; label?: string; lang?: LocaleCode | null }): Watcher {
    const { db, cfg } = this.d;
    this.ownedTrip(userId, tripId);
    const w = getWatcher(db, watcherId);
    if (!w || w.tripId !== tripId || w.revokedAt) throw notFound('Watcher not found');
    if (patch.lang && !cfg.languages.includes(patch.lang)) throw bad('That language is not available here.', 'language_unavailable');
    const next = repoUpdateWatcher(db, watcherId, patch)!;
    this.publish(tripId, []);
    return watcherToWire(next, cfg, true, getPublicUsers(db, next.userId ? [next.userId] : []));
  }

  removeWatcher(userId: string, tripId: string, watcherId: string) {
    const { db, hub } = this.d;
    this.ownedTrip(userId, tripId);
    const w = getWatcher(db, watcherId);
    if (!w || w.tripId !== tripId) throw notFound('Watcher not found');
    revokeWatcher(db, watcherId);
    if (w.userId) hub.sendUser(w.userId, { type: 'trip.removed', tripId });
    hub.sendLink(w.id, 'ended', { tripId });
  }

  /** A person who follows a trip stops following it. The traveller is not told; they simply see one fewer follower. */
  leaveTrip(userId: string, tripId: string) {
    const { db, hub } = this.d;
    const w = memberWatcher(db, tripId, userId);
    if (!w) throw notFound('You are not following this trip');
    revokeWatcher(db, w.id);
    hub.sendUser(userId, { type: 'trip.removed', tripId });
  }

  // --------------------------------------------------------------- sos & notes

  sos(userId: string, tripId: string, body: { lat?: number | null; lon?: number | null; message?: string | null }): SosInfo {
    const { db, clock } = this.d;
    const trip = this.ownedTrip(userId, tripId);
    if (trip.status !== 'active') throw conflict('SOS is available while a trip is in progress. If you are in danger, call your local emergency number.', 'not_active');
    const last = recentPings(db, tripId, 1)[0];
    const lat = body.lat ?? last?.lat ?? null;
    const lon = body.lon ?? last?.lon ?? null;
    const row = insertSos(db, tripId, lat, lon, body.message ?? null);
    trip.sosActive = true;
    saveTrip(db, trip);
    const traveler = getUser(db, userId)!;
    const m = both(traveler, (w) => msg.sos(w, body.message ?? null));
    const evt = insertEvent(db, tripId, { type: 'sos', severity: 'urgent', legId: null, at: clock.now(), message: m.message, data: { self: m.self, lat, lon } });
    this.afterChange(tripId, [evt]);
    return { id: row.id, at: row.at, lat: row.lat, lon: row.lon, message: row.message, resolvedAt: null };
  }

  resolveSos(userId: string, tripId: string) {
    const { db, clock } = this.d;
    const trip = this.ownedTrip(userId, tripId);
    if (!trip.sosActive) return;
    resolveSos(db, tripId);
    trip.sosActive = false;
    saveTrip(db, trip);
    const traveler = getUser(db, userId)!;
    const m = both(traveler, (w) => msg.sosResolved(w));
    const evt = insertEvent(db, tripId, { type: 'sos_resolved', severity: 'notice', legId: null, at: clock.now(), message: m.message, data: { self: m.self } });
    this.afterChange(tripId, [evt]);
  }

  postNote(userId: string, tripId: string, text: string): TripEvent {
    const { db, clock } = this.d;
    const trip = this.ownedTrip(userId, tripId);
    if (trip.status !== 'active' && trip.status !== 'planned') throw conflict('This trip has ended', 'trip_ended');
    const traveler = getUser(db, userId)!;
    const m = both(traveler, (w) => msg.note(w, text));
    const evt = insertEvent(db, tripId, { type: 'note', severity: 'info', legId: null, at: clock.now(), message: m.message, data: { self: m.self, text } });
    this.afterChange(tripId, [evt]);
    return eventToWire(getEvent(db, evt.id)!, resolveViewer(db, trip, userId)!);
  }

  eventsFor(userId: string, tripId: string, before?: string): TripEvent[] {
    const { db } = this.d;
    const trip = getTrip(db, tripId);
    if (!trip) throw notFound('Trip not found');
    const viewer = resolveViewer(db, trip, userId);
    if (!viewer) throw notFound('Trip not found');
    return visibleEvents(listEvents(db, tripId, { limit: 50, before }), viewer).map((e) => eventToWire(e, viewer));
  }
}

export type { Viewer };
