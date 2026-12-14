/**
 * Sliding-window per-socket rate limiter (docs/07-realtime-events.md §3 & T1.5.6):
 * - 30 messages / 10 s
 * - 10 typing events / 10 s
 * - 1 page.viewed / 5 s
 */
export class SocketRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  consume(key: string, maxRequests: number, windowMs: number, nowMs = Date.now()): boolean {
    const cutoff = nowMs - windowMs;
    const existing = this.buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);
    if (active.length >= maxRequests) {
      this.buckets.set(key, active);
      return false;
    }
    active.push(nowMs);
    this.buckets.set(key, active);
    return true;
  }

  clearSocket(socketId: string): void {
    const prefix = `${socketId}:`;
    for (const key of this.buckets.keys()) {
      if (key.startsWith(prefix)) {
        this.buckets.delete(key);
      }
    }
  }
}
