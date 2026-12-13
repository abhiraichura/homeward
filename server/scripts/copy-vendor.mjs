// Copies Leaflet's browser files next to the server's own static files so the map works without any CDN.
import { cpSync, mkdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const dist = dirname(require.resolve('leaflet/dist/leaflet.js'));
const out = resolve(here, '../public/vendor/leaflet');
mkdirSync(out, { recursive: true });
for (const f of ['leaflet.js', 'leaflet.css']) cpSync(join(dist, f), join(out, f));
if (existsSync(join(dist, 'images'))) cpSync(join(dist, 'images'), join(out, 'images'), { recursive: true });
console.log('leaflet copied to', out);
