import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import webpush from 'web-push';
import { DEFAULT_TILE_ATTRIBUTION, DEFAULT_TILE_URL, parseLanguageList, type LocaleCode } from '@homeward/shared';

export interface Config {
  env: 'development' | 'production' | 'test';
  port: number;
  host: string;
  /** Public base URL used in links (watcher pages, invites). */
  publicUrl: string;
  dataDir: string;
  dbPath: string;
  jwtSecret: string;
  /** 32-byte key that seals secrets stored in the database (two-factor secrets) and keys short-code hashes. */
  dataKey: Buffer;
  /** Refuse passwords that appear in known data breaches (queries haveibeenpwned.com with a 5-character hash prefix only). */
  pwnedCheck: boolean;
  registration: boolean;
  demo: boolean;
  accessTtlSec: number;
  refreshTtlDays: number;
  /** Seconds during which a just-rotated refresh token may be used again (the app and its background task can race). */
  refreshGraceSec: number;
  /** Days to keep detailed pings after a trip ends. */
  retentionDays: number;
  /** How many daily database snapshots to keep in DATA_DIR/backups. 0 turns them off. */
  backupKeep: number;
  /** Where people can report misuse (an email address or web page), shown on the public safety page. Optional. */
  supportContact: string | null;
  /** Most automatic flight-status lookups per day (paid APIs bill per call). 0 = no limit. Lookups a person asks for are not counted. */
  flightCallsPerDay: number;
  /** Most texts and WhatsApp messages one traveller's trips may send in any 24 hours (each costs money). 0 = no limit. Emergency alerts may go a good deal past it. */
  messagesPerDay: number;
  /** Days a link-watcher page stays open after arrival. */
  linkGraceHours: number;
  tileUrl: string;
  tileAttribution: string;
  contactEmail: string;
  /** Where to email when the server hits an unexpected error. Empty = off. */
  alertEmail: string | null;
  /** Languages switched on for the question a stranger receives (LANGUAGES). Always includes English. */
  languages: LocaleCode[];
  urls: { geocoder: string; router: string; overpass: string; wikipedia: string; flightaware: string; opensky: string; openskyAuth: string };
  providers: {
    geocoder: 'nominatim' | 'mock';
    router: 'osrm' | 'estimate';
    flights: 'auto' | 'flightaware' | 'mock' | 'none';
    discovery: 'osm' | 'mock';
    opensky: boolean;
  };
  flightawareKey: string | null;
  /** Hard daily ceiling on calls to the paid flight-data service. Past it, tracking falls back to the phone and the schedule. */
  flightawareDailyCalls: number;
  openskyClientId: string | null;
  openskyClientSecret: string | null;
  vapid: { publicKey: string; privateKey: string; subject: string } | null;
  smtp: { url: string; from: string } | null;
  twilio: { sid: string; token: string; smsFrom: string | null; whatsappFrom: string | null } | null;
  expoAccessToken: string | null;
  /** Directory with the exported web app (served at /). */
  webDir: string;
  schedulerEnabled: boolean;
  trustProxy: boolean;
}

const here = dirname(fileURLToPath(import.meta.url));

function bool(v: string | undefined, d: boolean): boolean {
  if (v == null || v === '') return d;
  return /^(1|true|yes|on)$/i.test(v);
}

function loadSecrets(dataDir: string): { jwtSecret: string; vapidPublic: string; vapidPrivate: string; dataKey: string } {
  const gen = () => {
    const keys = webpush.generateVAPIDKeys();
    return { jwtSecret: randomBytes(48).toString('base64url'), vapidPublic: keys.publicKey, vapidPrivate: keys.privateKey, dataKey: randomBytes(32).toString('base64') };
  };
  if (dataDir === ':memory:') return gen();
  const file = join(dataDir, 'secrets.json');
  try {
    if (existsSync(file)) {
      const j = JSON.parse(readFileSync(file, 'utf8'));
      if (j.jwtSecret && j.vapidPublic && j.vapidPrivate) {
        if (!j.dataKey) {
          j.dataKey = randomBytes(32).toString('base64'); // older installs gain a key on first start
          writeFileSync(file, JSON.stringify(j), { mode: 0o600 });
        }
        return j;
      }
    }
  } catch {
    /* regenerate */
  }
  const s = gen();
  writeFileSync(file, JSON.stringify(s), { mode: 0o600 });
  return s;
}

function parseDataKey(raw: string): Buffer {
  const b = Buffer.from(raw, 'base64');
  if (b.length !== 32) throw new Error('DATA_KEY must be 32 random bytes encoded as base64 (for example: openssl rand -base64 32)');
  return b;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, overrides: Partial<Config> = {}): Config {
  const nodeEnv = (env.NODE_ENV === 'production' ? 'production' : env.NODE_ENV === 'test' ? 'test' : 'development') as Config['env'];
  const dataDir = overrides.dataDir ?? env.DATA_DIR ?? resolve(here, '../data');
  if (dataDir !== ':memory:') mkdirSync(dataDir, { recursive: true });
  const secrets = loadSecrets(dataDir);
  const port = Number(env.PORT ?? 8787);
  const publicUrl = (env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/+$/, '');
  const demo = bool(env.DEMO, false);
  const mockAll = demo || nodeEnv === 'test';
  const flightaware = env.FLIGHTAWARE_API_KEY || null;

  const cfg: Config = {
    env: nodeEnv,
    port,
    host: env.HOST ?? '0.0.0.0',
    publicUrl,
    dataDir,
    dbPath: dataDir === ':memory:' ? ':memory:' : (env.DB_PATH ?? join(dataDir, 'homeward.db')),
    jwtSecret: env.JWT_SECRET || secrets.jwtSecret,
    dataKey: parseDataKey(env.DATA_KEY || secrets.dataKey),
    pwnedCheck: bool(env.PWNED_CHECK, nodeEnv === 'production' && !demo),
    registration: bool(env.REGISTRATION, true),
    demo,
    accessTtlSec: 15 * 60,
    refreshTtlDays: 90,
    refreshGraceSec: Number(env.REFRESH_GRACE_SEC ?? 15),
    retentionDays: Number(env.RETENTION_DAYS ?? 30),
    flightCallsPerDay: Math.max(0, Math.floor(Number(env.FLIGHT_CALLS_PER_DAY ?? (flightaware ? 3000 : 0)))),
    messagesPerDay: Math.max(0, Math.floor(Number(env.MESSAGES_PER_TRAVELLER_PER_DAY ?? 60))),
    supportContact: env.SUPPORT_CONTACT?.trim().slice(0, 200) || null,
    backupKeep: dataDir === ':memory:' ? 0 : Math.max(0, Math.floor(Number(env.BACKUP_KEEP ?? 7))),
    linkGraceHours: Number(env.LINK_GRACE_HOURS ?? 6),
    tileUrl: env.TILE_URL ?? DEFAULT_TILE_URL,
    tileAttribution: env.TILE_ATTRIBUTION ?? DEFAULT_TILE_ATTRIBUTION,
    contactEmail: env.CONTACT_EMAIL ?? 'admin@example.com',
    languages: parseLanguageList(env.LANGUAGES),
    alertEmail: /^\S+@\S+\.\S+$/.test(env.ALERT_EMAIL?.trim() ?? '') ? env.ALERT_EMAIL!.trim() : null,
    urls: {
      geocoder: env.GEOCODER_URL ?? 'https://nominatim.openstreetmap.org',
      router: env.ROUTER_URL ?? 'https://router.project-osrm.org',
      overpass: env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter',
      wikipedia: env.WIKIPEDIA_URL ?? 'https://en.wikipedia.org/w/api.php',
      flightaware: env.FLIGHTAWARE_URL ?? 'https://aeroapi.flightaware.com/aeroapi',
      opensky: env.OPENSKY_URL ?? 'https://opensky-network.org/api',
      openskyAuth: env.OPENSKY_AUTH_URL ?? 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token',
    },
    providers: {
      geocoder: (env.GEOCODER ?? (mockAll ? 'mock' : 'nominatim')) as 'nominatim' | 'mock',
      router: (env.ROUTER ?? (mockAll ? 'estimate' : 'osrm')) as 'osrm' | 'estimate',
      flights: (env.FLIGHT_PROVIDER ?? (mockAll ? 'mock' : 'auto')) as Config['providers']['flights'],
      discovery: (env.DISCOVERY ?? (mockAll ? 'mock' : 'osm')) as 'osm' | 'mock',
      opensky: bool(env.OPENSKY, !mockAll),
    },
    flightawareKey: flightaware,
    flightawareDailyCalls: Math.max(0, Math.floor(Number(env.FLIGHTAWARE_DAILY_CALLS ?? 5000))),
    openskyClientId: env.OPENSKY_CLIENT_ID || null,
    openskyClientSecret: env.OPENSKY_CLIENT_SECRET || null,
    vapid: {
      publicKey: env.VAPID_PUBLIC_KEY || secrets.vapidPublic,
      privateKey: env.VAPID_PRIVATE_KEY || secrets.vapidPrivate,
      subject: env.VAPID_SUBJECT || `mailto:${env.CONTACT_EMAIL ?? 'admin@example.com'}`,
    },
    smtp: env.SMTP_URL ? { url: env.SMTP_URL, from: env.SMTP_FROM ?? 'Homeward <no-reply@localhost>' } : null,
    twilio:
      env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN
        ? { sid: env.TWILIO_ACCOUNT_SID, token: env.TWILIO_AUTH_TOKEN, smsFrom: env.TWILIO_SMS_FROM || null, whatsappFrom: env.TWILIO_WHATSAPP_FROM || null }
        : null,
    expoAccessToken: env.EXPO_ACCESS_TOKEN || null,
    webDir: env.WEB_DIR ?? resolve(here, '../../app/dist'),
    schedulerEnabled: bool(env.SCHEDULER, nodeEnv !== 'test'),
    trustProxy: bool(env.TRUST_PROXY, nodeEnv === 'production'),
  };
  return { ...cfg, ...overrides, providers: { ...cfg.providers, ...(overrides.providers ?? {}) }, urls: { ...cfg.urls, ...(overrides.urls ?? {}) } };
}
