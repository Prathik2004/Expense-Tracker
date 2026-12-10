/**
 * Fixed-window, in-memory rate limiter keyed by an arbitrary string.
 *
 * The backend runs as a single pm2 process, so in-memory state is sufficient.
 * If the API is ever scaled horizontally, replace this with a shared store
 * (for example Redis) so limits apply across instances.
 */
export class McpRateLimiter {
  private readonly windows = new Map<
    string,
    { count: number; resetAt: number }
  >();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Records one hit. Returns the seconds to wait when the limit is exceeded, otherwise 0. */
  hit(key: string, now = Date.now()): number {
    const current = this.windows.get(key);
    if (!current || current.resetAt <= now) {
      this.windows.set(key, { count: 1, resetAt: now + this.windowMs });
      this.prune(now);
      return 0;
    }
    current.count += 1;
    if (current.count > this.limit) {
      return Math.max(1, Math.ceil((current.resetAt - now) / 1000));
    }
    return 0;
  }

  /** Whether the key is currently over the limit, without counting a hit. */
  isBlocked(key: string, now = Date.now()): number {
    const current = this.windows.get(key);
    if (!current || current.resetAt <= now || current.count <= this.limit)
      return 0;
    return Math.max(1, Math.ceil((current.resetAt - now) / 1000));
  }

  private prune(now: number): void {
    if (this.windows.size < 10_000) return;
    for (const [key, value] of this.windows) {
      if (value.resetAt <= now) this.windows.delete(key);
    }
  }
}
