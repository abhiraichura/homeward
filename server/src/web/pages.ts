// Server-rendered HTML: the family watcher page, the map embed, the landing page and error pages.

import { LOCALES, localeDir, SAFETY_SECTIONS, type LocaleCode, type TripView } from '@homeward/shared';
import { consentText, fillText } from '@homeward/shared/consentText';
import { REPORT_KINDS, REPORT_KIND_LABEL, type ReportKind } from '../repo/moderation';
import type { Config } from '../config';
import { APP_NAME } from '../version';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** JSON that is safe inside a <script type="application/json"> block. */
export const safeJson = (v: unknown) =>
  JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

const BRAND = `<div class="brand"><span class="logo"><i></i></span><span><b>Homeward</b> · shared trip</span></div>`;

function shell(title: string, body: string, head = '', lang: LocaleCode = 'en'): string {
  return `<!doctype html>
<html lang="${lang}" dir="${localeDir(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#0b1b3a">
<title>${esc(title)}</title>
${head}
</head>
<body>
${body}
</body>
</html>`;
}

export function watcherPage(cfg: Config, token: string, view: TripView, reportRef: string): string {
  const attrs = [
    `data-token="${esc(token)}"`,
    `data-vapid="${esc(cfg.vapid?.publicKey ?? '')}"`,
    `data-tiles="${esc(cfg.tileUrl)}"`,
    `data-attribution="${esc(cfg.tileAttribution)}"`,
  ].join(' ');
  const first = view.traveler.name.split(' ')[0];
  const body = `<main class="wrap" id="app" ${attrs}>
  <div class="topline">${BRAND}<button id="view-toggle" class="linkbtn" type="button" aria-pressed="false" hidden>Simple view</button></div>
  <div id="slot-sos"></div>
  <div id="slot-hero"><header class="hero"><div class="hero-text"><h1>${esc(view.state.headline)}</h1>${view.state.subline ? `<p class="sub">${esc(view.state.subline)}</p>` : ''}</div></header></div>
  <div id="slot-eta"></div>
  <div id="slot-prog"></div>
  <section class="card mapcard" hidden><div id="map" role="group" aria-label="Map of ${esc(first)}'s journey"></div></section>
  <div id="slot-legs"></div>
  <div id="slot-tl"></div>
  <div id="slot-after"></div>
  <div class="actions">
    <button id="push" class="primary" type="button">Notify me on this device</button>
    <button id="leave" type="button">Stop following</button>
  </div>
  <p class="foot"><span id="conn">Live updates on</span><br>You are seeing what ${esc(first)} chose to share with you. They can stop sharing at any time.<br><a href="/report?ref=${encodeURIComponent(reportRef)}">Didn’t agree to this? Report misuse</a> · <a href="/safety">Safety help</a></p>
</main>
<script type="application/json" id="boot">${safeJson(view)}</script>
<script src="/static/watcher.js" defer></script>`;
  return shell(
    `${view.state.headline} · Homeward`,
    body,
    // The map's script and styles are fetched by watcher.js only if the map is shown: "simple view" never downloads them.
    `<link rel="stylesheet" href="/static/watcher.css">`,
  );
}

export function embedMapPage(cfg: Config): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<meta name="robots" content="noindex">
<title>Map</title>
<link rel="stylesheet" href="/static/vendor/leaflet/leaflet.css">
<link rel="stylesheet" href="/static/map.css">
<style>html,body,#map{margin:0;height:100%;width:100%}body{overflow:hidden}</style>
</head><body>
<div id="map" data-tiles="${esc(cfg.tileUrl)}" data-attribution="${esc(cfg.tileAttribution)}"></div>
<script src="/static/vendor/leaflet/leaflet.js"></script>
<script src="/static/embed.js"></script>
</body></html>`;
}

export type ConsentState = 'ask' | 'accepted' | 'stopped' | 'blocked' | 'ended';

/** Fills a translated sentence for use in HTML: the sentence and every value are escaped, except values named in `raw` (already safe markup). */
const fillHtml = (tpl: string, vars: Record<string, string>, raw: string[] = [], isolate = false): string =>
  fillText(esc(tpl), Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, raw.includes(k) ? v : isolate ? `<bdi>${esc(v)}</bdi>` : esc(v)])));

/**
 * What a person sees when they open the link in "X would like to send you updates". No account, no script, no location:
 * just who is asking and three plain choices. Opened again later it lets them stop. Shown in the language the traveller chose for
 * this person, or the one their browser asks for, and they can change it on the page.
 */
export function consentPage(token: string, state: ConsentState, lang: LocaleCode, languages: readonly LocaleCode[], traveler: string, call: string | null, tripTitle: string, followUrl: string | null, reportRef: string): string {
  const t = consentText(lang);
  const action = `/c/${encodeURIComponent(token)}`;
  const first = call || traveler.split(' ')[0] || traveler;
  const vars = { name: traveler, call: first, trip: tripTitle };
  // In a right-to-left page a name written in another script (a trip called "Visit to the city") is kept as its own run, so the sentence around it does not scramble.
  const rtl = localeDir(lang) === 'rtl';
  const h = (tpl: string) => fillHtml(tpl, vars, [], rtl);
  const hb = (tpl: string) => fillHtml(tpl, { ...vars, trip: `<b>${rtl ? `<bdi>${esc(tripTitle)}</bdi>` : esc(tripTitle)}</b>` }, ['trip'], rtl); // the trip's name in bold
  // The chosen language travels with the answer, so what they pick here is also what later messages to them use.
  const form = (buttons: string) => `<form method="post" action="${action}"><input type="hidden" name="lang" value="${lang}">${buttons}</form>`;
  const blockBtn = `<button class="quiet" name="action" value="block" type="submit">${h(t.never)}</button>`;
  let titleTpl: string;
  let body: string;
  if (state === 'ask') {
    titleTpl = t.askTitle;
    body = `<p>${hb(t.askAbout)}</p>
<p>${h(t.askBody)}</p>
${form(`<button class="yes" name="action" value="accept" type="submit">${h(t.yes)}</button><button name="action" value="stop" type="submit">${h(t.no)}</button>${blockBtn}`)}
<p class="fine">${h(t.askFine)} <a href="/safety">${h(t.worried)}</a> <a href="/report?ref=${encodeURIComponent(reportRef)}">${h(t.report)}</a></p>`;
  } else if (state === 'accepted') {
    titleTpl = t.okTitle;
    body = `<p>${hb(t.okBody)}</p>
${followUrl ? `<a class="link" href="${esc(followUrl)}">${h(t.seeTrip)}</a>` : ''}
${form(`<button name="action" value="stop" type="submit">${h(t.stop)}</button>`)}`;
  } else if (state === 'stopped') {
    titleTpl = t.stoppedTitle;
    body = `<p>${h(t.stoppedBody)}</p>
${form(`<button name="action" value="accept" type="submit">${h(t.changed)}</button>${blockBtn}`)}`;
  } else if (state === 'blocked') {
    titleTpl = t.blockedTitle;
    body = `<p>${h(t.blockedBody)}</p>`;
  } else {
    titleTpl = t.endedTitle;
    body = `<p>${h(t.endedBody)}</p>`;
  }
  const h1 = h(titleTpl);
  const offered = LOCALES.filter((l) => languages.includes(l.code));
  const langs = offered.map((l) => (l.code === lang ? `<b lang="${l.code}">${esc(l.name)}</b>` : `<a lang="${l.code}" href="${action}?lang=${l.code}" rel="nofollow">${esc(l.name)}</a>`)).join(' · ');
  return shell(
    fillText(titleTpl, vars),
    `<main class="ask">${BRAND}<h1>${h1}</h1>${body}${offered.length > 1 ? `<details class="langs"><summary>${esc(t.language)}</summary><p>${langs}</p></details>` : ''}</main>`,
    `<link rel="stylesheet" href="/static/watcher.css">`,
    lang,
  );
}

/** Plain-language help for someone who got an unexpected message, or fears being followed. Needs no account. */
export function safetyPage(cfg: Config): string {
  const sections = SAFETY_SECTIONS.map((s) => `<h2>${esc(s.title)}</h2>${s.body.map((p) => `<p>${esc(p)}</p>`).join('')}`).join('');
  return shell(
    'Staying safe with Homeward',
    `<main class="ask help"><div class="brand"><span class="logo"><i></i></span><span><b>${esc(APP_NAME)}</b></span></div>
<h1>Staying safe with ${esc(APP_NAME)}</h1>
<p class="fine">Plain answers for people who use it, and for people who did not choose to be part of it.</p>${sections}<p><a class="link" href="/report">Report misuse</a></p>${cfg.supportContact ? `<p><b>Or contact us:</b> ${esc(cfg.supportContact)}</p>` : ''}</main>`,
    `<link rel="stylesheet" href="/static/watcher.css">`,
  );
}

/**
 * A report form for anyone, with no account and no script. `ref` says which follower link or consent message the person came from,
 * so the operator can find the account without the reporter needing to know anything about it.
 */
export function reportPage(cfg: Config, o: { ref?: string | null; sent?: boolean; error?: string | null; kind?: string; message?: string; replyTo?: string }): string {
  const brand = `<div class="brand"><span class="logo"><i></i></span><span><b>${esc(APP_NAME)}</b></span></div>`;
  if (o.sent) {
    return shell(
      'Report received',
      `<main class="ask help">${brand}<h1>Thank you. We have your report</h1>
<p>A person will read it. We cannot always reply, and we may not be able to tell you what we did.</p>
<p><b>If you are in danger now,</b> call your local emergency number first. Many mobile phones also accept 112.</p>
<p><a class="link" href="/safety">Safety help</a></p></main>`,
      `<link rel="stylesheet" href="/static/watcher.css">`,
    );
  }
  const kinds = REPORT_KINDS.map(
    (k) => `<label class="opt"><input type="radio" name="kind" value="${k}"${(o.kind ?? 'not_agreed') === k ? ' checked' : ''}> <span>${esc(REPORT_KIND_LABEL[k])}</span></label>`,
  ).join('');
  return shell(
    'Report misuse',
    `<main class="ask help">${brand}<h1>Report misuse</h1>
<p>Use this if ${esc(APP_NAME)} is being used to watch, follow or message someone who did not agree to it. You do not need an account.</p>
${o.error ? `<p class="err" role="alert">${esc(o.error)}</p>` : ''}
<form method="post" action="/report" class="report">
<fieldset><legend>What is happening?</legend>${kinds}</fieldset>
<label for="message">Tell us what happened</label>
<textarea id="message" name="message" rows="6" maxlength="2000" required>${esc(o.message ?? '')}</textarea>
<label for="replyTo">How can we reach you? <span class="fine">(optional)</span></label>
<input id="replyTo" name="replyTo" type="text" maxlength="200" autocomplete="off" value="${esc(o.replyTo ?? '')}">
<div class="hp" aria-hidden="true"><label>Leave this empty <input name="website" tabindex="-1" autocomplete="off"></label></div>
${o.ref ? `<input type="hidden" name="ref" value="${esc(o.ref)}"><p class="fine">This report will include the link or message you came from, so we can find the account. It does not include your name or phone number unless you write them above.</p>` : ''}
<button class="yes" type="submit">Send report</button>
</form>
<p class="fine">If you are in danger now, call your local emergency number first. If someone controls your phone, using this page could be seen: think about your safety first. <a href="/safety">Safety help</a>.</p>
${cfg.supportContact ? `<p class="fine">You can also contact us: ${esc(cfg.supportContact)}</p>` : ''}</main>`,
    `<link rel="stylesheet" href="/static/watcher.css">`,
  );
}

export type { ReportKind };

export function messagePage(title: string, text: string): string {
  return shell(
    title,
    `<main class="gone"><h1>${esc(title)}</h1><p>${esc(text)}</p></main>`,
    `<link rel="stylesheet" href="/static/watcher.css">`,
  );
}

export function landingPage(cfg: Config): string {
  return shell(
    'Homeward',
    `<main class="gone"><h1>Homeward server is running</h1>
<p>The web app has not been built yet. From the project folder run <code>npm run build:web</code>, then reload this page.</p>
<p>API status: <a href="/healthz">/healthz</a>${cfg.demo ? ' · demo mode is on' : ''}</p></main>`,
    `<link rel="stylesheet" href="/static/watcher.css">`,
  );
}
