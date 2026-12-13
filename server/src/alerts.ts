// Tells the person who runs the server when something breaks, by email, without flooding them. Off unless ALERT_EMAIL is set.
// The email carries what went wrong and where: the route pattern (never the address a person typed), the error's own message and the
// top of its stack. It never includes the request body, a token or a user id. An error message from a library can occasionally quote
// a little of what it was given, so treat these emails as private and read them before forwarding them to anyone.

export class Alerts {
  private seen = new Map<string, number>();
  private sentToday: number[] = [];

  constructor(
    private readonly to: string | null,
    private readonly send: (to: string, subject: string, body: string) => Promise<unknown>,
    private readonly now: () => number = Date.now,
    /** The same problem is mentioned at most this often. */
    private readonly repeatMs = 30 * 60_000,
    /** And never more than this many emails in 24 hours, however many different things go wrong. */
    private readonly perDay = 12,
  ) {}

  get enabled(): boolean {
    return !!this.to;
  }

  report(where: string, err: unknown): void {
    if (!this.to) return;
    const e = err instanceof Error ? err : new Error(String(err));
    const key = `${where}|${e.message.slice(0, 120)}`;
    const t = this.now();
    if (t - (this.seen.get(key) ?? -Infinity) < this.repeatMs) return;
    this.sentToday = this.sentToday.filter((x) => t - x < 86_400_000);
    if (this.sentToday.length >= this.perDay) return;
    this.seen.set(key, t);
    this.sentToday.push(t);
    if (this.seen.size > 200) for (const [k, at] of this.seen) if (t - at > this.repeatMs) this.seen.delete(k);
    const stack = (e.stack ?? '').split('\n').slice(0, 8).join('\n');
    void this.send(this.to, `Homeward problem: ${where}`, `${new Date(t).toISOString()}\n${where}\n\n${e.message}\n\n${stack}\n\nThis is sent at most once per half hour per problem and 12 a day. Check the server log for more.`).catch(() => undefined);
  }
}
