import { describe, expect, it } from 'vitest';
import { destinationPoint, distanceM, type LatLon } from '@homeward/shared';
import { Runner, T0, drive, iso, mkLeg, ping, place } from './helpers';
import { samplingHint } from '../src/engine/sampling';

const A: LatLon = [51.5, -0.1];
const bearing = 90;
const B = destinationPoint(A[0], A[1], bearing, 40_000); // 40 km east
const from = place('London', A[0], A[1]);
const to = place('Chelmsford', B[0], B[1]);

describe('ground leg: car', () => {
  it('detects departure, tracks ETA, announces approach and completes the trip', () => {
    const r = new Runner([mkLeg(0, 'car', from, to)]);
    // at the origin, before leaving
    r.run(T0, [ping(T0, A, { speed: 0 })]);
    expect(r.leg().status).toBe('scheduled');
    // drive at 20 m/s for the whole 40 km = 2000 s
    const pings = drive(A, bearing, 20, T0 + 30_000, 2000, 25);
    let maxEtaErr = 0;
    for (const p of pings) {
      r.run(p.ts, [p]);
      const l = r.leg();
      if (l.status === 'moving' && l.estArr && p.ts > T0 + 300_000) {
        const trueArrival = T0 + 30_000 + 2000_000;
        maxEtaErr = Math.max(maxEtaErr, Math.abs(Date.parse(l.estArr) - trueArrival));
      }
    }
    expect(r.types).toContain('leg_departed');
    expect(r.types).toContain('approaching');
    expect(r.types.at(-1)).toBe('trip_completed');
    expect(r.trip.status).toBe('completed');
    expect(r.trip.sharing).toBe('ended');
    expect(r.leg().status).toBe('arrived');
    // With no route the detour factor starts at 1.25 and is calibrated from the distance driven.
    expect(maxEtaErr).toBeLessThan(7 * 60_000);
    // 30 minute approach was announced, and no "1 hour away" for a 33 minute drive
    const approach = r.events.filter((e) => e.type === 'approaching').map((e) => e.data.thresholdSec);
    expect(approach).not.toContain(3600);
    expect(approach).toContain(600);
    expect(r.trip.core.progress).toBe(1);
  });

  it('is accurate to about two minutes when the route is known', () => {
    const route = { polyline: [A, B] as LatLon[], distanceM: distanceM(A[0], A[1], B[0], B[1]), durationSec: 2000, source: 'osrm' as const };
    const r = new Runner([mkLeg(0, 'car', from, to, { route })]);
    r.run(T0, [ping(T0, A, { speed: 0 })]);
    let maxErr = 0;
    for (const p of drive(A, bearing, 20, T0 + 30_000, 2000, 25)) {
      r.run(p.ts, [p]);
      const l = r.leg();
      if (l.status === 'moving' && l.estArr) maxErr = Math.max(maxErr, Math.abs(Date.parse(l.estArr) - (T0 + 2_030_000)));
    }
    expect(maxErr).toBeLessThan(2 * 60_000);
    expect(r.trip.status).toBe('completed');
  });

  it('gives the same result when the pings arrive late in one batch', () => {
    const live = new Runner([mkLeg(0, 'car', from, to)]);
    const pings = [ping(T0, A, { speed: 0 }), ...drive(A, bearing, 20, T0 + 30_000, 2000, 25)];
    for (const p of pings) live.run(p.ts, [p]);
    const batch = new Runner([mkLeg(0, 'car', from, to)]);
    batch.run(pings.at(-1)!.ts, pings);
    expect(batch.types.filter((t) => t !== 'approaching')).toEqual(live.types.filter((t) => t !== 'approaching'));
    expect(batch.trip.status).toBe('completed');
  });

  it('reports stale once, then recovers', () => {
    const r = new Runner([mkLeg(0, 'car', from, to)]);
    for (const p of drive(A, bearing, 20, T0, 600, 30)) r.run(p.ts, [p]);
    const lastTs = T0 + 600_000;
    r.run(lastTs + 10 * 60_000);
    expect(r.types).not.toContain('stale');
    r.run(lastTs + 20 * 60_000);
    r.run(lastTs + 25 * 60_000);
    expect(r.types.filter((t) => t === 'stale')).toHaveLength(1);
    const s = r.events.find((e) => e.type === 'stale')!;
    expect(s.message).toMatch(/No update from Sara/);
    expect(s.data.self).toMatch(/Your phone hasn't shared/);
    // a new ping clears the flag, a later silence can alert again
    const p = ping(lastTs + 26 * 60_000, destinationPoint(A[0], A[1], bearing, 15000), { speed: 20 });
    r.run(p.ts, [p]);
    expect(r.trip.core.flags.staleAnnounced).toBe(false);
  });

  it('flags low battery once', () => {
    const r = new Runner([mkLeg(0, 'car', from, to)]);
    const ps = drive(A, bearing, 20, T0, 300, 30, { battery: 0.12 });
    for (const p of ps) r.run(p.ts, [p]);
    expect(r.types.filter((t) => t === 'low_battery')).toHaveLength(1);
    expect(r.events.find((e) => e.type === 'low_battery')!.message).toContain('12%');
  });

  it('notices a long stop and the restart', () => {
    const r = new Runner([mkLeg(0, 'car', from, to)]);
    const driving = drive(A, bearing, 20, T0, 600, 30);
    for (const p of driving) r.run(p.ts, [p]);
    const stopPos = destinationPoint(A[0], A[1], bearing, 20 * 600);
    let t = T0 + 600_000;
    for (let i = 1; i <= 24; i++) {
      t += 30_000;
      r.run(t, [ping(t, stopPos, { speed: 0 })]);
    }
    expect(r.types).toContain('stopped');
    const stopEvt = r.events.find((e) => e.type === 'stopped')!;
    expect(stopEvt.data.lat).toBeUndefined(); // shareStops=false: no coordinates leak
    t += 30_000;
    const moved = destinationPoint(stopPos[0], stopPos[1], bearing, 400);
    r.run(t, [ping(t, moved, { speed: 15 })]);
    expect(r.types).toContain('resumed');
  });

  it('ignores poor-accuracy fixes for transitions', () => {
    const r = new Runner([mkLeg(0, 'car', from, to)]);
    const far = destinationPoint(A[0], A[1], bearing, 5000);
    r.run(T0, [ping(T0, far, { accuracy: 900, speed: 20 })]);
    expect(r.leg().status).toBe('scheduled');
  });

  it('does not process pings while sharing is paused', () => {
    const r = new Runner([mkLeg(0, 'car', from, to)]);
    r.trip.sharing = 'paused';
    const ps = drive(A, bearing, 20, T0, 120, 30);
    r.run(ps.at(-1)!.ts, ps);
    expect(r.leg().status).toBe('scheduled');
  });
});

describe('schedule-only train (no phone data)', () => {
  it('follows the schedule and says so', () => {
    const leg = mkLeg(0, 'train', from, to, { schedDep: iso(T0 + 600_000), schedArr: iso(T0 + 4_200_000) });
    const r = new Runner([leg]);
    r.run(T0);
    expect(r.leg().estArr).toBe(iso(T0 + 4_200_000));
    r.run(T0 + 600_000 + 16 * 60_000);
    expect(r.leg().status).toBe('moving');
    const dep = r.events.find((e) => e.type === 'leg_departed')!;
    expect(dep.data.assumed).toBe(true);
    expect(dep.message).toMatch(/following the schedule/);
    r.run(T0 + 4_200_000 + 21 * 60_000);
    expect(r.trip.status).toBe('completed');
    expect(r.events.at(-1)!.message).toMatch(/following the schedule/);
  });
});

describe('flights', () => {
  const lhr = place('London Heathrow Airport', 51.47, -0.4543, { iata: 'LHR', tz: 'Europe/London' });
  const jfk = place('John F. Kennedy International Airport', 40.6413, -73.7781, { iata: 'JFK', tz: 'America/New_York' });
  const dep = T0 + 3 * 3600_000;
  const arr = dep + 8 * 3600_000;
  const base = () => mkLeg(0, 'flight', lhr, jfk, { number: 'BA117', schedDep: iso(dep), schedArr: iso(arr) });
  const snap = (over: Record<string, unknown>) => ({
    status: 'scheduled', cancelled: false, diverted: false, schedDep: iso(dep), schedArr: iso(arr), estDep: null, estArr: null,
    actualDep: null, actualArr: null, position: null, progress: null, details: {}, source: 'test', ...over,
  });

  it('walks boarding → departed → delayed → landed using feed data', () => {
    const r = new Runner([base()]);
    r.run(T0);
    expect(r.leg().status).toBe('scheduled');
    expect(r.trip.core.eta?.basis).toBe('schedule');

    r.run(dep - 30 * 60_000);
    expect(r.leg().status).toBe('boarding');
    expect(r.types).toContain('leg_boarding');

    // feed: airborne 40 min late, estimated arrival 45 min late
    r.legs[0]!.feed = snap({ status: 'airborne', actualDep: iso(dep + 40 * 60_000), estArr: iso(arr + 45 * 60_000), position: { lat: 52, lon: -10, at: iso(dep + 50 * 60_000), source: 'feed' } }) as never;
    r.run(dep + 50 * 60_000);
    expect(r.leg().status).toBe('moving');
    expect(r.leg().delayMin).toBe(45);
    expect(r.leg().position?.source).toBe('feed');
    expect(r.types).toContain('leg_departed');
    expect(r.types).toContain('delayed');
    const delayed = r.events.find((e) => e.type === 'delayed')!;
    expect(delayed.message).toMatch(/45 min late/);
    expect(r.trip.core.eta?.confidence).toBeGreaterThan(0.8);

    r.legs[0]!.feed = snap({ status: 'landed', actualDep: iso(dep + 40 * 60_000), actualArr: iso(arr + 40 * 60_000) }) as never;
    r.run(arr + 41 * 60_000);
    expect(r.trip.status).toBe('completed');
    expect(r.events.at(-1)!.type).toBe('trip_completed');
    expect(r.events.at(-1)!.message).toMatch(/landed in .*JFK/);
  });

  it('announces a cancellation and blocks the trip', () => {
    const r = new Runner([base()]);
    r.legs[0]!.feed = snap({ cancelled: true, status: 'cancelled' }) as never;
    r.run(T0);
    expect(r.leg().status).toBe('cancelled');
    expect(r.types).toEqual(['leg_cancelled']);
    r.run(T0 + 60_000);
    expect(r.types).toEqual(['leg_cancelled']); // not repeated
    expect(r.trip.status).toBe('active');
  });

  it('falls back to the phone for landing when the feed is silent', () => {
    const r = new Runner([base()]);
    r.legs[0]!.manualDep = true;
    r.legs[0]!.feed = null;
    r.run(dep + 1000);
    expect(r.leg().status).toBe('moving');
    const p = ping(arr + 10 * 60_000, [jfk.lat + 0.01, jfk.lon], { speed: 8 });
    r.run(p.ts, [p]);
    expect(r.trip.status).toBe('completed');
  });
});

describe('connections', () => {
  const lis = place('Lisbon Airport', 38.7742, -9.1342, { iata: 'LIS', tz: 'UTC' });
  const opo = place('Porto Airport', 41.2481, -8.6814, { iata: 'OPO', tz: 'UTC' });
  const porto = place('Porto', 41.1579, -8.6291, { tz: 'UTC' });
  const dep = T0 + 3600_000;
  const arr = dep + 3600_000;

  it('warns when the flight is late for the train, then reports a missed connection', () => {
    const r = new Runner([
      mkLeg(0, 'flight', lis, opo, { number: 'TP1', schedDep: iso(dep), schedArr: iso(arr) }),
      mkLeg(1, 'train', opo, porto, { schedDep: iso(arr + 50 * 60_000), schedArr: iso(arr + 80 * 60_000) }),
    ]);
    r.run(T0);
    expect(r.types).not.toContain('connection_risk');
    // flight departs 60 min late
    r.legs[0]!.feed = { status: 'airborne', cancelled: false, diverted: false, schedDep: iso(dep), schedArr: iso(arr), estDep: null, estArr: iso(arr + 60 * 60_000), actualDep: iso(dep + 60 * 60_000), actualArr: null, position: null, progress: null, details: {}, source: 'test' } as never;
    r.run(dep + 65 * 60_000);
    expect(r.types).toContain('connection_risk');
    expect(r.types.filter((t) => t === 'connection_risk')).toHaveLength(1);
    // the train's planned departure passes while the flight is still up
    r.run(arr + 50 * 60_000 + 11 * 60_000);
    expect(r.types).toContain('connection_missed');
  });

  it('chains legs in order and uses the whole-trip ETA', () => {
    const r = new Runner([
      mkLeg(0, 'car', from, to, { schedDep: iso(T0), schedArr: iso(T0 + 2000_000) }),
      mkLeg(1, 'train', to, place('Far', to.lat, to.lon + 0.5), { schedDep: iso(T0 + 3000_000), schedArr: iso(T0 + 5000_000) }),
    ]);
    const ps = [ping(T0, A, { speed: 0 }), ...drive(A, bearing, 20, T0 + 30_000, 2000, 25)];
    for (const p of ps) r.run(p.ts, [p]);
    expect(r.leg(0).status).toBe('arrived');
    expect(r.types).toContain('leg_arrived');
    expect(r.trip.status).toBe('active');
    expect(r.trip.core.currentLegId).toBe('leg1');
    expect(r.trip.core.eta?.at).toBe(iso(T0 + 5000_000));
    const arrived = r.events.find((e) => e.type === 'leg_arrived')!;
    expect(arrived.message).toMatch(/Next: train to Far/);
  });
});

describe('sampling hints', () => {
  it('slows down in the air and speeds up near arrival', () => {
    const r = new Runner([mkLeg(0, 'car', from, to)]);
    const ps = drive(A, bearing, 20, T0, 1800, 30);
    for (const p of ps) r.run(p.ts, [p]);
    const far = samplingHint(r.trip, r.legs, r.trip.core, T0 + 400_000);
    expect(far.track).toBe(true);
    expect(far.accuracy).toBe('balanced');
    const near = samplingHint(r.trip, r.legs, r.trip.core, T0 + 1_990_000);
    expect(near.accuracy).toBe('high');
    expect(samplingHint({ status: 'active', sharing: 'paused' }, r.legs, r.trip.core, T0).track).toBe(false);
  });
});

describe('headline', () => {
  it('reads as a sentence', async () => {
    const { headline } = await import('../src/engine/story');
    const r = new Runner([mkLeg(0, 'car', from, to)]);
    const ps = drive(A, bearing, 20, T0, 600, 30);
    for (const p of ps) r.run(p.ts, [p]);
    const h = headline({ who: { name: 'Sara Khan', self: false }, trip: r.trip, legs: r.legs, core: r.trip.core, now: T0 + 600_000, fmt: { hour12: false }, liveness: 'live' });
    expect(h.headline).toMatch(/^Sara is driving to Chelmsford, arriving about \d\d:\d\d\.$/);
    const me = headline({ who: { name: 'Sara Khan', self: true }, trip: r.trip, legs: r.legs, core: r.trip.core, now: T0 + 600_000, fmt: { hour12: false }, liveness: 'live' });
    expect(me.headline).toMatch(/^You're driving to Chelmsford/);
    expect(distanceM(A[0], A[1], B[0], B[1])).toBeGreaterThan(39_000);
  });
});

describe.each([
  { mode: 'bicycle' as const, metres: 10_000, speed: 5, verb: 'cycling' },
  { mode: 'motorbike' as const, metres: 20_000, speed: 12, verb: 'riding' },
  { mode: 'taxi' as const, metres: 15_000, speed: 9, verb: 'travelling' },
])('everyday modes: $mode', ({ mode, metres, speed, verb }) => {
  const end = destinationPoint(A[0], A[1], bearing, metres);
  const dest = place('Chelmsford', end[0], end[1]);
  const secs = metres / speed;

  it('is followed from departure to arrival with no ticket times', () => {
    const r = new Runner([mkLeg(0, mode, from, dest)]);
    r.run(T0, [ping(T0, A, { speed: 0 })]);
    expect(r.leg().status).toBe('scheduled');
    for (const p of drive(A, bearing, speed, T0 + 30_000, secs, 20)) r.run(p.ts, [p]);
    // people stop when they get there: that is what confirms the arrival
    const stop = T0 + 30_000 + secs * 1000 + 20_000;
    r.run(stop, [ping(stop, end, { speed: 0 })]);
    expect(r.types).toContain('leg_departed');
    expect(r.types.at(-1)).toBe('trip_completed');
    expect(r.leg().status).toBe('arrived');
    expect(r.trip.core.progress).toBe(1);
  });

  it('describes the journey in plain words', async () => {
    const { headline } = await import('../src/engine/story');
    const r = new Runner([mkLeg(0, mode, from, dest)]);
    for (const p of drive(A, bearing, speed, T0, 300, 20)) r.run(p.ts, [p]);
    const h = headline({ who: { name: 'Sara Khan', self: false }, trip: r.trip, legs: r.legs, core: r.trip.core, now: T0 + 300_000, fmt: { hour12: false }, liveness: 'live' });
    expect(h.headline).toMatch(new RegExp(`^Sara is ${verb} to Chelmsford, arriving about \\d\\d:\\d\\d\\.$`));
    const dep = r.events.find((e) => e.type === 'leg_departed')!;
    expect(dep.message).toMatch(/^Sara set off/);
    expect(dep.message).toMatch(/Chelmsford/);
  });

  it('asks the phone for frequent updates close to arrival', () => {
    const r = new Runner([mkLeg(0, mode, from, dest)]);
    for (const p of drive(A, bearing, speed, T0, secs * 0.5, 20)) r.run(p.ts, [p]);
    const near = samplingHint(r.trip, r.legs, r.trip.core, T0 + (secs - 200) * 1000);
    expect(near.accuracy).toBe('high');
    expect(near.track).toBe(true);
  });
});

describe('transport modes are defined everywhere', () => {
  it('has a speed profile, label, icon and route rule for every mode', async () => {
    const { TRANSPORT_MODES, MODE_META, ROAD_MODES, FREEFORM_MODES } = await import('@homeward/shared');
    const { MODES } = await import('../src/engine/modes');
    for (const m of TRANSPORT_MODES) {
      expect(MODES[m], m).toBeTruthy();
      expect(MODE_META[m].label, m).toBeTruthy();
      expect(MODE_META[m].icon, m).toBeTruthy();
    }
    for (const m of [...ROAD_MODES, ...FREEFORM_MODES]) expect(TRANSPORT_MODES).toContain(m);
    // people choose when to set off in these, so the ticket-time requirement must not apply
    for (const m of ['car', 'taxi', 'motorbike', 'bicycle', 'walk'] as const) expect(FREEFORM_MODES).toContain(m);
    for (const m of ['flight', 'train', 'ferry'] as const) expect(FREEFORM_MODES).not.toContain(m);
  });

  it('estimates a bicycle trip at cycling pace, not driving pace', async () => {
    const { estimateRoute } = await import('../src/providers/routing');
    const e = B;
    const bike = estimateRoute('bicycle', { lat: A[0], lon: A[1] }, { lat: e[0], lon: e[1] });
    const car = estimateRoute('car', { lat: A[0], lon: A[1] }, { lat: e[0], lon: e[1] });
    expect(bike.durationSec).toBeGreaterThan(car.durationSec * 3);
  });
});

describe('safe-arrival check', () => {
  const MIN = 60_000;
  /** A car trip that drives for 10 minutes and then sits still with the phone still reporting. */
  function stuckTrip(grace: number | null) {
    const r = new Runner([mkLeg(0, 'car', from, to)]);
    r.trip.checkGraceMin = grace;
    r.run(T0, [ping(T0, A, { speed: 0 })]);
    const drive10 = drive(A, bearing, 20, T0 + 30_000, 600, 30);
    for (const p of drive10) r.run(p.ts, [p]);
    const stop = destinationPoint(A[0], A[1], bearing, 20 * 600);
    const keepStill = (until: number) => {
      for (let ts = r.lastTs + 60_000; ts <= until; ts += 60_000) r.run(ts, [ping(ts, stop, { speed: 0, battery: 0.12 })]);
    };
    return { r, keepStill };
  }

  it('does nothing unless the traveller switched it on', () => {
    const { r, keepStill } = stuckTrip(null);
    keepStill(T0 + 4 * 3600_000);
    expect(r.types).not.toContain('check_in');
    expect(r.types).not.toContain('overdue');
  });

  it('asks the traveller first, and only then tells the people following', () => {
    const { r, keepStill } = stuckTrip(30);
    keepStill(T0 + 60 * MIN);
    expect(r.types).not.toContain('check_in'); // not yet late enough: the trip should take about 33 minutes, plus 30
    keepStill(T0 + 75 * MIN);
    const asked = r.events.find((e) => e.type === 'check_in')!;
    expect(asked).toBeTruthy();
    expect(asked.data.self).toMatch(/Are you OK\?/);
    expect(asked.data.self).toMatch(/15 minutes/);
    expect(r.types).not.toContain('overdue');
    expect(r.trip.core.flags.checkAskedAt).toBeTruthy();
    keepStill(r.trip.core.flags.checkAskedAt! + 14 * MIN);
    expect(r.types).not.toContain('overdue'); // still within the time they have to answer
    keepStill(r.trip.core.flags.checkAskedAt! + 16 * MIN);
    const alert = r.events.find((e) => e.type === 'overdue')!;
    expect(alert).toBeTruthy();
    expect(alert.severity).toBe('urgent');
    expect(alert.message).toMatch(/^Sara hasn't arrived in Chelmsford and hasn't answered a check from Homeward\./);
    expect(alert.message).toMatch(/battery 12%/);
    expect(alert.message).toMatch(/call them/);
    expect(alert.data.self).toMatch(/Tap “I'm OK”/);
    // once, not on every tick
    keepStill(r.lastTs + 2 * 3600_000);
    expect(r.types.filter((t) => t === 'overdue')).toHaveLength(1);
    expect(r.types.filter((t) => t === 'check_in')).toHaveLength(1);
  });

  it('stays quiet when the traveller answers, and asks again only after the time they chose', () => {
    const { r, keepStill } = stuckTrip(30);
    keepStill(T0 + 75 * MIN);
    expect(r.types).toContain('check_in');
    // what the service does when they tap "I'm OK, ask again in 60 minutes"
    const f = r.trip.core.flags;
    f.checkAskedAt = null;
    f.checkAlerted = false;
    f.checkSnoozeUntil = r.lastTs + 60 * MIN;
    const snoozeEnd = f.checkSnoozeUntil;
    keepStill(snoozeEnd - 2 * MIN);
    expect(r.types.filter((t) => t === 'check_in')).toHaveLength(1);
    expect(r.types).not.toContain('overdue');
    keepStill(snoozeEnd + 2 * MIN);
    expect(r.types.filter((t) => t === 'check_in')).toHaveLength(2);
  });

  it('is silent while sharing is paused and once the trip is complete', () => {
    const { r, keepStill } = stuckTrip(30);
    r.trip.sharing = 'paused';
    r.run(T0 + 3 * 3600_000);
    expect(r.types).not.toContain('check_in');
    expect(r.types).not.toContain('overdue');
    r.trip.sharing = 'on';
    // arriving ends it: no question after the trip is done
    const done = new Runner([mkLeg(0, 'car', from, to)]);
    done.trip.checkGraceMin = 30;
    done.run(T0, [ping(T0, A, { speed: 0 })]);
    for (const p of drive(A, bearing, 20, T0 + 30_000, 2000, 25)) done.run(p.ts, [p]);
    const stop = T0 + 30_000 + 2000_000 + 20_000;
    done.run(stop, [ping(stop, B, { speed: 0 })]);
    expect(done.trip.status).toBe('completed');
    done.run(stop + 5 * 3600_000);
    expect(done.types).not.toContain('check_in');
    void keepStill;
  });

  it('counts from a time the traveller chose, later than the estimate', () => {
    const { r, keepStill } = stuckTrip(30);
    r.trip.expectedBy = iso(T0 + 180 * MIN); // "I should be there by three hours from now"
    keepStill(T0 + 205 * MIN);
    expect(r.types).not.toContain('check_in'); // the estimate alone would have asked long ago
    keepStill(T0 + 215 * MIN);
    expect(r.types).toContain('check_in');
  });

  it('counts from a time the traveller chose, earlier than the estimate', () => {
    const { r, keepStill } = stuckTrip(30);
    r.trip.expectedBy = iso(T0 + 15 * MIN);
    keepStill(T0 + 40 * MIN);
    expect(r.types).not.toContain('check_in'); // 15 + 30 minutes is 45
    keepStill(T0 + 50 * MIN);
    expect(r.types).toContain('check_in');
  });

  it('prefers the traveller’s time to the ticket time', () => {
    const r = new Runner([mkLeg(0, 'car', from, to, { schedDep: iso(T0), schedArr: iso(T0 + 60 * MIN) })]);
    r.trip.checkGraceMin = 30;
    r.trip.expectedBy = iso(T0 + 120 * MIN);
    r.run(T0, [ping(T0, A, { speed: 0 })]);
    for (const p of drive(A, bearing, 20, T0 + 30_000, 300, 30)) r.run(p.ts, [p]);
    const stop = destinationPoint(A[0], A[1], bearing, 20 * 300);
    for (let ts = r.lastTs + 60_000; ts <= T0 + 95 * MIN; ts += 60_000) r.run(ts, [ping(ts, stop, { speed: 0 })]);
    expect(r.types).not.toContain('check_in'); // the ticket alone would have asked at 90
    for (let ts = r.lastTs + 60_000; ts <= T0 + 155 * MIN; ts += 60_000) r.run(ts, [ping(ts, stop, { speed: 0 })]);
    expect(r.types).toContain('check_in');
  });

  it('uses the ticket time when there is one', () => {
    const r = new Runner([mkLeg(0, 'car', from, to, { schedDep: iso(T0), schedArr: iso(T0 + 60 * MIN) })]);
    r.trip.checkGraceMin = 30;
    r.run(T0, [ping(T0, A, { speed: 0 })]);
    for (const p of drive(A, bearing, 20, T0 + 30_000, 300, 30)) r.run(p.ts, [p]);
    const stop = destinationPoint(A[0], A[1], bearing, 20 * 300);
    for (let ts = r.lastTs + 60_000; ts <= T0 + 85 * MIN; ts += 60_000) r.run(ts, [ping(ts, stop, { speed: 0 })]);
    expect(r.types).not.toContain('check_in'); // 60 + 30 minutes is 90
    for (let ts = r.lastTs + 60_000; ts <= T0 + 95 * MIN; ts += 60_000) r.run(ts, [ping(ts, stop, { speed: 0 })]);
    expect(r.types).toContain('check_in');
  });
});
