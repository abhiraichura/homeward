// Wire types: everything the API returns. All timestamps are ISO-8601 UTC strings.

import type {
  BatteryMode,
  ContactKind,
  DetailLevel,
  DietPref,
  EventType,
  LegStatus,
  PlaceKind,
  Severity,
  SharingState,
  TransportMode,
  TripStatus,
} from './enums';
import type { LocaleCode } from './locales';

export type LatLon = [lat: number, lon: number];

// ---------------------------------------------------------------- users / auth

export interface PublicUser {
  id: string;
  name: string;
  /** Hex colour used for the avatar. */
  color: string;
  /** What this person's family calls them, when it is not simply the first word of their name. */
  callName?: string | null;
}

export interface QuietHours {
  /** "HH:mm" in the user's own timezone. */
  from: string;
  to: string;
}

export interface UserPrefs {
  diet: DietPref[];
  /** null = follow the device locale. */
  hour12: boolean | null;
  units: 'metric' | 'imperial';
  battery: BatteryMode;
  /** IANA timezone, used for quiet hours and "your time" in alerts. */
  timezone: string | null;
  quietHours: QuietHours | null;
  /** Allow family to see "stopped for lunch at X" style notes. */
  shareStops: boolean;
  /** "Mum", "Wei", "Dr Rao": the name used in messages about this person. Empty means the first word of their name. */
  callName: string | null;
}

export interface User extends PublicUser {
  email: string;
  phone: string | null;
  prefs: UserPrefs;
  createdAt: string;
  /** Has this person proved they own the email address? Needed before the app sends email, SMS or WhatsApp on their behalf. */
  emailVerified: boolean;
  /** Is two-step verification (authenticator app) switched on? */
  twoFactor: boolean;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  /** When the access token expires. */
  accessExpiresAt: string;
}

export interface AuthResponse {
  user: User;
  tokens: AuthTokens;
}

/** Returned by sign-in instead of tokens when the account has two-step verification on. */
export interface TwoFactorRequired {
  twoFactorRequired: true;
  /** Short-lived proof that the password was right. Send it back with the code. */
  challenge: string;
}

export type SecurityEventKind =
  | 'signup'
  | 'login'
  | 'login_failed'
  | 'login_2fa_failed'
  | 'password_changed'
  | 'password_reset'
  | 'twofactor_enabled'
  | 'twofactor_disabled'
  | 'recovery_codes_created'
  | 'recovery_code_used'
  | 'email_verified'
  | 'sessions_revoked'
  | 'token_reuse'
  | 'account_suspended'
  | 'account_restored';

export interface SecurityEvent {
  id: string;
  kind: SecurityEventKind;
  at: string;
  /** Approximate network address the request came from. */
  ip: string | null;
  /** The browser or app that made the request. */
  device: string | null;
}

export interface SecurityOverview {
  emailVerified: boolean;
  twoFactor: { enabled: boolean; recoveryCodesLeft: number };
  events: SecurityEvent[];
}

export interface TwoFactorSetup {
  /** The secret as text (base32) for typing into an authenticator app. */
  secret: string;
  /** otpauth:// link that authenticator apps on the same phone can open. */
  uri: string;
}

export interface Device {
  id: string;
  platform: 'ios' | 'android' | 'web';
  kind: 'expo' | 'webpush';
  createdAt: string;
}

// -------------------------------------------------------------------- circles

export interface CircleMember {
  user: PublicUser;
  role: 'owner' | 'member';
  joinedAt: string;
}

export interface Circle {
  id: string;
  name: string;
  ownerId: string;
  inviteCode: string;
  members: CircleMember[];
  createdAt: string;
}

// ---------------------------------------------------------------------- places

export interface Place {
  name: string;
  address?: string | null;
  lat: number;
  lon: number;
  /** IANA timezone at the place. */
  tz?: string | null;
  iata?: string | null;
}

export interface GeoResult extends Place {
  id: string;
  kind: string | null;
}

// ----------------------------------------------------------------- trip + legs

export interface LivePosition {
  lat: number;
  lon: number;
  at: string;
  source: 'phone' | 'feed' | 'schedule';
  accuracy?: number | null;
  /** metres per second */
  speed?: number | null;
  heading?: number | null;
  altitude?: number | null;
}

export interface Leg {
  id: string;
  tripId: string;
  idx: number;
  mode: TransportMode;
  carrier: string | null;
  /** Flight / train / bus number as printed on the ticket. */
  number: string | null;
  from: Place;
  to: Place;
  schedDep: string | null;
  schedArr: string | null;
  estDep: string | null;
  estArr: string | null;
  actualDep: string | null;
  actualArr: string | null;
  status: LegStatus;
  /** 0..1 along this leg */
  progress: number;
  /** Minutes later than scheduled (negative = early). */
  delayMin: number;
  /** 0..1 */
  confidence: number;
  position: LivePosition | null;
  notes: string | null;
  /** Provider details such as terminal and gate. */
  details: Record<string, string | number | null>;
}

export interface EtaInfo {
  at: string | null;
  earliest: string | null;
  latest: string | null;
  /** 0..1 */
  confidence: number;
  basis: 'phone' | 'feed' | 'schedule' | 'blend';
  /** Timezone of the destination so clients can print local time. */
  tz: string | null;
  delayMin: number;
}

export type Liveness = 'live' | 'recent' | 'stale' | 'none';

export interface TripState {
  /** Plain-language sentence, e.g. "Sara is on the train to Porto, arriving about 16:02". */
  headline: string;
  subline: string | null;
  status: TripStatus;
  sharing: SharingState;
  currentLegId: string | null;
  /** 0..1 across the whole trip */
  progress: number;
  eta: EtaInfo | null;
  lastSeen: LivePosition | null;
  liveness: Liveness;
  sosActive: boolean;
  battery: number | null;
  updatedAt: string;
  /** Only for the traveller: "asked" = waiting for them to say they are OK; "alerted" = followers have been told. */
  check: 'asked' | 'alerted' | null;
}

export interface Trip {
  id: string;
  travelerId: string;
  title: string;
  status: TripStatus;
  sharing: SharingState;
  autoStart: boolean;
  origin: Place | null;
  destination: Place | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  /** When the traveller confirmed who can follow this trip. */
  consentAt: string | null;
  /** Minutes after the expected arrival at which Homeward asks the traveller if they are OK. null = off. */
  checkGraceMin: number | null;
  /** A time the traveller chose for the check ("I should be there by 6"); otherwise the ticket time or first estimate is used. */
  expectedBy: string | null;
}

export interface Watcher {
  id: string;
  tripId: string;
  kind: 'member' | 'link';
  user: PublicUser | null;
  label: string;
  contactKind: ContactKind | null;
  /** Masked (e.g. +44•••••1234) */
  contactHint: string | null;
  detail: DetailLevel;
  quiet: QuietHours | null;
  /** Full URL, only for link watchers and only for the traveller. Hidden until a person who is texted or emailed has agreed. */
  url: string | null;
  /**
   * People reached by text, WhatsApp or email must say yes first.
   * not_needed: someone in your circles or a plain link. waiting: asked, no answer yet. accepted: getting updates. declined: said no or stopped.
   */
  consent: 'not_needed' | 'waiting' | 'accepted' | 'declined';
  /** When the question was last sent, so the app can offer "send again". */
  inviteSentAt: string | null;
  /** Language the question is asked in (people who are texted, WhatsApped or emailed). Null means English. */
  lang: LocaleCode | null;
  createdAt: string;
  lastOpenedAt: string | null;
  revokedAt: string | null;
}

export interface TripEvent {
  id: string;
  tripId: string;
  legId: string | null;
  type: EventType;
  severity: Severity;
  message: string;
  at: string;
  data?: Record<string, unknown> | null;
}

export interface SosInfo {
  id: string;
  at: string;
  lat: number | null;
  lon: number | null;
  message: string | null;
  resolvedAt: string | null;
}

export interface TripSummary {
  trip: Trip;
  traveler: PublicUser;
  state: TripState;
  /** Compact leg strip for list cards. */
  legs: Array<Pick<Leg, 'id' | 'mode' | 'status' | 'progress' | 'from' | 'to'>>;
  role: 'traveler' | 'watcher';
}

export interface TripView {
  trip: Trip;
  traveler: PublicUser;
  legs: Leg[];
  state: TripState;
  events: TripEvent[];
  /** Only the traveller sees the full watcher list. */
  watchers: Watcher[] | null;
  /** Planned route per leg id, simplified. */
  routes: Record<string, LatLon[]>;
  /** Where the traveller has actually been (simplified). */
  track: LatLon[];
  sos: SosInfo | null;
  viewer: { role: 'traveler' | 'watcher'; watcherId?: string | null };
}

// ---------------------------------------------------------------- pings / sync

export type SamplingHint = {
  /** Suggested minimum seconds between phone location uploads. */
  intervalSec: number;
  /** Suggested minimum metres moved between samples. */
  distanceM: number;
  /** "high" while approaching a stop, "low" in flight. */
  accuracy: 'high' | 'balanced' | 'low';
  /** True if the client should keep tracking at all. */
  track: boolean;
};

export interface PingResponse {
  accepted: number;
  state: TripState;
  sampling: SamplingHint;
}

// ------------------------------------------------------------------- discovery

export interface PlaceSuggestion {
  id: string;
  name: string;
  kind: PlaceKind;
  lat: number;
  lon: number;
  distanceM: number;
  address: string | null;
  cuisine: string | null;
  openingHours: string | null;
  website: string | null;
  phone: string | null;
  /** True when OpenStreetMap tags confirm one of the user's dietary needs. */
  dietMatch: boolean;
  /** True for wheelchair=yes */
  accessible: boolean | null;
}

export interface HistoryCard {
  id: string;
  title: string;
  extract: string;
  lat: number;
  lon: number;
  distanceM: number;
  url: string;
  thumbnail: string | null;
}

export interface Discovery {
  around: { lat: number; lon: number; label: string };
  places: PlaceSuggestion[];
  history: HistoryCard[];
  /** Attribution strings the UI must show. */
  attribution: string[];
  cached: boolean;
}

// --------------------------------------------------------------------- flights

export interface FlightInfo {
  carrier: string | null;
  number: string;
  from: Place;
  to: Place;
  schedDep: string | null;
  schedArr: string | null;
  estDep: string | null;
  estArr: string | null;
  actualDep: string | null;
  actualArr: string | null;
  status: string | null;
  aircraft: string | null;
  details: Record<string, string | number | null>;
  /** Provider key for refresh polling. */
  feedKey: string | null;
  source: string;
}

export interface RoutePreview {
  distanceM: number;
  durationSec: number;
  polyline: LatLon[];
  source: 'osrm' | 'estimate';
}

export interface ImportSuggestion {
  legs: Array<{
    mode: TransportMode;
    carrier: string | null;
    number: string | null;
    from: Place | null;
    to: Place | null;
    schedDep: string | null;
    schedArr: string | null;
    note: string | null;
  }>;
  confidence: 'high' | 'medium' | 'low';
  warnings: string[];
}

// --------------------------------------------------------------------- config

export interface PublicConfig {
  name: string;
  version: string;
  features: {
    /** VAPID public key if web push is enabled. */
    webPushKey: string | null;
    expoPush: boolean;
    sms: boolean;
    whatsapp: boolean;
    email: boolean;
    flightLookup: string;
    liveFlights: boolean;
    discovery: boolean;
    registration: boolean;
  };
  tileUrl: string;
  tileAttribution: string;
  /** Link-watcher base, e.g. https://homeward.example/w */
  watcherBase: string;
  /** Languages the question a stranger receives can be sent in (the owner can limit this). Always includes 'en'. */
  languages: LocaleCode[];
  demo: boolean;
}

// ------------------------------------------------------------------- realtime

export type RealtimeMessage =
  | { type: 'hello'; userId: string }
  | { type: 'pong' }
  | { type: 'trip.updated'; tripId: string; trip: Trip; state: TripState; legs: Leg[] }
  | { type: 'trip.event'; tripId: string; event: TripEvent }
  | { type: 'trip.removed'; tripId: string };

/** One location point exactly as stored. Times are Unix milliseconds. */
export interface ExportPing {
  at: number;
  lat: number;
  lon: number;
  accuracyM: number | null;
  speedMps: number | null;
  heading: number | null;
  altitudeM: number | null;
  battery: number | null;
}

/** Someone you chose to tell about a trip. Their link is left out so an export cannot be used to open the trip. */
export interface ExportWatcher {
  label: string;
  kind: string;
  contactKind: string | null;
  contact: string | null;
  detail: string;
  addedAt: string;
  revokedAt: string | null;
}

export interface DataExport {
  exportedAt: string;
  /** Plain-language note on what is and is not in this file. */
  about: string;
  user: User;
  circles: Circle[];
  devices: Device[];
  securityEvents: SecurityEvent[];
  trips: Array<{
    trip: Trip;
    legs: Leg[];
    events: TripEvent[];
    /** Every stored location point. Detailed points are deleted automatically after the retention period. */
    pings: ExportPing[];
    pingCount: number;
    watchers: ExportWatcher[];
    sos: Array<{ at: string; lat: number | null; lon: number | null; message: string | null; resolvedAt: string | null }>;
  }>;
}

// ------------------------------------------------------------------ map embed
// The map is a small page served by the API at /embed/map (Leaflet). Web renders it in an
// <iframe>, iOS and Android in a WebView. The host talks to it with JSON strings via
// postMessage (iframe) or injectJavaScript / ReactNativeWebView.postMessage (WebView).

export interface MapLeg {
  id: string;
  mode: string;
  status: string;
  from: { lat: number; lon: number; name: string };
  to: { lat: number; lon: number; name: string };
  /** Planned route; if null the map draws a straight (or great-circle for flights) line. */
  route: LatLon[] | null;
}

export interface MapMarker {
  id: string;
  lat: number;
  lon: number;
  label: string;
  kind: 'place' | 'history' | 'stop' | 'sos';
}

export interface MapPayload {
  legs: MapLeg[];
  /** Where the traveller has been. */
  track: LatLon[];
  position: { lat: number; lon: number; mode: string; source: 'phone' | 'feed' | 'schedule'; heading?: number | null; label: string; stale: boolean } | null;
  markers: MapMarker[];
  sos: boolean;
  theme: 'light' | 'dark';
  /** 'fit' fits everything once; 'follow' keeps the live position in view; 'none' leaves the camera alone. */
  focus: 'fit' | 'follow' | 'none';
}

/** Host → map messages */
export type MapHostMessage =
  | { type: 'map.set'; payload: MapPayload }
  | { type: 'map.fit' }
  | { type: 'map.center'; lat: number; lon: number; zoom?: number };

/** Map → host messages */
export type MapEmbedMessage =
  | { type: 'map.ready' }
  | { type: 'map.marker'; id: string }
  | { type: 'map.interacted' };
