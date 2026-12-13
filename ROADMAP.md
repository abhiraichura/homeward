# What is still missing

This list answers one question: what would make Homeward work for ordinary families in any country, not only for the people the first version was imagined for? It is ordered by benefit to the **people using it first**, then to **you as the owner**, then to the effort of building it.

How much to trust each point:

* **[Checked]** means I read a source for it during this work. Sources are named in the notes at the end.
* **[Reasoned]** means it follows from how the software works or from well-known behaviour, but I did not look it up. Treat it as a strong hypothesis.
* **[Not checked]** means I ran out of research budget before verifying it. Check it before you rely on it.

Nothing here is legal advice. Several items need a lawyer who knows the countries you will launch in.

---

## What changed in this pass

| For people using it | What now exists |
|---|---|
| People who are texted or emailed about someone else's trip | They are asked once, with no location in the message, and nothing else is sent until they say yes. They can stop, or block Homeward from ever contacting them. Resends and invites are capped. |
| Anyone who got a message they did not expect, or fears being followed | A public safety page that needs no account, linked from that message and from Settings. |
| People whose families use a phone number, not email | Numbers typed the way people say them ("07700 900123", "98765 43210") are turned into the international form, shown back to be checked, and refused by the server if they cannot be read. Before, they could be accepted and then fail without a sound. |
| People who travel by taxi, minibus, motorbike or bicycle | These are now trip types. They need no ticket times, are followed from the phone, and are described in plain words ("Wei is riding to Leeds"). |
| People whose family name comes first | A "what your family calls you" setting, used in every message instead of the first word of their name. |
| People on Android phones that stop apps in the background | A guide for each maker's own settings, shown when tracking starts. |
| People in an emergency | The SOS screen shows who to call in the country they are in. |
| People with poor signal | The app opens and shows saved trips offline, and says it is offline. |
| People who worry when someone is late | An optional safe-arrival check. If the traveller has not arrived by the expected time plus 30 min, 1 h or 2 h, Homeward asks **them** "Are you OK?" first. Only if they do not answer within 15 minutes are followers told, with the last known place, how long ago, how far was left and the battery. "I'm OK" tells followers so. Off unless the traveller turns it on; silent while sharing is paused. |
| Anyone added to a trip they did not agree to, or who fears being watched | A report form that needs no account, linked from the follower page, the question a stranger receives and the safety page. It records which link it came from. You get it by email (if `SUPPORT_CONTACT` is an address) and can read, close and act on it from the command line, including **suspending the account**: no sign-in, trips cancelled, every follower link off, nobody messaged. |
| Older relatives, slow connections, phones on a data allowance | A **simple view** of the follower page: no map (so none of the map files are downloaded), bigger text, five updates. Chosen once and remembered; on automatically when the phone's Data Saver is on. The follower page was also scanned for accessibility for the first time and fixed (low-contrast initials, no main landmark, map marked as an image). |
| People who get the question in a language they cannot read | The question a stranger receives, the page behind it and four labels on every update ("Follow along", "Stop these messages"...) can be in **13 languages**: English, Spanish, Portuguese, French, German, Hindi, Bengali, Arabic (the page is laid out right to left), Indonesian, Turkish, Russian, Chinese (simplified) and Swahili. The traveller picks one for each person (the app suggests one from the country code of the number, and only where one language is clearly likely), and the person can switch on the page itself; what they pick is remembered for later messages. **I drafted these translations; no native speaker has read them.** Only that question, that page and those labels are translated. The update texts themselves ("Sam has arrived in Leeds") are still English. |
| People who know their own journey better than the app does | In the safe-arrival check the traveller can write **"I should be there by 6:30 pm"**. It is read the way people type it, shown back as a full day and time before it is saved ("6" means whichever 6 comes next), and then used instead of the ticket time or the first estimate. It must be within the next two weeks; a flight still follows the airline's revised time. |
| People who worry less than the app assumes | A fourth level for each follower, **Problems**: nothing at all unless something goes wrong (a delay, a missed connection, a diversion, a cancellation, no signal, an SOS, or a late traveller). They can still open the trip any time. |
| Someone who just followed a trip to the end | One quiet line, once, at the bottom of the follower page when the trip has finished: "Travelling yourself soon?..." with "Find out more" and "No thanks". It is never shown during a trip or while an SOS is open, and "No thanks" is remembered. No invite prompts, no pop-ups. |
| People using screen readers, large text or small phones | Contrast, labels and layout were checked with an automated scanner at 390 px and 320 px, light and dark. No violations found. This does not replace testing with real users. |

For you as the owner: **a `LANGUAGES` setting to switch off any translation nobody has checked**, **`reply-report` to tell the person who reported something what you did** (an email in your own words, only if they left an address; the report records that a reply went out, not what it said), **an email to `ALERT_EMAIL` when the server fails** (at most one per place every 30 minutes and 12 a day; it names the route, the error and the top of the stack, never the request body or a token, but an error message can occasionally quote a little of its input, so keep them private), daily database backups, a stats command, a command to reset a locked-out person's two-step verification, caps on paid flight lookups, a **daily allowance of texts and WhatsApp messages per traveller** (emergencies may use three times it), misuse reports and a suspend command, and every export and deletion path completed.

---

## Build next, in this order

### A. Before you invite strangers

**1. Try the safe-arrival check with real people.** [Reasoned]
It is built (see the table above) and tested with simulated phones and clocks, not with families. What still needs people: whether 30 minutes, 1 hour and 2 hours are the right choices; whether 15 minutes to answer is too short for someone driving; how the "Are you OK?" notification looks and sounds on real phones (it is a normal push, so it can be missed); and whether the wording scares or reassures. A false alarm teaches people to ignore the real one, so watch how often it fires for people who were fine. A time the traveller sets themselves ("I should be there by 6") is built; without it the ticket time, or the first estimate once the trip starts, is used. Flights follow the airline's revised time, so a delayed flight is not "late". Still to watch with real people: whether travellers use the field at all, and whether a time typed without am or pm ("6") is read the way they meant.

**2. Production map, search and route services.** [Checked for routing; the rest Reasoned]
The defaults point at free public servers: OpenStreetMap tiles, Nominatim for place search and OSRM for routes. The OSRM public demo server is not meant for production use. The public tile and Nominatim servers have usage policies that heavy or search-as-you-type use can break. Before launch, run your own or pay a provider (`TILE_URL`, `GEOCODER_URL`, `ROUTER_URL`). Note that the demo OSRM route only knows driving, so bicycle and walking times are estimates.

**3. Testing on real phones.** [Reasoned]
Everything here was tested on the web in a real browser and by automated tests (222 tests: 23 shared, 199 server at the time of writing). The iOS and Android apps build and bundle, but **have not run on a phone**. Background location, push, battery-guide screens, the SOS call button and the nested sheets must be tried, together with the "Are you OK?" notification and its "I'm OK" answer, on at least one cheap Android phone from each of Samsung, Xiaomi, Oppo/Vivo/Realme and Huawei, plus an iPhone, before anyone relies on it.

**4. Law and store rules, country by country.** [Partly checked]
* Apple and Google both want a written reason for background location, and Google has a stalkerware policy that expects a persistent notification and a clear in-app purpose. The app shows "Homeward is sharing your trip" on Android and asks for the iOS background indicator, but you must fill in the store forms yourself. [Checked: Google stalkerware policy]
* WhatsApp business messages need an approved business account and approved message templates, are charged per message, and need the recipient's opt-in. The consent flow here collects that opt-in. WhatsApp's billing rules change on 1 October 2026, so re-read the price list. [Checked]
* SMS often needs a registered sender name or business registration (for example in India and the United States). [Not checked] Find out per country before turning SMS on there.
* Privacy law: the EU (GDPR), the UK, India (DPDP Act), Brazil (LGPD), California and others differ on children, consent and where data may live. India's rules for children's data were read in a secondary source only. [Partly checked] The ages at which a child may consent on their own differ by country in the EU. [Not checked] Have a lawyer review `/privacy` and decide what you will do for under-18s.

**5. Policy and people for misuse.** [Reasoned]
The tools exist: a report form, an email to you, `reports`, `report <id>`, `suspend` and `unsuspend`. What does not: **a person whose job it is to read them**, a promise about how fast, your own written policy (what counts as misuse, what you do when someone says they are being followed by someone they know, how an account is restored), and an admin screen instead of a command line. You can now answer a reporter with `reply-report <id> "message"` (email only, and only if they left an address; many will not). Suspending is deliberately silent, because a second message to someone who is being watched can do harm. Decide this before inviting strangers; a report form nobody answers is worse than none.

### B. Reach: the countries and people the first version leaves out

**6. Languages, and right-to-left scripts.** [Reasoned]
**Partly done.** The question a stranger receives and the page behind it are now in 13 languages (see the table above). Still English: the app, the update messages ("Sam is about to arrive"), the follower page, the report form and the safety page. A grandmother in Lagos might read English; one in Cairo, Dhaka, Jakarta or São Paulo often will not, and the follower page is the one screen she will see, so it is the next one to translate.
Build in this order: the follower page, then the update messages, then the app. Before relying on the 13 languages already there, have a native speaker read each one: a wrong word in a consent question matters more than anywhere else. Until then, `LANGUAGES=en,es` (for example) switches the rest off everywhere: the app stops offering them, the server refuses them, and anyone who had one falls back to English. Texts in non-Latin scripts are split into more parts by phone networks, so they can cost more per message; check this with your provider's price list.
The rest of the plan still stands: The messages are built from sentences in code, so they need a proper message catalogue with plural and gender handling, not word-for-word swaps. Layout must mirror for Arabic, Hebrew, Persian and Urdu. Translations need native speakers: a wrong word in an SOS message is worse than English. Only part of the JavaScript internationalisation library is confirmed on the engine React Native uses; plural rules were not, so bring your own. [Checked: partial]

**7. Sign-in with a phone number.** [Reasoned]
Accounts need an email address. In many countries a phone number is the identity people actually use, and some travellers, and many of their parents, have no email they check. Allow sign-up with a one-time code sent by SMS or WhatsApp. Watch the cost and the abuse (people triggering thousands of paid codes): keep the per-number and per-network limits that already exist for email, and add a spending cap.

**8. The messaging apps people really use.** [Reasoned]
Text and WhatsApp cover a lot of the world, not all of it. Telegram, Viber, LINE, KakaoTalk, WeChat and Zalo lead in some countries, and in some of them SMS is expensive or filtered. The send code already has one place that picks a channel; add more behind it, one at a time, starting where you expect users. Each has its own business rules and costs. [Not checked]

**9. Low data, low-end phones.** [Reasoned]
Much of the world pays by the megabyte on cheap Android phones. There is no data-saver mode. Done: a simple view of the follower page with no map (the heavy part), which a phone on Data Saver gets by default. Not done: smaller map tiles, fewer location uploads on a poor connection, a lighter app (as opposed to follower page) first load, and a simple view inside the app. The app already queues location points on the phone and uploads them in batches when the signal returns.

**10. Phones without Google services.** [Not checked]
Push through Expo goes through Google's and Apple's services. Phones sold without Google services (many recent Huawei models) may not get push. Followers by text, WhatsApp or email still work, and the follower page works in any browser, but a traveller on such a phone may have trouble with background location too. Test it.

**11. Live data for trains, buses and ferries.** [Reasoned; where feeds exist was not checked]
Arrival times come from the phone's own movement, plus the ticket times for scheduled trips. They do not come from the operator's live feed, so a delay shows only once the phone is visibly behind schedule. Public transit feeds (GTFS-Realtime) exist for many cities but not everywhere, and informal transport (minibuses, rickshaws, boda-bodas) has no feed at all, which is why those are free-form trips.

### C. Human behaviour

**12. Trips that involve more than one person.** [Reasoned]
Families travel together and collect each other. Missing: "travelling with" (one shared arrival for a group, so followers do not get four messages), and "I'm picking you up" (the person collecting someone from the airport is a follower of one trip and the traveller of another). Build these before building anything flashy.

**13. Children and older people.** [Reasoned]
Accounts are for people aged 16 and over, so there is no children's mode. That is deliberate: following a child needs a design of its own (who consents, until what age, what the child can see) and a lawyer. For older relatives, the best help is already here: a text with a big-button question, then a follower page that needs no app. The follower page now has a simple view (no map, bigger text). Not done: making it the default for people who open a link on an older or smaller phone, and a simple view inside the app.

**14. Fewer alerts, not more.** [Reasoned]
Each follower can be set to hear problems only, arrival only, key updates or everything, with quiet hours. Not built: a daily digest.

**15. Power and control inside relationships.** [Reasoned]
This is the hardest part of any location product. Already in place: the traveller starts every trip, picks every follower, sees who follows, and can pause, remove or end at any time; strangers must say yes; there is a visible notice. Deliberately **not** built, because they help control more than care: seeing when someone opened the page, tracking outside a trip, a history of everywhere someone has been, and any way to turn sharing on from someone else's phone. Keep it that way.

**16. Culture and daily life.** [Reasoned]
Done: 12 or 24 hour time, units, the "what your family calls you" name. Not done: other calendars (Hijri, Buddhist era), weeks that start on a Saturday or Sunday, honorifics ("Dr Rao", "Auntie"), one phone shared by a whole household (the follower link works on a shared phone, but there is no "who is this for" on it), and families with more than 25 followers on a trip.

### D. For you as the owner

**17. A way to pay for it.** [Not checked]
No pricing or payments exist. The costs that grow with use: text and WhatsApp messages, flight data, push, map and route services, and the server. Caps on flight lookups, on new contacts per traveller and on texts and WhatsApp messages per traveller per day (60 by default) are built in. The text cap counts messages, not money, so it does not know a message to one country costs more than to another, and it does not stop someone creating many accounts. Decide what is free (the follower page, push, arrival-only) and what is paid (text and WhatsApp, flights, longer history). When you charge, turn the allowance into what the plan includes.

**18. Running it.** [Reasoned]
What exists: a stats command, backups, a 2FA reset, misuse reports with suspend and unsuspend. Server errors are now emailed to `ALERT_EMAIL` (needs `SMTP_URL`). What does not exist: an admin screen, uptime monitoring (if the whole server is down it cannot email you, so use an outside monitor too), a record of what the server did (beyond security events), and a status page. The database is a single file on a single server; moving to several servers means moving to a database server and a shared message bus.

**19. Growth that is not a nag.** [Reasoned]
Every follower link is an introduction to the product, and the best growth is a grandmother who finds it useful enough to ask her son to share a trip. Do not add "invite your friends" prompts. The quiet line on the follower page after a trip ends is built; how many people it brings, and whether it annoys anyone, can only be learned from real use.

**20. Engineering debt.** [Reasoned]
`node:sqlite` is still marked experimental. There is no linter set up; an unused-code check (`tsc --noUnusedLocals --noUnusedParameters`) found five leftovers, now removed. There is no phone-level end-to-end suite (Maestro or Detox), no load test, and no independent penetration test. `npm audit` reports 12 findings: 9 in Expo's build tools, 3 in the server's static-file and glob packages (details in the README). Dockerfile and compose file were checked by hand, not built with Docker.

---

## Notes on sources

Read during this work, in October 2026:

* WhatsApp Business pricing, opt-in rules, the 24-hour window and the 1 October 2026 billing changes (Meta's developer pages).
* Google Play's policy on stalkerware and monitoring apps (persistent notification, a clear purpose, no hiding).
* dontkillmyapp.com, for each phone maker's background-app limits and the steps to turn them off. These pages change; the guide in the app is a starting point, and its steps should be re-checked against each maker's current software.
* The OSRM project's usage policy for its public demo server.
* The React Native Hermes engine's documentation on built-in internationalisation.
* India's data-protection rules for children's data (a secondary source only) and the Wikipedia list of emergency numbers (also secondary). **Check every emergency number in `packages/shared/src/emergency.ts` against the country's own authority before launch.** Entries where sources disagreed were left out.

Not completed because the research agents were stopped by usage limits and later web reads were rationed: GDPR ages of consent by country, routing for motorbikes and bicycles, where live transit feeds exist, SMS sender rules by country, how other safe-arrival products behave, and behaviour research on older users and phone-first sign-in. These are marked [Not checked] above.
