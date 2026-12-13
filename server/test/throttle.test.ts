import { describe, expect, it } from 'vitest';
import { LoginThrottle } from '../src/util';

describe('LoginThrottle', () => {
  it('allows, locks, expires the lock and the window', () => {
    let t = 1_000_000;
    const th = new LoginThrottle(3, 60_000, 120_000, () => t);
    expect(th.retryAfter('a')).toBe(0);
    th.fail('a');
    th.fail('a');
    expect(th.retryAfter('a')).toBe(0);
    th.fail('a');
    expect(th.retryAfter('a')).toBe(120);
    expect(th.retryAfter('b')).toBe(0);
    t += 119_000;
    expect(th.retryAfter('a')).toBe(1);
    t += 2_000;
    expect(th.retryAfter('a')).toBe(0);
    th.fail('a'); // a fresh count after the lock ended
    th.fail('a');
    expect(th.retryAfter('a')).toBe(0);
    t += 61_000; // failures outside the window are forgotten
    th.fail('a');
    th.fail('a');
    expect(th.retryAfter('a')).toBe(0);
    th.clear('a');
    th.fail('a');
    expect(th.retryAfter('a')).toBe(0);
  });
});
