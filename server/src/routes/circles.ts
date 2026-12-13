import { CircleCreateSchema, CircleJoinSchema, CircleUpdateSchema } from '@homeward/shared';
import { createCircle, deleteCircle, invitePreview, joinByCode, listCircles, removeMember, renameCircle, rotateCode } from '../repo/circles';
import { authGuard, type Register } from './context';

export const circleRoutes: Register = (app, ctx) => {
  const { db } = ctx;
  const guard = { preHandler: authGuard(ctx) };

  app.get('/api/circles', guard, async (req) => ({ circles: listCircles(db, req.userId) }));

  app.post('/api/circles', guard, async (req, reply) => {
    const { name } = CircleCreateSchema.parse(req.body);
    return reply.status(201).send({ circle: createCircle(db, req.userId, name) });
  });

  app.patch('/api/circles/:id', guard, async (req) => {
    const { name } = CircleUpdateSchema.parse(req.body);
    return { circle: renameCircle(db, req.userId, (req.params as { id: string }).id, name) };
  });

  app.post('/api/circles/join', { ...guard, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const { code } = CircleJoinSchema.parse(req.body);
    return { circle: joinByCode(db, req.userId, code) };
  });

  app.post('/api/circles/:id/rotate-code', guard, async (req) => ({ circle: rotateCode(db, req.userId, (req.params as { id: string }).id) }));

  app.delete('/api/circles/:id/members/:userId', guard, async (req) => {
    const p = req.params as { id: string; userId: string };
    removeMember(db, req.userId, p.id, p.userId);
    return { ok: true };
  });

  app.delete('/api/circles/:id', guard, async (req) => {
    deleteCircle(db, req.userId, (req.params as { id: string }).id);
    return { ok: true };
  });

  app.get('/api/invite/:code', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => invitePreview(db, (req.params as { code: string }).code));
};
