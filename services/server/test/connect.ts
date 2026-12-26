import type { FolderGrant } from "@freedomscan/schema";
import type { TestEnv } from "./helpers.ts";

let n = 0;

/** An AI that is connected to an account, without the dance of signing in (that one is in mcp.test.ts). */
export function createClient(env: TestEnv, accountId: string, name = "Claude"): string {
  const id = `018f2222-0000-7000-8000-${String(++n).padStart(12, "0")}`;
  env.deps.db.run("INSERT INTO ai_clients (id, account_id, oauth_client_id, name, kind, connected_at) VALUES (?, ?, 'test', ?, 'claude', ?)", id, accountId, name, env.clock.now().toISOString());
  return id;
}

export function upsertGrant(env: TestEnv, clientId: string, folders: FolderGrant[]): void {
  env.deps.db.run(
    "INSERT INTO ai_grants (client_id, folders, default_level, profile_cards, share_links, expires_at, updated_at) VALUES (?, ?, 'hidden', 0, 0, NULL, ?)",
    clientId,
    JSON.stringify(folders),
    env.clock.now().toISOString(),
  );
}

/** The cookies of a browser. */
export class Jar {
  private cookies = new Map<string, string>();
  take(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const i = pair!.indexOf("=");
      this.cookies.set(pair!.slice(0, i), pair!.slice(i + 1));
    }
  }
  header() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

/** Sends a form of a page the server draws itself. */
export async function form(e: TestEnv, path: string, fields: Record<string, string>, jar: Jar, headers: Record<string, string> = {}) {
  const res = await e.app.request(path, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: jar.header(), ...headers },
    body: new URLSearchParams(fields).toString(),
  });
  jar.take(res);
  return res;
}

export const hidden = (html: string, name: string) => new RegExp(`name="${name}" value="([^"]+)"`).exec(html)?.[1];
