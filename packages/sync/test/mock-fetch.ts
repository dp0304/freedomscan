import type { FetchLike } from "../src/types.ts";

export interface Req {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Uint8Array | string | null;
}

export type Handler = (req: Req) => Response | Promise<Response>;

/** A fetch stub that records every request and answers from `handler`. */
export function mockFetch(handler: Handler): { fetch: FetchLike; calls: Req[] } {
  const calls: Req[] = [];
  const fetch: FetchLike = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((v, k) => {
      headers[k] = v;
    });
    let body: Uint8Array | string | null = null;
    if (init.body instanceof ArrayBuffer) body = new Uint8Array(init.body);
    else if (init.body instanceof Uint8Array) body = init.body;
    else if (typeof init.body === "string") body = init.body;
    const req: Req = { method: init.method ?? "GET", url, headers, body };
    calls.push(req);
    return handler(req);
  };
  return { fetch, calls };
}

export function bodyText(req: Req): string {
  if (req.body === null) return "";
  return typeof req.body === "string" ? req.body : new TextDecoder().decode(req.body);
}

export function json(status: number, value: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });
}

export function xml(status: number, body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { "content-type": "application/xml; charset=utf-8", ...headers } });
}

export function empty(status: number, headers: Record<string, string> = {}): Response {
  return new Response(status === 204 || status === 304 ? null : "", { status, headers });
}

export function bytesRes(data: Uint8Array | string, headers: Record<string, string> = {}): Response {
  const body = typeof data === "string" ? new TextEncoder().encode(data) : data;
  return new Response(body as unknown as BodyInit, { status: 200, headers: { "content-type": "application/octet-stream", ...headers } });
}

/** No retries / sleeps in adapter tests. */
export const fast = { retries: 0, sleep: async () => {} };
