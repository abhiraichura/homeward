// Formatting helpers that behave the same on Node, Hermes and browsers.

function dtf(tz: string | null | undefined, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: tz ?? undefined });
  } catch {
    return new Intl.DateTimeFormat('en-GB', opts);
  }
}

/** "16:02" or "4:02 pm" in the given IANA timezone. */
export function formatClock(iso: string | null | undefined, tz?: string | null, hour12?: boolean | null): string {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  const use12 = hour12 === true;
  const s = dtf(tz, { hour: use12 ? 'numeric' : '2-digit', minute: '2-digit', hour12: use12 }).format(d);
  return use12 ? s.toLowerCase() : s;
}

/** "Tue 21 Oct, 16:02" */
export function formatDayTime(iso: string | null | undefined, tz?: string | null, hour12?: boolean | null): string {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  const day = dtf(tz, { weekday: 'short', day: 'numeric', month: 'short' }).format(d);
  return `${day}, ${formatClock(iso, tz, hour12)}`;
}

/** "21 Oct" */
export function formatDay(iso: string | null | undefined, tz?: string | null): string {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  return dtf(tz, { day: 'numeric', month: 'short' }).format(d);
}

/** "Tue 21 Oct 2026" */
export function formatDayLong(iso: string | null | undefined, tz?: string | null): string {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  return dtf(tz, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}

/** Short zone label such as "GMT+1" or "EST". */
export function tzLabel(iso: string, tz?: string | null): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz ?? undefined, timeZoneName: 'short' }).formatToParts(new Date(iso));
    return parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
  } catch {
    return '';
  }
}

/** Local calendar date (YYYY-MM-DD) in a timezone. */
export function localDate(iso: string, tz?: string | null): string {
  const parts = dtf(tz, { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(iso));
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}-${g('day')}`;
}

/** Minutes since midnight in a timezone. */
export function minutesOfDay(ms: number, tz?: string | null): number {
  const parts = dtf(tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

/** True if the instant falls in a quiet window ("22:00" → "07:00" wraps midnight). */
export function inQuietHours(ms: number, quiet: { from: string; to: string } | null | undefined, tz?: string | null): boolean {
  if (!quiet) return false;
  const [fh, fm] = quiet.from.split(':').map(Number) as [number, number];
  const [th, tm] = quiet.to.split(':').map(Number) as [number, number];
  const from = fh * 60 + fm;
  const to = th * 60 + tm;
  if (from === to) return false;
  const now = minutesOfDay(ms, tz);
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/** 95 → "1 h 35 min", 40 → "40 min", 0 → "now" */
export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 1) return 'now';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h >= 48) return `${Math.round(h / 24)} days`;
  return r ? `${h} h ${r} min` : `${h} h`;
}

export function formatDistance(meters: number, units: 'metric' | 'imperial' = 'metric'): string {
  if (units === 'imperial') {
    const mi = meters / 1609.344;
    if (mi < 0.1) return `${Math.round(meters * 3.28084)} ft`;
    return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
  }
  if (meters < 950) return `${Math.round(meters / 10) * 10} m`;
  const km = meters / 1000;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

/** "just now", "4 min ago", "2 h ago", "3 days ago" */
export function timeAgo(iso: string | null | undefined, nowMs: number = Date.now()): string {
  if (!iso) return 'never';
  const diff = Math.max(0, nowMs - new Date(iso).getTime());
  const s = diff / 1000;
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0]![0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]![0] ?? '') : '';
  return (first + last).toUpperCase();
}

export const AVATAR_COLORS = ['#2b6cd9', '#0f9d82', '#d9822b', '#b8438f', '#6b57d6', '#c2493f', '#2f7d32', '#00809d'];

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
/** Relative luminance of "#rrggbb" (WCAG). */
export function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return 0.2126 * channel(parseInt(n.slice(0, 2), 16)) + 0.7152 * channel(parseInt(n.slice(2, 4), 16)) + 0.0722 * channel(parseInt(n.slice(4, 6), 16));
}
/** White or dark navy, whichever is easier to read on this background. Used for text on avatars and coloured badges. */
export function readableOn(bg: string): '#ffffff' | '#0b1b3a' {
  const l = luminance(bg);
  const white = 1.05 / (l + 0.05);
  const dark = (l + 0.05) / (luminance('#0b1b3a') + 0.05);
  return white >= dark ? '#ffffff' : '#0b1b3a';
}

/** Contrast ratio (1 to 21) between two "#rrggbb" colours. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Darkens a colour just enough that white or navy text on it reaches WCAG AA (4.5:1). Colours that already pass are returned unchanged. */
export function legibleBg(bg: string): string {
  let c = bg;
  for (let i = 0; i < 12; i++) {
    if (Math.max(contrast(c, '#ffffff'), contrast(c, '#0b1b3a')) >= 4.5) return c;
    const h = c.replace('#', '');
    c = '#' + [0, 2, 4].map((k) => Math.round(parseInt(h.slice(k, k + 2), 16) * 0.92).toString(16).padStart(2, '0')).join('');
  }
  return c;
}

export function colorForId(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!;
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/**
 * The name used for someone in messages about them. The first word of a name is only the right choice where the family name comes
 * last; in many places (China, Japan, Korea, Vietnam, Hungary and others) it comes first, so a person can say what their family
 * actually calls them.
 */
export function callName(u: { name: string; callName?: string | null; prefs?: { callName?: string | null } | null }): string {
  return (u.callName ?? u.prefs?.callName)?.trim() || firstName(u.name);
}

/** "+44•••••1234" or "m•••@example.com" */
export function maskContact(kind: 'sms' | 'whatsapp' | 'email' | null | undefined, contact: string | null | undefined): string | null {
  if (!contact) return null;
  if (kind === 'email') {
    const [u = '', d = ''] = contact.split('@');
    return `${u.slice(0, 1)}•••@${d}`;
  }
  const digits = contact.replace(/[^\d+]/g, '');
  if (digits.length <= 5) return '•••••';
  return `${digits.slice(0, 3)}•••••${digits.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// Wall-clock <-> instant conversions (a time typed "in Tokyo" is not a time "in London")
// ---------------------------------------------------------------------------

/** Offset (ms) of `tz` from UTC at the given instant. */
export function tzOffsetMs(tz: string, at: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(at));
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute'), g('second'));
  return asUtc - Math.floor(at / 1000) * 1000;
}

/** Convert a wall-clock time in `tz` to a UTC ISO string. Handles DST by iterating once. */
export function zonedToIso(y: number, mo: number, d: number, h: number, mi: number, tz: string | null | undefined): string {
  const naive = Date.UTC(y, mo - 1, d, h, mi, 0);
  if (!tz) return new Date(naive).toISOString();
  try {
    let t = naive - tzOffsetMs(tz, naive);
    t = naive - tzOffsetMs(tz, t);
    return new Date(t).toISOString();
  } catch {
    return new Date(naive).toISOString();
  }
}

export interface ZonedParts {
  year: number;
  /** 1-12 */
  month: number;
  day: number;
  hour: number;
  minute: number;
}

/** The wall-clock fields of an instant in a timezone (device zone when `tz` is empty). */
export function zonedParts(ms: number, tz?: string | null): ZonedParts {
  const parts = dtf(tz, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { year: g('year'), month: g('month'), day: g('day'), hour: g('hour') % 24, minute: g('minute') };
}
