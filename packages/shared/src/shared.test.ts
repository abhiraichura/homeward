import { describe, expect, it } from 'vitest';
import {
  nextClockTime,
  parseClockInput,
  bearingDeg, destinationPoint, distanceM, formatClock, formatDistance, formatDuration, greatCircleInterpolate,
  inQuietHours, levelIncludes, visibleLevel, maskContact, polylineLengthM, projectOnPolyline, simplify, timeAgo, CreateTripSchema, SignupSchema,
  COUNTRY_NAMES, DIAL_CODES, formatPhone, toE164,
} from './index';

describe('geo', () => {
  it('computes known distances', () => {
    // London (51.5074,-0.1278) → Paris (48.8566,2.3522) ≈ 343.5 km
    const d = distanceM(51.5074, -0.1278, 48.8566, 2.3522);
    expect(d).toBeGreaterThan(340_000);
    expect(d).toBeLessThan(347_000);
  });
  it('bearing and destination are consistent', () => {
    const [la, lo] = destinationPoint(10, 20, 90, 100_000);
    expect(distanceM(10, 20, la, lo)).toBeCloseTo(100_000, -2);
    expect(bearingDeg(10, 20, la, lo)).toBeGreaterThan(89);
    expect(bearingDeg(10, 20, la, lo)).toBeLessThan(91);
  });
  it('projects onto a polyline', () => {
    const line: Array<[number, number]> = [[0, 0], [0, 1], [1, 1]];
    const p = projectOnPolyline([0.0005, 0.5], line)!;
    expect(p.idx).toBe(0);
    expect(p.offM).toBeLessThan(80);
    expect(p.alongM).toBeCloseTo(distanceM(0, 0, 0, 0.5), -2);
    expect(p.totalM).toBeCloseTo(polylineLengthM(line), 0);
  });
  it('interpolates a great circle', () => {
    const mid = greatCircleInterpolate([0, 0], [0, 90], 0.5);
    expect(mid[0]).toBeCloseTo(0, 5);
    expect(mid[1]).toBeCloseTo(45, 5);
  });
  it('simplifies a straight track to its endpoints', () => {
    const pts: Array<[number, number]> = Array.from({ length: 50 }, (_, i) => [0, i * 0.001]);
    expect(simplify(pts, 5)).toHaveLength(2);
  });
});

describe('format', () => {
  it('formats clocks in a timezone', () => {
    expect(formatClock('2026-10-21T15:02:00Z', 'Europe/Lisbon')).toBe('16:02');
    expect(formatClock('2026-10-21T15:02:00Z', 'America/New_York', true)).toBe('11:02 am');
  });
  it('formats durations and distances', () => {
    expect(formatDuration(95)).toBe('1 h 35 min');
    expect(formatDuration(0.2)).toBe('now');
    expect(formatDistance(12_400)).toBe('12 km');
    expect(formatDistance(1609.344, 'imperial')).toBe('1.0 mi');
  });
  it('handles quiet hours across midnight', () => {
    const q = { from: '22:00', to: '07:00' };
    expect(inQuietHours(Date.parse('2026-10-21T23:30:00Z'), q, 'UTC')).toBe(true);
    expect(inQuietHours(Date.parse('2026-10-21T12:00:00Z'), q, 'UTC')).toBe(false);
    expect(inQuietHours(Date.parse('2026-10-21T06:59:00Z'), q, 'UTC')).toBe(true);
  });
  it('masks contacts', () => {
    expect(maskContact('sms', '+44 7700 900123')).toBe('+44•••••0123');
    expect(maskContact('email', 'mum@example.com')).toBe('m•••@example.com');
  });
  it('time ago', () => {
    const now = Date.parse('2026-10-21T12:00:00Z');
    expect(timeAgo('2026-10-21T11:56:00Z', now)).toBe('4 min ago');
    expect(timeAgo('2026-10-21T11:59:50Z', now)).toBe('just now');
  });
});

describe('event levels', () => {
  it('arrival-level watchers only get arrival events', () => {
    expect(levelIncludes('arrival', 'trip_completed')).toBe(true);
    // "problems only": told about trouble, not about arrival or departure or a low battery
    expect(levelIncludes('alerts', 'sos')).toBe(true);
    expect(levelIncludes('alerts', 'delayed')).toBe(true);
    expect(levelIncludes('alerts', 'overdue')).toBe(true);
    expect(levelIncludes('alerts', 'trip_completed')).toBe(false);
    expect(levelIncludes('alerts', 'trip_started')).toBe(false);
    expect(levelIncludes('alerts', 'low_battery')).toBe(false);
    expect(levelIncludes('alerts', 'note')).toBe(false);
    expect(visibleLevel('alerts')).toBe('key');
    expect(visibleLevel('arrival')).toBe('arrival');
    expect(levelIncludes('arrival', 'leg_departed')).toBe(false);
    expect(levelIncludes('key', 'leg_departed')).toBe(true);
    expect(levelIncludes('key', 'stopped')).toBe(false);
    expect(levelIncludes('all', 'stopped')).toBe(true);
  });
});

describe('schemas', () => {
  it('requires consent and normalises dates', () => {
    const ok = CreateTripSchema.safeParse({
      legs: [{ mode: 'car', from: { name: 'A', lat: 1, lon: 1 }, to: { name: 'B', lat: 2, lon: 2 }, schedDep: '2026-10-21T10:00:00+01:00' }],
      consent: true,
    });
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data.legs[0]!.schedDep).toBe('2026-10-21T09:00:00.000Z');
    const bad = CreateTripSchema.safeParse({ legs: [], consent: false });
    expect(bad.success).toBe(false);
  });
  it('accepts taxi, motorbike and bicycle legs without any ticket times', () => {
    for (const mode of ['taxi', 'motorbike', 'bicycle']) {
      const r = CreateTripSchema.safeParse({ legs: [{ mode, from: { name: 'A', lat: 1, lon: 1 }, to: { name: 'B', lat: 2, lon: 2 } }], consent: true });
      expect(r.success, mode).toBe(true);
    }
  });
  it('signup needs age confirmation', () => {
    expect(SignupSchema.safeParse({ email: 'A@B.co', password: 'longenough', name: 'A', ageConfirmed: true }).success).toBe(true);
    expect(SignupSchema.safeParse({ email: 'a@b.co', password: 'longenough', name: 'A', ageConfirmed: false }).success).toBe(false);
  });
});

describe('phone numbers', () => {
  const ok = (input: string, region: string | null, e164: string) => {
    const r = toE164(input, region);
    expect(r.ok, input).toBe(true);
    if (r.ok) expect(r.e164, input).toBe(e164);
  };
  it('keeps numbers that already have a country code, however they are written', () => {
    ok('+44 7700 900123', null, '+447700900123');
    ok('0044 7700 900123', null, '+447700900123');
    ok('+44 (0) 7700 900123', 'IN', '+447700900123');
    ok('+91-98765-43210', 'GB', '+919876543210');
    ok('+234 803 123 4567', null, '+2348031234567');
  });
  it('reads local numbers in the traveller\'s own country', () => {
    ok('07700 900123', 'GB', '+447700900123');
    ok('98765 43210', 'IN', '+919876543210');
    ok('0803 123 4567', 'NG', '+2348031234567');
    ok('(202) 555-0123', 'US', '+12025550123');
    ok('1 202 555 0123', 'US', '+12025550123');
    ok('8 912 345 67 89', 'RU', '+79123456789');
    ok('612 345 678', 'ES', '+34612345678');
  });
  it('asks again rather than guess', () => {
    expect(toE164('07700 900123', null)).toEqual({ ok: false, reason: 'needs_country' });
    expect(toE164('07700 900123', 'ZZ')).toEqual({ ok: false, reason: 'needs_country' });
    expect(toE164('', 'GB')).toEqual({ ok: false, reason: 'empty' });
    expect(toE164('call me', 'GB')).toEqual({ ok: false, reason: 'letters' });
    expect(toE164('+44 77', null)).toEqual({ ok: false, reason: 'too_short' });
    expect(toE164('+44 7700 9001 2345 6789', null)).toEqual({ ok: false, reason: 'too_long' });
  });
  it('shows the number back in a readable form', () => {
    expect(formatPhone('+447700900123')).toBe('+44 7700 900 123');
    expect(formatPhone('+919876543210')).toBe('+91 9876 543 210');
    expect(formatPhone('+2348031234567')).toBe('+234 8031 234 567');
  });
  it('knows a calling code for every country it names', () => {
    for (const k of Object.keys(COUNTRY_NAMES)) expect(DIAL_CODES[k], k).toBeTruthy();
    for (const k of Object.keys(DIAL_CODES)) expect(COUNTRY_NAMES[k], k).toBeTruthy();
  });
});

describe('a time of day typed by a person', () => {
  const ok = (t: string) => parseClockInput(t);
  it('reads the ways people write it', () => {
    expect(ok('18:30')).toEqual({ h: 18, m: 30, ambiguous: false });
    expect(ok('18.30')).toEqual({ h: 18, m: 30, ambiguous: false });
    expect(ok('1830')).toEqual({ h: 18, m: 30, ambiguous: false });
    expect(ok('18h30')).toEqual({ h: 18, m: 30, ambiguous: false });
    expect(ok('6:30pm')).toEqual({ h: 18, m: 30, ambiguous: false });
    expect(ok('6 PM')).toEqual({ h: 18, m: 0, ambiguous: false });
    expect(ok('6 p.m.')).toEqual({ h: 18, m: 0, ambiguous: false });
    expect(ok('12am')).toEqual({ h: 0, m: 0, ambiguous: false });
    expect(ok('12:15 pm')).toEqual({ h: 12, m: 15, ambiguous: false });
    expect(ok('06:30')).toEqual({ h: 6, m: 30, ambiguous: false });
    expect(ok('12:30')).toEqual({ h: 12, m: 30, ambiguous: false });
    expect(ok(' 6 ')).toEqual({ h: 6, m: 0, ambiguous: true });
    expect(ok('6:30')).toEqual({ h: 6, m: 30, ambiguous: true });
    expect(ok('23:59')).toEqual({ h: 23, m: 59, ambiguous: false });
  });
  it('refuses what is not a time', () => {
    for (const t of ['', 'soon', '25:00', '24:00', '6:60', '13pm', '0pm', '630', '6::30', '6:3', '18:30:15', '6 oclock']) expect(ok(t), t).toBeNull();
  });
  it('finds the next moment it will be that time, in the traveller’s own time zone', () => {
    const utc = (s: string) => Date.parse(s);
    const at = (h: number, m = 0, ambiguous = false) => ({ h, m, ambiguous });
    // 10:00 in London (UTC+1 in October): the next 18:30 is this evening
    expect(nextClockTime(at(18, 30), utc('2026-10-26T09:00:00Z'), 60)).toBe(utc('2026-10-26T17:30:00Z'));
    // 20:00 local: 18:30 has passed, so it is tomorrow
    expect(nextClockTime(at(18, 30), utc('2026-10-26T19:00:00Z'), 60)).toBe(utc('2026-10-27T17:30:00Z'));
    // exactly now is not "after now"
    expect(nextClockTime(at(10, 0), utc('2026-10-26T09:00:00Z'), 60)).toBe(utc('2026-10-27T09:00:00Z'));
    // a zone far from UTC, where the local date differs from the UTC date: 09:00 on the 27th in Auckland (UTC+13), next 07:00 is the 28th
    expect(nextClockTime(at(7, 0), utc('2026-10-26T20:00:00Z'), 13 * 60)).toBe(utc('2026-10-27T18:00:00Z'));
  });
  it('picks whichever of morning and evening comes next for a bare "6"', () => {
    const six = ok('6')!;
    expect(nextClockTime(six, Date.parse('2026-10-26T10:00:00Z'), 0)).toBe(Date.parse('2026-10-26T18:00:00Z'));
    expect(nextClockTime(six, Date.parse('2026-10-26T19:00:00Z'), 0)).toBe(Date.parse('2026-10-27T06:00:00Z'));
    expect(nextClockTime(six, Date.parse('2026-10-26T03:00:00Z'), 0)).toBe(Date.parse('2026-10-26T06:00:00Z'));
  });
});
