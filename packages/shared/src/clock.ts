// "I should be there by 6": reading a time of day the way people type it, and finding the next moment it will be that time.

export interface ClockInput {
  h: number;
  m: number;
  /** "6" or "6:30" with no am/pm and no leading zero: could be morning or evening, so the next one to come is used. */
  ambiguous: boolean;
}

/**
 * Accepts 18:30, 18.30, 1830, 6:30pm, 6 pm, 6, 06:30, 18h30. Returns null for anything else, including impossible times.
 * Without am/pm, an hour from 1 to 11 written without a leading zero is read as "whichever comes next" (see `ambiguous`);
 * noon, midnight, 13 to 23 and anything written with a leading zero or as four digits are read as a 24-hour time.
 */
export function parseClockInput(text: string): ClockInput | null {
  const m = /^\s*(\d{1,2})(?:\s*[:.h]\s*(\d{2})|(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?\s*$/i.exec(text);
  if (!m) return null;
  const hourText = m[1]!;
  const compact = m[3]; // "1830": hour and minutes run together, always 24-hour
  if (compact && hourText.length !== 2) return null;
  let h = Number(hourText);
  const min = Number(m[2] ?? compact ?? '0');
  const suffix = (m[4] ?? '').toLowerCase().replace(/\./g, '');
  if (min > 59) return null;
  if (suffix) {
    if (h < 1 || h > 12) return null;
    h = suffix === 'pm' ? (h % 12) + 12 : h % 12;
    return { h, m: min, ambiguous: false };
  }
  if (h > 23) return null;
  const ambiguous = !compact && hourText[0] !== '0' && h >= 1 && h <= 11;
  return { h, m: min, ambiguous };
}

const DAY = 86_400_000;

/**
 * The first moment after `afterMs` when the clock in a place `utcOffsetMin` minutes ahead of UTC shows this time. An ambiguous "6" can mean
 * 06:00 or 18:00, so whichever comes first is used.
 */
export function nextClockTime(input: ClockInput, afterMs: number, utcOffsetMin: number): number {
  const offset = utcOffsetMin * 60_000;
  const midnight = Math.floor((afterMs + offset) / DAY) * DAY - offset;
  const hours = input.ambiguous ? [input.h, (input.h + 12) % 24] : [input.h];
  const times: number[] = [];
  for (const h of hours) {
    const t = midnight + (h * 60 + input.m) * 60_000;
    times.push(t > afterMs ? t : t + DAY);
  }
  return Math.min(...times);
}
