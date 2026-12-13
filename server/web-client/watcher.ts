// The family watcher page: no install, no account. Opens from a link, updates live (SSE, with polling as a fallback).

import { EVENT_META, MODE_META } from '@homeward/shared/enums';
import { colorForId, formatClock, formatDayTime, formatDuration, initials, legibleBg, readableOn, timeAgo, tzLabel } from '@homeward/shared/format';
import { viewToMapPayload } from '@homeward/shared/map';
import type { Leg, TripEvent, TripView } from '@homeward/shared/types';
import { ICON_PATH, MODE_COLOR, createMap, type HomewardMapApi } from './map';

const root = document.getElementById('app')!;
const token = root.dataset.token!;
const vapid = root.dataset.vapid || '';
const tileUrl = root.dataset.tiles || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const attribution = root.dataset.attribution || '';
const base = `/w/${encodeURIComponent(token)}`;

let view: TripView = JSON.parse(document.getElementById('boot')!.textContent || 'null');
let map: HomewardMapApi | null = null;
let live: 'sse' | 'poll' | 'off' = 'off';
let lastUpdate = Date.now();
// "Simple view": no map, bigger text, nothing heavy to download. For older eyes, slow connections and phones on a data allowance.
// Chosen once and remembered on this phone; a phone with Data Saver on starts in it.
const VIEW_KEY = 'homeward-view';
const remembered = (): string | null => { try { return localStorage.getItem(VIEW_KEY); } catch { return null; } };
const remember = (v: string) => { try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode: it just will not be remembered */ } };
const saveData = !!(navigator as unknown as { connection?: { saveData?: boolean } }).connection?.saveData;
let simple = (remembered() ?? (saveData ? 'simple' : 'map')) === 'simple';
const dark = () => window.matchMedia('(prefers-color-scheme: dark)').matches;
const viewerTz = Intl.DateTimeFormat().resolvedOptions().timeZone;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function icon(mode: string, color = 'currentColor', size = 18): HTMLElement {
  const s = el('span', 'ico');
  s.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="${color}" aria-hidden="true"><path d="${ICON_PATH[mode] ?? ICON_PATH.other}"/></svg>`;
  return s;
}

const hour12 = false;
const clock = (iso: string | null, tz?: string | null) => formatClock(iso, tz ?? undefined, hour12);

// --------------------------------------------------------------------------------- sections

function hero(v: TripView): HTMLElement {
  const h = el('header', 'hero');
  const av = el('div', 'avatar', initials(v.traveler.name));
  const bg = legibleBg(v.traveler.color || colorForId(v.traveler.id));
  av.style.background = bg;
  av.style.color = readableOn(bg);
  av.setAttribute('aria-hidden', 'true'); // the name is in the heading next to it
  const txt = el('div', 'hero-text');
  txt.append(el('h1', undefined, v.state.headline));
  if (v.state.subline) txt.append(el('p', 'sub', v.state.subline));
  const chips = el('div', 'chips');
  const live = chip(v);
  if (live) chips.append(live);
  if (v.state.battery != null && v.state.battery <= 0.2) chips.append(el('span', 'chip warn', `Battery ${Math.round(v.state.battery * 100)}%`));
  txt.append(chips);
  h.append(av, txt);
  return h;
}

function chip(v: TripView): HTMLElement | null {
  const s = v.state;
  if (s.status === 'completed') return el('span', 'chip ok', 'Trip complete');
  if (s.status === 'cancelled') return el('span', 'chip bad', 'Trip cancelled');
  if (s.status === 'planned') return el('span', 'chip', 'Not started yet');
  if (s.sharing === 'paused') return el('span', 'chip warn', 'Sharing paused');
  if (s.liveness === 'live') return el('span', 'chip live', 'Live');
  if (s.liveness === 'recent') return el('span', 'chip', s.lastSeen ? `Updated ${timeAgo(s.lastSeen.at)}` : 'Recent');
  if (s.liveness === 'stale') return el('span', 'chip warn', s.lastSeen ? `Last seen ${timeAgo(s.lastSeen.at)}` : 'No recent update');
  return null;
}

function etaCard(v: TripView): HTMLElement | null {
  const s = v.state;
  const card = el('section', 'card eta');
  const lastLeg = v.legs[v.legs.length - 1];
  if (s.status === 'completed') {
    card.append(el('div', 'k', 'Arrived'), el('div', 'big', clock(lastLeg?.actualArr ?? v.trip.endedAt, lastLeg?.to.tz)), el('div', 'note', lastLeg?.to.name ?? ''));
    return card;
  }
  if (s.status === 'cancelled') return null;
  if (s.status === 'planned') {
    const first = v.legs[0];
    if (!first?.schedDep) return null;
    card.append(el('div', 'k', 'Starts'), el('div', 'big', formatDayTime(first.schedDep, first.from.tz, hour12)), el('div', 'note', first.from.name));
    return card;
  }
  const eta = s.eta;
  if (!eta?.at) return null;
  const tz = eta.tz ?? lastLeg?.to.tz ?? null;
  const mins = (Date.parse(eta.at) - Date.now()) / 60000;
  card.append(el('div', 'k', 'Expected arrival'));
  const row = el('div', 'big');
  row.append(document.createTextNode(clock(eta.at, tz)));
  if (tz && tz !== viewerTz) row.append(el('small', undefined, ` ${tzLabel(eta.at, tz)} (their time)`));
  card.append(row);
  const bits: string[] = [];
  if (mins > 1) bits.push(`in ${formatDuration(mins)}`);
  else if (mins <= 1) bits.push('any moment now');
  if (eta.earliest && eta.latest && Date.parse(eta.latest) - Date.parse(eta.earliest) > 10 * 60000) bits.push(`likely ${clock(eta.earliest, tz)}–${clock(eta.latest, tz)}`);
  if (eta.delayMin >= 5) bits.push(`${formatDuration(eta.delayMin)} late`);
  else if (eta.delayMin <= -5) bits.push(`${formatDuration(-eta.delayMin)} early`);
  card.append(el('div', 'note', bits.join(' · ')), el('div', 'note dim', `at ${lastLeg?.to.name ?? ''}`));
  return card;
}

function progressCard(v: TripView): HTMLElement | null {
  if (v.legs.length === 0 || v.state.status === 'planned' || v.state.status === 'cancelled') return null;
  const card = el('section', 'card prog');
  const bar = el('div', 'bar');
  v.legs.forEach((l) => {
    const seg = el('div', `seg ${l.status}`);
    seg.style.flexGrow = String(Math.max(1, Math.round(distance(l))));
    const fill = el('div', 'fill');
    fill.style.width = `${Math.round((l.status === 'arrived' ? 1 : l.status === 'moving' || l.status === 'boarding' ? l.progress : 0) * 100)}%`;
    fill.style.background = MODE_COLOR[l.mode] ?? MODE_COLOR.other;
    seg.append(fill);
    bar.append(seg);
  });
  card.append(bar, el('div', 'note dim', `${Math.round(v.state.progress * 100)}% of the way`));
  return card;
}

function distance(l: Leg): number {
  const dx = (l.to.lon - l.from.lon) * Math.cos(((l.from.lat + l.to.lat) / 2) * (Math.PI / 180));
  const dy = l.to.lat - l.from.lat;
  return Math.sqrt(dx * dx + dy * dy) * 100;
}

function legsCard(v: TripView): HTMLElement | null {
  if (!v.legs.length) return null;
  const card = el('section', 'card');
  card.append(el('h2', undefined, v.legs.length > 1 ? 'The journey' : 'The trip'));
  const list = el('ol', 'legs');
  for (const l of v.legs) {
    const li = el('li', `leg ${l.status}`);
    const ic = el('div', 'leg-ic');
    ic.style.background = l.status === 'arrived' ? '#94a3b8' : MODE_COLOR[l.mode] ?? MODE_COLOR.other;
    ic.append(icon(l.mode, '#fff', 16));
    const body = el('div', 'leg-body');
    const title = el('div', 'leg-title');
    title.append(el('span', undefined, `${shortName(l.from.name)} → ${shortName(l.to.name)}`));
    body.append(title);
    const meta: string[] = [MODE_META[l.mode].label + (l.number ? ` ${l.number}` : '')];
    const dep = l.actualDep ?? l.estDep ?? l.schedDep;
    const arr = l.actualArr ?? l.estArr ?? l.schedArr;
    if (dep) meta.push(`${l.actualDep ? 'left' : 'departs'} ${clock(dep, l.from.tz)}`);
    if (arr) meta.push(`${l.actualArr ? 'arrived' : 'arrives'} ${clock(arr, l.to.tz)}`);
    body.append(el('div', 'leg-meta', meta.join(' · ')));
    const det = l.details;
    const extra = [det.terminal ? `Terminal ${det.terminal}` : '', det.gate ? `Gate ${det.gate}` : '', det.baggage ? `Baggage ${det.baggage}` : ''].filter(Boolean);
    if (extra.length && l.status !== 'arrived') body.append(el('div', 'leg-meta', extra.join(' · ')));
    li.append(ic, body);
    const st = el('span', `pill ${l.status}`, l.status === 'moving' ? 'On the way' : l.status === 'boarding' ? 'Boarding' : l.status === 'arrived' ? 'Arrived' : l.status === 'cancelled' ? 'Cancelled' : l.status === 'skipped' ? 'Skipped' : l.delayMin >= 5 ? `${formatDuration(l.delayMin)} late` : 'On time');
    if (l.status === 'scheduled' && l.delayMin >= 5) st.classList.add('late');
    li.append(st);
    list.append(li);
  }
  card.append(list);
  return card;
}

const shortName = (n: string) => n.replace(/ (International |Intl\.? )?Airport$/i, '').replace(/,.*$/, '');

function timelineCard(v: TripView): HTMLElement | null {
  if (!v.events.length) return null;
  const card = el('section', 'card');
  card.append(el('h2', undefined, 'Updates'));
  const list = el('ol', 'tl');
  for (const e of v.events.slice(0, simple ? 5 : 25)) list.append(eventRow(e));
  card.append(list);
  return card;
}

function eventRow(e: TripEvent): HTMLElement {
  const li = el('li', `ev ${e.severity}`);
  li.append(el('span', 'dot'));
  const body = el('div', 'ev-body');
  body.append(el('div', 'ev-msg', e.message));
  const meta = EVENT_META[e.type]?.label ?? '';
  body.append(el('div', 'ev-time', `${timeAgo(e.at)}${meta ? ` · ${meta}` : ''}`));
  li.append(body);
  return li;
}

/**
 * Said once, quietly, after a trip has ended safely, and never again once it is closed. Every link is an introduction to
 * Homeward; the best growth is a relative who finds it useful enough to ask for their own. No pop-ups, no sign-up wall.
 */
const INTRO_KEY = 'homeward-intro-seen';
const introSeen = (): boolean => { try { return localStorage.getItem(INTRO_KEY) === '1'; } catch { return false; } };
function afterTripCard(v: TripView): HTMLElement | null {
  if (v.state.status !== 'completed' || v.sos || introSeen()) return null;
  const card = el('section', 'card after');
  card.append(el('p', undefined, 'Travelling yourself soon? You can share your own trips with the people who worry about you.'));
  const row = el('div', 'after-row');
  const a = el('a', 'btn', 'Find out more');
  a.href = '/';
  a.rel = 'noopener';
  const close = el('button', 'linkbtn', 'No thanks');
  close.type = 'button';
  close.addEventListener('click', () => {
    try { localStorage.setItem(INTRO_KEY, '1'); } catch { /* it will simply show again next time */ }
    card.remove();
  });
  row.append(a, close);
  card.append(row);
  return card;
}

function sosBanner(v: TripView): HTMLElement | null {
  if (!v.sos) return null;
  const b = el('section', 'sos');
  b.setAttribute('role', 'alert');
  b.append(el('strong', undefined, `${v.traveler.name.split(' ')[0]} sent an SOS ${timeAgo(v.sos.at)}`));
  if (v.sos.message) b.append(el('p', undefined, v.sos.message));
  if (v.sos.lat != null && v.sos.lon != null) {
    const a = el('a', 'btn', 'Open location in maps');
    a.href = `https://www.openstreetmap.org/?mlat=${v.sos.lat}&mlon=${v.sos.lon}#map=16/${v.sos.lat}/${v.sos.lon}`;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    b.append(a);
  }
  b.append(el('p', 'small', 'If you think they are in danger, call local emergency services.'));
  return b;
}

// --------------------------------------------------------------------------------- render

const slots = {
  sos: document.getElementById('slot-sos')!,
  hero: document.getElementById('slot-hero')!,
  eta: document.getElementById('slot-eta')!,
  prog: document.getElementById('slot-prog')!,
  legs: document.getElementById('slot-legs')!,
  tl: document.getElementById('slot-tl')!,
  after: document.getElementById('slot-after')!,
};
const mapBox = document.getElementById('map')!;

function render() {
  const v = view;
  document.title = `${v.state.headline} · Homeward`;
  slots.sos.replaceChildren(...[sosBanner(v)].filter((x): x is HTMLElement => !!x));
  slots.hero.replaceChildren(hero(v));
  slots.eta.replaceChildren(...[etaCard(v)].filter((x): x is HTMLElement => !!x));
  slots.prog.replaceChildren(...[progressCard(v)].filter((x): x is HTMLElement => !!x));
  slots.legs.replaceChildren(...[legsCard(v)].filter((x): x is HTMLElement => !!x));
  slots.tl.replaceChildren(...[timelineCard(v)].filter((x): x is HTMLElement => !!x));
  slots.after.replaceChildren(...[afterTripCard(v)].filter((x): x is HTMLElement => !!x));
  drawMap();
  statusLine();
}

let mapAssets: Promise<boolean> | null = null;
/** The map library and its styles are only fetched when someone actually looks at a map. */
function loadMapAssets(): Promise<boolean> {
  if (typeof (window as unknown as { L?: unknown }).L !== 'undefined') return Promise.resolve(true);
  mapAssets ??= new Promise<boolean>((resolve) => {
    for (const href of ['/static/vendor/leaflet/leaflet.css', '/static/map.css']) {
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = href;
      document.head.append(l);
    }
    const s = document.createElement('script');
    s.src = '/static/vendor/leaflet/leaflet.js';
    s.onload = () => resolve(true);
    s.onerror = () => {
      mapAssets = null; // try again next time, for instance when the signal comes back
      resolve(false);
    };
    document.head.append(s);
  });
  return mapAssets;
}

function drawMap() {
  const v = view;
  const box = mapBox.parentElement!;
  if (simple || !v.legs.length) {
    box.hidden = true;
    return;
  }
  void loadMapAssets().then((ok) => {
    if (!ok || simple) return;
    box.hidden = false;
    if (!map) map = createMap(mapBox, { tileUrl, attribution });
    map.set(viewToMapPayload(view, { theme: dark() ? 'dark' : 'light', focus: view.state.status === 'active' ? 'follow' : 'fit' }));
  });
}

const toggle = document.getElementById('view-toggle') as HTMLButtonElement | null;
function applyMode() {
  document.body.classList.toggle('simple', simple);
  if (toggle) {
    toggle.hidden = false;
    toggle.textContent = simple ? 'Show the map' : 'Simple view';
    toggle.setAttribute('aria-pressed', String(simple));
  }
  if (simple && map) {
    map.destroy();
    map = null;
    mapBox.replaceChildren();
  }
}
toggle?.addEventListener('click', () => {
  simple = !simple;
  remember(simple ? 'simple' : 'map');
  applyMode();
  render();
});

function statusLine() {
  const s = document.getElementById('conn')!;
  const secs = Math.round((Date.now() - lastUpdate) / 1000);
  s.textContent = live === 'off' ? 'Reconnecting…' : secs < 20 ? 'Live updates on' : `Checked ${timeAgo(new Date(lastUpdate).toISOString())}`;
  s.classList.toggle('off', live === 'off');
}

// --------------------------------------------------------------------------------- realtime

function accept(v: TripView) {
  view = v;
  lastUpdate = Date.now();
  render();
}

async function poll() {
  try {
    const r = await fetch(`${base}/state.json`, { cache: 'no-store' });
    if (r.status === 410 || r.status === 404) return gone();
    if (r.ok) {
      accept(await r.json());
      if (live === 'off') live = 'poll';
    }
  } catch {
    live = 'off';
    statusLine();
  }
}

let es: EventSource | null = null;
function connect() {
  if (typeof EventSource === 'undefined') {
    live = 'poll';
    return;
  }
  es = new EventSource(`${base}/stream`);
  es.addEventListener('view', (m) => {
    live = 'sse';
    accept(JSON.parse((m as MessageEvent).data));
  });
  es.addEventListener('ended', () => {
    es?.close();
    gone();
  });
  es.onopen = () => {
    live = 'sse';
    statusLine();
  };
  es.onerror = () => {
    live = es && es.readyState === EventSource.CLOSED ? 'off' : 'poll';
    statusLine();
  };
}

function gone() {
  es?.close();
  document.body.innerHTML = '<main class="gone"><h1>This link is no longer active</h1><p>The person sharing this trip has turned it off, or it has ended.</p></main>';
}

// --------------------------------------------------------------------------------- actions

const pushBtn = document.getElementById('push') as HTMLButtonElement | null;
const leaveBtn = document.getElementById('leave') as HTMLButtonElement | null;

function b64(s: string): Uint8Array {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function setupPush() {
  if (!pushBtn) return;
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !!vapid;
  if (!supported) {
    pushBtn.hidden = true;
    return;
  }
  const reg = await navigator.serviceWorker.register('/w/sw.js', { scope: '/w/' }).catch(() => null);
  if (!reg) {
    pushBtn.hidden = true;
    return;
  }
  const existing = await reg.pushManager.getSubscription().catch(() => null);
  const setOn = () => {
    pushBtn.textContent = 'Notifications are on';
    pushBtn.disabled = true;
  };
  if (existing && Notification.permission === 'granted') setOn();
  pushBtn.addEventListener('click', async () => {
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        pushBtn.textContent = 'Notifications are blocked in your browser';
        return;
      }
      const sub = existing ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(vapid) as BufferSource }));
      const r = await fetch(`${base}/push`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subscription: sub.toJSON() }) });
      if (r.ok) setOn();
      else pushBtn.textContent = 'Could not turn on notifications';
    } catch {
      pushBtn.textContent = 'Could not turn on notifications';
    }
  });
}

leaveBtn?.addEventListener('click', async () => {
  if (!confirm(`Stop following ${view.traveler.name.split(' ')[0]}'s trip? You will not get any more updates.`)) return;
  await fetch(`${base}/leave`, { method: 'POST' }).catch(() => null);
  document.body.innerHTML = '<main class="gone"><h1>You stopped following this trip</h1><p>You will not get any more updates. You can close this page.</p></main>';
});

// --------------------------------------------------------------------------------- start

applyMode();
render();
connect();
void setupPush();
setInterval(() => {
  if (live !== 'sse') void poll();
  render();
}, 30000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void poll();
});
window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', render);

