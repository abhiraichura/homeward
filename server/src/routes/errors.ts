import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import type { Alerts } from '../alerts';
import { HttpError } from '../util';

/** `fallback` handles non-API GET requests that match nothing (used to serve the single-page web app). */
export function registerErrorHandling(app: FastifyInstance, fallback?: (req: FastifyRequest, reply: FastifyReply) => unknown, alerts?: Alerts) {
  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof HttpError) {
      return reply.status(err.status).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err instanceof ZodError) {
      const fields: Record<string, string> = {};
      for (const i of err.issues) fields[i.path.join('.') || '_'] = i.message;
      const first = err.issues[0];
      const where = first?.path.length ? `${String(first.path[first.path.length - 1])}: ` : '';
      return reply.status(400).send({ error: { code: 'validation', message: `${where}${first?.message ?? 'Invalid input'}`, details: { fields } } });
    }
    if (err.statusCode === 429) {
      return reply.status(429).send({ error: { code: 'rate_limited', message: 'Too many requests. Please slow down and try again shortly.' } });
    }
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      return reply.status(err.statusCode).send({ error: { code: err.code ?? 'bad_request', message: err.statusCode === 413 ? 'That request is too large' : 'Bad request' } });
    }
    req.log.error({ err }, 'unhandled error');
    alerts?.report(`${req.method} ${req.routeOptions?.url ?? 'unknown route'}`, err);
    return reply.status(500).send({ error: { code: 'internal', message: 'Something went wrong on our side. Please try again.' } });
  });
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) return reply.status(404).send({ error: { code: 'not_found', message: 'Not found' } });
    if (fallback && (req.method === 'GET' || req.method === 'HEAD') && !/^\/(w|static|embed|_expo)\//.test(req.url) && !/\.[a-z0-9]{2,5}(\?|$)/i.test(req.url)) return fallback(req, reply);
    return reply.status(404).type('text/plain').send('Not found');
  });
}
