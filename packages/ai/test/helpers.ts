import type { DocContext, FetchLike } from "../src/index.ts";

export interface RecordedCall {
  url: string;
  init: RequestInit;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

/** A fetch mock that records requests (headers normalized to lower case, body parsed). */
export function mockFetch(handler: (call: RecordedCall) => Response | Promise<Response>): { fetch: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetch: FetchLike = async (input, init) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      headers[k] = v;
    });
    const call: RecordedCall = {
      url: String(input),
      init: init ?? {},
      headers,
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
    };
    calls.push(call);
    return handler(call);
  };
  return { fetch, calls };
}

/** A fetch that never answers until its signal aborts. */
export const hangingFetch: FetchLike = (_input, init) =>
  new Promise((_resolve, reject) => {
    const signal = init?.signal;
    if (!signal) return;
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });

export function doc(id: string, pages: string[], extra: Partial<DocContext> = {}): DocContext {
  return {
    id,
    title: extra.title ?? `Document ${id}`,
    type: extra.type ?? "other",
    sensitive: extra.sensitive ?? false,
    pages: pages.map((text, i) => ({ page: i + 1, text })),
  };
}
