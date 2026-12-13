import type { RealtimeMessage } from '@homeward/shared';

export interface UserSink {
  send(msg: RealtimeMessage): void;
}
export interface LinkSink {
  send(event: string, data: unknown): void;
}

/** In-process pub/sub for connected clients. (Swap for Redis if you run several server instances.) */
export class Hub {
  private users = new Map<string, Set<UserSink>>();
  private links = new Map<string, Set<LinkSink>>();

  addUser(userId: string, sink: UserSink): () => void {
    let set = this.users.get(userId);
    if (!set) this.users.set(userId, (set = new Set()));
    set.add(sink);
    return () => {
      set!.delete(sink);
      if (!set!.size) this.users.delete(userId);
    };
  }

  addLink(watcherId: string, sink: LinkSink): () => void {
    let set = this.links.get(watcherId);
    if (!set) this.links.set(watcherId, (set = new Set()));
    set.add(sink);
    return () => {
      set!.delete(sink);
      if (!set!.size) this.links.delete(watcherId);
    };
  }

  hasUser(userId: string) {
    return this.users.has(userId);
  }
  hasLink(watcherId: string) {
    return this.links.has(watcherId);
  }

  sendUser(userId: string, msg: RealtimeMessage) {
    for (const s of this.users.get(userId) ?? []) {
      try {
        s.send(msg);
      } catch {
        /* a dead socket is cleaned up by its close handler */
      }
    }
  }

  sendLink(watcherId: string, event: string, data: unknown) {
    for (const s of this.links.get(watcherId) ?? []) {
      try {
        s.send(event, data);
      } catch {
        /* ignore */
      }
    }
  }

  stats() {
    return { users: this.users.size, links: this.links.size };
  }
}
