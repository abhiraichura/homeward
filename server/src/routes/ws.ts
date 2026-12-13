import type {} from '@fastify/websocket';
import type { RealtimeMessage } from '@homeward/shared';
import { getUser } from '../repo/users';
import type { Register } from './context';

/** WebSocket protocol: client sends {type:'auth',token}; server answers {type:'hello'}; then pushes trip updates. */
export const wsRoutes: Register = (app, ctx) => {
  app.get('/api/ws', { websocket: true }, (socket) => {
    let off: (() => void) | null = null;
    let authed = false;
    const send = (m: RealtimeMessage) => {
      if (socket.readyState === 1) socket.send(JSON.stringify(m));
    };
    const timer = setTimeout(() => {
      if (!authed) socket.close(4401, 'auth timeout');
    }, 10_000);

    socket.on('message', async (raw: Buffer) => {
      let msg: { type?: string; token?: string };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.type === 'ping') return send({ type: 'pong' });
      if (msg.type === 'auth' && !authed) {
        try {
          const { userId } = await ctx.auth.verify(String(msg.token ?? ''));
          const u = getUser(ctx.db, userId);
          if (!u || u.suspendedAt) throw new Error('no user');
          authed = true;
          clearTimeout(timer);
          off = ctx.hub.addUser(userId, { send });
          send({ type: 'hello', userId });
        } catch {
          socket.close(4401, 'unauthorized');
        }
      }
    });
    const cleanup = () => {
      clearTimeout(timer);
      off?.();
      off = null;
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });
};
