// Best-effort parser for pasted booking confirmations (flight emails, itineraries).
// It recognises flights only: airline code + number, IATA airport codes, dates and local times.
// Everything it finds is returned as a *suggestion* the traveller reviews before saving.

import { zonedToIso, type ImportSuggestion, type Place } from '@homeward/shared';
import { AIRLINE_ICAO } from './providers/gazetteer';

export type ResolveAirport = (iata: string) => Promise<Place | null>;

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

// Words that look like airport codes but are not.
const NOT_AIRPORTS = new Set([
  'THE', 'AND', 'FOR', 'PNR', 'REF', 'GMT', 'UTC', 'BST', 'CET', 'EST', 'PST', 'CST', 'MST', 'EDT', 'PDT', 'CDT', 'IST', 'AM', 'PM', 'MON', 'TUE', 'WED', 'THU',
  'FRI', 'SAT', 'SUN', 'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC', 'ETA', 'ETD', 'TBC', 'ECO', 'VAT', 'TAX', 'ADT', 'CHD',
  'INF', 'MR', 'MRS', 'MS', 'MISS', 'ALL', 'ONE', 'NOT', 'YOU', 'YOUR', 'OUT', 'NEW', 'SEE', 'VIA', 'PAX', 'KG', 'LBS', 'USD', 'EUR', 'GBP', 'INR', 'AUD', 'CAD',
]);

interface Hit {
  carrier: string;
  num: string;
  index: number;
  end: number;
}

/** Kept for the tests and callers that import it from here. */
export const localToUtcIso = zonedToIso;

interface DateHit {
  y: number;
  mo: number;
  d: number;
  index: number;
}

function findDates(text: string, defaultYear: number): DateHit[] {
  const out: DateHit[] = [];
  const push = (y: number, mo: number, d: number, index: number) => {
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) out.push({ y, mo, d, index });
  };
  let m: RegExpExecArray | null;
  // 2026-10-21
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/g;
  while ((m = iso.exec(text))) push(+m[1], +m[2], +m[3], m.index);
  // 21 Oct 2026 / 21 October / 21st Oct
  const dmy = /\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3,9})\.?,?(?:\s+(20\d{2}))?\b/g;
  while ((m = dmy.exec(text))) {
    const mo = MONTHS[m[2].toLowerCase()];
    if (mo) push(m[3] ? +m[3] : defaultYear, mo, +m[1], m.index);
  }
  // Oct 21, 2026 / October 21
  const mdy = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d{2}))?\b/g;
  while ((m = mdy.exec(text))) {
    const mo = MONTHS[m[1].toLowerCase()];
    if (mo) push(m[3] ? +m[3] : defaultYear, mo, +m[2], m.index);
  }
  // 21/10/2026 (day first unless the first number is > 12 is false and second > 12)
  const num = /\b(\d{1,2})[/.](\d{1,2})[/.](20\d{2})\b/g;
  while ((m = num.exec(text))) {
    const a = +m[1];
    const b = +m[2];
    if (a > 12) push(+m[3], b, a, m.index);
    else if (b > 12) push(+m[3], a, b, m.index);
    else push(+m[3], b, a, m.index); // ambiguous: assume day-first, and say so in warnings
  }
  return out.sort((x, y) => x.index - y.index).filter((x, i, arr) => !arr.slice(0, i).some((p) => Math.abs(p.index - x.index) < 3 && p.d === x.d && p.mo === x.mo));
}

interface TimeHit {
  h: number;
  mi: number;
  index: number;
  plusDays: number;
}

function findTimes(text: string): TimeHit[] {
  const out: TimeHit[] = [];
  const re = /\b([01]?\d|2[0-3]):([0-5]\d)\s*([ap]\.?m\.?)?(?:\s*\(?\+(\d)\)?)?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let h = +m[1];
    const ap = m[3]?.toLowerCase().replace(/\./g, '');
    if (ap) {
      if (h > 12 || h === 0) continue;
      if (ap === 'pm' && h < 12) h += 12;
      if (ap === 'am' && h === 12) h = 0;
    }
    out.push({ h, mi: +m[2], index: m.index, plusDays: m[4] ? +m[4] : 0 });
  }
  return out;
}

export async function parseBookingText(text: string, opts: { defaultYear?: number; now?: number; resolve: ResolveAirport }): Promise<ImportSuggestion> {
  const warnings: string[] = [];
  const clean = text.replace(/\r/g, '').replace(/[ \t]+/g, ' ');
  const defaultYear = opts.defaultYear ?? new Date(opts.now ?? Date.now()).getUTCFullYear();

  // 1) flight numbers: known airline code + 1-4 digits
  const hits: Hit[] = [];
  const re = /\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    if (!AIRLINE_ICAO[m[1]]) continue;
    // ignore things like "AM 10" in "10 AM" or years: require not preceded by digit
    if (/\d/.test(clean[m.index - 1] ?? '')) continue;
    hits.push({ carrier: m[1], num: m[2], index: m.index, end: m.index + m[0].length });
  }
  // de-duplicate identical numbers that appear twice in a row (e.g. in a summary and in the detail)
  const seen = new Set<string>();
  const unique = hits.filter((h) => {
    const k = `${h.carrier}${h.num}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  if (!unique.length) {
    return {
      legs: [],
      confidence: 'low',
      warnings: ['I could not find a flight number (like BA117). Add the legs manually. Only flights are recognised from pasted text.'],
    };
  }

  const dates = findDates(clean, defaultYear);
  if (/\b\d{1,2}[/.]\d{1,2}[/.]20\d{2}\b/.test(clean)) warnings.push('Some dates use a numeric format; I read them as day/month/year. Please double-check.');
  if (!dates.length) warnings.push('No dates found; set them before saving.');

  const lineStartOf = (idx: number) => clean.lastIndexOf('\n', idx - 1) + 1;
  const lineEndOf = (idx: number) => {
    const e = clean.indexOf('\n', idx);
    return e === -1 ? clean.length : e;
  };

  const legs: ImportSuggestion['legs'] = [];
  let confidenceScore = 0;
  let lastDate: DateHit | null = null;

  for (let i = 0; i < unique.length; i++) {
    const h = unique[i];
    const flightLine = lineStartOf(h.index);
    const prevFlightLineEnd = i > 0 ? lineEndOf(unique[i - 1].index) : -1;
    const segEnd = i + 1 < unique.length ? lineStartOf(unique[i + 1].index) : clean.length;
    const seg = clean.slice(flightLine, segEnd);
    const segAbs = (idx: number) => idx + flightLine;

    // For the first flight, also look at the lines just above it ("Heathrow (LHR) → Lisbon (LIS)" headers).
    const above = i === 0 ? clean.slice(Math.max(0, flightLine - 160), flightLine) : '';

    const codesFrom = (t: string) => {
      const out: string[] = [];
      const cre = /\b([A-Z]{3})\b/g;
      let cm: RegExpExecArray | null;
      while ((cm = cre.exec(t))) if (!NOT_AIRPORTS.has(cm[1]) && !out.includes(cm[1])) out.push(cm[1]);
      return out;
    };
    let codes = codesFrom(seg);
    if (codes.length < 2 && above) codes = [...codesFrom(above), ...codes].filter((c, k, a) => a.indexOf(c) === k);

    const resolved: Array<{ code: string; place: Place }> = [];
    for (const c of codes) {
      if (resolved.length >= 2) break;
      const p = await opts.resolve(c).catch(() => null);
      if (p) resolved.push({ code: c, place: { ...p, iata: p.iata ?? c } });
    }
    const from = resolved[0]?.place ?? null;
    const to = resolved[1]?.place ?? null;

    // Date: on the flight's own line, else the closest header above it (after the previous flight's line),
    // else below it within this flight's block, else the previous flight's date (same-day connections).
    const own = dates.find((d) => d.index >= flightLine && d.index <= lineEndOf(h.index));
    const header = [...dates].reverse().find((d) => d.index > prevFlightLineEnd && d.index < flightLine);
    const below = dates.find((d) => d.index > lineEndOf(h.index) && d.index < segEnd);
    const dateHit: DateHit | null = own ?? header ?? below ?? lastDate;
    if (dateHit) lastDate = dateHit;

    // Times: the first two clock times from the flight number onwards within this block.
    const times = findTimes(seg).filter((t) => segAbs(t.index) >= h.index - 30);
    const dep = times[0] ?? null;
    const arr = times[1] ?? null;

    let schedDep: string | null = null;
    let schedArr: string | null = null;
    if (dateHit && dep && from) {
      schedDep = localToUtcIso(dateHit.y, dateHit.mo, dateHit.d, dep.h, dep.mi, from.tz);
      if (arr && to) {
        const bd = new Date(Date.UTC(dateHit.y, dateHit.mo - 1, dateHit.d + arr.plusDays));
        let iso = localToUtcIso(bd.getUTCFullYear(), bd.getUTCMonth() + 1, bd.getUTCDate(), arr.h, arr.mi, to.tz);
        let guard = 0;
        while (Date.parse(iso) <= Date.parse(schedDep) && guard++ < 2) iso = new Date(Date.parse(iso) + 86400_000).toISOString();
        // no scheduled flight is longer than ~20 h
        if (Date.parse(iso) - Date.parse(schedDep) <= 21 * 3600_000) schedArr = iso;
        else warnings.push(`${h.carrier}${h.num}: the arrival time looks wrong, please check it.`);
      }
    }

    let score = 0;
    if (from) score++;
    if (to) score++;
    if (schedDep) score++;
    if (schedArr) score++;
    confidenceScore += score;
    if (!from || !to) warnings.push(`${h.carrier}${h.num}: I could not tell both airports (use their 3-letter codes, like LHR).`);
    else if (!schedDep) warnings.push(`${h.carrier}${h.num}: I could not read the departure date and time.`);

    legs.push({ mode: 'flight', carrier: h.carrier, number: `${h.carrier}${h.num}`, from, to, schedDep, schedArr, note: null });
  }

  const max = legs.length * 4;
  const ratio = max ? confidenceScore / max : 0;
  return { legs, confidence: ratio >= 0.95 ? 'high' : ratio >= 0.6 ? 'medium' : 'low', warnings: [...new Set(warnings)] };
}
