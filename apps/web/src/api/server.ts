import type { RouteResponse } from "@freedomscan/schema";
import { ApiRequestError } from "../lib/errors.ts";
import type { ApiClient } from "./client.ts";

/** What a server says about itself before anybody signs in. */
export type ServerInfo = RouteResponse<"GET /v1/config">;

const onThisMachine = (host: string) => host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "[::1]";

/**
 * Asks the server at an address somebody has typed for what it offers. When that fails, the browser only says that it
 * did, so this finds out why: the error has `details: { reason, host }`, and `useErrorText` a sentence for each.
 */
export async function askServer(client: ApiClient, page: string = location.origin): Promise<ServerInfo> {
  const { protocol, host, hostname } = new URL(client.baseUrl);
  const failed = (reason: "unreachable" | "refuses_page" | "needs_https" | "not_a_server") => new ApiRequestError(0, "network", reason, { reason, host, page });
  if (page.startsWith("https:") && protocol === "http:" && !onThisMachine(hostname)) throw failed("needs_https");
  try {
    const info: unknown = await client.call("GET /v1/config");
    if (typeof info === "object" && info !== null && "loginMethods" in info) return info as ServerInfo;
  } catch (e) {
    if (!(e instanceof ApiRequestError) || e.status >= 500) throw e;
    if (e.code === "network") throw failed((await client.answers()) ? "refuses_page" : "unreachable");
  }
  throw failed("not_a_server");
}
