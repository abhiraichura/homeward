import nodemailer from 'nodemailer';
import webpush from 'web-push';
import type { Config } from '../config';
import type { Db } from '../db';
import type { FetchFn } from '../providers/http';
import { newId, nowIso } from '../util';

export interface ExpoMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: 'default' | null;
  channelId?: string;
  priority?: 'high' | 'default' | 'normal';
  interruptionLevel?: 'active' | 'time-sensitive' | 'critical' | 'passive';
  ttl?: number;
}

export interface SendResult {
  ok: boolean;
  /** The device/subscription no longer exists and should be removed. */
  gone?: boolean;
  error?: string;
}

export interface Transports {
  expo(msgs: ExpoMessage[]): Promise<SendResult[]>;
  webpush(subscription: unknown, payload: string, ttlSec: number): Promise<SendResult>;
  sms(to: string, body: string): Promise<SendResult>;
  whatsapp(to: string, body: string): Promise<SendResult>;
  email(to: string, subject: string, body: string): Promise<SendResult>;
}

export function writeOutbox(db: Db, channel: string, to: string, subject: string | null, body: string, log = true) {
  db.run('INSERT INTO outbox (id,channel,to_addr,subject,body,created_at) VALUES (?,?,?,?,?,?)', newId(), channel, to, subject, body, nowIso());
  if (log) console.log(`[outbox:${channel}] to ${to}${subject ? ` — ${subject}` : ''}\n  ${body.replace(/\n/g, '\n  ')}`);
}

export function createTransports(cfg: Config, db: Db, fetchFn: FetchFn): Transports {
  const quiet = cfg.env === 'test';
  if (cfg.vapid) {
    try {
      webpush.setVapidDetails(cfg.vapid.subject, cfg.vapid.publicKey, cfg.vapid.privateKey);
    } catch (e) {
      console.warn('Web push disabled: invalid VAPID keys', (e as Error).message);
    }
  }
  const mailer = cfg.smtp ? nodemailer.createTransport(cfg.smtp.url) : null;

  const twilio = async (to: string, from: string, body: string): Promise<SendResult> => {
    const t = cfg.twilio!;
    try {
      const res = await fetchFn(`https://api.twilio.com/2010-04-01/Accounts/${t.sid}/Messages.json`, {
        method: 'POST',
        headers: { Authorization: `Basic ${Buffer.from(`${t.sid}:${t.token}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ To: to, From: from, Body: body }),
      });
      if (!res.ok) return { ok: false, error: `Twilio ${res.status}` };
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  };

  return {
    async expo(msgs) {
      const results: SendResult[] = [];
      for (let i = 0; i < msgs.length; i += 100) {
        const chunk = msgs.slice(i, i + 100);
        try {
          const res = await fetchFn('https://exp.host/--/api/v2/push/send', {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              ...(cfg.expoAccessToken ? { Authorization: `Bearer ${cfg.expoAccessToken}` } : {}),
            },
            body: JSON.stringify(chunk),
          });
          const j = (await res.json().catch(() => ({}))) as { data?: Array<{ status: string; message?: string; details?: { error?: string } }>; errors?: unknown };
          if (!res.ok || !j.data) {
            chunk.forEach(() => results.push({ ok: false, error: `Expo push ${res.status}` }));
            continue;
          }
          j.data.forEach((t) => {
            if (t.status === 'ok') results.push({ ok: true });
            else results.push({ ok: false, gone: t.details?.error === 'DeviceNotRegistered', error: t.message ?? t.details?.error });
          });
        } catch (e) {
          chunk.forEach(() => results.push({ ok: false, error: (e as Error).message }));
        }
      }
      return results;
    },

    async webpush(subscription, payload, ttl) {
      try {
        await webpush.sendNotification(subscription as webpush.PushSubscription, payload, { TTL: ttl, urgency: 'high' });
        return { ok: true };
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        return { ok: false, gone: code === 404 || code === 410, error: (e as Error).message };
      }
    },

    async sms(to, body) {
      if (cfg.twilio?.smsFrom) return twilio(to, cfg.twilio.smsFrom, body);
      writeOutbox(db, 'sms', to, null, body, !quiet);
      return { ok: true };
    },

    async whatsapp(to, body) {
      if (cfg.twilio?.whatsappFrom) return twilio(`whatsapp:${to}`, `whatsapp:${cfg.twilio.whatsappFrom}`, body);
      writeOutbox(db, 'whatsapp', to, null, body, !quiet);
      return { ok: true };
    },

    async email(to, subject, body) {
      if (mailer && cfg.smtp) {
        try {
          await mailer.sendMail({ from: cfg.smtp.from, to, subject, text: body });
          return { ok: true };
        } catch (e) {
          return { ok: false, error: (e as Error).message };
        }
      }
      writeOutbox(db, 'email', to, subject, body, !quiet);
      return { ok: true };
    },
  };
}
