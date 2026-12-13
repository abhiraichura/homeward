import type { FastifyInstance } from 'fastify';

/** Plain HTML forms post this content type, so the pages that need no script (consent, report) work on any phone. No extra dependency. */
export function registerFormParser(app: FastifyInstance) {
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 24_000 }, (_req, body, done) => {
    try {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    } catch (e) {
      done(e as Error);
    }
  });
}
