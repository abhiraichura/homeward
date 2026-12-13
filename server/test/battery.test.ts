import { describe, expect, it } from 'vitest';
import { OEM_GUIDES, oemGuideFor } from '@homeward/shared';

describe('phone-maker battery guides', () => {
  it('recognises makers and their sub-brands', () => {
    expect(oemGuideFor('Xiaomi', 'Redmi').key).toBe('xiaomi');
    expect(oemGuideFor('Xiaomi', 'POCO').key).toBe('xiaomi');
    expect(oemGuideFor('samsung', 'samsung').key).toBe('samsung');
    expect(oemGuideFor('HUAWEI', 'HONOR').key).toBe('huawei');
    expect(oemGuideFor('OPPO', 'realme').key).toBe('oppo');
    expect(oemGuideFor('OnePlus', 'OnePlus').key).toBe('oppo');
    expect(oemGuideFor('vivo', 'iQOO').key).toBe('vivo');
  });
  it('falls back to general steps for anyone else, or nothing', () => {
    expect(oemGuideFor('Google', 'google').key).toBe('other');
    expect(oemGuideFor('TECNO', 'TECNO').key).toBe('other');
    expect(oemGuideFor(null, undefined).key).toBe('other');
  });
  it('every guide has steps that mention Homeward and are short enough to follow', () => {
    for (const g of Object.values(OEM_GUIDES)) {
      expect(g.steps.length).toBeGreaterThanOrEqual(3);
      expect(g.steps.some((s) => /Homeward/.test(s))).toBe(true);
      for (const s of g.steps) expect(s.length).toBeLessThan(260);
    }
  });
});
