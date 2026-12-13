// Entry for /embed/map: a bridge between the host (React Native WebView or an iframe) and the map.

import type { MapEmbedMessage, MapHostMessage } from '@homeward/shared/types';
import { createMap, type HomewardMapApi } from './map';

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(s: string): void };
  }
}

const root = document.getElementById('map')!;
const tileUrl = root.dataset.tiles || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const attribution = root.dataset.attribution || '&copy; OpenStreetMap contributors';

function post(msg: MapEmbedMessage) {
  const s = JSON.stringify(msg);
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s);
  else if (window.parent !== window) window.parent.postMessage(s, '*');
}

let api: HomewardMapApi = createMap(root, {
  tileUrl,
  attribution,
  onMarker: (id) => post({ type: 'map.marker', id }),
  onInteract: () => post({ type: 'map.interacted' }),
});

function handle(raw: unknown) {
  let msg: MapHostMessage | null = null;
  try {
    msg = (typeof raw === 'string' ? JSON.parse(raw) : raw) as MapHostMessage;
  } catch {
    return;
  }
  if (!msg || typeof msg !== 'object' || typeof (msg as { type?: unknown }).type !== 'string') return;
  if (msg.type === 'map.set' && msg.payload) api.set(msg.payload);
  else if (msg.type === 'map.fit') api.fit();
  else if (msg.type === 'map.center') api.center(msg.lat, msg.lon, msg.zoom);
}

// iOS WebViews deliver to window, Android to document; accept both and de-dupe nothing (messages are idempotent).
window.addEventListener('message', (e) => handle(e.data));
document.addEventListener('message', ((e: MessageEvent) => handle(e.data)) as EventListener);
window.addEventListener('resize', () => api.invalidate());
post({ type: 'map.ready' });
