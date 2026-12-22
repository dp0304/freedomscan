/**
 * Cloud-AI page quota (§8.3, §10): monthly pages + purchased top-ups. The router checks
 * `remaining` BEFORE calling a model and calls `consume` only AFTER a successful result.
 */
export interface QuotaStore {
  /** Remaining monthly + top-up pages; null = unlimited (self-host). */
  remaining(accountId: string): Promise<number | null>;
  consume(accountId: string, pages: number): Promise<void>;
}

/**
 * In-memory store for tests, demos and single-process self-host.
 * `limits[accountId]` = pages left (null = unlimited). Unknown accounts get `defaultRemaining`
 * (unlimited unless set).
 */
export class MemoryQuotaStore implements QuotaStore {
  private readonly left = new Map<string, number | null>();
  private readonly used = new Map<string, number>();
  private readonly defaultRemaining: number | null;

  constructor(limits?: Record<string, number | null>, opts: { defaultRemaining?: number | null } = {}) {
    for (const [id, v] of Object.entries(limits ?? {})) this.left.set(id, v);
    this.defaultRemaining = opts.defaultRemaining ?? null;
  }

  remaining(accountId: string): Promise<number | null> {
    return Promise.resolve(this.left.has(accountId) ? this.left.get(accountId)! : this.defaultRemaining);
  }

  consume(accountId: string, pages: number): Promise<void> {
    if (!Number.isFinite(pages) || pages < 0) return Promise.reject(new RangeError(`invalid page count: ${pages}`));
    this.used.set(accountId, (this.used.get(accountId) ?? 0) + pages);
    const left = this.left.has(accountId) ? this.left.get(accountId)! : this.defaultRemaining;
    if (left !== null) this.left.set(accountId, Math.max(0, left - pages));
    return Promise.resolve();
  }

  /** Pages consumed so far (all time) — for usage displays and tests. */
  usedBy(accountId: string): number {
    return this.used.get(accountId) ?? 0;
  }

  /** Add purchased top-up pages (never expire, §10.1). */
  topUp(accountId: string, pages: number): void {
    const left = this.left.has(accountId) ? this.left.get(accountId)! : this.defaultRemaining;
    if (left !== null) this.left.set(accountId, left + pages);
  }
}
