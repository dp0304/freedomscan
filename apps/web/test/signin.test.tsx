import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { askServer } from "../src/api/server.ts";
import { ApiClient } from "../src/api/client.ts";
import { App } from "../src/app/App.tsx";
import { normalizeServerUrl } from "../src/app/config.ts";
import { loadSession, saveSession, type StoredSession } from "../src/app/prefs.ts";
import { MemoryStore } from "../src/data/store.ts";
import enMessages from "../src/i18n/locales/en/index.ts";
import { browserName } from "../src/lib/device.ts";
import { localConfig } from "./helpers.tsx";

interface Call {
  route: string;
  origin: string;
  body: Record<string, unknown> | null;
  token: string | null;
}

const doc = { id: "01JDOC00000000000000000000", libraryId: "l", folderId: "f", folderPath: "Home", title: "Lease on the server", type: "lease", documentDate: null, capturedAt: "2026-12-20T10:00:00.000Z", pages: 1, sensitivity: "normal", tags: [], needsReview: false, syncState: "synced", versionNumber: 1, sizeBytes: 1, trashedAt: null };
const session = (token: string, expiresAt = "2099-01-01T00:00:00.000Z"): StoredSession => ({ session: { token, deviceId: "d", expiresAt, account: { id: "a", displayName: "Dana", email: "dana@example.com", locale: "en" } }, serverUrl: "https://api.test" }) as unknown as StoredSession;

/** A server with one account. `valid`: the tokens it knows. */
function fakeServer(opts: { valid?: string[]; inLog?: boolean; selfHosted?: boolean; legal?: { privacyUrl: string | null; termsUrl: string | null } } = {}) {
  const valid = new Set(opts.valid ?? []);
  const calls: Call[] = [];
  let codes = 0;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fail = (status: number, code: string, details?: unknown) => json({ error: { code, message: "An English sentence of the server.", details } }, status);
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const route = `${init.method ?? "GET"} ${url.pathname}`;
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    const token = (init.headers as Record<string, string> | undefined)?.Authorization?.slice(7) ?? null;
    calls.push({ route, origin: url.origin, body, token });
    if (route === "GET /v1/config") return json({ region: "intl-us", edition: "intl", selfHosted: opts.selfHosted ?? true, loginMethods: ["email_link"], codesInLog: opts.inLog ? ["email_link"] : [], storageKinds: [], plans: [], ...opts.legal });
    if (route === "POST /v1/auth/email/start") {
      codes++;
      return json({ ok: true });
    }
    if (route === "POST /v1/auth/email/verify") {
      if (body!.code !== `10000${codes}`) return fail(400, "validation", { reason: "invalid" });
      const token = `new-${codes}`;
      valid.add(token);
      return json(session(token).session);
    }
    if (!token || !valid.has(token)) return fail(401, "unauthorized");
    if (route === "GET /v1/me") return json({ useProfile: { uses: ["study"] } });
    if (route === "GET /v1/documents") return json({ items: [doc], nextCursor: null });
    return json(route.startsWith("GET") ? [] : {});
  }) as typeof fetch;
  return { fetchImpl, calls, valid, of: (route: string) => calls.filter((c) => c.route === route) };
}

const open = (path: string, server: ReturnType<typeof fakeServer>, more: { apiBaseUrl?: string | null; initialSession?: StoredSession | null; onboarded?: boolean; config?: Partial<typeof localConfig> } = {}) =>
  render(
    <App
      initialEntries={[path]}
      config={{ ...localConfig, apiBaseUrl: more.apiBaseUrl ?? null, ...more.config }}
      locale="en"
      messages={enMessages}
      store={new MemoryStore()}
      initialPrefs={{ onboarded: more.onboarded ?? true }}
      {...(more.initialSession !== undefined ? { initialSession: more.initialSession } : {})}
      fetchImpl={server.fetchImpl}
    />,
  );

afterEach(() => vi.restoreAllMocks());

describe("signing in", () => {
  it("goes to one's own server: address without http, the code from its log, a wrong code, the chosen uses", async () => {
    const user = userEvent.setup();
    const server = fakeServer({ inLog: true });
    open("/welcome", server, { onboarded: false });
    await user.click(await screen.findByRole("button", { name: "Start" }));
    await user.click((await screen.findAllByRole("button", { pressed: false }))[0]!);
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("radio", { name: /Self-hosted server/ }));
    await user.click(screen.getByRole("button", { name: "Continue" }));

    await user.type(screen.getByLabelText("Server address"), "192.168.1.20:8787");
    await user.type(screen.getByLabelText("Email"), "dana@example.com");
    await user.click(screen.getByRole("button", { name: "Send me a code" }));
    // Nobody waits for a mail that never comes.
    expect((await screen.findByRole("status")).textContent).toMatch(/doesn't send mail.*in its log/);
    expect(server.of("POST /v1/auth/email/start")[0]).toMatchObject({ origin: "http://192.168.1.20:8787", body: { email: "dana@example.com", locale: "en" } });

    await user.type(screen.getByLabelText("Code"), "999999");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toContain("That code didn't work");
    await user.click(screen.getByRole("button", { name: "Send a new code" }));
    await waitFor(() => expect(server.of("POST /v1/auth/email/start")).toHaveLength(2));
    await user.type(await screen.findByLabelText("Code"), "100 002");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await screen.findByRole("navigation", { name: /main/i });
    expect(server.of("POST /v1/auth/email/verify").at(-1)!.body).toMatchObject({ code: "100002", platform: "web", deviceName: browserName() });
    expect(server.of("PATCH /v1/me")[0]!.body).toEqual({ useProfile: { uses: ["study"] } });
    expect(server.of("POST /v1/folders/defaults")[0]).toMatchObject({ token: "new-2", body: { uses: ["study"], locale: "en" } });
    expect(loadSession()).toMatchObject({ serverUrl: "http://192.168.1.20:8787", session: { token: "new-2" } });
  });

  it("offers only places where documents can really go", async () => {
    const user = userEvent.setup();
    const choices = async (apiBaseUrl: string | null, selfHosted: boolean) => {
      const { unmount } = open("/welcome", fakeServer({ selfHosted }), { apiBaseUrl, onboarded: false });
      await user.click(await screen.findByRole("button", { name: "Start" }));
      await user.click(screen.getByRole("button", { name: "Skip" }));
      await waitFor(() => expect(screen.queryByText("Freedomscan Cloud") !== null).toBe(apiBaseUrl !== null && !selfHosted));
      const names = screen.getAllByRole("radio").map((r) => r.closest("label")!.querySelector(".fs-storage__name")!.firstChild!.textContent);
      unmount();
      return names;
    };
    expect(await choices(null, true)).toEqual(["This browser", "Self-hosted server"]);
    // Somebody set this copy up for their server: it goes by its own name.
    expect(await choices("https://docs.example.org", true)).toEqual(["This browser", "docs.example.org"]);
    expect(await choices("https://api.freedomscan.example", false)).toEqual(["This browser", "Freedomscan Cloud", "Self-hosted server"]);
  });

  it("lets somebody who mistyped the address change it, and brings the uses of the account", async () => {
    const user = userEvent.setup();
    const server = fakeServer();
    open("/welcome?step=signin&next=%2Fdocuments", server, { apiBaseUrl: "https://api.test", onboarded: false });
    await user.type(await screen.findByLabelText("Email"), "dona@example.com{Enter}");
    await screen.findByLabelText("Code");
    await user.click(screen.getByRole("button", { name: "Use another address" }));
    await user.clear(screen.getByLabelText("Email"));
    await user.type(screen.getByLabelText("Email"), "dana@example.com{Enter}");
    await user.type(await screen.findByLabelText("Code"), "100002{Enter}");
    // Back to where they wanted to go, not to Home.
    expect(await screen.findByRole("heading", { level: 1, name: "All documents" })).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("fs.prefs")!).uses).toEqual(["study"]);
    expect(server.of("PATCH /v1/me")).toEqual([]);
  });

  it("links to the privacy policy of the people whose server it is, and to nothing where they gave none", async () => {
    const legal = { privacyUrl: "https://example.org/privacy", termsUrl: null };
    const policy = () => screen.queryByRole("link", { name: "Privacy Policy" });
    const first = open("/welcome?step=signin", fakeServer({ legal }), { apiBaseUrl: "https://api.test", onboarded: false });
    await waitFor(() => expect(policy()?.getAttribute("href")).toBe("https://example.org/privacy"));
    expect(screen.queryByRole("link", { name: "Terms of Service" })).toBeNull();
    first.unmount();

    // A typed address is asked when the code is sent for, and an answer is no script.
    const server = fakeServer({ legal: { privacyUrl: "javascript:alert(1)", termsUrl: "https://example.org/terms" } });
    const second = open("/welcome?step=signin", server, { onboarded: false });
    await userEvent.type(await screen.findByLabelText("Server address"), "docs.example.org");
    await userEvent.type(screen.getByLabelText("Email"), "dana@example.com{Enter}");
    await screen.findByLabelText("Code");
    expect(screen.getByRole("link", { name: "Terms of Service" }).getAttribute("href")).toBe("https://example.org/terms");
    expect(policy()).toBeNull();
    second.unmount();

    open("/settings/privacy", fakeServer({ valid: ["t"], legal }), { apiBaseUrl: "https://api.test", initialSession: session("t") });
    await waitFor(() => expect(policy()?.getAttribute("href")).toBe("https://example.org/privacy"));
  });

  it("asks for consent in the edition for mainland China, with links that lead somewhere", async () => {
    const cn = { config: { edition: "cn" as const, region: "cn" as const }, apiBaseUrl: "https://api.test", onboarded: false };
    const links = (dialog: HTMLElement) => within(dialog).queryAllByRole("link").map((a) => a.getAttribute("href"));
    const first = open("/welcome", fakeServer({ legal: { privacyUrl: "https://example.cn/privacy", termsUrl: "https://example.cn/terms" } }), cn);
    await waitFor(() => expect(links(screen.getByRole("dialog"))).toEqual(["https://example.cn/terms", "https://example.cn/privacy"]));
    first.unmount();
    const server = fakeServer();
    open("/welcome", server, cn);
    await waitFor(() => expect(server.of("GET /v1/config")).not.toEqual([]));
    expect(links(await screen.findByRole("dialog"))).toEqual([]);
  });

  it("says what is wrong with an address", async () => {
    const at = (url: string, answer: (init: RequestInit) => Response, page = "http://localhost:5173") =>
      askServer(new ApiClient({ baseUrl: url, fetch: (async (_: unknown, init: RequestInit = {}) => answer(init)) as typeof fetch }), page).then(
        () => "ok",
        (e: { details?: { reason?: string } }) => e.details?.reason,
      );
    const down = () => {
      throw new TypeError("Failed to fetch");
    };
    const html = () => new Response("<!doctype html>", { headers: { "content-type": "text/html" } });
    expect(await at("http://nas:8787", down)).toBe("unreachable");
    // The browser hides the answer of a server that doesn't name this page, but it was there.
    expect(await at("http://nas:8787", (init) => (init.mode === "no-cors" ? new Response(null) : down()))).toBe("refuses_page");
    expect(await at("http://nas:8080", html)).toBe("not_a_server");
    expect(await at("http://nas:8080", () => new Response("no", { status: 404 }))).toBe("not_a_server");
    expect(await at("http://nas:8787", html, "https://app.example.org")).toBe("needs_https");
    expect(await at("http://localhost:8787", html, "https://app.example.org")).toBe("not_a_server");
  });

  it("completes the address of a server the way it is likely to answer", () => {
    for (const [typed, meant] of [
      ["example.org/", "https://example.org"],
      ["docs.example.org:8443/api/", "https://docs.example.org:8443/api"],
      ["nas:8787", "http://nas:8787"],
      ["localhost:8787", "http://localhost:8787"],
      [" 192.168.1.20:8787 ", "http://192.168.1.20:8787"],
      ["10.0.0.4", "http://10.0.0.4"],
      ["100.101.2.3:8787", "http://100.101.2.3:8787"],
      ["diskstation.local", "http://diskstation.local"],
      ["8.8.8.8", "https://8.8.8.8"],
      ["https://nas.local", "https://nas.local"],
      ["HTTP://Example.org", "http://example.org"],
      ["my server", null],
      ["", null],
    ] as const)
      expect(normalizeServerUrl(typed), typed).toBe(meant);
  });

  it("names this browser as one finds it in the list of devices", () => {
    const names = {
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36": "Chrome · Mac",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1": "Safari · iPhone",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0": "Edge · Windows",
      "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0": "Firefox · Linux",
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36": "Chrome · Android",
      "curl/8": "Web",
    };
    for (const [ua, name] of Object.entries(names)) expect(browserName(ua)).toBe(name);
  });
});

describe("a session that has ended", () => {
  it("asks for a new code over the open page and never shows another library instead", async () => {
    const user = userEvent.setup();
    const server = fakeServer({ valid: ["old"] });
    open("/documents", server, { apiBaseUrl: "https://api.test", initialSession: session("old") });
    await screen.findByRole("button", { name: "Lease on the server" });

    // Signed out from another device.
    server.valid.clear();
    await user.click(screen.getByRole("button", { name: "New folder" }));
    const making = await screen.findByRole("dialog", { name: "New folder" });
    await user.type(within(making).getByLabelText("Folder name"), "Trips");
    await user.click(within(making).getByRole("button", { name: "Create" }));
    const again = await screen.findByRole("dialog", { name: "Sign in again" });
    expect(again.textContent).toContain("Your documents are still there");
    // What was typed is still there, and so are the documents behind it.
    expect((within(making).getByLabelText("Folder name") as HTMLInputElement).value).toBe("Trips");
    expect(screen.getByRole("button", { name: "Lease on the server" })).toBeTruthy();

    await user.click(within(again).getByRole("button", { name: "Send me a code" }));
    await user.type(await within(again).findByLabelText("Code"), "100001{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Sign in again" })).toBeNull());
    await user.click(within(making).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(server.of("POST /v1/folders").at(-1)).toMatchObject({ token: "new-1", body: { name: "Trips" } }));
  });

  it("is noticed in the other tabs, and is not ended by a day that was written down months ago", async () => {
    // The end moves on with every use; the day in the browser is the one from signing in.
    saveSession(session("old", "2020-01-01T00:00:00.000Z"));
    expect(loadSession()?.session.token).toBe("old");
    const server = fakeServer({ valid: ["old", "other"] });
    open("/documents", server, { apiBaseUrl: "https://api.test" });
    await screen.findByRole("button", { name: "Lease on the server" });
    saveSession(session("other"));
    window.dispatchEvent(new StorageEvent("storage", { key: "fs.session" }));
    await waitFor(() => expect(server.calls.at(-1)!.token).toBe("other"));
    saveSession(null);
    window.dispatchEvent(new StorageEvent("storage", { key: "fs.session" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Lease on the server" })).toBeNull());
  });
});
