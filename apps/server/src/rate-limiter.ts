/** Fixed-window counter per key (usually a client IP). */
export class RateLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** True when the key has used up its attempts in the current window. */
  isBlocked(key: string): boolean {
    const entry = this.windows.get(key);
    return entry !== undefined && entry.resetAt > this.now() && entry.count >= this.limit;
  }

  hit(key: string): void {
    const now = this.now();
    const entry = this.windows.get(key);
    if (entry && entry.resetAt > now) {
      entry.count += 1;
      return;
    }
    for (const [k, w] of this.windows) if (w.resetAt <= now) this.windows.delete(k);
    this.windows.set(key, { count: 1, resetAt: now + this.windowMs });
  }
}
