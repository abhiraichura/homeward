import { describe, expect, it } from 'vitest';
import { scrubUrl } from '../src/app';

describe('scrubUrl', () => {
  it('hides watcher tokens and invite codes but keeps the route readable', () => {
    expect(scrubUrl('/w/abc_DEF-123/stream')).toBe('/w/[redacted]/stream');
    expect(scrubUrl('/w/abc?x=1')).toBe('/w/[redacted]?x=1');
    expect(scrubUrl('/api/invite/LBXJB842')).toBe('/api/invite/[redacted]');
    expect(scrubUrl('/join?code=LBXJB842&a=1')).toBe('/join?code=[redacted]&a=1');
    expect(scrubUrl('/api/trips/123/pings')).toBe('/api/trips/123/pings');
  });
});
