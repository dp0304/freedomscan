import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.tsx";
import { MemoryStore } from "../src/data/store.ts";
import enMessages from "../src/i18n/locales/en/index.ts";
import { localConfig, samplePdf } from "./helpers.tsx";
import { fakeServer } from "./server.ts";

/** The stream of a server as the browser hands it out: every event by its name, never as "message". */
class Stream extends EventTarget {
  static last: Stream;
  static opened = 0;
  readyState = 1;
  onmessage: ((m: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(readonly url: string) {
    super();
    Stream.last = this;
    Stream.opened++;
  }
  /** Refused by the server: the browser gives up. */
  refuse() {
    this.readyState = 2;
    act(() => this.onerror?.());
  }
  say(event: { kind: string } & Record<string, unknown>) {
    act(() => void this.dispatchEvent(new MessageEvent(event.kind, { data: JSON.stringify(event) })));
  }
  close() {
    this.closed = true;
  }
}

beforeEach(() => vi.stubGlobal("EventSource", Stream));
afterEach(() => vi.unstubAllGlobals());

const file = { kind: "file", at: "2026-12-24T10:00:00.000Z", fileId: "f1", fileName: "Scan 2026-12-24 1000.pdf", pages: 1, downloadUrl: "http://localhost:8787/v1/files/abc.def" };

async function open(url: string, answers: Parameters<typeof fakeServer>[0] = {}) {
  const user = userEvent.setup();
  const server = fakeServer({
    "POST /v1/handoff": { id: "h1", url, secret: "s", expiresAt: new Date(Date.now() + 900_000).toISOString() },
    "GET /v1/files/abc.def": () => new Response(samplePdf(["Rent for January"]) as BodyInit),
    ...answers,
  });
  render(<App initialEntries={["/documents"]} config={{ ...localConfig, apiBaseUrl: "http://192.168.1.20:8787" }} locale="en" messages={enMessages} store={new MemoryStore()} initialPrefs={{ onboarded: true, readText: false }} fetchImpl={server.fetchImpl} />);
  await user.click(await screen.findByRole("button", { name: "Scan with phone" }));
  await screen.findByText(/Waiting for your phone/);
  return { user, server };
}

describe("scan with phone, through a server", () => {
  it("shows that the phone is there and keeps what it sends, once", async () => {
    const { server } = await open("https://scan.example.org/h/abc");
    expect(screen.queryByText(/PUBLIC_BASE_URL/)).toBeNull();
    Stream.last.say({ kind: "connected", at: "2026-12-24T10:00:00.000Z" });
    expect(await screen.findByText(/^Phone connected/)).toBeTruthy();
    Stream.last.say(file);
    // The connection broke and came back: the server tells everything again.
    Stream.last.say(file);
    expect(await screen.findByText(/^Saved to/, { selector: ".file-list *" })).toBeTruthy();
    // Fetched where this browser reaches the server, not where the server believes to be.
    expect(server.of("GET /v1/files/abc.def").map((c) => c.url.origin)).toEqual(["http://192.168.1.20:8787"]);
    Stream.last.say({ kind: "done", at: "2026-12-24T10:01:00.000Z" });
    expect(await screen.findByText("Your phone finished sending.")).toBeTruthy();
    expect(Stream.last.closed).toBe(true);
    await waitFor(() => expect(screen.getAllByText(/Scan 2026-12-24 1000/).length).toBeGreaterThan(0));
  });

  it("goes on behind the page when the window is closed while the phone is still scanning", async () => {
    const { user } = await open("https://scan.example.org/h/abc");
    Stream.last.say({ kind: "connected", at: "2026-12-24T10:00:00.000Z" });
    expect(await screen.findByText(/^You can close this window/)).toBeTruthy();
    await user.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
    expect(screen.queryByText(/^Phone connected/)).toBeNull();
    expect(Stream.last.closed).toBe(false);
    Stream.last.say(file);
    expect(await screen.findByText(/^Saved to/)).toBeTruthy();
    // Asked for again, it is the same session, with what has come.
    const opened = Stream.opened;
    await user.click(screen.getByRole("button", { name: "Scan with phone" }));
    expect(await screen.findByText(/^Phone connected/)).toBeTruthy();
    expect(screen.getByText(/Scan 2026-12-24 1000\.pdf/)).toBeTruthy();
    expect(Stream.opened).toBe(opened);
  });

  it("asks again when the server was away for a moment, and lets a file that failed be fetched again", async () => {
    let up = false;
    const { user } = await open("https://scan.example.org/h/abc", { "GET /v1/files/abc.def": () => (up ? new Response(samplePdf(["Rent"]) as BodyInit) : new Response("", { status: 503 })) });
    const opened = Stream.opened;
    Stream.last.refuse();
    await waitFor(() => expect(Stream.opened).toBe(opened + 1), { timeout: 4000 });
    Stream.last.say(file);
    const again = await screen.findByRole("button", { name: "Try again" });
    up = true;
    await user.click(again);
    expect(await screen.findByText(/^Saved to/, { selector: ".file-list *" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("calls encrypted only what goes over https", async () => {
    await open("https://scan.example.org/h/abc");
    expect(screen.getByText(enMessages["handoff.encrypted"]!)).toBeTruthy();
    cleanup();
    await open("http://192.168.1.20:8787/h/abc");
    expect(screen.queryByText(enMessages["handoff.encrypted"]!)).toBeNull();
  });

  it("says so when no phone can open the code", async () => {
    await open("http://localhost:5174/h/abc");
    expect(screen.getByText(/PUBLIC_BASE_URL/)).toBeTruthy();
  });

  it("says when a file came too late", async () => {
    await open("https://scan.example.org/h/abc");
    Stream.last.say({ ...file, downloadUrl: "" });
    expect(await screen.findByText(enMessages["err.gone"]!)).toBeTruthy();
  });
});
