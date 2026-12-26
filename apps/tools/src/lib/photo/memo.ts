/**
 * Pictures that are kept because they will be asked for again, up to a number of bytes; the one nobody asked for
 * the longest goes first. A page of 3200 pixels takes 30 MB, twenty photos would take 600 and more: what has gone
 * is made again from its photo.
 */
export class Memo {
  private readonly held = new Map<string, { value: unknown; bytes: number }>();
  private used = 0;
  private readonly budget: number;

  constructor(budget: number) {
    this.budget = budget;
  }

  peek<T>(key: string): T | undefined {
    const at = this.held.get(key);
    if (!at) return undefined;
    this.held.delete(key);
    this.held.set(key, at);
    return at.value as T;
  }

  keep<T>(key: string, value: T, bytes: number): T {
    this.forget(key);
    this.held.set(key, { value, bytes });
    this.used += bytes;
    for (const [old, { bytes: n }] of this.held) {
      // The newest stays even when it is larger than all there is: somebody is working on it.
      if (this.used <= this.budget || old === key) break;
      this.held.delete(old);
      this.used -= n;
    }
    return value;
  }

  forget(key: string): void {
    this.used -= this.held.get(key)?.bytes ?? 0;
    this.held.delete(key);
  }

  get bytes(): number {
    return this.used;
  }
}

const MB = 1024 * 1024;

/** What large pictures may take. `deviceMemory` is in GB; Safari and Firefox don't tell, and Safari is on phones. */
export const pictureMemory = (deviceMemory: number | undefined): number => (deviceMemory === undefined ? 128 : Math.min(512, Math.max(96, deviceMemory * 48))) * MB;
/** Small copies and what is known about a page: twenty pages of it take less than one photo. */
export const SMALL_MEMORY = 32 * MB;
/** Up to here a picture is a small one. */
export const SMALL_BYTES = 1 * MB;
