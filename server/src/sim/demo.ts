// Demo: seeds a family, starts a real-time drive and streams GPS pings like the phone app would.
// Run the server first (npm run dev:server), then:  npm run demo -w @homeward/server
// Open the app (or the watcher link printed at the end) and watch it update live.

import { HomewardClient, destinationPoint, distanceM, formatClock, greatCircleInterpolate, type AuthTokens, type PingInput, type TripView } from '@homeward/shared';

const BASE = process.env.BASE_URL ?? 'http://localhost:8787';
const PASSWORD = 'demo-password-1';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function client(): HomewardClient {
  let tokens: AuthTokens | null = null;
  return new HomewardClient({ baseUrl: BASE, tokens: { get: () => tokens, set: (t) => void (tokens = t) } });
}

async function account(name: string, email: string): Promise<HomewardClient> {
  const c = client();
  try {
    await c.login(email, PASSWORD);
  } catch {
    await c.signup({ name, email, password: PASSWORD, ageConfirmed: true, timezone: 'Europe/London' });
  }
  return c;
}

async function main() {
  console.log(`Using ${BASE}`);
  await client().config().catch(() => {
    console.error('Cannot reach the server. Start it first:  npm run dev:server');
    process.exit(1);
  });

  const sara = await account('Sara Khan', 'sara@demo.homeward.app');
  const amina = await account('Amina Khan', 'amina@demo.homeward.app');
  const omar = await account('Omar Khan', 'omar@demo.homeward.app');
  const saraId = (await sara.me()).id;

  let circle = (await sara.circles())[0];
  if (!circle) circle = await sara.createCircle('Khan family');
  for (const c of [amina, omar]) await c.joinCircle(circle.inviteCode).catch(() => undefined);

  const mins = (await amina.circles())[0]?.members.length ?? 0;
  console.log(`Circle "${circle.name}" has ${mins} members. Invite code: ${circle.inviteCode}`);

  // a short real-time drive: about 5 km across Chelmsford
  const from = { name: 'Chelmsford station', lat: 51.7367, lon: 0.4688, tz: 'Europe/London' };
  const to = { name: 'Danbury Common', lat: 51.7107, lon: 0.5576, tz: 'Europe/London' };
  const total = distanceM(from.lat, from.lon, to.lat, to.lon);
  const speed = 13; // m/s
  const dep = new Date(Date.now() + 5_000).toISOString();
  const arr = new Date(Date.now() + (total / speed) * 1000 + 40_000).toISOString();

  const aminaId = (await amina.me()).id;
  const omarId = (await omar.me()).id;
  const trip: TripView = await sara.createTrip({
    title: 'Sara driving to Danbury',
    legs: [{ mode: 'car', from, to, schedDep: dep, schedArr: arr }],
    watchers: [
      { kind: 'member', userId: aminaId, detail: 'all' },
      { kind: 'member', userId: omarId, detail: 'key' },
      { kind: 'link', label: 'Gran', detail: 'arrival' },
    ],
    autoStart: false,
    startNow: true,
    consent: true,
  });
  const gran = trip.watchers?.find((w) => w.kind === 'link');
  console.log(`\nTrip started: ${trip.state.headline}`);
  console.log(`Gran's link (no app needed): ${gran?.url}`);
  console.log(`Sign in to the app as amina@demo.homeward.app / ${PASSWORD} to watch as Mum.\n`);
  void saraId;

  // plan-only trip so the home screen has something upcoming
  const tomorrow = new Date(Date.now() + 26 * 3600_000);
  const date = tomorrow.toISOString().slice(0, 10);
  const alreadyPlanned = (await amina.trips('current').catch(() => [])).some((t) => t.role === 'traveler' && t.trip.status === 'planned');
  const lookup = alreadyPlanned ? null : await amina.lookupFlight('BA117', date).catch(() => null);
  if (lookup?.flight) {
    const f = lookup.flight;
    await amina.createTrip({
      title: `Amina to ${f.to.name.replace(/ (International )?Airport$/, '')}`,
      legs: [{ mode: 'flight', carrier: f.carrier, number: f.number, from: f.from, to: f.to, schedDep: f.schedDep, schedArr: f.schedArr, feedKey: f.feedKey, details: f.details as Record<string, string | number | null> }],
      watchers: [{ kind: 'member', userId: saraId, detail: 'key' }],
      autoStart: true,
      startNow: false,
      consent: true,
    }).catch(() => undefined);
  }

  // stream pings
  await sleep(5_000);
  const t0 = Date.now();
  let travelled = 0;
  let stopUntil = 0;
  let lastLog = 0;
  const sentTimes: number[] = [];
  let tick = 0;
  while (travelled < total) {
    tick++;
    const now = Date.now();
    const stopped = now < stopUntil;
    if (!stopped && travelled > total * 0.45 && stopUntil === 0) stopUntil = now + 35_000; // a red light
    const v = stopped ? 0 : speed * (0.85 + 0.3 * Math.sin(tick / 4));
    if (!stopped) travelled = Math.min(total, travelled + v * 4);
    const [lat0, lon0] = greatCircleInterpolate([from.lat, from.lon], [to.lat, to.lon], travelled / total);
    const [lat, lon] = destinationPoint(lat0, lon0, (tick * 77) % 360, Math.random() * 5);
    const ping: PingInput = { lat, lon, accuracy: 6 + Math.random() * 6, speed: v, heading: 130, battery: Math.max(0.3, 0.8 - tick * 0.001), ts: now };
    sentTimes.push(now);
    const r = await sara.sendPings(trip.trip.id, [ping]);
    if (now - lastLog > 30_000 || travelled >= total) {
      lastLog = now;
      const view = await amina.trip(trip.trip.id);
      const eta = view.state.eta?.at ? ` ETA ${formatClock(view.state.eta.at, view.state.eta.tz)}` : '';
      console.log(`[${Math.round((now - t0) / 1000)}s] ${view.state.headline}${eta}  (next ping in ${r.sampling.intervalSec}s)`);
    }
    await sleep(4_000);
  }
  await sleep(1_500);
  const final = await amina.trip(trip.trip.id);
  console.log(`\nDone: ${final.state.headline}`);
  console.log('Events Mum saw:');
  for (const e of final.events.slice().reverse()) console.log(`  ${formatClock(e.at, 'Europe/London')}  ${e.message}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
