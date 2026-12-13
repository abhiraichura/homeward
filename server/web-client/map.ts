// Leaflet wrapper shared by the /embed/map page (used by the app, in a WebView on phones and an iframe on web)
// and by the family watcher page. Everything the map shows comes from one MapPayload.

import type { LatLon, MapMarker, MapPayload } from '@homeward/shared/types';
import { greatCircleArc } from '@homeward/shared/geo';

declare const L: typeof import('leaflet');

export const MODE_COLOR: Record<string, string> = {
  flight: '#7c5cff',
  train: '#0ea5a4',
  bus: '#e08a00',
  car: '#2563eb',
  taxi: '#a16207',
  motorbike: '#be185d',
  bicycle: '#4d7c0f',
  ferry: '#0891b2',
  walk: '#16a34a',
  other: '#6b7280',
};

export const ICON_PATH: Record<string, string> = {
  flight: 'M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z',
  car: 'M5 11l1.5-4.5A2 2 0 0 1 8.4 5h7.2a2 2 0 0 1 1.9 1.5L19 11v7a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-1H8v1a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7zm2.2-.5h9.6l-1-3H8.2l-1 3zM7.5 15a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4zm9 0a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4z',
  taxi: 'M5 12l1.5-4.5A2 2 0 0 1 8.4 6h7.2a2 2 0 0 1 1.9 1.5L19 12v7a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-1H8v1a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7zm2.2-.5h9.6l-1-3H8.2l-1 3zM7.5 16a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4zm9 0a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4zM9.5 2.5h5V5h-5z',
  motorbike: 'M5 12.5a4 4 0 1 0 0 8 4 4 0 1 0 0-8zm0 1.3a2.7 2.7 0 1 1 0 5.4 2.7 2.7 0 1 1 0-5.4zM19 12.5a4 4 0 1 0 0 8 4 4 0 1 0 0-8zm0 1.3a2.7 2.7 0 1 1 0 5.4 2.7 2.7 0 1 1 0-5.4zM4.3 16.11L7.3 10.81L8.7 11.59L5.7 16.89zM8.61 10.76L11.61 14.96L10.39 15.84L7.39 11.64zM10.5 14.6L15 14.6L15 16.2L10.5 16.2zM6.6 9.3L12 9.3L12 11.5L6.6 11.5zM12 8.7L15.4 8.7L15.4 11.7L12 11.7zM16.06 9.64L19.66 16.14L18.34 16.86L14.74 10.36zM15.09 6.86L18.49 6.36L18.71 7.84L15.31 8.34zM16.54 8.12L16.14 10.52L14.66 10.28L15.06 7.88z',
  bicycle: 'M5.5 12a4.5 4.5 0 1 0 0 9 4.5 4.5 0 1 0 0-9zm0 1.3a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 1 1 0-6.4zM18.5 12a4.5 4.5 0 1 0 0 9 4.5 4.5 0 1 0 0-9zm0 1.3a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 1 1 0-6.4zM15 4.5a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2zM11.6 8.2L9.2 11l2.3 2.2V18h1.6v-5.6l-1.5-1.4 1.3-1.5 1.4 1.6h3.3V9.7h-2.4l-1.8-2.1a1.6 1.6 0 0 0-2.8.6z',
  bus: 'M4 16c0 .88.39 1.67 1 2.22V20c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h8v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1.78c.61-.55 1-1.34 1-2.22V6c0-3.5-3.58-4-8-4s-8 .5-8 4v10zm3.5 1c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm9 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm1.5-6H6V6h12v5z',
  train: 'M12 2c-4 0-8 .5-8 4v9.5C4 17.43 5.57 19 7.5 19L6 20.5v.5h2l2-2h4l2 2h2v-.5L16.5 19c1.93 0 3.5-1.57 3.5-3.5V6c0-3.5-3.58-4-8-4zM7.5 17c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm3.5-7H6V6h5v4zm2 0V6h5v4h-5zm3.5 7c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z',
  walk: 'M13.5 5.5c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zM9.8 8.9L7 23h2.1l1.8-8 2.1 2v6h2v-7.5l-2.1-2 .6-3C14.8 12 16.8 13 19 13v-2c-1.9 0-3.5-1-4.3-2.4l-1-1.6c-.4-.6-1-1-1.7-1-.3 0-.5.1-.8.1L6 8.3V13h2V9.6l1.8-.7',
  ferry: 'M20 21c-1.39 0-2.78-.47-4-1.32-2.44 1.71-5.56 1.71-8 0C6.78 20.53 5.39 21 4 21H2v2h2c1.38 0 2.74-.35 4-.99 2.52 1.29 5.48 1.29 8 0 1.26.65 2.62.99 4 .99h2v-2h-2zM3.95 19H4c1.6 0 3.02-.88 4-2 .98 1.12 2.4 2 4 2s3.02-.88 4-2c.98 1.12 2.4 2 4 2h.05l1.89-6.68c.08-.26.06-.54-.06-.78s-.34-.42-.6-.5L20 10.62V6c0-1.1-.9-2-2-2h-3V1H9v3H6c-1.1 0-2 .9-2 2v4.62l-1.29.42c-.26.08-.48.26-.6.5s-.14.52-.05.78L3.95 19zM6 6h12v3.97L12 8 6 9.97V6z',
  other: 'M12 2L4.5 20.3l.7.7L12 18l6.8 3 .7-.7z',
};

const MARKER_STYLE: Record<MapMarker['kind'], { color: string; glyph: string }> = {
  place: { color: '#f97316', glyph: '●' },
  history: { color: '#8b5cf6', glyph: '★' },
  stop: { color: '#64748b', glyph: '■' },
  sos: { color: '#dc2626', glyph: '!' },
};

export interface MapOptions {
  tileUrl: string;
  attribution: string;
  onMarker?: (id: string) => void;
  onInteract?: () => void;
}

export interface HomewardMapApi {
  set(payload: MapPayload): void;
  fit(): void;
  center(lat: number, lon: number, zoom?: number): void;
  invalidate(): void;
  destroy(): void;
}

const svgIcon = (mode: string, color: string, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="${color}" aria-hidden="true"><path d="${ICON_PATH[mode] ?? ICON_PATH.other}"/></svg>`;

function textEl(text: string, cls = 'hw-tip'): HTMLElement {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  return el;
}

export function createMap(el: HTMLElement, opts: MapOptions): HomewardMapApi {
  const map = L.map(el, { zoomControl: false, attributionControl: true, worldCopyJump: true, zoomSnap: 0.5, minZoom: 2 });
  map.setView([30, 10], 3);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  map.attributionControl.setPrefix(false);
  L.tileLayer(opts.tileUrl, { maxZoom: 19, attribution: opts.attribution, crossOrigin: true }).addTo(map);

  const routes = L.layerGroup().addTo(map);
  const trackLayer = L.layerGroup().addTo(map);
  const pins = L.layerGroup().addTo(map);
  const marks = L.layerGroup().addTo(map);
  let posMarker: import('leaflet').Marker | null = null;
  let last: MapPayload | null = null;
  let interacted = false;
  let programmatic = 0;
  let fittedOnce = false;
  let raf = 0;

  const markProgrammatic = () => {
    programmatic++;
    setTimeout(() => programmatic--, 700);
  };
  const userMoved = () => {
    if (programmatic > 0) return;
    if (!interacted) {
      interacted = true;
      opts.onInteract?.();
    }
  };
  map.on('dragstart', userMoved);
  map.on('zoomstart', userMoved);

  function allPoints(p: MapPayload): LatLon[] {
    const pts: LatLon[] = [];
    for (const l of p.legs) {
      pts.push([l.from.lat, l.from.lon], [l.to.lat, l.to.lon]);
      if (l.route && l.route.length < 400) pts.push(...l.route);
    }
    pts.push(...p.track);
    if (p.position) pts.push([p.position.lat, p.position.lon]);
    for (const m of p.markers) pts.push([m.lat, m.lon]);
    return pts;
  }

  function fit(p: MapPayload | null = last, animate = true) {
    if (!p) return;
    const pts = allPoints(p);
    if (!pts.length) return;
    markProgrammatic();
    if (pts.length === 1) map.setView(pts[0], 12, { animate });
    else map.fitBounds(L.latLngBounds(pts as [number, number][]), { padding: [36, 36], maxZoom: 14, animate });
  }

  function pinIcon(kind: 'from' | 'to', color: string, label: string) {
    return L.divIcon({
      className: 'hw-pin-wrap',
      iconSize: [18, 18],
      iconAnchor: [9, 9],
      html: `<div class="hw-pin hw-pin-${kind}" style="--c:${color}" title="${label.replace(/"/g, '&quot;')}"></div>`,
    });
  }

  function positionIcon(mode: string, color: string, heading: number | null | undefined, stale: boolean, sos: boolean) {
    const rot = heading != null && mode !== 'flight' ? `<div class="hw-head" style="transform:rotate(${heading}deg)"></div>` : '';
    const planeRot = mode === 'flight' && heading != null ? ` style="transform:rotate(${heading - 0}deg)"` : '';
    return L.divIcon({
      className: 'hw-pos-wrap',
      iconSize: [40, 40],
      iconAnchor: [20, 20],
      html:
        `<div class="hw-pos${stale ? ' hw-stale' : ''}${sos ? ' hw-sos' : ''}" style="--c:${stale ? '#94a3b8' : sos ? '#dc2626' : color}">` +
        `<div class="hw-pulse"></div>${rot}<div class="hw-dot"><span${planeRot}>${svgIcon(mode, '#fff', 16)}</span></div></div>`,
    });
  }

  function animateTo(m: import('leaflet').Marker, to: [number, number]) {
    const from = m.getLatLng();
    const d = Math.abs(from.lat - to[0]) + Math.abs(from.lng - to[1]);
    cancelAnimationFrame(raf);
    if (d < 1e-6 || d > 2) {
      m.setLatLng(to);
      return;
    }
    const t0 = performance.now();
    const dur = 900;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      m.setLatLng([from.lat + (to[0] - from.lat) * e, from.lng + (to[1] - from.lng) * e]);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }

  function set(p: MapPayload) {
    last = p;
    const dark = p.theme === 'dark';
    el.classList.toggle('hw-dark', dark);

    routes.clearLayers();
    for (const l of p.legs) {
      const color = MODE_COLOR[l.mode] ?? MODE_COLOR.other;
      const pts: LatLon[] = l.route && l.route.length > 1 ? l.route : l.mode === 'flight' ? greatCircleArc([l.from.lat, l.from.lon], [l.to.lat, l.to.lon], 48) : [[l.from.lat, l.from.lon], [l.to.lat, l.to.lon]];
      const done = l.status === 'arrived' || l.status === 'skipped' || l.status === 'cancelled';
      const active = l.status === 'moving' || l.status === 'boarding';
      L.polyline(pts as [number, number][], {
        color: done ? (dark ? '#64748b' : '#94a3b8') : color,
        weight: active ? 5 : 4,
        opacity: done ? 0.55 : active ? 0.9 : 0.7,
        dashArray: l.mode === 'flight' || (!active && !done) ? '2 9' : undefined,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(routes);
    }

    trackLayer.clearLayers();
    if (p.track.length > 1) {
      L.polyline(p.track as [number, number][], { color: dark ? '#ffffff' : '#0b1b3a', weight: 7, opacity: 0.18, lineCap: 'round' }).addTo(trackLayer);
      L.polyline(p.track as [number, number][], { color: '#ff7a1a', weight: 4, opacity: 0.95, lineCap: 'round', lineJoin: 'round' }).addTo(trackLayer);
    }

    pins.clearLayers();
    const seen = new Set<string>();
    p.legs.forEach((l: MapPayload['legs'][number], i: number) => {
      const first = i === 0;
      const key = (x: { lat: number; lon: number }) => `${x.lat.toFixed(3)},${x.lon.toFixed(3)}`;
      if (first || !seen.has(key(l.from))) {
        L.marker([l.from.lat, l.from.lon], { icon: pinIcon('from', '#0b1b3a', l.from.name), keyboard: false }).bindTooltip(textEl(l.from.name), { direction: 'top', offset: [0, -8] }).addTo(pins);
        seen.add(key(l.from));
      }
      if (!seen.has(key(l.to))) {
        const last = i === p.legs.length - 1;
        L.marker([l.to.lat, l.to.lon], { icon: pinIcon('to', last ? '#16a34a' : '#0b1b3a', l.to.name), keyboard: false }).bindTooltip(textEl(l.to.name), { direction: 'top', offset: [0, -8] }).addTo(pins);
        seen.add(key(l.to));
      }
    });

    marks.clearLayers();
    for (const m of p.markers) {
      const st = MARKER_STYLE[m.kind] ?? MARKER_STYLE.place;
      const icon = L.divIcon({ className: 'hw-mark-wrap', iconSize: [26, 26], iconAnchor: [13, 13], html: `<div class="hw-mark" style="--c:${st.color}">${st.glyph}</div>` });
      const mk = L.marker([m.lat, m.lon], { icon, zIndexOffset: m.kind === 'sos' ? 2000 : 0, keyboard: false });
      mk.bindTooltip(textEl(m.label), { direction: 'top', offset: [0, -10] });
      mk.on('click', () => opts.onMarker?.(m.id));
      mk.addTo(marks);
    }

    if (p.position) {
      const color = MODE_COLOR[p.position.mode] ?? MODE_COLOR.other;
      const icon = positionIcon(p.position.mode, color, p.position.heading, p.position.stale, p.sos);
      if (!posMarker) {
        posMarker = L.marker([p.position.lat, p.position.lon], { icon, zIndexOffset: 1000, keyboard: false }).addTo(map);
      } else {
        posMarker.setIcon(icon);
        animateTo(posMarker, [p.position.lat, p.position.lon]);
      }
      posMarker.unbindTooltip();
      posMarker.bindTooltip(textEl(p.position.label), { direction: 'top', offset: [0, -18] });
    } else if (posMarker) {
      posMarker.remove();
      posMarker = null;
    }

    if (!fittedOnce) {
      fittedOnce = true;
      fit(p, false);
    } else if (!interacted) {
      if (p.focus === 'follow' && p.position) {
        markProgrammatic();
        map.panTo([p.position.lat, p.position.lon], { animate: true });
      } else if (p.focus === 'fit') {
        fit(p);
      }
    }
  }

  return {
    set,
    fit() {
      interacted = false;
      fit();
    },
    center(lat, lon, zoom) {
      markProgrammatic();
      map.setView([lat, lon], zoom ?? Math.max(map.getZoom(), 14), { animate: true });
    },
    invalidate() {
      map.invalidateSize();
    },
    destroy() {
      cancelAnimationFrame(raf);
      map.remove();
    },
  };
}
