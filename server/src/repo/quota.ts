// How many paid messages (text, WhatsApp) a traveller's trips have sent lately. One row per message that was handed to the carrier.
import type { Db } from '../db';
import { newId } from '../util';

export type PaidChannel = 'sms' | 'whatsapp';

/** `atMs` comes from the server's clock (not the system's), so the counting window and the log agree. */
export const logPaid = (db: Db, userId: string, channel: PaidChannel | 'cap_notice', atMs: number) => db.run('INSERT INTO message_log (id,user_id,channel,at) VALUES (?,?,?,?)', newId(), userId, channel, new Date(atMs).toISOString());

export const countPaidSince = (db: Db, userId: string, sinceIso: string): number =>
  Number(db.get<{ c: number }>("SELECT COUNT(*) c FROM message_log WHERE user_id = ? AND channel IN ('sms','whatsapp') AND at >= ?", userId, sinceIso)?.c ?? 0);

export const capNoticeSince = (db: Db, userId: string, sinceIso: string): boolean => !!db.get("SELECT 1 FROM message_log WHERE user_id = ? AND channel = 'cap_notice' AND at >= ?", userId, sinceIso);

export const purgeMessageLog = (db: Db, beforeIso: string) => db.run('DELETE FROM message_log WHERE at < ?', beforeIso);
