import { describe, expect, it } from 'vitest';
import { EMERGENCY, EMERGENCY_COUNTRIES, emergencyDialNumber, emergencyLines } from '@homeward/shared';

describe('emergency numbers', () => {
  it('gives a number to dial and readable lines for well-known countries', () => {
    expect(emergencyDialNumber('GB')).toBe('999');
    expect(emergencyDialNumber('us')).toBe('911');
    expect(emergencyDialNumber('IN')).toBe('112');
    expect(emergencyDialNumber('DE')).toBe('112');
    expect(emergencyDialNumber('BR')).toBe('190'); // no single number: police first
    expect(emergencyLines('FR').map((l) => `${l.label} ${l.number}`)).toEqual(['Emergency 112', 'Police 17', 'Ambulance 15', 'Fire 18']);
    expect(emergencyLines('JP').map((l) => `${l.label} ${l.number}`)).toEqual(['Police 110', 'Ambulance and fire 119']);
  });

  it('says nothing for countries it does not know, instead of guessing', () => {
    expect(emergencyLines('ZZ')).toEqual([]);
    expect(emergencyLines(null)).toEqual([]);
    expect(emergencyDialNumber(undefined)).toBeNull();
  });

  it('keeps the table well formed', () => {
    expect(EMERGENCY_COUNTRIES.length).toBe(Object.keys(EMERGENCY).length);
    for (const [code, e] of Object.entries(EMERGENCY)) {
      expect(code).toMatch(/^[A-Z]{2}$/);
      expect(e.name.length).toBeGreaterThan(2);
      for (const n of [e.general, e.police, e.ambulance, e.fire]) if (n) expect(n).toMatch(/^\d{2,5}$/);
      expect(emergencyDialNumber(code)).toMatch(/^\d{2,5}$/);
    }
  });
});
