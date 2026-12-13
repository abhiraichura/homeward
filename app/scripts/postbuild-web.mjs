// Expo's "single" web output uses a fixed index.html template. This adds what a installable web app needs:
// the manifest link, theme colour, home-screen icon, a description and a background that matches the app
// while it loads (so there is no white flash in dark mode).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', process.argv[2] ?? 'dist');
const file = join(dist, 'index.html');
if (!existsSync(file)) {
  console.error(`postbuild-web: ${file} not found. Run the web export first.`);
  process.exit(1);
}
let html = readFileSync(file, 'utf8');

const head = `
    <meta name="description" content="Follow your family's journeys by car, train, bus, ferry or plane, with live arrival times and gentle alerts." />
    <meta name="theme-color" content="#0b1b3a" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-title" content="Homeward" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="apple-touch-icon" href="/pwa-192.png" />
    <style id="homeward-bg">body{background:#f4f6fa}@media (prefers-color-scheme:dark){body{background:#0b1322}}</style>
  `;

if (!html.includes('rel="manifest"')) html = html.replace('</head>', `${head}</head>`);
html = html.replace(/<meta\s+name="viewport"[^>]*>/, '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />');
html = html.replace(/<meta\s+httpEquiv="X-UA-Compatible"[^>]*>\s*/, '');
writeFileSync(file, html);
console.log('postbuild-web: index.html updated');

// Offline app shell: list every file the app needs, so the service worker can keep them on the device.
function walk(dir, prefix = '') {
  return readdirSync(dir).flatMap((n) => {
    const full = join(dir, n);
    return statSync(full).isDirectory() ? walk(full, `${prefix}${n}/`) : [`${prefix}${n}`];
  });
}
const swFile = join(dist, 'sw.js');
if (existsSync(swFile)) {
  const files = ['_expo', 'assets'].filter((d) => existsSync(join(dist, d))).flatMap((d) => walk(join(dist, d), `${d}/`).map((f) => `/${f}`));
  const list = ['/', '/manifest.webmanifest', '/pwa-192.png', '/pwa-512.png', '/favicon.ico', ...files].filter((f) => !/\.map$/.test(f));
  const version = createHash('sha256').update(list.join('\n')).update(readFileSync(join(dist, 'index.html'))).digest('hex').slice(0, 12);
  const sw = readFileSync(swFile, 'utf8').replace("'__VERSION__'", JSON.stringify(version)).replace('/*__PRECACHE__*/[]', JSON.stringify(list));
  writeFileSync(swFile, sw);
  console.log(`postbuild-web: offline shell lists ${list.length} files (version ${version})`);
}
