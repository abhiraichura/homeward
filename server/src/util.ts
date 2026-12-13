import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>;

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const bad = (message: string, code = 'bad_request', details?: unknown) => new HttpError(400, code, message, details);
export const unauthorized = (message = 'Please sign in', code = 'unauthorized') => new HttpError(401, code, message);
export const forbidden = (message = "You don't have access to this", code = 'forbidden') => new HttpError(403, code, message);
export const notFound = (message = 'Not found', code = 'not_found') => new HttpError(404, code, message);
export const tooMany = (message: string, code = 'too_many_attempts') => new HttpError(429, code, message);
export const conflict = (message: string, code = 'conflict') => new HttpError(409, code, message);

export const newId = () => randomUUID();

/** One canonical form per phone number or email, so "+44 7700 900123" and "0044-7700-900123" count as the same person. */
export function normaliseContact(kind: 'sms' | 'whatsapp' | 'email', contact: string): string {
  if (kind === 'email') return contact.trim().toLowerCase();
  const digits = contact.replace(/\D/g, '');
  return digits.replace(/^00/, '');
}
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const nowIso = () => new Date().toISOString();
export const toIso = (ms: number) => new Date(ms).toISOString();

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function inviteCode(len = 8): string {
  const bytes = randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i++) s += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  return s;
}

export function numericCode(len = 6): string {
  const n = randomBytes(4).readUInt32BE(0) % 10 ** len;
  return String(n).padStart(len, '0');
}

// OWASP's current minimum for scrypt is N=2^17, r=8, p=1 (about 128 MiB per hash). Tests use a cheap setting so the suite stays fast.
const N = process.env.NODE_ENV === 'test' ? 2 ** 14 : 2 ** 17;
const SCRYPT_MAXMEM = 256 * 1024 * 1024;
export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(pw, salt, 64, { N, r: 8, p: 1, maxmem: SCRYPT_MAXMEM });
  return `scrypt$${N}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [scheme, n, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'scrypt' || !n || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const got = await scrypt(pw, Buffer.from(saltB64, 'base64'), expected.length, { N: Number(n), r: 8, p: 1, maxmem: SCRYPT_MAXMEM });
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/** True when a stored hash was made with weaker settings than today's; it is replaced on the next successful sign-in. */
export const passwordNeedsRehash = (stored: string) => Number(stored.split('$')[1]) !== N;

let dummy: Promise<string> | null = null;
/** A real hash of a throwaway password, so signing in as an unknown email takes as long as a real attempt. */
export const dummyPasswordHash = () => (dummy ??= hashPassword(randomBytes(16).toString('hex')));

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function jsonParse<T>(s: unknown, fallback: T): T {
  if (typeof s !== 'string' || s === '') return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

export interface Clock {
  now(): number;
}
export const systemClock: Clock = { now: () => Date.now() };

/**
 * Per-account brake on password guessing. The per-IP rate limit does not stop a botnet that spreads guesses across many
 * addresses, so failures are also counted per email address. After `max` failures inside `windowMs` the account refuses
 * sign-in attempts for `lockMs` without even checking the password (so the lock cannot be used to test guesses).
 * A correct sign-in clears the count. Password reset still works while locked, so an owner is never stranded.
 */
/** A per-UTC-day allowance, for things that cost money per call. Resets at midnight UTC. */
export class DailyBudget {
  private day = '';
  private used = 0;
  constructor(private readonly limit: number, private readonly now: () => number = Date.now) {}
  /** True (and counted) while today's allowance lasts. A limit of 0 means no limit. */
  take(): boolean {
    const today = new Date(this.now()).toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.used = 0;
    }
    if (this.limit <= 0) return true;
    if (this.used >= this.limit) return false;
    this.used++;
    return true;
  }
  get exhausted(): boolean {
    return this.limit > 0 && this.used >= this.limit;
  }
}

export class LoginThrottle {
  private m = new Map<string, { fails: number; first: number; until: number }>();
  constructor(private max = 8, private windowMs = 15 * 60_000, private lockMs = 10 * 60_000, private now: () => number = Date.now) {}
  /** Seconds the caller must wait, or 0 when an attempt is allowed. */
  retryAfter(key: string): number {
    const e = this.m.get(key);
    if (!e) return 0;
    const t = this.now();
    if (e.until > t) return Math.ceil((e.until - t) / 1000);
    if (t - e.first > this.windowMs) this.m.delete(key);
    return 0;
  }
  fail(key: string): void {
    const t = this.now();
    let e = this.m.get(key);
    if (!e || t - e.first > this.windowMs || e.until <= t && e.until !== 0) e = { fails: 0, first: t, until: 0 };
    e.fails++;
    if (e.fails >= this.max) e.until = t + this.lockMs;
    this.m.set(key, e);
    if (this.m.size > 20_000) for (const [k, v] of this.m) if (v.until < t && t - v.first > this.windowMs) this.m.delete(k);
  }
  clear(key: string): void {
    this.m.delete(key);
  }
}
