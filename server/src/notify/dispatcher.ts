import { EVENT_META, callName, inQuietHours, levelIncludes, type EventType } from '@homeward/shared';
import { consentText, fillText } from '@homeward/shared/consentText';
import type { Config } from '../config';
import type { Db } from '../db';
import type { LegRow, TripRow } from '../engine/types';
import { withViewerTime } from '../engine/story';
import { getUser, listDevices, removeDevice } from '../repo/users';
import { hasConsent, listWatchers, markInviteSent, setWatcherPush, type EventRow, type WatcherRow } from '../repo/trips';
import { newId, nowIso, type Clock } from '../util';
import { capNoticeSince, countPaidSince, logPaid, type PaidChannel } from '../repo/quota';
import type { ExpoMessage, SendResult, Transports } from './channels';

/** Events that are collapsed to one per watcher per leg every 10 minutes. */
const COALESCE: EventType[] = ['eta_changed', 'delayed', 'approaching', 'stale', 'low_battery', 'stopped', 'resumed'];
const COALESCE_MS = 10 * 60_000;
/** Minor events older than this are not pushed (they are still on the timeline). */
const STALE_PUSH_MS = 15 * 60_000;
/** Events that may be sent to people through SMS/WhatsApp/email as well as push. */
const CONTACT_WORTHY: EventType[] = ['trip_started', 'leg_departed', 'leg_arrived', 'trip_completed', 'delayed', 'connection_risk', 'connection_missed', 'diverted', 'leg_cancelled', 'stale', 'sos', 'sos_resolved', 'trip_cancelled', 'overdue', 'check_ok'];
const TRAVELER_TYPES: EventType[] = ['stale', 'low_battery', 'check_in', 'overdue'];

const TITLES: Partial<Record<EventType, (n: string, legs: LegRow[]) => string>> = {
  overdue: (n) => `${n} hasn't arrived`,
  check_ok: (n) => `${n} is OK`,
  trip_started: (n) => `${n} started a trip`,
  leg_departed: (n) => `${n} is on the way`,
  leg_arrived: (n) => `${n} arrived`,
  trip_completed: (n, legs) => (legs[legs.length - 1]?.mode === 'flight' ? `${n} has landed` : `${n} has arrived`),
  delayed: () => 'Running late',
  eta_changed: () => 'Arrival time changed',
  approaching: () => 'Almost there',
  stale: (n) => `No update from ${n}`,
  low_battery: (n) => `${n}'s battery is low`,
  sos: (n) => `SOS from ${n}`,
  sos_resolved: (n) => `${n} is OK`,
  connection_risk: () => 'Connection at risk',
  connection_missed: () => 'Connection missed',
  diverted: () => 'Flight diverted',
  leg_cancelled: () => 'Cancelled',
  trip_cancelled: () => 'Trip cancelled',
  sharing_paused: (n) => `${n} paused sharing`,
  sharing_resumed: (n) => `${n} resumed sharing`,
  note: (n) => `Message from ${n}`,
};

export class Notifier {
  constructor(
    private cfg: Config,
    private db: Db,
    private clock: Clock,
    private t: Transports,
  ) {}

  /** The words for this person: their language if the owner still has it switched on, English otherwise. */
  private words(w: WatcherRow) {
    return consentText(w.lang && this.cfg.languages.includes(w.lang) ? w.lang : null);
  }

  private record(e: EventRow, w: WatcherRow | null, userId: string | null, channel: string, status: string, error?: string) {
    this.db.run(
      'INSERT INTO deliveries (id,event_id,trip_id,leg_id,watcher_id,user_id,type,severity,channel,status,error,at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      newId(), e.id, e.tripId, e.legId, w?.id ?? null, userId, e.type, e.severity, channel, status, error ?? null, nowIso(),
    );
  }

  /**
   * The one place a text or WhatsApp message leaves from. Each costs money, so a traveller gets a daily allowance (MESSAGES_PER_TRAVELLER_PER_DAY).
   * Emergency messages may use three times that: a family must hear about an SOS even on a day of many updates, but a stuck loop cannot send forever.
   * Updates in the app and on the follower page are free and are never limited.
   */
  private async paid(travelerId: string, channel: PaidChannel, to: string, text: string, urgent: boolean): Promise<SendResult> {
    const cap = this.cfg.messagesPerDay;
    if (cap > 0) {
      const since = new Date(this.clock.now() - 24 * 3600_000).toISOString();
      if (countPaidSince(this.db, travelerId, since) >= (urgent ? cap * 3 : cap)) {
        await this.capNotice(travelerId, since, cap);
        return { ok: false, error: 'daily_cap' };
      }
    }
    logPaid(this.db, travelerId, channel, this.clock.now());
    return channel === 'sms' ? this.t.sms(to, text) : this.t.whatsapp(to, text);
  }

  /** Tells the traveller, once a day, that texts have stopped, so nobody is left thinking their family was messaged. */
  private async capNotice(travelerId: string, sinceIso: string, cap: number) {
    if (capNoticeSince(this.db, travelerId, sinceIso)) return;
    logPaid(this.db, travelerId, 'cap_notice', this.clock.now());
    await this.sendPush(
      travelerId,
      { title: 'Texts paused for now', body: `You have reached the limit of ${cap} texts and WhatsApp messages in a day. People following in the app or by link still get every update, and emergency alerts still go out.`, sound: 'default', channelId: 'trip-updates', priority: 'high', data: { type: 'message_cap' } },
      { title: 'Texts paused for now', body: 'You have reached the daily limit for texts and WhatsApp messages. Followers in the app or by link still get every update.', url: this.cfg.publicUrl, tag: 'message-cap' },
    );
  }

  private recentlySent(w: WatcherRow, e: EventRow): boolean {
    const since = new Date(this.clock.now() - COALESCE_MS).toISOString();
    return !!this.db.get(
      `SELECT 1 FROM deliveries WHERE watcher_id=? AND COALESCE(leg_id,'')=COALESCE(?, '') AND type IN (${COALESCE.map(() => '?').join(',')}) AND status='sent' AND at > ?`,
      w.id, e.legId, ...COALESCE, since,
    );
  }

  private async sendPush(userId: string, msg: Omit<ExpoMessage, 'to'>, web: { title: string; body: string; url: string; tag: string }): Promise<number> {
    const devices = listDevices(this.db, userId);
    let sent = 0;
    const expo = devices.filter((d) => d.kind === 'expo');
    if (expo.length) {
      const results = await this.t.expo(expo.map((d) => ({ ...msg, to: d.token })));
      results.forEach((r, i) => {
        if (r.ok) sent++;
        if (r.gone) removeDevice(this.db, userId, expo[i]!.id);
      });
    }
    for (const d of devices.filter((x) => x.kind === 'webpush')) {
      let sub: unknown;
      try {
        sub = JSON.parse(d.token);
      } catch {
        removeDevice(this.db, userId, d.id);
        continue;
      }
      const r = await this.t.webpush(sub, JSON.stringify(web), 3600);
      if (r.ok) sent++;
      else if (r.gone) removeDevice(this.db, userId, d.id);
    }
    return sent;
  }

  /** Test notification from Settings. */
  async sendTest(userId: string): Promise<number> {
    const url = `${this.cfg.publicUrl}/`;
    return this.sendPush(
      userId,
      { title: 'Homeward', body: 'Notifications are working.', sound: 'default', channelId: 'trip-updates', priority: 'high', data: { test: true } },
      { title: 'Homeward', body: 'Notifications are working.', url, tag: 'test' },
    );
  }

  async dispatch(trip: TripRow, legs: LegRow[], events: EventRow[]): Promise<void> {
    if (!events.length) return;
    const traveler = getUser(this.db, trip.travelerId);
    if (!traveler) return;
    const name = callName(traveler);
    const watchers = listWatchers(this.db, trip.id);
    const now = this.clock.now();

    for (const e of events) {
      const age = now - Date.parse(e.at);
      const minor = COALESCE.includes(e.type) || e.type === 'leg_boarding';
      const title = (TITLES[e.type]?.(name, legs) ?? EVENT_META[e.type].label) as string;
      // an "I'm OK" after followers were alerted must get through at night too
      const urgent = e.severity === 'urgent' || e.type === 'sos' || e.type === 'check_ok';

      // 1. the traveller themselves (their phone stopped sharing, battery...)
      if (TRAVELER_TYPES.includes(e.type) && age < STALE_PUSH_MS) {
        const self = (e.data.self as string | undefined) ?? e.message;
        const body = e.type === 'low_battery' ? `Your battery is at ${e.data.pct}%. Consider charging so family can keep following.` : self;
        const selfTitle = e.type === 'stale' ? 'Homeward stopped sharing' : e.type === 'check_in' ? 'Are you OK?' : e.type === 'overdue' ? 'Your followers have been told' : 'Low battery';
        const n = await this.sendPush(
          trip.travelerId,
          { title: selfTitle, body, sound: 'default', channelId: 'trip-updates', priority: 'high', data: { tripId: trip.id, eventId: e.id, type: e.type } },
          { title: 'Homeward', body, url: `${this.cfg.publicUrl}/trip/${trip.id}`, tag: `${trip.id}:self` },
        );
        this.record(e, null, trip.travelerId, 'push', n ? 'sent' : 'no_device');
      }

      // 2. watchers (the "are you OK?" question is for the traveller alone)
      for (const w of watchers) {
        if (e.type === 'check_in') continue;
        if (!(e.type === 'sos' || e.type === 'sos_resolved' || levelIncludes(w.detail, e.type))) continue;
        if (e.type === 'low_battery' && w.detail === 'arrival') continue;
        if (minor && age > STALE_PUSH_MS) {
          this.record(e, w, w.userId, 'any', 'skipped_old');
          continue;
        }
        const viewerUser = w.userId ? getUser(this.db, w.userId) : null;
        const tz = viewerUser?.prefs.timezone ?? w.tz;
        const hour12 = viewerUser?.prefs.hour12 ?? false;
        const quiet = w.userId ? viewerUser?.prefs.quietHours ?? null : w.quiet;
        if (!urgent && e.type !== 'trip_completed' && inQuietHours(now, quiet, tz)) {
          this.record(e, w, w.userId, 'any', 'quiet_hours');
          continue;
        }
        if (COALESCE.includes(e.type) && this.recentlySent(w, e)) {
          this.record(e, w, w.userId, 'any', 'coalesced');
          continue;
        }
        let body = withViewerTime(e.message, e.data, tz, { hour12 });
        if ((e.type === 'sos') && typeof e.data.lat === 'number' && typeof e.data.lon === 'number') {
          body += ` Last location: https://www.openstreetmap.org/?mlat=${e.data.lat}&mlon=${e.data.lon}#map=16/${e.data.lat}/${e.data.lon}`;
        }
        const link = w.token ? `${this.cfg.publicUrl}/w/${w.token}` : `${this.cfg.publicUrl}/trip/${trip.id}`;

        if (w.kind === 'member' && w.userId) {
          const n = await this.sendPush(
            w.userId,
            {
              title, body, sound: 'default', channelId: 'trip-updates', priority: 'high',
              interruptionLevel: urgent ? 'time-sensitive' : 'active', data: { tripId: trip.id, eventId: e.id, type: e.type },
            },
            { title, body, url: link, tag: `${trip.id}:${e.type}` },
          );
          this.record(e, w, w.userId, 'push', n ? 'sent' : 'no_device');
        } else if (w.kind === 'link') {
          let sent = false;
          if (w.pushSub) {
            let sub: unknown = null;
            try {
              sub = JSON.parse(w.pushSub);
            } catch {
              /* ignore */
            }
            if (sub) {
              const r = await this.t.webpush(sub, JSON.stringify({ title, body, url: link, tag: `${trip.id}:${e.type}` }), 3600);
              if (r.gone) setWatcherPush(this.db, w.id, null);
              this.record(e, w, null, 'webpush', r.ok ? 'sent' : 'failed', r.error);
              sent = sent || r.ok;
            }
          }
          const wants = CONTACT_WORTHY.includes(e.type) && (e.severity !== 'info' || e.type === 'leg_departed' || e.type === 'trip_started');
          const stop = w.consentToken ? `${this.cfg.publicUrl}/c/${w.consentToken}` : null;
          if (w.contact && w.contactKind && !hasConsent(w)) {
            // never agreed, or has since said stop: nothing goes to this person
            this.record(e, w, null, w.contactKind, 'no_consent');
          } else if (w.contact && w.contactKind && wants) {
            const c = this.words(w);
            const text = `${title}: ${body}\n${c.followAlong}: ${link}${stop ? `\n${c.stopThese}: ${stop}` : ''}`;
            const r =
              w.contactKind === 'sms' || w.contactKind === 'whatsapp' ? await this.paid(traveler.id, w.contactKind, w.contact, text, urgent)
              : await this.t.email(w.contact, `${title}`, `${body}\n\n${c.followAlong}: ${link}\n\n${fillText(c.because, { name: traveler.name })}${stop ? ` ${c.stopThese}: ${stop}` : ''}`);
            this.record(e, w, null, w.contactKind, r.ok ? 'sent' : r.error === 'daily_cap' ? 'capped' : 'failed', r.error);
          } else if (!sent) {
            this.record(e, w, null, 'none', 'no_channel');
          }
        }
      }
    }
  }

  /** Tell a newly added watcher (on a trip that is already active/planned) that they can follow. */
  async inviteWatcher(trip: TripRow, w: WatcherRow, headline: string): Promise<void> {
    const traveler = getUser(this.db, trip.travelerId);
    if (!traveler) return;
    const name = callName(traveler);
    if (w.kind === 'member' && w.userId) {
      await this.sendPush(
        w.userId,
        { title: `${name} shared a trip with you`, body: headline, sound: 'default', channelId: 'trip-updates', priority: 'high', data: { tripId: trip.id, type: 'invite' } },
        { title: `${name} shared a trip with you`, body: headline, url: `${this.cfg.publicUrl}/trip/${trip.id}`, tag: `${trip.id}:invite` },
      );
      return;
    }
    if (w.kind === 'link' && w.contact && w.contactKind && w.token) {
      const stop = w.consentToken ? `${this.cfg.publicUrl}/c/${w.consentToken}` : null;
      if (!hasConsent(w)) {
        // The first and only message until they agree. It carries no location and no live link, so a mistyped number leaks nothing.
        // In the language the traveller chose for this person (English if none). The person can still change it on the page.
        const c = this.words(w);
        const v = { name: traveler.name, call: name, link: stop ?? '' };
        const ask = fillText(c.ask, v);
        if (w.contactKind === 'sms' || w.contactKind === 'whatsapp') {
          const r = await this.paid(traveler.id, w.contactKind, w.contact, ask, false);
          if (r.error === 'daily_cap') return; // nothing was sent, so do not say it was
        } else await this.t.email(w.contact, fillText(c.emailSubject, v), `${ask}\n\n${fillText(c.emailNote, v)}`);
        markInviteSent(this.db, w.id, new Date(this.clock.now()).toISOString());
        return;
      }
      // already agreed earlier (or just now): tell them how to follow
      const link = `${this.cfg.publicUrl}/w/${w.token}`;
      const c = this.words(w);
      const v = { name: traveler.name, call: name, link };
      const text = `${fillText(c.sharing, v)} ${headline}\n${c.followNoApp}: ${link}${stop ? `\n${c.stopThese}: ${stop}` : ''}`;
      if (w.contactKind === 'sms' || w.contactKind === 'whatsapp') {
        const r = await this.paid(traveler.id, w.contactKind, w.contact, text, false);
        if (r.error === 'daily_cap') return;
      } else await this.t.email(w.contact, `${traveler.name} is sharing a trip with you`, `${text}\n\nOpen the link to follow; ${name} can stop sharing at any time.`);
      markInviteSent(this.db, w.id, new Date(this.clock.now()).toISOString());
    }
  }
}
