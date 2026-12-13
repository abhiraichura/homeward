// The tracking engine: fuses schedule, provider feeds and the traveller's phone into leg states,
// ETAs and events. `evaluate` is a pure function (no I/O, no clock): everything it needs is in the input.

import {
  CHECK_WAIT_MIN,
  distanceM,
  EVENT_META,
  greatCircleInterpolate,
  projectOnPolyline,
  type EtaInfo,
  type EventType,
  type LatLon,
  type LivePosition,
} from '@homeward/shared';
import { MODES, minTransferMin } from './modes';
import { both, msg, shortPlace, cityName, type Who } from './story';
import type { EvalInput, EvalOutput, LegRow, NewEvent, PingRow, TripCore } from './types';

const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const ms = (s: string | null | undefined) => (s ? Date.parse(s) : null);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const good = (p: PingRow) => p.accuracy == null || p.accuracy <= 150;

interface Ctx {
  inp: EvalInput;
  legs: LegRow[];
  trip: EvalOutput['trip'];
  events: NewEvent[];
  fmt: { hour12?: boolean | null };
  everPinged: boolean;
  paused: boolean;
}

function emit(
  ctx: Ctx,
  type: EventType,
  legId: string | null,
  at: number,
  build: (w: Who) => string,
  data: Record<string, unknown> = {},
  severity = EVENT_META[type].severity,
) {
  const m = both({ name: ctx.inp.traveler.name, callName: ctx.inp.traveler.callName }, build);
  ctx.events.push({ type, severity, legId, message: m.message, at, data: { ...data, self: m.self } });
}

function isDone(l: LegRow) {
  return l.status === 'arrived' || l.status === 'skipped';
}

function upperBound(pings: PingRow[], t: number): number {
  let lo = 0;
  let hi = pings.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pings[mid]!.ts <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function evaluate(inp: EvalInput): EvalOutput {
  const legs = inp.legs.map((l) => structuredClone(l)).sort((a, b) => a.idx - b.idx);
  const trip: EvalOutput['trip'] = {
    status: inp.trip.status,
    sharing: inp.trip.sharing,
    endedAt: inp.trip.endedAt,
    core: structuredClone(inp.trip.core),
  };
  const ctx: Ctx = {
    inp,
    legs,
    trip,
    events: [],
    fmt: { hour12: inp.hour12 },
    everPinged: inp.everPinged || inp.pings.length > 0,
    paused: inp.trip.sharing === 'paused',
  };

  if (trip.status === 'active') {
    const pings = inp.pings;
    const window = (t: number): PingRow[] => {
      if (ctx.paused) return [];
      const end = upperBound(pings, t);
      return pings.slice(Math.max(0, end - 40), end);
    };
    for (const p of pings) {
      if (p.ts <= inp.replayAfter || p.ts > inp.now) continue;
      step(ctx, p.ts, window(p.ts), false);
    }
    step(ctx, inp.now, window(inp.now), true);
  } else if (trip.status === 'planned') {
    for (const l of legs) estimateScheduled(ctx, l, inp.now);
  }

  finalizeCore(ctx, inp.now);
  return { trip, legs, events: ctx.events };
}

// ---------------------------------------------------------------------------
// One evaluation step at time t
// ---------------------------------------------------------------------------

function step(ctx: Ctx, t: number, win: PingRow[], final: boolean) {
  const { legs } = ctx;
  for (const leg of legs) {
    if (isDone(leg)) continue;
    if (leg.status === 'cancelled') break;
    if (leg.mode === 'flight') stepFlight(ctx, leg, t, win);
    else stepGround(ctx, leg, t, win);
    if (!isDone(leg)) break;
  }
  // later legs get a schedule-based estimate so the ETA reflects the whole trip
  const cur = legs.findIndex((l) => !isDone(l));
  if (cur >= 0) for (const l of legs.slice(cur + 1)) estimateScheduled(ctx, l, t, legs[l.idx - 1]);

  if (final) {
    checkConnections(ctx, t);
    checkBattery(ctx, t, win);
    checkStale(ctx, t, win);
    checkOverdue(ctx, t);
  }

  // completion
  const last = legs[legs.length - 1];
  if (last && isDone(last) && last.status === 'arrived' && ctx.trip.status === 'active' && !ctx.trip.core.flags.completedAnnounced) {
    ctx.trip.core.flags.completedAnnounced = true;
    ctx.trip.status = 'completed';
    ctx.trip.sharing = 'ended';
    ctx.trip.endedAt = last.actualArr ?? iso(t);
    emit(ctx, 'trip_completed', last.id, ms(last.actualArr) ?? t, (w) => msg.completed(w, last, ctx.fmt, !!last.flags.assumedArrival), {
      etaAt: last.actualArr,
      etaTz: last.to.tz ?? null,
    });
  }
}

// ---------------------------------------------------------------------------
// Ground legs (car, bus, train, ferry, walk, other)
// ---------------------------------------------------------------------------

function phoneFix(win: PingRow[], t: number, staleSec: number): { last: PingRow | null; fresh: PingRow | null } {
  let last: PingRow | null = null;
  for (let i = win.length - 1; i >= 0; i--) {
    if (good(win[i]!)) {
      last = win[i]!;
      break;
    }
  }
  const fresh = last && (t - last.ts) / 1000 <= staleSec ? last : null;
  return { last, fresh };
}

function toPosition(p: PingRow): LivePosition {
  return { lat: p.lat, lon: p.lon, at: iso(p.ts), source: 'phone', accuracy: p.accuracy, speed: p.speed, heading: p.heading, altitude: p.altitude };
}

function stepGround(ctx: Ctx, L: LegRow, t: number, win: PingRow[]) {
  const mc = MODES[L.mode];
  const { last, fresh } = phoneFix(win, t, mc.staleSec);
  if (last) L.position = toPosition(last);

  if (L.status === 'scheduled' || L.status === 'boarding') {
    let departedAt: number | null = null;
    let assumed = false;
    const schedDep = ms(L.schedDep);
    if (L.manualDep) departedAt = ms(L.actualDep) ?? t;
    else if (fresh) {
      const d = distanceM(fresh.lat, fresh.lon, L.from.lat, L.from.lon);
      const sp = fresh.speed ?? 0;
      if (d > mc.departM && (sp >= 1.5 || d > 3 * mc.departM)) departedAt = fresh.ts;
    } else if (!ctx.everPinged && schedDep != null && t >= schedDep + 15 * MIN) {
      departedAt = schedDep;
      assumed = true;
    }
    if (departedAt == null) {
      estimateScheduled(ctx, L, t, ctx.legs[L.idx - 1]);
      return;
    }
    L.status = 'moving';
    L.actualDep = iso(departedAt);
    L.flags.assumedDeparture = assumed;
    L.estDep = L.actualDep;
    estimateMoving(ctx, L, t, win, fresh);
    if (!L.flags.departAnnounced) {
      L.flags.departAnnounced = true;
      emit(ctx, 'leg_departed', L.id, departedAt, (w) => msg.departed(w, L, ctx.fmt, assumed), { etaAt: L.estArr, etaTz: L.to.tz ?? null, assumed });
    }
  }

  if (L.status !== 'moving') return;

  // ---- arrival
  let arrivedAt: number | null = null;
  let assumed = false;
  if (L.manualArr) arrivedAt = ms(L.actualArr) ?? t;
  else if (fresh) {
    const d = distanceM(fresh.lat, fresh.lon, L.to.lat, L.to.lon);
    const sp = fresh.speed ?? 0;
    const inside = win.filter((p) => good(p) && distanceM(p.lat, p.lon, L.to.lat, L.to.lon) <= mc.arriveM);
    if (d <= mc.arriveM && (sp < 4 || d <= mc.arriveM / 2 || inside.length >= 2)) arrivedAt = inside[0]?.ts ?? fresh.ts;
  } else if (!ctx.everPinged) {
    const sa = ms(L.schedArr);
    if (sa != null && t >= sa + 20 * MIN) {
      arrivedAt = sa;
      assumed = true;
    }
  }
  if (arrivedAt != null) {
    completeLeg(ctx, L, arrivedAt, assumed);
    return;
  }
  estimateMoving(ctx, L, t, win, fresh);
}

function completeLeg(ctx: Ctx, L: LegRow, at: number, assumed: boolean) {
  L.status = 'arrived';
  L.actualArr = iso(at);
  L.estArr = L.actualArr;
  L.progress = 1;
  L.confidence = assumed ? 0.3 : 0.95;
  L.flags.assumedArrival = assumed;
  const sa = ms(L.schedArr);
  L.delayMin = sa != null ? Math.round((at - sa) / MIN) : 0;
  const next = ctx.legs[L.idx + 1] ?? null;
  const isLast = L.idx === ctx.legs.length - 1;
  if (!isLast) {
    emit(ctx, 'leg_arrived', L.id, at, (w) => msg.arrived(w, L, next, ctx.fmt, assumed), { etaAt: L.actualArr, etaTz: L.to.tz ?? null });
  }
  // the final arrival is announced as trip_completed by the caller
}

function estimateScheduled(ctx: Ctx, L: LegRow, t: number, prev?: LegRow) {
  const mc = MODES[L.mode];
  const sd = ms(L.schedDep);
  const sa = ms(L.schedArr);
  let estDep = sd;
  let estArr = sa;
  if (L.mode === 'flight' && L.feed) {
    estDep = ms(L.feed.actualDep) ?? ms(L.feed.estDep) ?? sd;
    estArr = ms(L.feed.actualArr) ?? ms(L.feed.estArr) ?? (sa != null && estDep != null && sd != null ? sa + Math.max(0, estDep - sd) : sa);
  }
  const isActive = ctx.trip.status === 'active';
  if (sd != null && isActive && t > sd && L.mode !== 'flight') {
    // we are late leaving: slide the leg forward by the lateness
    const shift = t - sd;
    estDep = t;
    if (sa != null) estArr = sa + shift;
  }
  // a connecting leg cannot leave before the previous leg arrives (+ minimum transfer)
  const fixedTimeService = L.mode === 'flight' || L.mode === 'train' || L.mode === 'bus' || L.mode === 'ferry';
  if (prev && !isDone(prev) && prev.estArr && estDep != null && !fixedTimeService) {
    const earliest = Date.parse(prev.estArr) + minTransferMin(prev.mode, L.mode) * MIN;
    if (earliest > estDep) {
      const shift = earliest - estDep;
      estDep = earliest;
      if (estArr != null) estArr += shift;
    }
  }
  if (estArr == null && estDep != null) {
    const dur = L.route ? L.route.durationSec * 1000 : ((L.distM * mc.detour) / mc.cruise) * 1000;
    estArr = estDep + dur;
  }
  L.estDep = estDep != null ? iso(estDep) : null;
  L.estArr = estArr != null ? iso(estArr) : null;
  L.delayMin = sa != null && estArr != null ? Math.round((estArr - sa) / MIN) : 0;
  L.confidence = estArr != null ? 0.5 : 0;
  L.progress = 0;
}

function updatePath(L: LegRow, pos: PingRow) {
  const f = L.flags;
  if (f.pathTs != null && pos.ts <= f.pathTs) return;
  if (f.pathLat != null && f.pathLon != null) f.pathM = (f.pathM ?? 0) + distanceM(f.pathLat, f.pathLon, pos.lat, pos.lon);
  else f.pathM = 0;
  f.pathTs = pos.ts;
  f.pathLat = pos.lat;
  f.pathLon = pos.lon;
}

/** Without a known route, learn how winding the road is from the distance already travelled. */
function calibratedDetour(L: LegRow, pos: PingRow, prior: number): number {
  const disp = distanceM(L.from.lat, L.from.lon, pos.lat, pos.lon);
  const path = L.flags.pathM ?? 0;
  if (disp < 3000 || path <= 0) return prior;
  const ratio = clamp(path / disp, 1, 2);
  const w = clamp(disp / 15000, 0, 0.8);
  return (1 - w) * prior + w * ratio;
}

interface SpeedStats {
  v: number | null;
  n: number;
  stationary: boolean;
}

function observedSpeed(win: PingRow[], t: number, minSpeed: number, maxSpeed: number): SpeedStats {
  const recent = win.filter((p) => good(p) && t - p.ts <= 10 * MIN);
  const samples: number[] = [];
  for (let i = 0; i < recent.length; i++) {
    const p = recent[i]!;
    let v: number | null = null;
    if (p.speed != null && p.speed >= 0) v = p.speed;
    else if (i > 0) {
      const q = recent[i - 1]!;
      const dt = (p.ts - q.ts) / 1000;
      if (dt >= 5 && dt <= 300) v = distanceM(p.lat, p.lon, q.lat, q.lon) / dt;
    }
    if (v != null) samples.push(v);
  }
  const moving = samples.filter((v) => v >= minSpeed * 0.6);
  let v: number | null = null;
  if (moving.length) {
    // exponentially weighted: newest samples count more
    let wSum = 0;
    let acc = 0;
    moving.forEach((s, i) => {
      const w = Math.pow(1.25, i);
      acc += s * w;
      wSum += w;
    });
    v = clamp(acc / wSum, minSpeed, maxSpeed);
  }
  const stationary = samples.length >= 3 && samples.slice(-3).every((s) => s < 1);
  return { v, n: moving.length, stationary };
}

function estimateMoving(ctx: Ctx, L: LegRow, t: number, win: PingRow[], fresh: PingRow | null) {
  const mc = MODES[L.mode];
  const dep = ms(L.actualDep) ?? t;
  const schedDep = ms(L.schedDep);
  const schedArr = ms(L.schedArr);
  const scheduleEta = schedArr != null ? schedArr + (schedDep != null ? Math.max(-30 * MIN, dep - schedDep) : 0) : null;
  const { last } = phoneFix(win, t, mc.staleSec * 10);
  const pos = last;

  if (!pos) {
    // no location at all: follow the schedule
    const durMs = L.route ? L.route.durationSec * 1000 : ((L.distM * mc.detour) / mc.cruise) * 1000;
    const estArr = scheduleEta ?? dep + durMs;
    L.estArr = iso(estArr);
    L.delayMin = schedArr != null ? Math.round((estArr - schedArr) / MIN) : 0;
    L.confidence = 0.3;
    L.progress = clamp((t - dep) / Math.max(MIN, estArr - dep), 0, 0.95);
    return;
  }

  updatePath(L, pos);

  // remaining distance
  let remaining: number;
  let along: number | null = null;
  let total: number | null = null;
  const poly = L.route?.polyline;
  if (poly && poly.length > 1) {
    const proj = projectOnPolyline([pos.lat, pos.lon], poly);
    if (proj && proj.offM <= Math.max(500, (pos.accuracy ?? 0) * 3)) {
      along = Math.max(L.flags.alongM ?? 0, proj.alongM);
      L.flags.alongM = along;
      total = proj.totalM;
      remaining = Math.max(0, proj.totalM - proj.alongM) + distanceM(poly[poly.length - 1]![0], poly[poly.length - 1]![1], L.to.lat, L.to.lon);
    } else {
      remaining = distanceM(pos.lat, pos.lon, L.to.lat, L.to.lon) * calibratedDetour(L, pos, mc.detour);
    }
  } else {
    remaining = distanceM(pos.lat, pos.lon, L.to.lat, L.to.lon) * calibratedDetour(L, pos, mc.detour);
  }

  const stats = observedSpeed(win, t, mc.minSpeed, mc.maxSpeed);
  const prior = L.route && L.route.durationSec > 0 ? clamp(L.route.distanceM / L.route.durationSec, mc.minSpeed, mc.maxSpeed) : mc.cruise;
  const k = 3;
  const v = stats.v != null ? clamp((stats.n * stats.v + k * prior) / (stats.n + k), mc.minSpeed, mc.maxSpeed) : prior;

  const phoneEta = Math.max(t + 30_000, pos.ts + (remaining / v) * 1000);
  let est = phoneEta;
  let basis: EtaInfo['basis'] = 'phone';
  const ageSec = (t - pos.ts) / 1000;
  if (scheduleEta != null && (L.mode === 'train' || L.mode === 'bus' || L.mode === 'ferry' || L.mode === 'other')) {
    const w = ageSec > mc.staleSec ? 0.7 : 0.25;
    est = (1 - w) * phoneEta + w * scheduleEta;
    basis = 'blend';
  }
  if (fresh == null && ageSec > mc.staleSec && scheduleEta != null) {
    est = scheduleEta;
    basis = 'schedule';
  }

  // confidence
  let conf = ageSec <= 120 ? 1 : ageSec <= 300 ? 0.85 : ageSec <= mc.staleSec ? 0.6 : 0.3;
  conf *= stats.n >= 4 ? 1 : stats.n >= 2 ? 0.85 : stats.n === 1 ? 0.7 : 0.55;
  if ((pos.accuracy ?? 0) > 100) conf *= 0.85;
  if (scheduleEta != null && Math.abs(phoneEta - scheduleEta) > 20 * MIN && basis === 'blend') conf *= 0.85;
  const remainingSec = Math.max(0, (est - t) / 1000);
  if (remainingSec > 7200) conf *= 0.9;
  if (remaining < 3000) conf = Math.min(0.97, conf * 1.05);
  conf = clamp(conf, 0.1, 0.97);

  L.estArr = iso(est);
  L.delayMin = schedArr != null ? Math.round((est - schedArr) / MIN) : 0;
  L.confidence = Math.round(conf * 100) / 100;
  L.flags.alongM = along ?? L.flags.alongM;
  const prog =
    along != null && total != null && total > 0
      ? along / total
      : 1 - remaining / Math.max(remaining, L.distM * mc.detour, 1);
  L.progress = Math.max(L.progress, clamp(prog, 0, 0.99));
  L.rangeMs = Math.max(2 * MIN, (1 - conf) * 0.35 * (remainingSec * 1000), 0.05 * remainingSec * 1000);

  // ---- events
  const remSec = Math.max(0, (est - t) / 1000);
  const totalSec = Math.max(1, (est - dep) / 1000);

  // approaching
  const ann = (L.flags.approach ??= []);
  const crossed = [3600, 1800, 600].filter((thr) => remSec <= thr && !ann.includes(thr));
  if (crossed.length) {
    crossed.forEach((c) => ann.push(c));
    const thr = Math.min(...crossed);
    if (conf >= 0.5 && totalSec > thr * 1.25 && remSec > thr * 0.3) {
      emit(ctx, 'approaching', L.id, t, (w) => msg.approaching(w, L, thr, ctx.fmt), { etaAt: L.estArr, etaTz: L.to.tz ?? null, thresholdSec: thr });
    }
  }

  // eta / delay change
  if (!L.announcedEta) {
    if (conf >= 0.5 || stats.n >= 2) L.announcedEta = L.estArr;
  } else {
    const diff = (est - Date.parse(L.announcedEta)) / MIN;
    const threshold = remSec > 3600 ? 15 : 10;
    const lastEvt = L.flags.lastEtaEventAt ?? 0;
    if (Math.abs(diff) >= threshold && t - lastEvt >= 10 * MIN && conf >= 0.5) {
      const from = L.announcedEta;
      L.announcedEta = L.estArr;
      L.flags.lastEtaEventAt = t;
      if (schedArr != null && L.delayMin >= 10 && diff > 0) {
        L.announcedDelayMin = L.delayMin;
        emit(ctx, 'delayed', L.id, t, (w) => msg.delayed(w, L, L.delayMin, ctx.fmt), { etaAt: L.estArr, etaTz: L.to.tz ?? null, delayMin: L.delayMin }, L.delayMin >= 30 ? 'warning' : 'notice');
      } else {
        emit(ctx, 'eta_changed', L.id, t, (w) => msg.etaChanged(w, L, from, L.estArr!, ctx.fmt), { etaAt: L.estArr, etaTz: L.to.tz ?? null, from });
      }
    }
  }

  // stopped / resumed (cars: rest stops)
  if (mc.reportStops) {
    const lastPing = win[win.length - 1];
    if (lastPing) {
      const since = win.filter((p) => t - p.ts <= 8 * MIN && good(p));
      const covers = since.length >= 3 && since[0]!.ts <= t - 7 * MIN;
      const still = covers && since.every((p) => distanceM(p.lat, p.lon, lastPing.lat, lastPing.lon) <= 80 && (p.speed ?? 0) < 1.5);
      const fromD = distanceM(lastPing.lat, lastPing.lon, L.from.lat, L.from.lon);
      const toD = distanceM(lastPing.lat, lastPing.lon, L.to.lat, L.to.lon);
      if (still && fromD > 1000 && toD > 1000 && !L.flags.stopped) {
        L.flags.stopped = true;
        L.flags.stoppedAt = [lastPing.lat, lastPing.lon];
        const share = ctx.inp.traveler.shareStops;
        emit(ctx, 'stopped', L.id, t, (w) => msg.stopped(w, null), share ? { lat: lastPing.lat, lon: lastPing.lon } : {});
      } else if (L.flags.stopped && L.flags.stoppedAt && distanceM(lastPing.lat, lastPing.lon, L.flags.stoppedAt[0], L.flags.stoppedAt[1]) > 150) {
        L.flags.stopped = false;
        emit(ctx, 'resumed', L.id, t, (w) => msg.resumed(w), {});
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Flights
// ---------------------------------------------------------------------------

function stepFlight(ctx: Ctx, L: LegRow, t: number, win: PingRow[]) {
  const f = L.feed;
  const mc = MODES.flight;
  const { last, fresh } = phoneFix(win, t, 15 * 60);
  if (last) L.position = toPosition(last);

  if (f?.cancelled && L.status !== 'arrived') {
    if (!L.flags.cancelledAnnounced) {
      L.flags.cancelledAnnounced = true;
      L.status = 'cancelled';
      emit(ctx, 'leg_cancelled', L.id, t, (w) => msg.legCancelled(w, L), {});
    }
    return;
  }
  if (f?.diverted && !L.flags.divertedAnnounced) {
    L.flags.divertedAnnounced = true;
    emit(ctx, 'diverted', L.id, t, (w) => msg.diverted(w, L), {});
  }

  const schedDep = ms(L.schedDep);
  const schedArr = ms(L.schedArr);
  const depMs = ms(f?.actualDep) ?? ms(f?.estDep) ?? schedDep;
  const arrFeed = ms(f?.actualArr) ?? ms(f?.estArr);
  const arrMs = arrFeed ?? (schedArr != null ? schedArr + Math.max(0, (depMs ?? 0) - (schedDep ?? depMs ?? 0)) : null);

  // ---- departure
  if (L.status === 'scheduled' || L.status === 'boarding') {
    let departedAt: number | null = null;
    let assumed = false;
    const feedAirborne = f?.status === 'airborne' && f.position;
    if (L.manualDep) departedAt = ms(L.actualDep) ?? t;
    else if (f?.actualDep) departedAt = Date.parse(f.actualDep);
    else if (feedAirborne) departedAt = t;
    else if (fresh && distanceM(fresh.lat, fresh.lon, L.from.lat, L.from.lon) > mc.departM && (fresh.speed ?? 0) > 40) departedAt = fresh.ts;
    else if (!f && !ctx.everPinged && depMs != null && t >= depMs + 15 * MIN) {
      departedAt = depMs;
      assumed = true;
    }
    if (departedAt != null) {
      L.status = 'moving';
      L.actualDep = iso(departedAt);
      L.flags.assumedDeparture = assumed;
      applyFlightEstimates(L, t, depMs, arrMs, !!arrFeed);
      if (!L.flags.departAnnounced) {
        L.flags.departAnnounced = true;
        emit(ctx, 'leg_departed', L.id, departedAt, (w) => msg.departed(w, L, ctx.fmt, assumed), { etaAt: L.estArr, etaTz: L.to.tz ?? null, assumed });
      }
    } else {
      if (L.status === 'scheduled' && depMs != null && t >= depMs - 40 * MIN && t < depMs + 60 * MIN) {
        L.status = 'boarding';
        if (!L.flags.boardingAnnounced) {
          L.flags.boardingAnnounced = true;
          emit(ctx, 'leg_boarding', L.id, t, (w) => msg.boarding(w, L), {});
        }
      }
      applyFlightEstimates(L, t, depMs, arrMs, !!arrFeed);
      L.estDep = depMs != null ? iso(depMs) : L.estDep;
      L.progress = 0;
      return;
    }
  }

  if (L.status !== 'moving') return;

  // ---- arrival
  let arrivedAt: number | null = null;
  let assumed = false;
  if (L.manualArr) arrivedAt = ms(L.actualArr) ?? t;
  else if (f?.actualArr) arrivedAt = Date.parse(f.actualArr);
  else if (f?.status === 'on_ground' && f.position && distanceM(f.position.lat, f.position.lon, L.to.lat, L.to.lon) <= 10_000) arrivedAt = t;
  else if (fresh && distanceM(fresh.lat, fresh.lon, L.to.lat, L.to.lon) <= mc.arriveM && (arrMs == null || t >= arrMs - 60 * MIN)) {
    arrivedAt = fresh.ts;
  } else if (!f && !ctx.everPinged && schedArr != null && t >= schedArr + 30 * MIN) {
    arrivedAt = schedArr;
    assumed = true;
  }
  if (arrivedAt != null) {
    completeLeg(ctx, L, arrivedAt, assumed);
    return;
  }
  applyFlightEstimates(L, t, depMs, arrMs, !!arrFeed);

  // approaching + delay events
  const at = ms(L.estArr);
  if (at != null) {
    const remSec = (at - t) / 1000;
    const ann = (L.flags.approach ??= []);
    const crossed = [3600, 1800].filter((thr) => remSec <= thr && !ann.includes(thr));
    if (crossed.length) {
      crossed.forEach((c) => ann.push(c));
      const thr = Math.min(...crossed);
      const total = (at - (ms(L.actualDep) ?? t)) / 1000;
      if (L.confidence >= 0.5 && total > thr * 1.25 && remSec > thr * 0.3) {
        emit(ctx, 'approaching', L.id, t, (w) => msg.approaching(w, L, thr, ctx.fmt), { etaAt: L.estArr, etaTz: L.to.tz ?? null, thresholdSec: thr });
      }
    }
  }
  flightDelayEvents(ctx, L, t);
}

function flightDelayEvents(ctx: Ctx, L: LegRow, t: number) {
  if (!L.estArr) return;
  if (!L.announcedEta) {
    L.announcedEta = L.schedArr ?? L.estArr;
  }
  const diff = (Date.parse(L.estArr) - Date.parse(L.announcedEta)) / MIN;
  if (Math.abs(diff) >= 15 && t - (L.flags.lastEtaEventAt ?? 0) >= 10 * MIN) {
    const from = L.announcedEta;
    L.announcedEta = L.estArr;
    L.flags.lastEtaEventAt = t;
    if (L.schedArr && L.delayMin >= 15 && diff > 0) {
      L.announcedDelayMin = L.delayMin;
      emit(ctx, 'delayed', L.id, t, (w) => msg.delayed(w, L, L.delayMin, ctx.fmt), { etaAt: L.estArr, etaTz: L.to.tz ?? null, delayMin: L.delayMin }, L.delayMin >= 60 ? 'warning' : 'notice');
    } else {
      emit(ctx, 'eta_changed', L.id, t, (w) => msg.etaChanged(w, L, from, L.estArr!, ctx.fmt), { etaAt: L.estArr, etaTz: L.to.tz ?? null, from });
    }
  }
}

function applyFlightEstimates(L: LegRow, t: number, depMs: number | null, arrMs: number | null, feedArr: boolean) {
  const f = L.feed;
  const schedArr = ms(L.schedArr);
  L.estDep = depMs != null ? iso(depMs) : L.estDep;
  L.estArr = arrMs != null ? iso(arrMs) : L.estArr;
  L.delayMin = schedArr != null && arrMs != null ? Math.round((arrMs - schedArr) / MIN) : 0;
  const haveFeed = !!f && (f.estArr != null || f.actualArr != null || f.estDep != null || f.actualDep != null);
  const livePos = f?.position && t - Date.parse(f.position.at) < 10 * MIN;
  L.confidence = feedArr ? (livePos ? 0.92 : 0.8) : haveFeed ? 0.65 : 0.4;
  if (L.status === 'moving') {
    const dep = ms(L.actualDep) ?? depMs ?? t;
    const arr = arrMs ?? dep + (((L.distM * 1.05) / MODES.flight.cruise) * 1000);
    let prog = clamp((t - dep) / Math.max(MIN, arr - dep), 0, 0.99);
    if (f?.progress != null) prog = clamp(f.progress, 0, 0.99);
    L.progress = Math.max(L.progress, prog);
    if (livePos && f?.position) L.position = f.position;
    else if (!L.position || L.position.source !== 'phone' || t - Date.parse(L.position.at) > 15 * MIN) {
      const p = greatCircleInterpolate([L.from.lat, L.from.lon], [L.to.lat, L.to.lon], L.progress);
      L.position = { lat: p[0], lon: p[1], at: iso(t), source: 'schedule' };
    }
    L.rangeMs = (feedArr ? 5 : 15) * MIN;
  } else {
    L.rangeMs = (feedArr ? 5 : 15) * MIN;
  }
}

// ---------------------------------------------------------------------------
// Cross-leg and trip-level checks
// ---------------------------------------------------------------------------

function checkConnections(ctx: Ctx, t: number) {
  const { legs } = ctx;
  for (let i = 0; i < legs.length - 1; i++) {
    const a = legs[i]!;
    const b = legs[i + 1]!;
    if (b.status !== 'scheduled' && b.status !== 'boarding') continue;
    if (a.status === 'cancelled') continue;
    const arrA = ms(a.estArr);
    const planned = ms(b.schedDep);
    const depB = ms(b.estDep) ?? planned;
    if (arrA == null || depB == null) continue;
    const slack = (depB - arrA) / MIN - minTransferMin(a.mode, b.mode);
    const fixedTime = b.mode === 'flight' || b.mode === 'train' || b.mode === 'bus' || b.mode === 'ferry';
    if (!fixedTime) continue;

    // missed: the planned departure has passed and we are still not on board / not even there
    if (planned != null && t > planned + 10 * MIN && (!isDone(a) || arrA > planned) && !b.flags.connectionMissedAnnounced && ctx.inp.trip.status === 'active') {
      b.flags.connectionMissedAnnounced = true;
      emit(ctx, 'connection_missed', b.id, t, (w) => msg.connectionMissed(w, b, ctx.fmt), {});
      continue;
    }
    if (isDone(a)) continue;
    const prev = a.flags.connectionRiskSlackMin;
    if (slack < 0 && a.confidence >= 0.4) {
      if (prev == null || slack < prev - 20) {
        a.flags.connectionRiskSlackMin = slack;
        emit(ctx, 'connection_risk', b.id, t, (w) => msg.connectionRisk(w, a, b, ctx.fmt), { slackMin: Math.round(slack), etaAt: a.estArr, etaTz: a.to.tz ?? null });
      }
    } else if (slack >= 10 && prev != null) {
      a.flags.connectionRiskSlackMin = null;
    }
  }
}

function checkBattery(ctx: Ctx, t: number, win: PingRow[]) {
  const last = win[win.length - 1];
  if (!last || last.battery == null) return;
  const f = ctx.trip.core.flags;
  if (last.battery <= 0.15 && !f.lowBatteryAnnounced) {
    f.lowBatteryAnnounced = true;
    const pct = Math.round(last.battery * 100);
    emit(ctx, 'low_battery', ctx.legs.find((l) => !isDone(l))?.id ?? null, t, (w) => msg.lowBattery(w, pct), { pct });
  } else if (last.battery > 0.3 && f.lowBatteryAnnounced) {
    f.lowBatteryAnnounced = false;
  }
}

function checkStale(ctx: Ctx, t: number, win: PingRow[]) {
  const f = ctx.trip.core.flags;
  if (ctx.paused || ctx.trip.status !== 'active') return;
  const cur = ctx.legs.find((l) => !isDone(l));
  if (!cur || cur.status !== 'moving' || cur.mode === 'flight') {
    f.staleAnnounced = false;
    return;
  }
  const mc = MODES[cur.mode];
  const last = win[win.length - 1] ?? null;
  const lastTs = last?.ts ?? ctx.inp.pings[ctx.inp.pings.length - 1]?.ts ?? null;
  if (lastTs == null) return; // schedule-only trip: nothing was ever expected
  const ageSec = (t - lastTs) / 1000;
  if (ageSec > mc.staleSec && !f.staleAnnounced) {
    f.staleAnnounced = true;
    const lp = ctx.inp.pings[ctx.inp.pings.length - 1]!;
    const d = distanceM(lp.lat, lp.lon, cur.to.lat, cur.to.lon);
    const minutes = Math.round(ageSec / 60);
    emit(ctx, 'stale', cur.id, t, (w) => msg.stale(w, minutes, d, cityName(cur.to)), { minutes });
  } else if (ageSec <= mc.staleSec && f.staleAnnounced) {
    f.staleAnnounced = false;
  }
}

/**
 * The optional safe-arrival check. A traveller who turns it on is asked "are you OK?" once they are `checkGraceMin` minutes
 * past their expected arrival (which follows the live estimate, so a known delay does not trigger it). If they do not answer
 * within CHECK_WAIT_MIN the people following are told what is known. Answering "I'm OK" snoozes the check. Nothing happens
 * while sharing is paused: that was the traveller's choice, and it is theirs to make.
 */
function checkOverdue(ctx: Ctx, t: number) {
  const f = ctx.trip.core.flags;
  const grace = ctx.inp.trip.checkGraceMin;
  const last = ctx.legs[ctx.legs.length - 1];
  if (!grace || !last || ctx.trip.status !== 'active' || ctx.paused || isDone(last) || last.status === 'cancelled') return;
  // The expected arrival is the ticket time if there is one, otherwise the first estimate made once the trip was under way.
  // It does not slide later as the phone sits still: that is exactly the situation the check is for. Flights are the
  // exception, because the airline's own revised time is real news, not a sign of trouble.
  if (f.checkExpectAt == null) {
    const first = Date.parse(last.estArr ?? last.schedArr ?? '');
    if (Number.isFinite(first)) f.checkExpectAt = first;
  }
  // A time the traveller chose beats both ("I should be there by 6"): they know their own journey best.
  const own = Date.parse(ctx.inp.trip.expectedBy ?? '');
  const sched = Date.parse(last.schedArr ?? '');
  let eta = Number.isFinite(own) ? own : Number.isFinite(sched) ? sched : f.checkExpectAt ?? NaN;
  if (last.mode === 'flight') {
    const live = Date.parse(last.estArr ?? '');
    if (Number.isFinite(live)) eta = Number.isFinite(eta) ? Math.max(eta, live) : live;
  }
  if (!Number.isFinite(eta)) return; // no expected arrival: nothing to be late for
  const due = Math.max(eta + grace * MIN, f.checkSnoozeUntil ?? 0);
  const dest = cityName(last.to);
  if (!f.checkAskedAt) {
    if (t < due) return;
    f.checkAskedAt = t;
    f.checkAlerted = false;
    emit(ctx, 'check_in', last.id, t, (w) => msg.checkIn(w, dest, CHECK_WAIT_MIN), { waitMin: CHECK_WAIT_MIN });
    return;
  }
  if (f.checkAlerted || t < f.checkAskedAt + CHECK_WAIT_MIN * MIN) return;
  f.checkAlerted = true;
  const lp = ctx.inp.pings[ctx.inp.pings.length - 1] ?? null;
  const info = {
    destName: dest,
    minutesSinceUpdate: lp ? Math.max(1, Math.round((t - lp.ts) / MIN)) : null,
    distToDestM: lp ? distanceM(lp.lat, lp.lon, last.to.lat, last.to.lon) : null,
    batteryPct: lp?.battery != null ? Math.round(lp.battery * 100) : null,
  };
  emit(ctx, 'overdue', last.id, t, (w) => msg.overdue(w, info), { ...info, lat: lp?.lat ?? null, lon: lp?.lon ?? null });
}

// ---------------------------------------------------------------------------
// Trip core
// ---------------------------------------------------------------------------

function finalizeCore(ctx: Ctx, now: number) {
  const { legs, trip } = ctx;
  const core: TripCore = trip.core;
  const cur = legs.find((l) => !isDone(l)) ?? null;
  core.currentLegId = cur?.id ?? null;

  // overall progress weighted by leg distance
  const weights = legs.map((l) => Math.max(1, l.distM));
  const total = weights.reduce((a, b) => a + b, 0);
  let done = 0;
  legs.forEach((l, i) => {
    done += weights[i]! * (isDone(l) ? 1 : l.progress);
  });
  core.progress = total > 0 ? clamp(done / total, 0, 1) : 0;

  // ETA of the whole trip = last leg's arrival
  const last = legs[legs.length - 1];
  if (last && (last.estArr || last.actualArr)) {
    const at = last.actualArr ?? last.estArr!;
    const rangeMs = last.rangeMs ?? (cur ? 10 * MIN : 0);
    // uncertainty accumulates over legs still to go
    const remainingLegs = legs.filter((l) => !isDone(l)).length;
    const widen = Math.max(1, Math.sqrt(remainingLegs));
    const conf = legs.filter((l) => !isDone(l)).reduce((m, l) => Math.min(m, l.confidence || 0.5), 1);
    const done_ = isDone(last);
    core.eta = {
      at,
      earliest: done_ ? at : iso(Date.parse(at) - (rangeMs / 2) * widen),
      latest: done_ ? at : iso(Date.parse(at) + rangeMs * widen),
      confidence: done_ ? 0.95 : Math.round(conf * 100) / 100,
      basis: legs.some((l) => l.mode !== 'flight' && l.status === 'moving' && l.position?.source === 'phone') ? (last.feed ? 'blend' : 'phone') : last.feed ? 'feed' : 'schedule',
      tz: last.to.tz ?? null,
      delayMin: last.delayMin,
    };
  } else {
    core.eta = null;
  }

  // last seen: the newest of phone ping and current leg position
  const phone = ctx.inp.pings[ctx.inp.pings.length - 1] ?? null;
  const candidates: LivePosition[] = [];
  if (phone) candidates.push(toPosition(phone));
  if (cur?.position && cur.position.source !== 'schedule') candidates.push(cur.position);
  if (cur?.position && cur.position.source === 'schedule' && !phone) candidates.push(cur.position);
  candidates.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  core.lastSeen = candidates[0] ?? core.lastSeen ?? null;
  core.battery = phone?.battery ?? core.battery ?? null;
  core.updatedAt = iso(now);
}

export type { LatLon };
export { shortPlace };
