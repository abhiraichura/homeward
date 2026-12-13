// Operator tools. Run from the server folder:  npm run admin -- stats | backup | disable-2fa <email> | reports | suspend <email>
// (in the Docker image:  node dist/cli.js stats). Reads the same environment variables as the server.
import { join } from 'node:path';
import { statSync } from 'node:fs';
import { backupNow, listBackups } from './backup';
import { loadConfig } from './config';
import { openDb, type Db } from './db';
import { REPORT_KIND_LABEL, closeReport, countOpenReports, countSuspended, findReport, listReports, replyToReporter, reportedAccount, suspendUser, unsuspendUser } from './repo/moderation';
import { createTransports } from './notify/channels';
import { APP_NAME } from './version';
import { addSecurityEvent, deleteTotp } from './repo/security';
import { revokeAllRefresh } from './repo/users';

const n = (db: Db, sql: string, ...p: unknown[]) => Number(db.get<{ c: number }>(sql, ...p)?.c ?? 0);
const daysAgo = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();

export function collectStats(db: Db) {
  const rows = (sql: string, ...p: unknown[]) => Object.fromEntries(db.all<{ k: string; c: number }>(sql, ...p).map((r) => [String(r.k), Number(r.c)]));
  return {
    generatedAt: new Date().toISOString(),
    people: {
      accounts: n(db, 'SELECT COUNT(*) c FROM users'),
      signedUpLast7Days: n(db, 'SELECT COUNT(*) c FROM users WHERE created_at >= ?', daysAgo(7)),
      emailConfirmed: n(db, 'SELECT COUNT(*) c FROM users WHERE email_verified_at IS NOT NULL'),
      withTwoStep: n(db, 'SELECT COUNT(*) c FROM totp WHERE enabled_at IS NOT NULL'),
      sharedATripLast30Days: n(db, 'SELECT COUNT(DISTINCT traveler_id) c FROM trips WHERE created_at >= ?', daysAgo(30)),
      circles: n(db, 'SELECT COUNT(*) c FROM circles'),
    },
    trips: {
      byStatus: rows('SELECT status k, COUNT(*) c FROM trips GROUP BY status'),
      createdLast7Days: n(db, 'SELECT COUNT(*) c FROM trips WHERE created_at >= ?', daysAgo(7)),
      createdLast30Days: n(db, 'SELECT COUNT(*) c FROM trips WHERE created_at >= ?', daysAgo(30)),
      byMode: rows('SELECT mode k, COUNT(*) c FROM legs GROUP BY mode'),
      locationPointsStored: n(db, 'SELECT COUNT(*) c FROM pings'),
    },
    devices: rows('SELECT platform k, COUNT(*) c FROM devices GROUP BY platform'),
    watchers: rows('SELECT kind k, COUNT(*) c FROM watchers WHERE revoked_at IS NULL GROUP BY kind'),
    /** What outside services were asked to send in the last 30 days (SMS and WhatsApp cost money per message). */
    messagesLast30Days: db
      .all<{ channel: string; status: string; c: number }>('SELECT channel, status, COUNT(*) c FROM deliveries WHERE at >= ? GROUP BY channel, status', daysAgo(30))
      .reduce<Record<string, Record<string, number>>>((o, r) => ((o[r.channel] ??= {})[r.status] = Number(r.c), o), {}),
    sosAlertsLast30Days: n(db, 'SELECT COUNT(*) c FROM sos WHERE at >= ?', daysAgo(30)),
    moderation: { openReports: countOpenReports(db), suspendedAccounts: countSuspended(db) },
    failedSignInsLast24h: n(db, "SELECT COUNT(*) c FROM security_events WHERE kind IN ('login_failed','login_2fa_failed') AND at >= ?", daysAgo(1)),
  };
}

function usage() {
  console.log(`Homeward operator tools
  stats                  who is using it, what it is sending (add --json for machine-readable)
  backup                 write a database snapshot now (the server also writes one every day)
  disable-2fa <email>    turn off two-step verification for someone who lost their phone AND their recovery codes.
                         Check who they are first (they must be able to read the email on the account).
  reports [--all]        reports of misuse waiting for a decision (--all includes closed ones)
  report <id>            one report in full, with the account behind it and what that account is doing now
  reply-report <id> <message>   email the person who reported something, in your own words (only if they left an email address;
                         do not put anything about the reported account in it). Their report is marked "replied"; close it separately.
  close-report <id> [note]   mark a report as dealt with
  suspend <email> [reason]   switch an account off: no sign-in, all sessions end, all trips cancelled, every follower link stops.
                         Nobody is sent a message. Report ids may be shortened to the first 6 or more characters.
  unsuspend <email>      let the person sign in again (cancelled trips stay cancelled)`);
}

async function main() {
  const [cmd, arg, ...rest] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const json = process.argv.includes('--json');
  if (!cmd || cmd === 'help') return usage();
  const cfg = loadConfig();
  if (cfg.dataDir === ':memory:') throw new Error('DATA_DIR points at memory; nothing to inspect');
  const db = openDb(cfg.dbPath);
  try {
    if (cmd === 'stats') {
      const s = collectStats(db);
      if (json) return console.log(JSON.stringify({ ...s, databaseBytes: statSync(cfg.dbPath).size, backups: listBackups(join(cfg.dataDir, 'backups')).map((b) => b.name) }, null, 2));
      console.log(`Homeward, ${s.generatedAt}\n`);
      console.log(`People    ${s.people.accounts} accounts (${s.people.signedUpLast7Days} new this week), ${s.people.emailConfirmed} confirmed email, ${s.people.withTwoStep} with two-step`);
      console.log(`          ${s.people.sharedATripLast30Days} people shared a trip in the last 30 days; ${s.people.circles} circles`);
      console.log(`Trips     ${JSON.stringify(s.trips.byStatus)}; ${s.trips.createdLast7Days} this week, ${s.trips.createdLast30Days} this month`);
      console.log(`          by mode ${JSON.stringify(s.trips.byMode)}; ${s.trips.locationPointsStored} location points stored`);
      console.log(`Devices   ${JSON.stringify(s.devices)}`);
      console.log(`Watchers  ${JSON.stringify(s.watchers)}`);
      console.log(`Messages (30 days) ${JSON.stringify(s.messagesLast30Days)}   <- SMS / WhatsApp cost money`);
      console.log(`Safety    ${s.sosAlertsLast30Days} SOS alerts in 30 days; ${s.failedSignInsLast24h} failed sign-ins in 24 h`);
      console.log(`Reports   ${s.moderation.openReports} open; ${s.moderation.suspendedAccounts} accounts suspended`);
      const b = listBackups(join(cfg.dataDir, 'backups'));
      console.log(`Database  ${(statSync(cfg.dbPath).size / 1e6).toFixed(1)} MB; ${b.length ? `${b.length} backups, newest ${b[b.length - 1]!.name}` : 'NO BACKUPS YET'}`);
    } else if (cmd === 'backup') {
      console.log(`Wrote ${backupNow(db, join(cfg.dataDir, 'backups'), Date.now(), cfg.backupKeep || 7)}`);
      console.log('Copy it off this machine. Also keep DATA_DIR/secrets.json (or your DATA_KEY and JWT_SECRET): without the data key, two-step secrets in a backup cannot be read.');
    } else if (cmd === 'disable-2fa') {
      if (!arg) throw new Error('Usage: disable-2fa <email>');
      const u = db.get<{ id: string; email: string }>('SELECT id, email FROM users WHERE email = ?', arg.trim().toLowerCase());
      if (!u) throw new Error(`No account with email ${arg}`);
      deleteTotp(db, u.id);
      revokeAllRefresh(db, u.id);
      addSecurityEvent(db, u.id, 'twofactor_disabled', null, 'operator command');
      console.log(`Two-step verification is off for ${u.email} and every session was signed out. Tell them to sign in, change their password and turn it on again.`);
    } else if (cmd === 'reports') {
      const rows = listReports(db, process.argv.includes('--all'));
      if (!rows.length) return console.log('No reports waiting.');
      for (const r of rows) {
        const who = reportedAccount(db, r.travelerId);
        console.log(`${r.id.slice(0, 8)}  ${r.createdAt.slice(0, 16).replace('T', ' ')}  ${r.status === 'open' ? 'OPEN  ' : 'closed'}  ${who ? `${who.email}${who.suspendedAt ? ' (suspended)' : ''}` : 'account unknown'}`);
        console.log(`          ${REPORT_KIND_LABEL[r.kind]}: ${r.message.replace(/\s+/g, ' ').slice(0, 140)}${r.message.length > 140 ? '…' : ''}`);
      }
    } else if (cmd === 'report') {
      if (!arg) throw new Error('Usage: report <id>');
      const r = findReport(db, arg);
      if (!r) throw new Error(`No single report matches "${arg}"`);
      const who = reportedAccount(db, r.travelerId, r.id);
      console.log(`Report ${r.id}\n  received  ${r.createdAt}\n  status    ${r.status}${r.note ? ` (${r.note})` : ''}\n  about     ${REPORT_KIND_LABEL[r.kind]}\n  reach     ${r.replyTo ?? 'did not say'}\n`);
      console.log(r.message + '\n');
      if (who) {
        console.log(`Account behind the link: ${who.name} <${who.email}>${who.suspendedAt ? ` — SUSPENDED ${who.suspendedAt}` : ''}`);
        console.log(`  joined ${who.createdAt.slice(0, 10)}; ${who.tripsRunning} trips planned or running, ${who.tripsTotal} in total; ${who.followersNow} people following now; ${who.otherReports} other open reports`);
        if (!who.suspendedAt) console.log(`To switch it off:  suspend ${who.email} "reason"`);
      } else console.log('The report did not come from a follower link, so there is no account to show. Use the details above.');
    } else if (cmd === 'reply-report') {
      if (!arg || !rest.length) throw new Error('Usage: reply-report <id> <message>');
      const r = findReport(db, arg);
      if (!r) throw new Error(`No single report matches "${arg}"`);
      if (!cfg.smtp) throw new Error('Email is not set up (SMTP_URL), so nothing can be sent from here.');
      const t = createTransports(cfg, db, fetch);
      const res = await replyToReporter(db, r, rest.join(' '), (to, subject, body) => t.email(to, subject, body), APP_NAME);
      console.log(res.sent ? `Sent to ${res.to}. The report is marked as replied; close it with:  close-report ${r.id.slice(0, 8)}` : res.reason);
      if (!res.sent) process.exitCode = 1;
    } else if (cmd === 'close-report') {
      if (!arg) throw new Error('Usage: close-report <id> [note]');
      const r = findReport(db, arg);
      if (!r) throw new Error(`No single report matches "${arg}"`);
      console.log(closeReport(db, r.id, rest.join(' ').trim().slice(0, 500) || null) ? `Closed ${r.id}.` : `${r.id} was already closed.`);
    } else if (cmd === 'suspend' || cmd === 'unsuspend') {
      if (!arg) throw new Error(`Usage: ${cmd} <email>${cmd === 'suspend' ? ' [reason]' : ''}`);
      const u = db.get<{ id: string; email: string }>('SELECT id, email FROM users WHERE email = ?', arg.trim().toLowerCase());
      if (!u) throw new Error(`No account with email ${arg}`);
      if (cmd === 'suspend') {
        const r = suspendUser(db, u.id, rest.join(' ').trim().slice(0, 500) || null)!;
        console.log(`${u.email} is suspended. ${r.trips} trips were cancelled and ${r.followers} follower links or rows were switched off. They cannot sign in, and nobody was sent a message.`);
        console.log('A running server notices on the next request. Follower pages that are open stop updating within about half a minute.');
      } else {
        console.log(unsuspendUser(db, u.id) ? `${u.email} can sign in again. Their cancelled trips stay cancelled.` : `${u.email} was not suspended.`);
      }
    } else {
      usage();
      process.exitCode = 1;
    }
  } finally {
    db.close();
  }
}

if (process.argv[1] && /cli\.(ts|js)$/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
