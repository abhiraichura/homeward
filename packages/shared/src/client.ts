// Typed API client used by the web, iOS and Android app (and by the simulator and tests).
// Handles token refresh transparently and exposes a reconnecting realtime connection.

import type {
  AuthResponse,
  AuthTokens,
  Circle,
  DataExport,
  Device,
  Discovery,
  FlightInfo,
  GeoResult,
  ImportSuggestion,
  PingResponse,
  PublicConfig,
  RealtimeMessage,
  RoutePreview,
  SecurityOverview,
  SosInfo,
  Trip,
  TripEvent,
  TripSummary,
  TripView,
  TwoFactorRequired,
  TwoFactorSetup,
  User,
  Watcher,
} from './types';
import type {
  CreateTripBody,
  LegInput,
  PingInput,
  RegisterDeviceBody,
  SignupBody,
  UpdateMeBody,
  WatcherInput,
} from './schemas';
import type { DetailLevel, TransportMode } from './enums';
import type { LocaleCode } from './locales';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
  get isNetwork() {
    return this.status === 0;
  }
}

export interface TokenStore {
  get(): AuthTokens | null | Promise<AuthTokens | null>;
  set(tokens: AuthTokens | null): void | Promise<void>;
}

export interface ClientOptions {
  baseUrl: string;
  tokens: TokenStore;
  /** Called when the refresh token is rejected and the user must sign in again. */
  onSessionExpired?: () => void;
  fetchImpl?: typeof fetch;
  /** Request timeout in ms (default 20s). */
  timeoutMs?: number;
}

type Query = Record<string, string | number | boolean | undefined | null>;

export class HomewardClient {
  readonly baseUrl: string;
  private tokens: TokenStore;
  private onExpired?: () => void;
  private f: typeof fetch;
  private timeoutMs: number;
  private refreshing: Promise<AuthTokens | null> | null = null;

  constructor(opts: ClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.tokens = opts.tokens;
    this.onExpired = opts.onSessionExpired;
    this.f = opts.fetchImpl ?? ((...a) => fetch(...a));
    this.timeoutMs = opts.timeoutMs ?? 20000;
  }

  // ------------------------------------------------------------------ plumbing

  private url(path: string, query?: Query): string {
    let u = this.baseUrl + path;
    if (query) {
      const qs = Object.entries(query)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&');
      if (qs) u += (u.includes('?') ? '&' : '?') + qs;
    }
    return u;
  }

  private async raw(method: string, path: string, body: unknown, query: Query | undefined, auth: boolean): Promise<Response> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth) {
      const t = await this.tokens.get();
      if (t) headers.Authorization = `Bearer ${t.accessToken}`;
    }
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), this.timeoutMs) : null;
    try {
      return await this.f(this.url(path, query), {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctrl?.signal,
      });
    } catch (e) {
      throw new ApiError(0, 'network', 'Cannot reach the server. Check your connection.', e);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async request<T>(method: string, path: string, opts: { body?: unknown; query?: Query; auth?: boolean } = {}): Promise<T> {
    const auth = opts.auth !== false;
    if (auth) await this.refreshIfExpiring();
    let res = await this.raw(method, path, opts.body, opts.query, auth);
    if (res.status === 401 && auth) {
      const fresh = await this.refresh();
      if (fresh) res = await this.raw(method, path, opts.body, opts.query, auth);
    }
    const text = await res.text();
    let json: any = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        /* non-JSON error body */
      }
    }
    if (!res.ok) {
      throw new ApiError(
        res.status,
        json?.error?.code ?? `http_${res.status}`,
        json?.error?.message ?? `Request failed (${res.status})`,
        json?.error?.details,
      );
    }
    return json as T;
  }

  private async refreshIfExpiring(): Promise<void> {
    const t = await this.tokens.get();
    if (!t) return;
    if (new Date(t.accessExpiresAt).getTime() - Date.now() < 60_000) await this.refresh();
  }

  /** Single-flight token refresh. Returns the new tokens or null if the session is gone. */
  refresh(): Promise<AuthTokens | null> {
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      try {
        const current = await this.tokens.get();
        if (!current) return null;
        const res = await this.raw('POST', '/api/auth/refresh', { refreshToken: current.refreshToken }, undefined, false);
        if (res.status === 401 || res.status === 400) {
          await this.tokens.set(null);
          this.onExpired?.();
          return null;
        }
        if (!res.ok) return null; // transient: keep the session, caller will fail with its own error
        const json = (await res.json()) as { tokens: AuthTokens };
        await this.tokens.set(json.tokens);
        return json.tokens;
      } catch {
        return null;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  async getTokens(): Promise<AuthTokens | null> {
    await this.refreshIfExpiring();
    return this.tokens.get();
  }

  // ---------------------------------------------------------------------- auth

  config() {
    return this.request<PublicConfig>('GET', '/api/config', { auth: false });
  }

  async signup(body: SignupBody): Promise<AuthResponse> {
    const r = await this.request<AuthResponse>('POST', '/api/auth/signup', { body, auth: false });
    await this.tokens.set(r.tokens);
    return r;
  }

  /** Resolves with the signed-in user, or `twoFactorRequired` when a code from the authenticator app is needed as well. */
  async login(email: string, password: string): Promise<AuthResponse | TwoFactorRequired> {
    const r = await this.request<AuthResponse | TwoFactorRequired>('POST', '/api/auth/login', { body: { email, password }, auth: false });
    if ('tokens' in r) await this.tokens.set(r.tokens);
    return r;
  }

  /** Second step of sign-in: the code from the authenticator app, or a recovery code. */
  async loginTwoFactor(challenge: string, code: string): Promise<AuthResponse> {
    const r = await this.request<AuthResponse>('POST', '/api/auth/login/2fa', { body: { challenge, code }, auth: false });
    await this.tokens.set(r.tokens);
    return r;
  }

  async logout(): Promise<void> {
    const t = await this.tokens.get();
    try {
      if (t) await this.request('POST', '/api/auth/logout', { body: { refreshToken: t.refreshToken }, auth: false });
    } catch {
      /* best effort */
    } finally {
      await this.tokens.set(null);
    }
  }

  forgotPassword(email: string) {
    return this.request<{ ok: true }>('POST', '/api/auth/forgot', { body: { email }, auth: false });
  }
  resetPassword(email: string, code: string, newPassword: string) {
    return this.request<{ ok: true }>('POST', '/api/auth/reset', { body: { email, code, newPassword }, auth: false });
  }

  // ------------------------------------------------------------------- account

  me() {
    return this.request<{ user: User }>('GET', '/api/me').then((r) => r.user);
  }
  updateMe(body: UpdateMeBody) {
    return this.request<{ user: User }>('PATCH', '/api/me', { body }).then((r) => r.user);
  }
  /** Other devices are signed out; this one gets a fresh session. */
  async changePassword(currentPassword: string, newPassword: string) {
    const r = await this.request<{ ok: true; tokens: AuthTokens }>('POST', '/api/me/password', { body: { currentPassword, newPassword } });
    await this.tokens.set(r.tokens);
  }
  async deleteAccount(password: string, code?: string) {
    await this.request<{ ok: true }>('DELETE', '/api/me', { body: { password, code } });
    await this.tokens.set(null);
  }

  // ------------------------------------------------------------------ security
  security() {
    return this.request<SecurityOverview>('GET', '/api/me/security');
  }
  twoFactorSetup(password: string) {
    return this.request<TwoFactorSetup>('POST', '/api/me/2fa/setup', { body: { password } });
  }
  twoFactorEnable(code: string) {
    return this.request<{ recoveryCodes: string[]; user: User }>('POST', '/api/me/2fa/enable', { body: { code } });
  }
  twoFactorDisable(password: string, code: string) {
    return this.request<{ user: User }>('POST', '/api/me/2fa/disable', { body: { password, code } }).then((r) => r.user);
  }
  newRecoveryCodes(password: string, code: string) {
    return this.request<{ recoveryCodes: string[] }>('POST', '/api/me/2fa/recovery-codes', { body: { password, code } }).then((r) => r.recoveryCodes);
  }
  sendEmailCode() {
    return this.request<{ ok: true; alreadyVerified: boolean }>('POST', '/api/me/email/send');
  }
  verifyEmail(code: string) {
    return this.request<{ user: User }>('POST', '/api/me/email/verify', { body: { code } }).then((r) => r.user);
  }
  revokeAllSessions() {
    return this.request<{ ok: true }>('POST', '/api/me/sessions/revoke-all');
  }
  exportData() {
    return this.request<DataExport>('GET', '/api/me/export');
  }
  registerDevice(body: RegisterDeviceBody) {
    return this.request<{ device: Device }>('POST', '/api/me/devices', { body }).then((r) => r.device);
  }
  removeDevice(id: string) {
    return this.request<{ ok: true }>('DELETE', `/api/me/devices/${encodeURIComponent(id)}`);
  }
  sendTestNotification() {
    return this.request<{ sent: number }>('POST', '/api/me/devices/test');
  }

  // ------------------------------------------------------------------- circles

  circles() {
    return this.request<{ circles: Circle[] }>('GET', '/api/circles').then((r) => r.circles);
  }
  createCircle(name: string) {
    return this.request<{ circle: Circle }>('POST', '/api/circles', { body: { name } }).then((r) => r.circle);
  }
  renameCircle(id: string, name: string) {
    return this.request<{ circle: Circle }>('PATCH', `/api/circles/${id}`, { body: { name } }).then((r) => r.circle);
  }
  joinCircle(code: string) {
    return this.request<{ circle: Circle }>('POST', '/api/circles/join', { body: { code } }).then((r) => r.circle);
  }
  rotateInviteCode(id: string) {
    return this.request<{ circle: Circle }>('POST', `/api/circles/${id}/rotate-code`).then((r) => r.circle);
  }
  removeMember(circleId: string, userId: string) {
    return this.request<{ ok: true }>('DELETE', `/api/circles/${circleId}/members/${userId}`);
  }
  deleteCircle(id: string) {
    return this.request<{ ok: true }>('DELETE', `/api/circles/${id}`);
  }
  invitePreview(code: string) {
    return this.request<{ circleName: string; ownerName: string; memberCount: number }>(
      'GET',
      `/api/invite/${encodeURIComponent(code)}`,
      { auth: false },
    );
  }

  // --------------------------------------------------------------------- trips

  trips(scope: 'current' | 'history' = 'current') {
    return this.request<{ trips: TripSummary[] }>('GET', '/api/trips', { query: { scope } }).then((r) => r.trips);
  }
  trip(id: string) {
    return this.request<TripView>('GET', `/api/trips/${id}`);
  }
  createTrip(body: CreateTripBody) {
    return this.request<TripView>('POST', '/api/trips', { body });
  }
  updateTrip(id: string, body: { title?: string; autoStart?: boolean; checkGraceMin?: 30 | 60 | 120 | null; expectedBy?: string | null }) {
    return this.request<TripView>('PATCH', `/api/trips/${id}`, { body });
  }
  /** "I'm OK": answers the safe-arrival question and says when to ask again if still not there. */
  checkIn(id: string, againInMin: 30 | 60 | 120 = 60) {
    return this.request<TripView>('POST', `/api/trips/${id}/check`, { body: { againInMin } });
  }
  deleteTrip(id: string) {
    return this.request<{ ok: true }>('DELETE', `/api/trips/${id}`);
  }
  startTrip(id: string) {
    return this.request<TripView>('POST', `/api/trips/${id}/start`);
  }
  pauseTrip(id: string) {
    return this.request<TripView>('POST', `/api/trips/${id}/pause`);
  }
  resumeTrip(id: string) {
    return this.request<TripView>('POST', `/api/trips/${id}/resume`);
  }
  completeTrip(id: string) {
    return this.request<TripView>('POST', `/api/trips/${id}/complete`);
  }
  cancelTrip(id: string) {
    return this.request<TripView>('POST', `/api/trips/${id}/cancel`);
  }
  addLeg(tripId: string, leg: LegInput) {
    return this.request<TripView>('POST', `/api/trips/${tripId}/legs`, { body: leg });
  }
  updateLeg(tripId: string, legId: string, patch: Partial<LegInput>) {
    return this.request<TripView>('PATCH', `/api/trips/${tripId}/legs/${legId}`, { body: patch });
  }
  deleteLeg(tripId: string, legId: string) {
    return this.request<TripView>('DELETE', `/api/trips/${tripId}/legs/${legId}`);
  }
  markDeparted(tripId: string, legId: string) {
    return this.request<TripView>('POST', `/api/trips/${tripId}/legs/${legId}/depart`);
  }
  markArrived(tripId: string, legId: string) {
    return this.request<TripView>('POST', `/api/trips/${tripId}/legs/${legId}/arrive`);
  }
  sendPings(tripId: string, pings: PingInput[]) {
    return this.request<PingResponse>('POST', `/api/trips/${tripId}/pings`, { body: { pings } });
  }
  events(tripId: string, before?: string) {
    return this.request<{ events: TripEvent[] }>('GET', `/api/trips/${tripId}/events`, { query: { before } }).then((r) => r.events);
  }
  addWatcher(tripId: string, w: WatcherInput) {
    return this.request<{ watcher: Watcher }>('POST', `/api/trips/${tripId}/watchers`, { body: w }).then((r) => r.watcher);
  }
  updateWatcher(tripId: string, watcherId: string, patch: { detail?: DetailLevel; quiet?: { from: string; to: string } | null; label?: string; lang?: LocaleCode | null }) {
    return this.request<{ watcher: Watcher }>('PATCH', `/api/trips/${tripId}/watchers/${watcherId}`, { body: patch }).then((r) => r.watcher);
  }
  resendInvite(tripId: string, watcherId: string) {
    return this.request<{ watcher: Watcher }>('POST', `/api/trips/${tripId}/watchers/${watcherId}/resend`, { body: {} }).then((r) => r.watcher);
  }
  removeWatcher(tripId: string, watcherId: string) {
    return this.request<{ ok: true }>('DELETE', `/api/trips/${tripId}/watchers/${watcherId}`);
  }
  /** Stop following a trip someone shared with you. */
  leaveTrip(tripId: string) {
    return this.request<{ ok: true }>('POST', `/api/trips/${tripId}/leave`);
  }
  sos(tripId: string, body: { lat?: number | null; lon?: number | null; message?: string | null } = {}) {
    return this.request<{ sos: SosInfo }>('POST', `/api/trips/${tripId}/sos`, { body }).then((r) => r.sos);
  }
  resolveSos(tripId: string) {
    return this.request<{ ok: true }>('POST', `/api/trips/${tripId}/sos/resolve`);
  }
  postNote(tripId: string, text: string) {
    return this.request<{ event: TripEvent }>('POST', `/api/trips/${tripId}/note`, { body: { text } }).then((r) => r.event);
  }

  // ------------------------------------------------------------------ discovery

  searchPlaces(q: string, opts: { near?: { lat: number; lon: number }; airports?: boolean } = {}) {
    return this.request<{ results: GeoResult[] }>('GET', '/api/geo/search', {
      query: { q, lat: opts.near?.lat, lon: opts.near?.lon, airports: opts.airports ? '1' : undefined },
    }).then((r) => r.results);
  }
  reverseGeocode(lat: number, lon: number) {
    return this.request<{ result: GeoResult | null }>('GET', '/api/geo/reverse', { query: { lat, lon } }).then((r) => r.result);
  }
  lookupFlight(number: string, date: string) {
    return this.request<{ flight: FlightInfo | null; note: string | null }>('GET', '/api/flights/lookup', { query: { number, date } });
  }
  routePreview(mode: TransportMode, from: { lat: number; lon: number }, to: { lat: number; lon: number }) {
    return this.request<RoutePreview>('GET', '/api/routes/preview', {
      query: { mode, fromLat: from.lat, fromLon: from.lon, toLat: to.lat, toLon: to.lon },
    });
  }
  discover(lat: number, lon: number, opts: { radius?: number; kinds?: string; label?: string } = {}) {
    return this.request<Discovery>('GET', '/api/discover', { query: { lat, lon, radius: opts.radius, kinds: opts.kinds, label: opts.label } });
  }
  importText(text: string) {
    return this.request<ImportSuggestion>('POST', '/api/import/text', { body: { text } });
  }

  // ------------------------------------------------------------------ realtime

  realtime(handlers: RealtimeHandlers): RealtimeConnection {
    return new RealtimeConnection(this, handlers);
  }
}

// ---------------------------------------------------------------------------
// Realtime (WebSocket with auto reconnect + heartbeat)
// ---------------------------------------------------------------------------

export interface RealtimeHandlers {
  onMessage: (m: RealtimeMessage) => void;
  onStatus?: (s: 'connecting' | 'open' | 'closed') => void;
  /** Called after a (re)connect so the app can refetch anything it missed. */
  onResync?: () => void;
  WebSocketImpl?: any;
}

export class RealtimeConnection {
  private ws: any = null;
  private stopped = true;
  private attempt = 0;
  private reconnectTimer: any = null;
  private heartbeat: any = null;
  private pongTimer: any = null;
  private hasConnectedBefore = false;

  constructor(
    private client: HomewardClient,
    private h: RealtimeHandlers,
  ) {}

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    void this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    this.clearTimers();
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.ws = null;
    this.h.onStatus?.('closed');
  }

  private clearTimers() {
    clearInterval(this.heartbeat);
    clearTimeout(this.pongTimer);
  }

  private async connect() {
    if (this.stopped) return;
    const WS = this.h.WebSocketImpl ?? (globalThis as any).WebSocket;
    if (!WS) return;
    this.h.onStatus?.('connecting');
    const tokens = await this.client.getTokens();
    if (!tokens || this.stopped) {
      this.h.onStatus?.('closed');
      return;
    }
    const url = this.client.baseUrl.replace(/^http/, 'ws') + '/api/ws';
    let ws: any;
    try {
      ws = new WS(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'auth', token: tokens.accessToken }));
    };
    ws.onmessage = (ev: { data: unknown }) => {
      let m: RealtimeMessage;
      try {
        m = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (m.type === 'hello') {
        this.attempt = 0;
        this.h.onStatus?.('open');
        this.startHeartbeat();
        if (this.hasConnectedBefore) this.h.onResync?.();
        this.hasConnectedBefore = true;
      }
      if (m.type === 'pong') {
        clearTimeout(this.pongTimer);
        return;
      }
      this.h.onMessage(m);
    };
    ws.onclose = () => {
      this.clearTimers();
      if (this.ws === ws) this.ws = null;
      if (!this.stopped) {
        this.h.onStatus?.('closed');
        this.scheduleReconnect();
      }
    };
    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    };
  }

  private startHeartbeat() {
    this.clearTimers();
    this.heartbeat = setInterval(() => {
      try {
        this.ws?.send(JSON.stringify({ type: 'ping' }));
      } catch {
        return;
      }
      clearTimeout(this.pongTimer);
      this.pongTimer = setTimeout(() => {
        try {
          this.ws?.close();
        } catch {
          /* ignore */
        }
      }, 12000);
    }, 25000);
  }

  private scheduleReconnect() {
    if (this.stopped) return;
    const base = Math.min(30000, 1000 * 2 ** this.attempt++);
    const delay = base / 2 + Math.random() * (base / 2);
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => void this.connect(), delay);
  }
}

export type { Trip };
