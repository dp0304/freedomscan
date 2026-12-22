import { MCP_ANOMALY_DOCS_PER_MINUTE, type McpToolName } from "@freedomscan/schema";
import type { AnomalyMonitor, McpContext } from "./types.ts";

/**
 * Default anomaly monitor (§8.18.6): "Claude read 200 documents in 1 minute".
 * Counts DISTINCT documents an AI client received per account within a sliding window and calls
 * `onAnomaly` once the threshold is reached — then stays quiet for `cooldownMs` so the user gets
 * one notification, not hundreds. The host decides what to do (push notification with a
 * one-tap "Disconnect"). Single-process; multi-instance deployments should implement
 * `AnomalyMonitor` on shared storage (e.g. Redis sorted sets) with the same semantics.
 */

export interface AnomalyEvent {
  accountId: string;
  clientId: string;
  clientName: string;
  /** Tool of the call that crossed the threshold. */
  tool: McpToolName;
  /** Distinct documents within the window. */
  documentCount: number;
  windowMs: number;
  at: string;
}

export interface SlidingWindowAnomalyOptions {
  onAnomaly(ctx: McpContext, event: AnomalyEvent): void | Promise<void>;
  /** Default MCP_ANOMALY_DOCS_PER_MINUTE (200). */
  threshold?: number;
  /** Default 60 000 (1 minute). */
  windowMs?: number;
  /** Quiet period after an alert, per account + client. Default 15 minutes. */
  cooldownMs?: number;
  /** Only count these tools (default: all tools that return document ids). */
  tools?: McpToolName[];
  /** Most (account, client) pairs tracked at once; the least recently active is dropped. Default 10 000. */
  maxTracked?: number;
}

interface Track {
  /** documentId → last seen (ms). Insertion order == last-seen order. */
  seen: Map<string, number>;
  alertedAt?: number;
}

export class SlidingWindowAnomalyMonitor implements AnomalyMonitor {
  private readonly tracks = new Map<string, Track>();
  private readonly threshold: number;
  private readonly windowMs: number;
  private readonly cooldownMs: number;
  private readonly tools?: ReadonlySet<McpToolName>;
  private readonly maxTracked: number;

  constructor(private readonly opts: SlidingWindowAnomalyOptions) {
    this.threshold = Math.max(1, opts.threshold ?? MCP_ANOMALY_DOCS_PER_MINUTE);
    this.windowMs = Math.max(1, opts.windowMs ?? 60_000);
    this.cooldownMs = Math.max(0, opts.cooldownMs ?? 15 * 60_000);
    this.tools = opts.tools ? new Set(opts.tools) : undefined;
    this.maxTracked = Math.max(1, opts.maxTracked ?? 10_000);
  }

  async observe(ctx: McpContext, tool: McpToolName, documentIds: string[]): Promise<void> {
    if (documentIds.length === 0 || (this.tools && !this.tools.has(tool))) return;
    const now = ctx.now.getTime();
    const key = `${ctx.accountId}\u0000${ctx.client.id}`;
    let track = this.tracks.get(key);
    if (track) {
      this.tracks.delete(key); // re-insert: keeps the map in least-recently-active order
    } else {
      track = { seen: new Map() };
      if (this.tracks.size >= this.maxTracked) {
        const oldest = this.tracks.keys().next().value;
        if (oldest !== undefined) this.tracks.delete(oldest);
      }
    }
    this.tracks.set(key, track);

    for (const id of documentIds) {
      track.seen.delete(id);
      track.seen.set(id, now);
    }
    const cutoff = now - this.windowMs;
    for (const [id, at] of track.seen) {
      if (at > cutoff) break;
      track.seen.delete(id);
    }
    // Bound memory: beyond a few times the threshold the exact count no longer matters.
    while (track.seen.size > this.threshold * 4) {
      const first = track.seen.keys().next().value;
      if (first === undefined) break;
      track.seen.delete(first);
    }

    const count = track.seen.size;
    if (count < this.threshold) return;
    if (track.alertedAt !== undefined && now - track.alertedAt < this.cooldownMs) return;
    track.alertedAt = now;
    await this.opts.onAnomaly(ctx, {
      accountId: ctx.accountId,
      clientId: ctx.client.id,
      clientName: ctx.client.name,
      tool,
      documentCount: count,
      windowMs: this.windowMs,
      at: ctx.now.toISOString(),
    });
  }

  /** Distinct documents seen in the current window (for tests and diagnostics). */
  count(accountId: string, clientId: string, now: Date = new Date()): number {
    const track = this.tracks.get(`${accountId}\u0000${clientId}`);
    if (!track) return 0;
    const cutoff = now.getTime() - this.windowMs;
    let n = 0;
    for (const at of track.seen.values()) if (at > cutoff) n++;
    return n;
  }
}
