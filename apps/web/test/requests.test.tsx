import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Proposal } from "@freedomscan/schema";
import { describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.tsx";
import type { StoredSession } from "../src/app/prefs.ts";
import { MemoryStore } from "../src/data/store.ts";
import enMessages from "../src/i18n/locales/en/index.ts";
import { localConfig, samplePdf } from "./helpers.tsx";

const ASKED = "2026-12-24T10:00:00.000Z";
const rename: Proposal = {
  id: "01JREQRENAME00000000000000",
  clientId: "c1",
  clientName: "Claude",
  kind: "edit",
  summary: "Claude wants to rename “Scan 12”",
  documentId: "01JDOC00000000000000000000",
  diff: [{ label: "Title", before: "Scan 12", after: "Lease 2027" }],
  payload: { tool: "edit", documentId: "01JDOC00000000000000000000", action: { kind: "rename", title: "Lease 2027" } },
  status: "pending",
  createdAt: ASKED,
  decidedAt: null,
};
const redact: Proposal = {
  ...rename,
  id: "01JREQREDACT00000000000000",
  kind: "redact",
  summary: "Claude wants to redact “W-2”",
  diff: [{ label: "Redact", before: null, after: "“ssn”: 2 places on page 1" }],
  payload: { tool: "edit", documentId: rename.documentId, action: { kind: "redact", targets: ["ssn"], saveAsNewDocument: true } },
};

/** The app with an account on a server that knows these requests. */
function renderSignedIn(path: string, list: Proposal[]) {
  const asked: string[] = [];
  let now = list;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(String(input));
    const route = `${init?.method ?? "GET"} ${pathname}`;
    asked.push(route);
    const decide = /^POST \/v1\/proposals\/([^/]+)\/(approve|reject)$/.exec(route);
    if (decide) {
      const status = decide[2] === "approve" ? "approved" : "rejected";
      now = now.map((p) => (p.id === decide[1] ? { ...p, status, decidedAt: ASKED, ...(status === "approved" && p.kind === "redact" ? { resultDocumentId: "01JCOPY0000000000000000000" } : {}) } : p));
      return json(now.find((p) => p.id === decide[1]));
    }
    if (route.endsWith("/preview")) return new Response(samplePdf(["Black"]) as Uint8Array<ArrayBuffer>, { headers: { "content-type": "application/pdf" } });
    if (route === "GET /v1/proposals") return json(now.filter((p) => !searchParams.get("status") || p.status === searchParams.get("status")));
    if (route === "GET /v1/documents") return json({ items: [], nextCursor: null });
    if (/^GET \/v1\/documents\/[^/]+$/.test(route)) return json({ error: { code: "not_found", message: "no such document" } }, 404);
    return json([]);
  }) as unknown as typeof fetch;
  const session = { session: { token: "t", deviceId: "d", expiresAt: "2099-01-01T00:00:00.000Z", account: { id: "a", displayName: "Dana", locale: "en" } }, serverUrl: "https://api.test" } as unknown as StoredSession;
  render(<App initialEntries={[path]} config={{ ...localConfig, apiBaseUrl: "https://api.test" }} locale="en" messages={enMessages} store={new MemoryStore()} initialPrefs={{ onboarded: true }} initialSession={session} fetchImpl={fetchImpl} />);
  return asked;
}

describe("requests from a connected AI", () => {
  it("shows what would change, does nothing by itself, and says yes only when told to", async () => {
    const user = userEvent.setup();
    const asked = renderSignedIn("/proposals", [rename]);
    const card = await screen.findByRole("article", { name: "Claude wants to rename “Scan 12”" });
    // What is there now, and what would stand there: the colours of a change hang on these two.
    expect([card.querySelector("del")!.textContent, card.querySelector("ins")!.textContent]).toEqual(["Scan 12", "Lease 2027"]);
    expect(asked.some((r) => r.startsWith("POST"))).toBe(false);
    expect(asked.some((r) => r.endsWith("/preview"))).toBe(false); // a new name shows on no page
    // The side bar counts what waits.
    expect((await screen.findByRole("link", { name: /Requests from AI/ })).textContent).toContain("1");

    await user.click(within(card).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(screen.queryByRole("article")).toBeNull());
    expect(asked.filter((r) => r.startsWith("POST"))).toEqual([`POST /v1/proposals/${rename.id}/approve`]);
    expect(screen.getByRole("link", { name: /Claude wants to rename/ }).getAttribute("href")).toBe(`/d/${rename.documentId}`);
    await waitFor(() => expect(screen.queryByRole("link", { name: /Requests from AI/ })).toBeNull());
  });

  it("opens the one a notification names first, asks for its pages, and links to the copy that was made", async () => {
    const user = userEvent.setup();
    const asked = renderSignedIn(`/proposals/${redact.id}`, [rename, redact]);
    const cards = await screen.findAllByRole("article");
    expect(within(cards[0]!).getByRole("heading", { level: 2 }).textContent).toContain("redact");
    await waitFor(() => expect(asked).toContain(`GET /v1/proposals/${redact.id}/preview`));
    const lists = () => asked.filter((r) => r === "GET /v1/documents").length;
    const before = lists();
    await user.click(within(cards[0]!).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(screen.getByRole("link", { name: /Claude wants to redact/ }).getAttribute("href")).toBe("/d/01JCOPY0000000000000000000"));
    expect(lists()).toBeGreaterThan(before); // the copy is counted at once
    await user.click(screen.getByRole("button", { name: "Open" }));
    await waitFor(() => expect(asked).toContain("GET /v1/documents/01JCOPY0000000000000000000"));
  });

  it("no is an answer too", async () => {
    const user = userEvent.setup();
    const asked = renderSignedIn("/proposals", [redact]);
    await user.click(await screen.findByRole("button", { name: "Don’t allow" }));
    await screen.findByText("Not allowed. Nothing was changed.");
    expect(asked).toContain(`POST /v1/proposals/${redact.id}/reject`);
    expect(screen.getByText("Nothing is waiting for you")).toBeTruthy();
  });
});
