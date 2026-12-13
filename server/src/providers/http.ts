import type { Db } from '../db';
import type { Clock } from '../util';

export type FetchFn = (input: string | URL, init?: RequestInit) => Promise<Response>;

export class UpstreamError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

export class Throttle {
  private chain: Promise<unknown> = Promise.resolve();
  private last = 0;
  constructor(private gapMs: number) {}
  run<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(async () => {
      const wait = this.last + this.gapMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      try {
        return await fn();
      } finally {
        this.last = Date.now();
      }
    });
    this.chain = p.catch(() => undefined);
    return p;
  }
}

/** Shared plumbing for calling third-party APIs: UA header, timeout, JSON, and a SQLite-backed cache. */
export class Upstream {
  constructor(
    readonly db: Db,
    readonly fetchFn: FetchFn,
    readonly userAgent: string,
    readonly clock: Clock,
  ) {}

  async json<T>(url: string, init: (RequestInit & { timeoutMs?: number }) = {}): Promise<T> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 8000);
    try {
      const res = await this.fetchFn(url, {
        ...init,
        signal: ctrl.signal,
        headers: { 'User-Agent': this.userAgent, Accept: 'application/json', ...(init.headers as Record<string, string> | undefined) },
      });
      if (!res.ok) throw new UpstreamError(`Upstream ${res.status} for ${new URL(url).host}`, res.status);
      return (await res.json()) as T;
    } catch (e) {
      if (e instanceof UpstreamError) throw e;
      throw new UpstreamError(`Upstream request failed: ${(e as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  cacheGet<T>(key: string): T | null {
    const r = this.db.get<{ value: string; expires_at: number }>('SELECT value, expires_at FROM cache WHERE key=?', key);
    if (!r || r.expires_at < this.clock.now()) return null;
    try {
      return JSON.parse(r.value) as T;
    } catch {
      return null;
    }
  }

  cacheSet(key: string, value: unknown, ttlMs: number) {
    this.db.run('INSERT INTO cache (key,value,expires_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, expires_at=excluded.expires_at', key, JSON.stringify(value), this.clock.now() + ttlMs);
  }

  async cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<{ value: T; cached: boolean }> {
    const hit = this.cacheGet<T>(key);
    if (hit !== null) return { value: hit, cached: true };
    const value = await fn();
    this.cacheSet(key, value, ttlMs);
    return { value, cached: false };
  }

  purgeCache() {
    this.db.run('DELETE FROM cache WHERE expires_at < ?', this.clock.now());
  }
}
