// Reports of misuse. Open to anyone, with no account: the people who most need this are the ones who never chose to be here.
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { REPORT_KINDS, REPORT_KIND_LABEL, addReport, countReportsSince } from '../repo/moderation';
import { messagePage, reportPage } from '../web/pages';
import type { Register } from './context';

const REF_RE = /^[A-Za-z0-9_-]{8,64}$/;
const Form = z.object({
  kind: z.enum(REPORT_KINDS).catch('other'),
  message: z.string().trim().min(10, 'Please tell us a little more about what happened (at least a few words).').max(2000, 'Please keep it under 2,000 characters.'),
  replyTo: z.string().trim().max(200).optional(),
  ref: z.string().trim().optional(),
  website: z.string().optional(),
});

const page = (reply: FastifyReply) =>
  reply.type('text/html; charset=utf-8').header('cache-control', 'no-store').header('x-robots-tag', 'noindex, nofollow, noarchive').header('referrer-policy', 'no-referrer');

/** A flood of reports must not fill the disk or bury the real ones. */
const DAILY_CAP = 300;

export const reportRoutes: Register = (app, ctx) => {
  app.get('/report', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const q = req.query as { ref?: string; sent?: string };
    const ref = q.ref && REF_RE.test(q.ref) ? q.ref : null;
    return page(reply).send(reportPage(ctx.cfg, { ref, sent: q.sent === '1' }));
  });

  app.post('/report', { config: { rateLimit: { max: 6, timeWindow: '1 hour' } } }, async (req, reply) => {
    const raw = (req.body ?? {}) as Record<string, unknown>;
    const parsed = Form.safeParse({ ...raw, kind: typeof raw.kind === 'string' ? raw.kind : undefined });
    const ref = typeof raw.ref === 'string' && REF_RE.test(raw.ref) ? raw.ref : null;
    if (!parsed.success) {
      const msg = parsed.error.issues.find((i) => i.path[0] === 'message')?.message ?? 'Please check what you wrote and try again.';
      return page(reply).status(400).send(reportPage(ctx.cfg, { ref, error: msg, kind: String(raw.kind ?? ''), message: String(raw.message ?? '').slice(0, 2000), replyTo: String(raw.replyTo ?? '').slice(0, 200) }));
    }
    const f = parsed.data;
    // a hidden field only a script fills in: say thanks and keep nothing
    if (f.website) return reply.redirect('/report?sent=1', 303);
    if (countReportsSince(ctx.db, new Date(ctx.clock.now() - 86_400_000).toISOString()) >= DAILY_CAP) {
      return page(reply).status(429).send(messagePage('Too many reports right now', 'Please try again later. If you are in danger, call your local emergency number.'));
    }
    const saved = addReport(ctx.db, { kind: f.kind, message: f.message, replyTo: f.replyTo || null, watcherId: ref });
    // A report nobody reads is worse than no form. When SUPPORT_CONTACT is an email address, the operator is told at once.
    // The account behind it is not put in the email: `npm run admin -- report <id>` shows it.
    const to = ctx.cfg.supportContact;
    if (to && /^\S+@\S+\.\S+$/.test(to)) {
      void ctx.transports
        .email(to, `Homeward misuse report ${saved.id.slice(0, 8)}`, `${REPORT_KIND_LABEL[saved.kind]}\n\nReach them: ${saved.replyTo ?? 'did not say'}\n\n${saved.message}\n\nSee the account behind it and act:  npm run admin -- report ${saved.id.slice(0, 8)}`)
        .catch(() => undefined);
    }
    return reply.redirect('/report?sent=1', 303);
  });
};
