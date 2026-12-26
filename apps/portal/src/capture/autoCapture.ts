import type { QuadDetection } from "@freedomscan/imaging";

export interface AutoCaptureOptions {
  /** Frame must stay stable this long before the shutter fires (§8.2.1: 0.5 s). */
  stableMs: number;
  minConfidence: number;
  /** Minimum gap between two automatic captures. */
  cooldownMs: number;
  /** Movement must last this long to count as "next page" (one noisy frame does not). */
  rearmMs: number;
}

export const AUTO_CAPTURE_DEFAULTS: AutoCaptureOptions = { stableMs: 500, minConfidence: 0.6, cooldownMs: 1500, rearmMs: 300 };

/**
 * Decides when the frame "locks" (corners turn primary-500) and when to auto-capture.
 * After a capture it waits until the document is lost or clearly moved before firing again,
 * so holding the phone over the same page never produces duplicates.
 */
export class AutoCaptureGate {
  private since: number | null = null;
  private unstableSince: number | null = null;
  private armed = true;
  private lastFire = Number.NEGATIVE_INFINITY;
  private readonly opts: AutoCaptureOptions;

  constructor(opts: Partial<AutoCaptureOptions> = {}) {
    this.opts = { ...AUTO_CAPTURE_DEFAULTS, ...opts };
  }

  update(detection: QuadDetection | null, stable: boolean, now: number, enabled = true): { locked: boolean; fire: boolean } {
    const good = detection !== null && detection.confidence >= this.opts.minConfidence;
    if (!good) {
      this.since = null;
      this.unstableSince = null;
      this.armed = true;
      return { locked: false, fire: false };
    }
    if (!stable) {
      this.since = null;
      this.unstableSince ??= now;
      if (now - this.unstableSince >= this.opts.rearmMs) this.armed = true;
      return { locked: false, fire: false };
    }
    this.unstableSince = null;
    this.since ??= now;
    const ready = now - this.since >= this.opts.stableMs && now - this.lastFire >= this.opts.cooldownMs;
    if (enabled && this.armed && ready) {
      this.armed = false;
      this.lastFire = now;
      return { locked: true, fire: true };
    }
    return { locked: true, fire: false };
  }

  /** The page in view has been taken: the gate waits for the next one. */
  get waiting(): boolean {
    return !this.armed;
  }

  /** A manual capture also counts: don't auto-fire on the same steady frame right after. */
  noteManualCapture(now: number): void {
    this.armed = false;
    this.lastFire = now;
  }
}
