import { describe, expect, it } from 'vitest';
import {
  base32Decode, base32Encode, hotp, isBreachedPassword, keyedHash, newRecoveryCodes, normalizeRecovery, otpauthUri, seal, totpCode, unseal, verifyTotp,
} from '../src/security';
import { createHash, randomBytes } from 'node:crypto';

describe('one-time passwords (RFC 6238 test vectors, SHA-1)', () => {
  const secret = Buffer.from('12345678901234567890');
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('time %i gives %s', (t, expected) => {
    expect(totpCode(secret, t * 1000, 8)).toBe(expected);
    expect(totpCode(secret, t * 1000, 6)).toBe(expected.slice(2));
  });

  it('RFC 4226 counter vectors', () => {
    const want = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
    want.forEach((w, i) => expect(hotp(secret, i)).toBe(w));
  });

  it('accepts one step either side, refuses a replay and anything older', () => {
    const at = 1_700_000_000_000;
    const step = Math.floor(at / 30000);
    const code = totpCode(secret, at);
    expect(verifyTotp(secret, code, at, 0)).toBe(step);
    expect(verifyTotp(secret, code, at + 30_000, 0)).toBe(step); // a little clock drift
    expect(verifyTotp(secret, code, at + 90_000, 0)).toBeNull(); // too old
    expect(verifyTotp(secret, code, at, step)).toBeNull(); // already used
    expect(verifyTotp(secret, code, at, step + 5)).toBeNull();
    expect(verifyTotp(secret, '12345', at, 0)).toBeNull();
    expect(verifyTotp(secret, 'abcdef', at, 0)).toBeNull();
    expect(verifyTotp(secret, code.slice(0, 3) + ' ' + code.slice(3), at, 0)).toBe(step); // "123 456"
  });
});

describe('base32', () => {
  it.each([['f', 'MY'], ['fo', 'MZXQ'], ['foo', 'MZXW6'], ['foob', 'MZXW6YQ'], ['fooba', 'MZXW6YTB'], ['foobar', 'MZXW6YTBOI']])('%s', (plain, enc) => {
    expect(base32Encode(Buffer.from(plain))).toBe(enc);
    expect(base32Decode(enc).toString()).toBe(plain);
    expect(base32Decode(enc.toLowerCase() + '====').toString()).toBe(plain);
  });
  it('round-trips random secrets and rejects junk', () => {
    for (let i = 0; i < 50; i++) {
      const b = randomBytes(20);
      expect(base32Decode(base32Encode(b)).equals(b)).toBe(true);
    }
    expect(() => base32Decode('not*base32')).toThrow();
  });
  it('builds an otpauth link authenticator apps understand', () => {
    const u = otpauthUri('Homeward', 'a@b.co', Buffer.from('foobar'));
    expect(u).toBe('otpauth://totp/Homeward%3Aa%40b.co?secret=MZXW6YTBOI&issuer=Homeward&algorithm=SHA1&digits=6&period=30');
  });
});

describe('sealing secrets at rest', () => {
  const key = randomBytes(32);
  it('round-trips, is different every time, and notices tampering or the wrong owner', () => {
    const a = seal(key, 'JBSWY3DPEHPK3PXP', 'user-1');
    const b = seal(key, 'JBSWY3DPEHPK3PXP', 'user-1');
    expect(a).not.toBe(b);
    expect(a).not.toContain('JBSWY3DP');
    expect(unseal(key, a, 'user-1')).toBe('JBSWY3DPEHPK3PXP');
    expect(() => unseal(key, a, 'user-2')).toThrow(); // copied onto another account
    expect(() => unseal(randomBytes(32), a, 'user-1')).toThrow();
    const parts = a.split('.');
    parts[3] = Buffer.from('x' + Buffer.from(parts[3]!, 'base64url').toString('latin1').slice(1), 'latin1').toString('base64url');
    expect(() => unseal(key, parts.join('.'), 'user-1')).toThrow();
  });
  it('keyed hashes depend on the key and the label', () => {
    const k2 = randomBytes(32);
    expect(keyedHash(key, 'a', '123456')).toBe(keyedHash(key, 'a', '123456'));
    expect(keyedHash(key, 'a', '123456')).not.toBe(keyedHash(k2, 'a', '123456'));
    expect(keyedHash(key, 'a', '123456')).not.toBe(keyedHash(key, 'b', '123456'));
  });
});

describe('recovery codes', () => {
  it('are 10 distinct, readable codes and forgive spacing and case', () => {
    const codes = newRecoveryCodes(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) {
      expect(c).toMatch(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
      expect(normalizeRecovery(c.toLowerCase().replace('-', '  '))).toBe(normalizeRecovery(c));
    }
  });
});

describe('breached passwords', () => {
  const sha = (p: string) => createHash('sha1').update(p).digest('hex').toUpperCase();
  const range = (body: string, urls: string[]) => async (url: string) => {
    urls.push(url);
    return { ok: true, text: async () => body };
  };
  it('sends only a 5-character prefix and matches on the rest', async () => {
    const urls: string[] = [];
    const h = sha('password123');
    const body = `0018A45C4D1DEF81644B54AB7F969B88D65:3\r\n${h.slice(5)}:2254\r\nFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:0`;
    expect(await isBreachedPassword('password123', range(body, urls))).toBe(true);
    expect(urls).toEqual([`https://api.pwnedpasswords.com/range/${h.slice(0, 5)}`]);
    expect(urls[0]).not.toContain('password123');
  });
  it('ignores padding rows (count 0) and passwords that are not listed', async () => {
    const h = sha('a-long-unique-passphrase-9d2f');
    expect(await isBreachedPassword('a-long-unique-passphrase-9d2f', range(`${h.slice(5)}:0\r\n`, []))).toBe(false);
    expect(await isBreachedPassword('a-long-unique-passphrase-9d2f', range('', []))).toBe(false);
  });
  it('fails open when the service is down, slow, or answers with an error', async () => {
    expect(await isBreachedPassword('x', async () => { throw new Error('offline'); })).toBe(false);
    expect(await isBreachedPassword('x', async () => ({ ok: false, text: async () => '' }))).toBe(false);
    const slow = (_u: string, init?: { signal?: AbortSignal }) => new Promise<never>((_, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))));
    expect(await isBreachedPassword('x', slow, 30)).toBe(false);
  });
});
