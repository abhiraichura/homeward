// Plain-language wording for headlines and alerts. Every builder takes a `Who` so the same
// sentence can be produced for family ("Sara is on the train") and for the traveller ("You're on the train").

import { FREEFORM_MODES, MODE_META, callName, firstName, formatClock, formatDay, formatDuration, tzLabel, minutesOfDay, type Place } from '@homeward/shared';
import type { LegRow, TripCore, TripRow } from './types';

export interface Who {
  name: string;
  /** What the family calls this person; the first word of the name when not set. */
  call?: string | null;
  self: boolean;
}

const callOf = (w: Who) => w.call?.trim() || firstName(w.name);
const subj = (w: Who) => (w.self ? 'You' : callOf(w));
const be = (w: Who) => (w.self ? "You're" : `${callOf(w)} is`);
const poss = (w: Who) => (w.self ? 'Your' : `${callOf(w)}'s`);
const possLower = (w: Who) => (w.self ? 'your' : `${callOf(w)}'s`);

/** "London Heathrow Airport, Hounslow, England" → "London Heathrow". */
export function shortPlace(p: Place): string {
  if (p.iata) {
    const base = p.name.split(',')[0]!.replace(/\b(international )?airport\b/i, '').trim();
    return `${base || p.name} (${p.iata})`;
  }
  return p.name.split(',')[0]!.trim() || p.name;
}

export function cityName(p: Place): string {
  const first = p.name.split(',')[0]!.replace(/\b(international )?airport\b/i, '').trim();
  return first || p.name;
}

export interface Fmt {
  hour12?: boolean | null;
}

const t = (iso: string | null | undefined, tz: string | null | undefined, f: Fmt) => formatClock(iso, tz, f.hour12);

function legLabel(l: LegRow): string {
  const m = MODE_META[l.mode];
  if (l.mode === 'flight') return `flight${l.number ? ` ${l.number}` : ''}`;
  if (l.mode === 'train') return `train${l.number ? ` ${l.number}` : ''}`;
  if (l.mode === 'bus') return `bus${l.number ? ` ${l.number}` : ''}`;
  return m.noun;
}

export function approxDuration(minutes: number): string {
  if (minutes >= 50 && minutes <= 70) return 'an hour';
  if (minutes >= 90 && minutes < 150) return `${Math.round(minutes / 30) / 2} hours`.replace('.5 hours', ' and a half hours');
  return formatDuration(minutes);
}

/** Return the ETA as "about 16:02" in the destination's local time. */
export function aboutTime(iso: string | null, tz: string | null | undefined, f: Fmt): string {
  return `about ${t(iso, tz, f)}`;
}

// ---------------------------------------------------------------------------
// Event messages
// ---------------------------------------------------------------------------

export const msg = {
  tripStarted(w: Who, trip: TripRow, legs: LegRow[]): string {
    const last = legs[legs.length - 1];
    const dest = last ? cityName(last.to) : trip.title;
    return w.self ? `You started sharing your trip to ${dest}.` : `${subj(w)} started a trip to ${dest}. You can follow it here.`;
  },
  boarding(w: Who, l: LegRow): string {
    return `${be(w)} boarding ${l.mode === 'flight' ? 'the flight' : 'the ' + legLabel(l)} to ${cityName(l.to)}.`;
  },
  departed(w: Who, l: LegRow, f: Fmt, assumed = false): string {
    if (assumed) {
      return `${poss(w)} ${legLabel(l)} to ${cityName(l.to)} should have left ${l.schedDep ? 'at ' + t(l.schedDep, l.from.tz, f) : 'by now'} (following the schedule, no live location).`;
    }
    const eta = l.estArr ? ` Arriving ${aboutTime(l.estArr, l.to.tz, f)}.` : '';
    if (l.mode === 'flight') return `${poss(w)} flight${l.number ? ' ' + l.number : ''} took off from ${shortPlace(l.from)}.${l.estArr ? ` Landing ${aboutTime(l.estArr, l.to.tz, f)}.` : ''}`;
    if (l.mode === 'car') return `${subj(w)} set off from ${cityName(l.from)}, driving to ${cityName(l.to)}.${eta}`;
    if (l.mode === 'walk') return `${subj(w)} set off on foot to ${cityName(l.to)}.${eta}`;
    if (l.mode === 'motorbike' || l.mode === 'bicycle') return `${subj(w)} set off from ${cityName(l.from)}, ${MODE_META[l.mode].verb} to ${cityName(l.to)}.${eta}`;
    if (l.mode === 'taxi') return `${subj(w)} set off by taxi or minibus from ${cityName(l.from)} to ${cityName(l.to)}.${eta}`;
    return `${subj(w)} left ${cityName(l.from)} on the ${legLabel(l)} to ${cityName(l.to)}.${eta}`;
  },
  arrived(w: Who, l: LegRow, next: LegRow | null, f: Fmt, assumed = false): string {
    const base =
      l.mode === 'flight'
        ? `${subj(w)} ${w.self ? 'have' : 'has'} landed in ${shortPlace(l.to)}`
        : `${subj(w)} ${w.self ? 'have' : 'has'} arrived in ${cityName(l.to)}`;
    const tail = assumed ? ' (following the schedule)' : '';
    const nx = next
      ? ` Next: ${legLabel(next)} to ${cityName(next.to)}${next.estDep ?? next.schedDep ? `, leaves ${t(next.estDep ?? next.schedDep, next.from.tz, f)}` : ''}.`
      : '';
    return `${base}${tail}.${nx}`;
  },
  completed(w: Who, l: LegRow, f: Fmt, assumed = false): string {
    const at = l.actualArr ? ` at ${t(l.actualArr, l.to.tz, f)}` : '';
    const tail = assumed ? ' (following the schedule)' : '';
    if (l.mode === 'flight') return `${subj(w)} ${w.self ? 'have' : 'has'} landed in ${shortPlace(l.to)}${at}${tail}.`;
    return `${subj(w)} ${w.self ? 'have' : 'has'} arrived in ${cityName(l.to)}${at}${tail}.`;
  },
  etaChanged(w: Who, l: LegRow, from: string, to: string, f: Fmt): string {
    const diff = Math.round((Date.parse(to) - Date.parse(from)) / 60000);
    const dir = diff > 0 ? `${formatDuration(Math.abs(diff))} later` : `${formatDuration(Math.abs(diff))} earlier`;
    const verb = l.mode === 'flight' ? 'landing' : 'arriving';
    return `${poss(w)} ${verb === 'landing' ? 'flight is' : 'arrival is'} now ${dir}: ${verb} ${aboutTime(to, l.to.tz, f)} instead of ${t(from, l.to.tz, f)}.`;
  },
  delayed(w: Who, l: LegRow, delayMin: number, f: Fmt): string {
    const verb = l.mode === 'flight' ? 'landing' : 'arriving';
    return `${poss(w)} ${legLabel(l)} is running ${formatDuration(delayMin)} late, ${verb} ${aboutTime(l.estArr, l.to.tz, f)}.`;
  },
  approaching(w: Who, l: LegRow, thresholdSec: number, f: Fmt): string {
    const d = approxDuration(Math.round(thresholdSec / 60));
    const verb = l.mode === 'flight' ? `${be(w)} about ${d} from landing in` : `${be(w)} about ${d} from`;
    return `${verb} ${cityName(l.to)}, ${l.mode === 'flight' ? 'landing' : 'arriving'} ${aboutTime(l.estArr, l.to.tz, f)}.`;
  },
  stopped(w: Who, placeName: string | null): string {
    return placeName ? `${subj(w)} ${w.self ? 'have' : 'has'} stopped at ${placeName}.` : `${subj(w)} ${w.self ? 'have' : 'has'} stopped for a while.`;
  },
  resumed(w: Who): string {
    return `${be(w)} on the move again.`;
  },
  connectionRisk(w: Who, a: LegRow, b: LegRow, f: Fmt): string {
    return `Heads up: ${possLower(w)} ${legLabel(a)} arrives ${aboutTime(a.estArr, a.to.tz, f)}, which is tight for the ${legLabel(b)} to ${cityName(b.to)} at ${t(b.estDep ?? b.schedDep, b.from.tz, f)}.`;
  },
  connectionMissed(w: Who, b: LegRow, f: Fmt): string {
    return `${subj(w)} ${w.self ? 'look' : 'looks'} to have missed the ${legLabel(b)} to ${cityName(b.to)} (${t(b.estDep ?? b.schedDep, b.from.tz, f)}). ${w.self ? 'You' : 'They'}'ll need a new plan.`;
  },
  diverted(w: Who, l: LegRow): string {
    return `${poss(w)} flight${l.number ? ' ' + l.number : ''} has been diverted.`;
  },
  legCancelled(w: Who, l: LegRow): string {
    return `${poss(w)} ${legLabel(l)} to ${cityName(l.to)} was cancelled.`;
  },
  stale(w: Who, minutes: number, distToDestM: number | null, destName: string | null): string {
    const km = distToDestM != null ? Math.max(1, Math.round(distToDestM / 1000)) : null;
    const where = km != null && destName ? ` Last seen about ${km} km from ${destName}.` : '';
    return w.self
      ? `Your phone hasn't shared a location for ${formatDuration(minutes)}. Open Homeward to keep family updated.`
      : `No update from ${subj(w)}'s phone for ${formatDuration(minutes)}.${where}`;
  },
  /** Asked of the traveller only. Followers never see this (it is hidden from them), so the third-person form is a placeholder. */
  checkIn(w: Who, destName: string | null, waitMin: number): string {
    return w.self
      ? `You haven't arrived${destName ? ` in ${destName}` : ''} yet. Are you OK? Open Homeward and tap “I'm OK”. If we don't hear from you in ${waitMin} minutes, the people following you will be told.`
      : `Waiting to hear from ${subj(w)}.`;
  },
  /** Sent to everyone following, after the traveller was asked and did not answer. */
  overdue(w: Who, i: { destName: string | null; minutesSinceUpdate: number | null; distToDestM: number | null; batteryPct: number | null }): string {
    const dest = i.destName ? ` in ${i.destName}` : '';
    const km = i.distToDestM != null ? Math.max(1, Math.round(i.distToDestM / 1000)) : null;
    const seen =
      i.minutesSinceUpdate == null
        ? ` Homeward has had no location from their phone.`
        : ` Last update ${formatDuration(i.minutesSinceUpdate)} ago${km != null && i.destName ? `, about ${km} km from ${i.destName}` : ''}${i.batteryPct != null ? `, battery ${i.batteryPct}%` : ''}.`;
    return w.self
      ? `The people following you have been told you haven't arrived${dest} and haven't answered. Tap “I'm OK” to tell them you're fine.`
      : `${subj(w)} hasn't arrived${dest} and hasn't answered a check from Homeward.${seen} If you're worried, call them.`;
  },
  checkOk(w: Who): string {
    return w.self ? `Thanks. The people following you have been told you're OK.` : `${subj(w)} says they're OK.`;
  },
  lowBattery(w: Who, pct: number): string {
    return `${poss(w)} phone battery is at ${pct}%.`;
  },
  paused(w: Who): string {
    return `${subj(w)} paused sharing.`;
  },
  resumedSharing(w: Who): string {
    return `${subj(w)} resumed sharing.`;
  },
  cancelledTrip(w: Who): string {
    return `${poss(w)} trip was cancelled.`;
  },
  note(w: Who, text: string): string {
    return w.self ? `You: ${text}` : `${subj(w)}: ${text}`;
  },
  sos(w: Who, message: string | null): string {
    return w.self
      ? `SOS sent to your followers.${message ? ' ' + message : ''}`
      : `SOS from ${subj(w)}. Please try to reach ${subj(w)} now.${message ? ' ' + message : ''}`;
  },
  sosResolved(w: Who): string {
    return w.self ? 'You marked yourself as OK.' : `${subj(w)} says everything is OK.`;
  },
};

/** Build the same message for both perspectives. */
export function both(w: { name: string; callName?: string | null; prefs?: { callName?: string | null } | null }, build: (who: Who) => string): { message: string; self: string } {
  const call = callName(w);
  return { message: build({ name: w.name, call, self: false }), self: build({ name: w.name, call, self: true }) };
}

/** Append "(07:05 your time)" when the viewer lives in a different timezone from the destination. */
export function withViewerTime(
  message: string,
  data: Record<string, unknown> | null | undefined,
  viewerTz: string | null | undefined,
  f: Fmt,
): string {
  const at = data?.etaAt as string | undefined;
  const tz = data?.etaTz as string | undefined;
  if (!at || !tz || !viewerTz || viewerTz === tz) return message;
  try {
    const a = t(at, tz, f);
    const b = t(at, viewerTz, f);
    const sameDay = formatDay(at, tz) === formatDay(at, viewerTz);
    if (a === b && sameDay) return message;
    return `${message} (${b}${sameDay ? '' : ' ' + formatDay(at, viewerTz)} your time)`;
  } catch {
    return message;
  }
}

// ---------------------------------------------------------------------------
// Headline
// ---------------------------------------------------------------------------

export interface HeadlineInput {
  who: Who;
  trip: Pick<TripRow, 'status' | 'sharing' | 'title' | 'sosActive'>;
  legs: LegRow[];
  core: Pick<TripCore, 'currentLegId' | 'lastSeen' | 'eta'>;
  now: number;
  fmt: Fmt;
  liveness: 'live' | 'recent' | 'stale' | 'none';
}

export function headline(i: HeadlineInput): { headline: string; subline: string | null } {
  const { who, trip, legs, core, now, fmt } = i;
  const last = legs[legs.length - 1];
  const dest = last ? cityName(last.to) : trip.title;
  const cur = legs.find((l) => l.id === core.currentLegId) ?? null;
  const next = cur ? legs[cur.idx + 1] ?? null : null;
  const eta = core.eta;
  const delay = eta?.delayMin ?? 0;
  const delaySub = delay >= 10 ? `${formatDuration(delay)} later than planned` : delay <= -10 ? `${formatDuration(-delay)} earlier than planned` : null;
  const rangeSub =
    eta?.earliest && eta.latest && Date.parse(eta.latest) - Date.parse(eta.earliest) >= 8 * 60000 && trip.status === 'active'
      ? `Between ${t(eta.earliest, eta.tz, fmt)} and ${t(eta.latest, eta.tz, fmt)}`
      : null;

  const sos = trip.sosActive ? (who.self ? 'SOS is active. ' : `SOS from ${subj(who)}. `) : '';

  if (trip.status === 'cancelled') return { headline: `${poss(who)} trip to ${dest} was cancelled.`, subline: null };
  if (trip.status === 'completed') {
    const arr = last?.actualArr ?? eta?.at ?? null;
    return {
      headline: `${sos}${subj(who)} ${who.self ? 'arrived' : 'arrived'} in ${dest}${arr ? ` at ${t(arr, last?.to.tz, fmt)}` : ''}.`,
      subline: arr ? formatDay(arr, last?.to.tz) : null,
    };
  }
  if (trip.status === 'planned') {
    const first = legs[0];
    const when = first?.schedDep ? `${formatDay(first.schedDep, first.from.tz)}, ${t(first.schedDep, first.from.tz, fmt)}` : null;
    return {
      headline: `${poss(who)} trip to ${dest}${when ? ` is planned for ${when}` : ' is planned'}.`,
      subline: "Sharing hasn't started yet.",
    };
  }

  // active
  let h: string;
  let sub: string | null = delaySub ?? rangeSub;
  if (!cur) {
    h = `${poss(who)} trip to ${dest} is in progress.`;
  } else if (cur.status === 'cancelled') {
    h = `${poss(who)} ${legLabel(cur)} to ${cityName(cur.to)} was cancelled.`;
    sub = 'A new plan is needed.';
  } else if (cur.status === 'scheduled' || cur.status === 'boarding') {
    const dep = cur.estDep ?? cur.schedDep;
    const depTxt = dep ? ` leaves ${t(dep, cur.from.tz, fmt)}` : '';
    if (cur.mode === 'flight') {
      h =
        cur.status === 'boarding'
          ? `${be(who)} boarding the flight to ${cityName(cur.to)}.`
          : `${poss(who)} flight${cur.number ? ' ' + cur.number : ''} to ${cityName(cur.to)}${depTxt || ' is coming up'}.`;
    } else if (cur.idx > 0) {
      const prev = legs[cur.idx - 1]!;
      h = `${subj(who)} ${who.self ? 'have' : 'has'} arrived in ${cityName(prev.to)}. Next: ${legLabel(cur)} to ${cityName(cur.to)}${depTxt}.`;
    } else {
      h = dep ? `${poss(who)} ${legLabel(cur)} to ${cityName(cur.to)}${depTxt}.` : `${be(who)} about to set off for ${cityName(cur.to)}.`;
    }
    if (!sub) sub = dep && Date.parse(dep) > now ? `In ${formatDuration((Date.parse(dep) - now) / 60000)}` : null;
  } else {
    // moving
    const at = eta?.at ?? cur.estArr;
    if (cur.mode === 'flight') {
      h = `${be(who)} flying to ${cityName(cur.to)}${at ? `, landing ${aboutTime(at, cur.to.tz, fmt)}${tzNote(at, cur.to.tz)}` : ''}.`;
    } else if (FREEFORM_MODES.includes(cur.mode)) {
      h = `${be(who)} ${MODE_META[cur.mode].verb} to ${cityName(cur.to)}${at ? `, arriving ${aboutTime(at, cur.to.tz, fmt)}` : ''}.`;
    } else {
      h = `${be(who)} on the ${legLabel(cur)} to ${cityName(cur.to)}${at ? `, arriving ${aboutTime(at, cur.to.tz, fmt)}` : ''}.`;
    }
    if (next && !sub) sub = `Then ${legLabel(next)} to ${cityName(next.to)}`;
  }

  if (trip.sharing === 'paused') {
    sub = `${subj(who)} paused sharing.`;
  } else if (i.liveness === 'stale') {
    // Silence is the moment relatives worry most, and it is usually harmless. Say so, without promising it is.
    sub = who.self
      ? 'Your phone has not shared a location recently. Open Homeward to keep your family updated.'
      : `No recent update from ${subj(who)}'s phone. That is common in tunnels, in the air or with a weak signal. If you are worried, give them a call.`;
  }
  return { headline: `${sos}${h}`, subline: sub };
}

function tzNote(iso: string, tz: string | null | undefined): string {
  const l = tz ? tzLabel(iso, tz) : '';
  return l ? ` ${l}` : '';
}

export { minutesOfDay };
