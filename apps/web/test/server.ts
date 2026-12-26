import { vi } from "vitest";
import type { Account, MeResponse } from "@freedomscan/schema";
import type { StoredSession } from "../src/app/prefs.ts";

export interface Call {
  route: string;
  url: URL;
  body: Record<string, unknown> | FormData | null;
  token: string | null;
}

export class Refused {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details?: unknown,
  ) {}
}

type Answer = object | null | ((call: Call) => unknown);

export const account: Account = { id: "me", region: "intl-us", displayName: "dana", email: "dana@example.com", locale: "en", plan: "selfhost", trialEndsAt: null, createdAt: "2026-12-01T10:00:00.000Z", deletionScheduledAt: null };
export const me: MeResponse = {
  account,
  libraryId: "lib-me",
  usage: { storageBytes: 5_000_000, storageLimitBytes: null, aiPagesUsed: 0, aiPagesLimit: null, aiTopUpPages: 0, mcpCallsToday: 0, mcpCallsLimit: null, activeShareLinks: 0, activeInboxLinks: 0, inboxSubmissionsThisMonth: 0, readOnly: false, periodStart: "2026-12-01" },
  useProfile: null,
  region: "intl-us",
  edition: "intl",
  selfHosted: true,
};
export const signedIn: StoredSession = { session: { token: "fss_test", deviceId: "d1", expiresAt: "2099-01-01T00:00:00.000Z", account }, serverUrl: "https://docs.example.org" };

/**
 * A server that says what a test puts in `answers`, by route ("GET /v1/devices"): a value, or what to do with the
 * request. A `Refused` that comes back, or is thrown, is an error. Other lists are empty.
 */
export function fakeServer(answers: Record<string, Answer> = {}) {
  const calls: Call[] = [];
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const all: Record<string, Answer> = { "GET /v1/me": me, "GET /v1/documents": { items: [], nextCursor: null }, "GET /v1/audit": { items: [], nextCursor: null }, "GET /v1/search": { hits: [], nextCursor: null }, ...answers };
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const route = `${init.method ?? "GET"} ${url.pathname}`;
    const body = init.body instanceof FormData ? init.body : typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    const call: Call = { route, url, body, token: (init.headers as Record<string, string> | undefined)?.Authorization?.slice(7) ?? null };
    calls.push(call);
    let answer: unknown = all[route];
    try {
      if (typeof answer === "function") answer = await (answer as (c: Call) => unknown)(call);
    } catch (e) {
      answer = e;
    }
    if (answer instanceof Refused) return json({ error: { code: answer.code, message: "An English sentence of the server.", ...(answer.details ? { details: answer.details } : {}) } }, answer.status);
    if (answer instanceof Response) return answer;
    if (answer instanceof Error) throw answer;
    return json(answer === undefined ? (route.startsWith("GET") ? [] : {}) : answer);
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls, answers: all, of: (route: string) => calls.filter((c) => c.route === route) };
}
