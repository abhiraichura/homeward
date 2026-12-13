# Homeward

Follow your family's journeys, live, across flights, trains, buses, cars, taxis and minibuses, motorbikes and bicycles. One codebase runs on **iOS, Android and the web**, and all three talk to the same server in real time.

> "Homeward" is a placeholder name. Search the repo for `Homeward` / `homeward` / `app.homeward.family` before you publish.

## What is in the box

| Folder | What it is |
|---|---|
| `server/` | Fastify API + WebSocket + scheduler + the public "watcher" web page for people without the app. SQLite storage (`node:sqlite`). |
| `app/` | One Expo (React Native) app for iOS, Android and web. File-based routing with expo-router. |
| `packages/shared/` | Types, validation (zod) and the API client, used by both. |

Main features: plan multi-leg trips (flight, train, bus, car, taxi or minibus, motorbike, bicycle, ferry, walk), share live location only while a trip is on, ETA that adapts to the real position, arrival and key-stop notifications (push, web push, optional SMS / WhatsApp / email), follow by circle or by a no-account link, notes, SOS (with the emergency numbers for the country you are in), places to eat and see along the route, pause sharing any time, an optional **safe-arrival check** ("if I haven't arrived and haven't answered, tell my people"), export and delete your data.

Built for people who are not the traveller too: anyone texted, WhatsApped or emailed is **asked first** and can stop or block Homeward for good; a public `/safety` page explains this and what to do if someone fears being followed; phone numbers are read in the traveller's own country and checked before anything is sent; the app opens offline and says so; a guide helps Android users whose phone maker stops background apps; the follower page has a **simple view** (no map, bigger text, nothing heavy to download, chosen automatically when the phone's Data Saver is on); and anyone can **report misuse** without an account, which the operator can act on by suspending the account.

**Read `ROADMAP.md`.** It lists what is still missing for families in different countries and with different habits, in the order I would build it, and says which points were checked against a source and which were not.

## Run it in 2 minutes

Needs **Node 22.13 or newer**.

```bash
npm install
npm run build          # builds the web app and the server
DEMO=1 npm start       # http://localhost:8787  (all outside services are simulated)
```

Open http://localhost:8787, create an account, or run the simulated family in a second terminal:

```bash
npm run demo           # creates a family, starts a trip, drives it live; prints a sign-in for "Mum"
```

**Restart the server after you rebuild the web app** (it reads the web files once at start).

Development with hot reload: `npm run dev:server` and `npm run dev:app` (web on :8081 talking to the server on :8787).

Tests and type checks: `npm test` (222 tests: 23 shared, 199 server) and `npm run typecheck`.

## Run it for real

```bash
cp .env.example .env   # then edit
docker compose up -d --build
```

Put it behind HTTPS (Caddy, nginx, Cloudflare, your host's load balancer). Without HTTPS, location data and tokens travel in the clear, so don't skip this. Then set:

* `PUBLIC_URL=https://your.domain` (used in links and enables HSTS)
* `TRUST_PROXY`: **on by default in production**, which is right behind a proxy or platform load balancer. If the server is ever exposed directly to the internet, set `TRUST_PROXY=0`, otherwise anyone can fake their IP address and dodge the per-IP rate limits.

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT`, `HOST` | 8787, 0.0.0.0 | Where to listen |
| `PUBLIC_URL` | http://localhost:PORT | Base URL for watcher and invite links |
| `DATA_DIR` | `server/data` | SQLite file and generated secrets. **Back this up, and put it on an encrypted disk.** |
| `JWT_SECRET` | generated into `DATA_DIR/secrets.json` | Token signing key |
| `DATA_KEY` | generated into `DATA_DIR/secrets.json` | 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts two-step secrets and scrambles contact fingerprints for the "never contact me" list. **Keep it with your backups.** If it is lost, people with two-step verification are locked out (`npm run admin -- disable-2fa <email>` resets one), and the "never contact me" list stops matching, so blocked people could be asked again. |
| `PWNED_CHECK` | on in production | Refuse passwords known from breaches (only the first five characters of a hash are sent to the Have I Been Pwned range API) |
| `BACKUP_KEEP` | 7 | Daily snapshots of the database kept in `DATA_DIR/backups`. `0` turns them off. Snapshots do not include `secrets.json`. |
| `SUPPORT_CONTACT` | | An email address or web page, shown on `/safety` and the report page. **If it is an email address, every new misuse report is also emailed to it** (needs `SMTP_URL`). Otherwise reports wait in the database until you run `reports`. |
| `LANGUAGES` | all 13 | Which languages the question a stranger receives can be sent in, for example `en,es,ar`. English is always on. Left empty or unset, all 13 are on; set to something with no recognised language (a typo such as `spanish`), only English is on, so a mistake never switches everything on. **The translations have not been read by native speakers**, so switch off the ones you cannot get checked. A language that is switched off later is no longer offered, no longer accepted, and anyone who had it falls back to English. |
| `ALERT_EMAIL` | | An email address that is told when the server fails (an unexpected error while answering a request, or in the background work that follows trips). At most one email per place every 30 minutes and 12 a day. It has the route, the error message and the top of the stack, and never the request body, a token or a user id; a library's error message can occasionally quote a little of what it was given, so keep these emails private. Needs `SMTP_URL`. If the whole server is down it cannot email you, so also use an outside uptime monitor. |
| `MESSAGES_PER_TRAVELLER_PER_DAY` | 60 | Most texts and WhatsApp messages one traveller's trips may send in any 24 hours; each costs money. `0` = no limit. Emergency alerts may go to three times this. Updates in the app and on the follower page are never limited. |
| `REGISTRATION` | on | `0` closes sign-ups |
| `RETENTION_DAYS` | 30 | Detailed location points of finished trips are deleted after this |
| `LINK_GRACE_HOURS` | 6 | How long a no-account link stays open after arrival |
| `REFRESH_GRACE_SEC` | 15 | Window in which a just-rotated refresh token may be reused (app and background task can race) |
| `TRUST_PROXY` | on in production | Trust `X-Forwarded-For` from a reverse proxy. Set `0` if not behind one |
| `DEMO` | off | `1` swaps every outside provider for a built-in simulator |
| `WEB_DIR` | `app/dist` | Where the exported web app is |
| `TILE_URL`, `TILE_ATTRIBUTION` | OpenStreetMap | Map tiles. **The public OSM tile server is for light use only; use a provider or self-host for real traffic.** |
| `GEOCODER`, `ROUTER`, `DISCOVERY`, `FLIGHT_PROVIDER`, `OPENSKY` and `*_URL` | Nominatim, OSRM, Overpass + Wikipedia, auto | Which data sources to use; point them at your own instances for volume |
| `CONTACT_EMAIL` | | Sent in the User-Agent to Nominatim and others, as their policies require |
| `FLIGHTAWARE_API_KEY` | | Real flight status (AeroAPI). Polling costs money per call. |
| `FLIGHT_CALLS_PER_DAY`, `FLIGHTAWARE_DAILY_CALLS` | 3000, 5000 | Daily limits on paid flight lookups (polling, and all calls) so a busy day cannot run up a bill |
| `OPENSKY_CLIENT_ID`, `OPENSKY_CLIENT_SECRET` | | Live aircraft position |
| `SMTP_URL`, `SMTP_FROM` | | Email (confirmation codes, password reset, notifications). Without it, messages are written to the server log as `[outbox:email]` and kept in the database's `outbox` table, which is fine for trying it out and not for real use. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_SMS_FROM`, `TWILIO_WHATSAPP_FROM` | | SMS / WhatsApp |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | generated | Web push |
| `EXPO_ACCESS_TOKEN` | | Optional, for Expo's push service |

## Running it day to day

```bash
cd server
npm run admin -- stats                  # people, trips by type, messages sent (they cost money), failed sign-ins
npm run admin -- backup                 # a snapshot now (also taken at start and then daily)
npm run admin -- disable-2fa <email>    # for someone locked out; signs them out everywhere and records it
npm run admin -- reports                # misuse reports waiting for a decision (--all shows closed ones too)
npm run admin -- report <id>            # one report in full, and who is behind the link it came from
npm run admin -- suspend <email> "why"  # no sign-in, every trip cancelled, every follower link off; nobody is messaged
npm run admin -- unsuspend <email>      # lets them sign in again (cancelled trips stay cancelled)
npm run admin -- reply-report <id> "message"   # emails the person who reported it, in your own words (only if they left an email address)
npm run admin -- close-report <id> "note"
# in the Docker image: node dist/cli.js stats
```

Somebody has to read the reports, and quickly: the people who write them may be afraid. Decide who that is, and how fast, **before** you invite strangers. Suspending is deliberately quiet: the person being watched gets no extra message from it.

Back up `DATA_DIR/backups` **and** `DATA_DIR/secrets.json` (or your `DATA_KEY` and `JWT_SECRET`), in different places. A backup without the key cannot read two-step secrets.

## Shipping the mobile apps

The apps are normal Expo apps. Native push and background location **do not work in Expo Go**; use a development or release build.

```bash
cd app
npm i -g eas-cli
eas login
eas init                       # writes your projectId into app.json
# edit eas.json: set EXPO_PUBLIC_API_URL to your https server for preview/production
eas build --profile development --platform all    # test on real devices first
eas build --profile production  --platform all
eas submit --platform ios       # and android
```

You can also build without EAS: `npx expo prebuild` generates `ios/` and `android/`, then use Xcode / Android Studio. Change `bundleIdentifier` / `package` (`app.homeward.family`) to your own first.

Things only you can do: Apple Developer and Google Play accounts, store listings, the privacy "nutrition label" / data-safety form (background location needs a written justification for review), and your own API keys.

## Security and privacy: what exists, what does not

**Built in**

* Passwords hashed with scrypt (per-password salt, constant-time compare), minimum 8 characters, and checked against known breaches when `PWNED_CHECK` is on. 15-minute access tokens; refresh tokens rotate on every use and a replayed old token revokes all sessions for that user. "Sign out everywhere" in Settings.
* Two-step verification with an authenticator app (secret stored encrypted), one-time recovery codes, and email confirmation by a six-digit code. Sending text, WhatsApp or email on someone's behalf needs their own email confirmed first.
* Login brakes: per-IP rate limit and per-account lockout after repeated failures; confirmation, reset and two-step codes allow only a few tries. A recent-activity list (sign-ins, password and security changes) in Settings.
* Every trip endpoint checks that the caller is the traveller or a follower of that trip. Followers are read-only. Watcher links are 256-bit random tokens, revocable, and expire after arrival.
* **Recipients are asked first.** Anyone added by phone number or email gets one question with no location in it. Nothing else is sent, and the follower link shows nothing, until they say yes. They can stop, or block Homeward from contacting them at all (only a keyed fingerprint of the number is kept for that). A traveller can add only so many new people a day, one person can be asked only a few times a day, and a resend is allowed once an hour.
* All SQL is parameterised. All request bodies are validated with zod and size-limited. HTML output is escaped.
* Response headers: strict Content-Security-Policy (no inline or third-party scripts, forms post only to the same site), HSTS on HTTPS, `nosniff`, referrer policy, permissions policy, no framing of app pages.
* Secrets in URLs (watcher tokens, invite codes, consent links) and `Authorization` headers are redacted from server logs.
* Tokens live in the iOS Keychain / Android Keystore on phones (expo-secure-store).
* Privacy by design: sharing only while a trip is on, visible controls to pause or stop, you choose exactly who follows each trip, "tell family when I stop" is off by default, location points are deleted after `RETENTION_DAYS`, one-tap export of your data (including followers, consent answers, location history and SOS) and full account deletion.
* **Misuse can be reported by anyone, with no account** (`/report`, linked from the follower page, the question a stranger receives and the safety page). The report records which link it came from, so you can find the account. Suspending an account signs it out everywhere, refuses a token that is still valid, cancels its trips and switches off every follower link (open follower pages stop within about half a minute), without messaging anyone.
* **Safe-arrival check (optional, off unless the traveller turns it on):** if the traveller has not arrived by the expected time plus 30 minutes, 1 hour or 2 hours, Homeward asks *them* "Are you OK?". Only if they do not answer within 15 minutes are the people following told, with what is known (last update, distance left, battery). "I'm OK" tells followers so. The traveller can also write "I should be there by 6:30 pm" on the Who follows screen; Homeward then counts from that time instead of the ticket or the first estimate (it is shown back as a full day and time before it is saved, must be within the next two weeks, and a flight still follows the airline's revised time). Nothing is asked while sharing is paused, and it is never on by default.
* **The question a stranger receives is in a language they can read.** The traveller picks one of 13 languages for each person (the app suggests one from the country code); the person can switch on the page, which is laid out right to left for Arabic and works without scripts. **The translations were drafted by me and have not been read by native speakers**: have each one read before launch, or switch off the ones you cannot check with `LANGUAGES` (for example `LANGUAGES=en,es`). Only that question, the page behind it and the labels "Follow along" and "Stop these messages" are translated; update texts are English.
* **Followers can be set to "Problems"**: nothing unless something goes wrong (delay, missed connection, diversion, cancellation, no signal, SOS, late traveller).
* **One quiet line for followers after a trip ends** ("Travelling yourself soon?"), once, never during a trip or an SOS, and "No thanks" is remembered. It links to the home page and nothing else.
* **A daily allowance for texts and WhatsApp** per traveller (`MESSAGES_PER_TRAVELLER_PER_DAY`). Past it, texts stop, the traveller is told once, adding more people by text is refused with a reason, and followers in the app or by link are unaffected. Emergency alerts still go out, up to three times the allowance.
* A visible "Homeward is sharing your trip" notice on Android while location is shared in the background, and the iOS background-location indicator is switched on.

**Not built, and you should decide before launch**

* No passkeys. Two-step verification is optional, and there is no QR code for it (the setup shows the key to type or open in the authenticator).
* On the **web**, tokens are in `localStorage` (browsers have no keychain). The CSP blocks injected scripts, which is the main defence, but a future XSS bug would expose them.
* The database is **not encrypted at rest** by the app (only two-step secrets are). Use an encrypted disk / managed encrypted database, and restrict who can read `DATA_DIR`.
* No certificate pinning, no device attestation, no admin console. The only alert is an email when the server itself fails (`ALERT_EMAIL`); nothing watches for abuse patterns, such as one traveller adding many people. Backups stay on the same disk unless you copy them elsewhere.
* Check the laws and Twilio's and WhatsApp's rules where you operate, and expect abuse attempts (SMS pumping). Caps limit the damage per traveller, and the daily text allowance stops one account running up the text bill. It is a count, not a currency amount: it does not know what a message costs in each country, and it does not cap how many new accounts someone can create. Watch `stats` for the first weeks.
* Push notification text (for example "Sara is near Oxford") is relayed through **Expo's push service** and then Apple / Google. If that is not acceptable, replace `server/src/notify/channels.ts` with direct APNs / FCM sending.
* The map loads tiles from the tile host you choose, which therefore sees viewers' IP addresses.
* Server request logs contain IP addresses. Decide how long you keep them.
* `npm audit` reported 12 findings on 26 November 2026 (3 high, 9 moderate; it was 18 on 1 November, as the advisory list and the tools underneath moved). 9 sit in Expo's build-time tooling (the `@expo/*` packages, `node-forge`, `uuid`, `xcode`, and a copy of `zod` 3.25 inside `@expo/cli`), which is not part of the shipped apps or the server. The other 3 (`@fastify/static`, `glob`, `minimatch`) are in the server: they concern abort signals and glob patterns chosen by an attacker, neither of which the server does (patterns come from its own code), and a fixed `glob` needs a newer `@fastify/static`. The server's own `zod` is the patched 4.6.7. Re-run `npm audit` before release and wire it into CI.
* The privacy page (`/privacy`) and safety page (`/safety`) are plain-language drafts, not legal advice. **Have a lawyer review them** and handle GDPR / CCPA / DPDP obligations (processing records, data-processing agreements with Twilio, SMTP and map providers, a DPIA for location tracking).
* A location-sharing product can be misused to monitor someone without their knowledge. The app only shares from the traveller's own phone after they start a trip, shows notices, and offers pause and stop; recipients must agree first; the safety page says what to do. There is a report form and a suspend command, but they are command-line tools, not an admin screen, and **there is no policy text of your own**: who answers, how fast, what counts as misuse, how someone appeals. Write that and have a lawyer read it before launch.
* This has not had an independent penetration test. Get one before you hold real users' data.

## Known limits

* Verified in a real browser at earlier stages (two users, live updates, invites, consent, resets, offline, watcher, simple view, report and safety pages, the safe-arrival screens). For this last version the browser checks that were re-run are every main app screen and public page at 320 and 390 px in light and dark, the question page in Arabic and German, the finished-trip follower page, the "be there by" field and the language chips; the older two-user browser scripts did not survive a reset of the build environment, so those flows are covered here only by the server tests at the API level. Also checked by 222 automated tests, and by an accessibility scanner at phone widths in light and dark (the question page in Arabic and German, the finished-trip follower page and the new screens included). The iOS and Android bundles compile, but **it has not been run on a physical phone or emulator**. Background tracking, push on devices, the battery guide, the SOS call button and permission flows need your first on-device test.
* Outside services (FlightAware, OpenSky, Nominatim, OSRM, Overpass, Twilio, SMTP, Expo push) were tested against recorded or mocked responses only, since the build environment had no internet. Expect to fix small differences when you add real keys. The default Nominatim, OSRM and tile servers are free public ones that are **not for production traffic**; set your own (`GEOCODER_URL`, `ROUTER_URL`, `TILE_URL`).
* Web tracking only works while the tab is open (browsers do not allow more).
* Trains and buses: ETA comes from the phone's position and the ticket times, not from the operator's real-time feed (no GTFS-Realtime yet). Bicycle and walking times are estimates (the free routing server only knows driving). Booking-paste import is best effort and flights only.
* English only for the app, the update messages, the follower page, the report and safety pages. The question a stranger receives, and the page behind it, are in 13 languages (Arabic reads right to left); the rest of Homeward has no right-to-left layout. See `ROADMAP.md` for the plan.
* Emergency numbers (`packages/shared/src/emergency.ts`) and the Android maker-by-maker battery steps (`packages/shared/src/battery.ts`) came from secondary sources and may be out of date. Check each against the official source before launch.
* The safe-arrival check has been tested only with simulated phones and clocks: a real trial with real people is needed before you rely on it, and the wording of its messages deserves a native reader in each language. Not included: Live Activities / lock-screen widgets, children's accounts, group trips, a traveller-set "I should be there by" time (the check uses the ticket time, or the first estimate once the trip starts), sign-in by phone number. See `ROADMAP.md`.
* `node:sqlite` is still marked experimental in Node. It is a single-process database; to run several server instances you would move to Postgres and a shared pub/sub.
* No linter is set up. Type checks pass in all three packages, and an unused-code check (`tsc --noUnusedLocals --noUnusedParameters`) is clean.
* `Dockerfile` and `docker-compose.yml` were not built with Docker in the authoring environment. The same runtime layout (production dependencies only, `server/dist`, `server/public`, `app/dist`) was started and checked by hand.

## Licence

Add your own. All third-party packages keep their own licences. Map data © OpenStreetMap contributors (ODbL); keep the attribution that the map shows.
