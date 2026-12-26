import { ApiClient } from "../../../apps/web/src/api/client.ts";
import { ApiDataSource } from "../../../apps/web/src/data/api-source.ts";
import type { TestEnv } from "./helpers.ts";

/** Where the web app and the portal live in the tests. */
export const WEB = "http://app.test";
export const PORTAL = "http://portal.test";

/** Header names a page may send without asking first (Fetch standard). */
const SIMPLE = new Set(["accept", "accept-language", "content-language"]);
const SIMPLE_BODY = /^(application\/x-www-form-urlencoded|multipart\/form-data|text\/plain)\b/i;
/** What a page can read of an answer without `Access-Control-Expose-Headers`. */
const READABLE = new Set(["cache-control", "content-language", "content-length", "content-type", "expires", "last-modified", "pragma"]);

const list = (h: string | null) => new Set((h ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));

export interface BrowserOptions {
  /** Addresses under which the server can be reached; anything else is a dead line. */
  reachable?: string[];
  /** The line is down while this says so. */
  offline?: () => boolean;
  /** Every request that got through, as "METHOD path". */
  log?: string[];
}

/**
 * `fetch` as a page of `origin` has it: another origin's server is only heard where it allows it (CORS), so what
 * works with plain requests and fails in a browser fails here, too.
 */
export function browserFetch(env: TestEnv, origin: string, o: BrowserOptions = {}): typeof fetch {
  const reachable = new Set((o.reachable ?? [env.deps.config.publicBaseUrl]).map((u) => new URL(u).origin));
  const refuse = (why: string): never => {
    throw new TypeError(`Failed to fetch (${why})`);
  };
  return async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (o.offline?.()) refuse("the line is down");
    if (!reachable.has(url.origin)) refuse(`nobody answers at ${url.origin}`);
    const headers = new Headers(req.headers);
    headers.set("origin", origin);
    const cross = url.origin !== origin;
    const asked = [...req.headers.keys()].filter((h) => !SIMPLE.has(h) && !(h === "content-type" && SIMPLE_BODY.test(req.headers.get(h)!)));
    if (cross && (asked.length || !["GET", "HEAD", "POST"].includes(req.method))) {
      const pre = await env.app.fetch(
        new Request(url, { method: "OPTIONS", headers: { origin, "access-control-request-method": req.method, ...(asked.length ? { "access-control-request-headers": asked.join(",") } : {}) } }),
      );
      const may = pre.headers.get("access-control-allow-origin");
      if (!pre.ok || (may !== "*" && may !== origin)) refuse(`preflight: ${origin} is not allowed`);
      if (!["GET", "HEAD", "POST"].includes(req.method) && !list(pre.headers.get("access-control-allow-methods")).has(req.method.toLowerCase())) refuse(`preflight: ${req.method} is not allowed`);
      const allowed = list(pre.headers.get("access-control-allow-headers"));
      for (const h of asked) if (!allowed.has(h)) refuse(`preflight: the header ${h} is not allowed`);
    }
    const res = await env.app.fetch(new Request(req, { headers }));
    o.log?.push(`${req.method} ${url.pathname}`);
    if (!cross) return res;
    const may = res.headers.get("access-control-allow-origin");
    if (may !== "*" && may !== origin) refuse(`the answer is not for ${origin}`);
    const exposed = list(res.headers.get("access-control-expose-headers"));
    const visible = new Headers();
    res.headers.forEach((value, name) => {
      if (READABLE.has(name) || exposed.has(name)) visible.set(name, value);
    });
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: visible });
  };
}

export interface Web {
  api: ApiClient;
  data: ApiDataSource;
  token: string;
  accountId: string;
  /** How often the server said that the session is over. */
  signedOut: () => number;
}

/** The web app after signing in, as the welcome screen does it. */
export async function signInWeb(env: TestEnv, email = "lin@example.com", o: BrowserOptions & { baseUrl?: string } = {}): Promise<Web> {
  const fetch = browserFetch(env, WEB, o);
  const baseUrl = o.baseUrl ?? "http://api.test";
  const visitor = new ApiClient({ baseUrl, fetch });
  await visitor.call("POST /v1/auth/email/start", { body: { email } });
  const code = [...env.mail.mails].reverse().find((m) => m.to === email)!.meta!.code!;
  const session = await visitor.call("POST /v1/auth/email/verify", { body: { email, code, deviceName: "Web" } });
  let out = 0;
  const api = new ApiClient({ baseUrl, fetch, getToken: () => session.token, onUnauthorized: () => out++ });
  return { api, data: new ApiDataSource(api, baseUrl), token: session.token, accountId: session.account.id, signedOut: () => out };
}
