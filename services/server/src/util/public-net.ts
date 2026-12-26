import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";
import { publicHttpsUrlProblem } from "@freedomscan/mcp";
import { fail } from "../http/errors.ts";

/**
 * Requests to addresses that somebody typed in: a file an AI saves by its URL, the WebDAV server of a user.
 * https only, and every address a name resolves to must be a public one. That is checked when connecting, so
 * a name that changes its answer in between leads nowhere either.
 */
const PRIVATE = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) PRIVATE.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["2001:db8::", 32], ["64:ff9b::", 96]] as const) {
  // (no ::ffff:0:0/96 rule: BlockList matches every IPv4 address against it; mapped addresses are unwrapped below)
  PRIVATE.addSubnet(net, bits, "ipv6");
}

export function isPrivateAddress(address: string): boolean {
  const fam = isIP(address);
  if (fam === 4) return PRIVATE.check(address, "ipv4");
  if (fam === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) return PRIVATE.check(mapped[1]!, "ipv4");
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address);
    if (hex) {
      const hi = parseInt(hex[1]!, 16);
      const lo = parseInt(hex[2]!, 16);
      return PRIVATE.check(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`, "ipv4");
    }
    return PRIVATE.check(address, "ipv6");
  }
  return true;
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;
function safeLookup(hostname: string, options: object, cb: LookupCb): void {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return cb(err, "", 0);
    const list = addresses as LookupAddress[];
    if (!list.length || list.some((a) => isPrivateAddress(a.address))) return cb(Object.assign(new Error("blocked address"), { code: "EBLOCKED" }), "", 0);
    if ((options as { all?: boolean }).all) return cb(null, list);
    cb(null, list[0]!.address, list[0]!.family);
  });
}

const MAX_HOPS = 3;
const TIMEOUT_MS = 15_000;

function once(url: string, method: string, headers: Record<string, string>, body: Buffer | undefined, signal: AbortSignal | null): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers, lookup: safeLookup as never, timeout: TIMEOUT_MS, ...(signal ? { signal } : {}) }, (res) => {
      const status = res.statusCode ?? 0;
      const got = new Headers();
      for (const [k, v] of Object.entries(res.headers)) for (const one of Array.isArray(v) ? v : v === undefined ? [] : [v]) got.append(k, one);
      const empty = method === "HEAD" || status === 204 || status === 304;
      if (empty) res.resume();
      if (status < 200 || status > 599) return reject(new TypeError(`unexpected status ${status}`));
      resolve(new Response(empty ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), { status, headers: got }));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end(body);
  });
}

/** Why an address can't be used, or undefined. An address in numbers is never looked up, so it is checked here. */
function problemWith(url: string): string | undefined {
  const problem = publicHttpsUrlProblem(url);
  if (problem) return problem;
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  return isIP(host) && isPrivateAddress(host) ? "it must point to a public host" : undefined;
}

/** `fetch` that never leads into this server's own network. */
export async function publicFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const first = new Request(input, init);
  const body = first.body ? Buffer.from(await first.arrayBuffer()) : undefined;
  const headers: Record<string, string> = Object.fromEntries(first.headers);
  if (body) headers["content-length"] = String(body.byteLength);
  let url = first.url;
  for (let hop = 0; ; hop++) {
    const problem = problemWith(url);
    if (problem) throw new TypeError(`The URL can't be used: ${problem}`);
    const res = await once(url, first.method, headers, body, init?.signal ?? null);
    const to = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!to || first.redirect === "manual") return res;
    await res.body?.cancel();
    if (hop >= MAX_HOPS || first.redirect === "error") throw new TypeError("Too many redirects.");
    const next = new URL(to, url);
    if (next.host !== new URL(url).host) delete headers.authorization;
    url = next.toString();
  }
}

/** A file from a public address, at most `maxBytes` of it. */
export async function fetchPublicFile(url: string, maxBytes: number): Promise<{ bytes: Uint8Array; contentType: string }> {
  const problem = problemWith(url);
  if (problem) throw fail.validation(`The URL can't be used: ${problem}`);
  let res: Response;
  try {
    res = await publicFetch(url, { headers: { "user-agent": "Freedomscan/1.0", accept: "application/pdf,text/plain;q=0.8" } });
  } catch (err) {
    throw fail.validation(err instanceof TypeError ? err.message : "The URL could not be fetched.");
  }
  if (res.status !== 200) {
    await res.body?.cancel();
    throw fail.validation(`The URL returned HTTP ${res.status}.`);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of res.body ?? []) {
      size += chunk.byteLength;
      if (size > maxBytes) throw fail.validation("The file at that URL is too large.");
      chunks.push(chunk);
    }
  } catch (err) {
    throw err instanceof Error && err.name === "ApiFail" ? err : fail.validation("The URL could not be fetched.");
  }
  return { bytes: new Uint8Array(Buffer.concat(chunks)), contentType: res.headers.get("content-type") ?? "" };
}
