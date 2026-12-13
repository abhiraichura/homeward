import { describe, expect, it } from 'vitest';
import type { Place } from '@homeward/shared';
import { localToUtcIso, parseBookingText } from '../src/importer';
import { byIata } from '../src/providers/gazetteer';
import { tzOf } from '../src/providers/geo';

const resolve = async (code: string): Promise<Place | null> => {
  const g = byIata(code);
  return g ? { name: g.name, lat: g.lat, lon: g.lon, iata: g.iata, tz: tzOf(g.lat, g.lon) } : null;
};

describe('localToUtcIso', () => {
  it('converts wall-clock times with DST', () => {
    expect(localToUtcIso(2026, 7, 1, 12, 0, 'Europe/London')).toBe('2026-07-01T11:00:00.000Z');
    expect(localToUtcIso(2026, 1, 1, 12, 0, 'Europe/London')).toBe('2026-01-01T12:00:00.000Z');
    expect(localToUtcIso(2026, 10, 21, 8, 15, 'America/New_York')).toBe('2026-10-21T12:15:00.000Z');
    expect(localToUtcIso(2026, 10, 21, 8, 15, 'Asia/Kolkata')).toBe('2026-10-21T02:45:00.000Z');
  });
  it('falls back to UTC with no zone', () => {
    expect(localToUtcIso(2026, 10, 21, 8, 15, null)).toBe('2026-10-21T08:15:00.000Z');
  });
});

describe('parseBookingText', () => {
  it('reads a simple one-way flight', async () => {
    const r = await parseBookingText(
      `Your booking is confirmed. Booking reference: ABC123
       Outbound: Wed 21 Oct 2026
       BA 117  London Heathrow (LHR) 08:15  ->  Lisbon (LIS) 10:45`,
      { resolve },
    );
    expect(r.legs).toHaveLength(1);
    const l = r.legs[0];
    expect(l.number).toBe('BA117');
    expect(l.carrier).toBe('BA');
    expect(l.from?.iata).toBe('LHR');
    expect(l.to?.iata).toBe('LIS');
    // 08:15 BST/GMT London on 21 Oct 2026 = 07:15Z (BST ended 25 Oct), 10:45 Lisbon (WEST, UTC+1) = 09:45Z
    expect(l.schedDep).toBe('2026-10-21T07:15:00.000Z');
    expect(l.schedArr).toBe('2026-10-21T09:45:00.000Z');
    expect(r.confidence).toBe('high');
  });

  it('reads two legs with their own dates and a next-day arrival', async () => {
    const r = await parseBookingText(
      `Outbound  21 October 2026
       EK 28   Manchester MAN 14:30   Dubai DXB 00:35 +1
       Return  4 Nov 2026
       QR 1  DXB 03:10  LHR 07:20`,
      { resolve },
    );
    expect(r.legs.map((l) => l.number)).toEqual(['EK28', 'QR1']);
    // MAN 14:30 BST (UTC+1) = 13:30Z; DXB 00:35 +1 = 20:35Z the same day
    expect(r.legs[0].schedDep).toBe('2026-10-21T13:30:00.000Z');
    expect(r.legs[0].schedArr).toBe('2026-10-21T20:35:00.000Z');
    expect(r.legs[1].schedDep).toBe('2026-11-03T23:10:00.000Z');
    expect(r.legs[1].to?.iata).toBe('LHR');
    expect(Date.parse(r.legs[1].schedArr!)).toBeGreaterThan(Date.parse(r.legs[1].schedDep!));
  });

  it('understands 12-hour times and month-first dates', async () => {
    const r = await parseBookingText(`Oct 21, 2026\nUA 901 EWR 6:45 PM → LHR 6:55 AM +1`, { resolve });
    expect(r.legs).toHaveLength(1);
    expect(r.legs[0].from?.iata).toBe('EWR');
    expect(r.legs[0].schedDep).toBe('2026-10-21T22:45:00.000Z');
    expect(r.legs[0].schedArr).toBe('2026-10-22T05:55:00.000Z'); // 06:55 BST? Oct 22 London is BST (UTC+1)
  });

  it('warns when it cannot understand the text', async () => {
    const r = await parseBookingText('Dinner on Saturday at the usual place, bring wine please', { resolve });
    expect(r.legs).toHaveLength(0);
    expect(r.confidence).toBe('low');
    expect(r.warnings[0]).toMatch(/flight number/i);
  });

  it('flags incomplete flights instead of guessing', async () => {
    const r = await parseBookingText('Flight BA117 tomorrow morning', { resolve });
    expect(r.legs).toHaveLength(1);
    expect(r.legs[0].schedDep).toBeNull();
    expect(r.confidence).toBe('low');
    expect(r.warnings.length).toBeGreaterThan(0);
  });

  it('does not mistake common words for airports', async () => {
    const r = await parseBookingText('BA117 THE LHR 08:15 AND LIS 10:45 on 21 Oct 2026 PNR', { resolve });
    expect(r.legs[0].from?.iata).toBe('LHR');
    expect(r.legs[0].to?.iata).toBe('LIS');
  });
});
