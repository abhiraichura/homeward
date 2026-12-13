// Small, dependency-free security building blocks: one-time passwords (RFC 6238), sealing secrets at rest,
// keyed hashes for short codes, recovery codes, and the breached-password check.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// ------------------------------------------------------------------ base32 (RFC 4648)

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('invalid base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

// ------------------------------------------------------------------ TOTP (RFC 4226 / 6238, SHA-1, 30 s, 6 digits)

export const TOTP_STEP_SEC = 30;

export function hotp(secret: Buffer, counter: number, digits = 6): string {
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  msg.writeUInt32BE(counter >>> 0, 4);
  const h = createHmac('sha1', secret).update(msg).digest();
  const off = h[h.length - 1]! & 0xf;
  const bin = ((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!;
  return String(bin % 10 ** digits).padStart(digits, '0');
}

export const totpStep = (atMs: number) => Math.floor(atMs / 1000 / TOTP_STEP_SEC);
export const totpCode = (secret: Buffer, atMs: number, digits = 6) => hotp(secret, totpStep(atMs), digits);

const safeEq = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Accepts the current 30-second code and one either side (clock drift). A step that was already used, or any earlier one,
 * is refused so a code cannot be replayed. Returns the accepted step or null.
 */
export function verifyTotp(secret: Buffer, code: string, atMs: number, lastStep = 0): number | null {
  const c = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const now = totpStep(atMs);
  let hit: number | null = null;
  for (const d of [-1, 0, 1]) {
    const step = now + d;
    // no early exit, so timing does not reveal which window matched
    if (safeEq(hotp(secret, step), c) && step > lastStep && hit === null) hit = step;
  }
  return hit;
}

export const newTotpSecret = () => randomBytes(20);

export function otpauthUri(issuer: string, account: string, secret: Buffer): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${base32Encode(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${TOTP_STEP_SEC}`;
}

// ------------------------------------------------------------------ sealing secrets at rest (AES-256-GCM)

export function seal(key: Buffer, plain: string, aad = ''): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  if (aad) c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

export function unseal(key: Buffer, sealed: string, aad = ''): string {
  const [v, iv, tag, ct] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('bad sealed value');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  if (aad) d.setAAD(Buffer.from(aad));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

/** HMAC with the server's data key: a leaked database alone cannot be used to test guesses for short codes. */
export const keyedHash = (key: Buffer, label: string, value: string) => createHmac('sha256', key).update(`${label}\0${value}`).digest('hex');

export const hashEquals = (a: string, b: string) => safeEq(a, b);

// ------------------------------------------------------------------ recovery codes

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function newRecoveryCodes(n = 10): string[] {
  return Array.from({ length: n }, () => {
    const b = randomBytes(10);
    const s = Array.from(b, (x) => RECOVERY_ALPHABET[x % RECOVERY_ALPHABET.length]).join('');
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}

/** "abcde 12345", "ABCDE12345" and "ABCDE-12345" are the same code. */
export const normalizeRecovery = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const looksLikeRecovery = (s: string) => normalizeRecovery(s).length === 10;

// ------------------------------------------------------------------ breached passwords (Have I Been Pwned range API)

export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; text(): Promise<string> }>;

/**
 * Only the first 5 characters of the password's SHA-1 leave this server (k-anonymity), never the password.
 * Fails open: if the service cannot be reached, sign-up is not blocked.
 */
export async function isBreachedPassword(password: string, fetchFn: FetchLike, timeoutMs = 2500): Promise<boolean> {
  const sha = createHash('sha1').update(password).digest('hex').toUpperCase();
  const prefix = sha.slice(0, 5);
  const suffix = sha.slice(5);
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchFn(`https://api.pwnedpasswords.com/range/${prefix}`, { headers: { 'Add-Padding': 'true', 'User-Agent': 'homeward-server' }, signal: ctl.signal });
      if (!res.ok) return false;
      const body = await res.text();
      for (const line of body.split(/\r?\n/)) {
        const [s, n] = line.split(':');
        if (s?.trim() === suffix && Number(n) > 0) return true;
      }
      return false;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}
