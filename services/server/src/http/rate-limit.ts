import type { Clock } from "../util/time.ts";
import { fail } from "./errors.ts";

/**
 * Fixed-window, in-memory rate limiter (single process). Multi-instance deployments behind a load
 * balancer should swap this for a shared store; the interface stays the same.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();
  private lastSweep = 0;

  constructor(private readonly clock: Clock) {}

  hit(key: string, limit: number, windowMs: number): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
    const now = this.clock.now().getTime();
    this.sweep(now);
    let b = this.buckets.get(key);
    if (!b || b.resetAt <= now) {
      b = { count: 0, resetAt: now + windowMs };
      this.buckets.set(key, b);
    }
    b.count++;
    const allowed = b.count <= limit;
    return { allowed, remaining: Math.max(0, limit - b.count), retryAfterSeconds: Math.ceil((b.resetAt - now) / 1000) };
  }

  /** How many seconds until there are fewer than `limit` again; counts nothing. */
  wait(key: string, limit: number): number {
    const b = this.buckets.get(key);
    const left = b ? b.resetAt - this.clock.now().getTime() : 0;
    return b && b.count >= limit && left > 0 ? Math.ceil(left / 1000) : 0;
  }

  /** Throws 429 `rate_limited` when over the limit. */
  enforce(key: string, limit: number, windowMs: number): void {
    const r = this.hit(key, limit, windowMs);
    if (!r.allowed) throw fail.rateLimited(r.retryAfterSeconds);
  }

  reset(): void {
    this.buckets.clear();
  }

  private sweep(now: number) {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    for (const [k, b] of this.buckets) if (b.resetAt <= now) this.buckets.delete(k);
  }
}

export const MINUTE = 60_000;
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
