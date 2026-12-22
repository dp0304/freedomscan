import { isSyncError } from "../errors.ts";

/**
 * OAuth access token holder. Providers never refresh tokens themselves (OAuth is done by the
 * apps/server, §8.9); on a 401 they ask the app once via `onAuthExpired` for a fresh token.
 */
export class BearerToken {
  private refreshing: Promise<string | null> | null = null;

  constructor(
    private token: string,
    private readonly onAuthExpired?: () => Promise<string | null>,
  ) {}

  get value(): string {
    return this.token;
  }

  /** `HttpClient` authorize hook. */
  readonly authorize = (headers: Record<string, string>): void => {
    headers.authorization = `Bearer ${this.token}`;
  };

  /** Runs `fn`; on `auth_expired` asks the app for a fresh token once and runs `fn` again. */
  async run<T>(fn: () => Promise<T>): Promise<T> {
    const used = this.token;
    try {
      return await fn();
    } catch (e) {
      if (!isSyncError(e, "auth_expired") || !this.onAuthExpired) throw e;
      if (this.token === used) {
        if (!this.refreshing) {
          const ask = this.onAuthExpired;
          this.refreshing = (async () => {
            try {
              return await ask();
            } catch {
              return null;
            } finally {
              this.refreshing = null;
            }
          })();
        }
        const fresh = await this.refreshing;
        if (!fresh || fresh === used) throw e;
        this.token = fresh;
      }
      return await fn();
    }
  }
}
