import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiClient, AiGrant, AuditEvent, Family, Folder } from "@freedomscan/schema";
import { App } from "../src/app/App.tsx";
import enMessages from "../src/i18n/locales/en/index.ts";
import { localConfig } from "./helpers.tsx";
import { fakeServer, me, Refused, signedIn } from "./server.ts";

const open = (path: string, server: ReturnType<typeof fakeServer>) =>
  render(<App initialEntries={[path]} config={localConfig} locale="en" messages={enMessages} initialPrefs={{ onboarded: true }} initialSession={signedIn} fetchImpl={server.fetchImpl} />);

afterEach(() => vi.restoreAllMocks());

describe("the account", () => {
  const devices = [
    { id: "d1", name: "Chrome · Mac", platform: "web", createdAt: "2026-12-01T10:00:00.000Z", lastSeenAt: "2026-12-24T10:00:00.000Z", current: true },
    { id: "d2", name: "Pixel 9", platform: "android", createdAt: "2026-12-01T10:00:00.000Z", lastSeenAt: "2026-12-20T10:00:00.000Z" },
  ];

  it("shows the devices, signs one out, and lets people choose the name others see", async () => {
    const user = userEvent.setup();
    const list = [...devices];
    const server = fakeServer({
      "GET /v1/devices": () => list,
      "DELETE /v1/devices/d2": () => (list.pop(), { ok: true }),
      "PATCH /v1/me": (c) => ({ ...me, account: { ...me.account, displayName: (c.body as { displayName: string }).displayName } }),
    });
    open("/settings/account", server);
    expect(await screen.findByText("This browser")).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "Sign out: Pixel 9" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(screen.queryByText("Pixel 9")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Change name" }));
    const name = screen.getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "林怡君{Enter}");
    // In the page and in the sidebar.
    await waitFor(() => expect(screen.getAllByText("林怡君")).toHaveLength(2));
    expect(server.of("PATCH /v1/me")[0]!.body).toEqual({ displayName: "林怡君" });
  });

  describe("goes by the clock of its user", () => {
    const device = (timeZone: string) => {
      const real = Intl.DateTimeFormat.prototype.resolvedOptions;
      vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (this: Intl.DateTimeFormat) {
        return { ...real.call(this), timeZone };
      });
    };
    /** Keeps what it is told, as the server does. */
    const serverIn = (timeZone: string | null | undefined) => {
      let zone = timeZone;
      const now = () => ({ ...me, account: { ...me.account, ...(zone === undefined ? {} : { timeZone: zone }) } });
      return fakeServer({ "GET /v1/me": now, "PATCH /v1/me": (c) => ((zone = (c.body as { timeZone: string }).timeZone), now()) });
    };

    it("tells the server where that is when nobody has yet, once", async () => {
      device("Asia/Taipei");
      const server = serverIn(null);
      open("/settings/account", server);
      expect(await screen.findByText("Taiwan Time")).toBeTruthy();
      expect(screen.getByText(/Reminders come at 9 in the morning there\. It’s \d+:\d\d [AP]M now\./)).toBeTruthy();
      expect(server.of("PATCH /v1/me").map((c) => c.body)).toEqual([{ timeZone: "Asia/Taipei" }]);
      expect(screen.queryByRole("button", { name: "Use this device’s" })).toBeNull();
    });

    it("leaves a server alone that is older and doesn't ask", async () => {
      const server = serverIn(undefined);
      open("/settings/account", server);
      expect(await screen.findByRole("button", { name: "Change name" })).toBeTruthy();
      await waitFor(() => expect(server.of("GET /v1/me").length).toBeGreaterThan(0));
      expect(screen.queryByText("Time zone")).toBeNull();
      expect(server.of("PATCH /v1/me")).toEqual([]);
    });

    it("stays at home when somebody opens it abroad, until they say otherwise", async () => {
      device("America/Toronto");
      const user = userEvent.setup();
      const server = serverIn("Asia/Taipei");
      open("/settings/account", server);
      expect(await screen.findByText(/This device goes by Toronto Time/)).toBeTruthy();
      expect(server.of("PATCH /v1/me")).toEqual([]);
      await user.click(screen.getByRole("button", { name: "Use this device’s" }));
      expect(await screen.findByText("Toronto Time")).toBeTruthy();
      expect(screen.queryByText(/This device goes by/)).toBeNull();

      await user.click(screen.getByRole("button", { name: "Change time zone" }));
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
      const list = within(dialog).getByLabelText<HTMLSelectElement>("Where you are");
      const labels = [...list.options].map((o) => o.textContent);
      expect(labels.length).toBeGreaterThan(300);
      expect(labels).toEqual(expect.arrayContaining(["GMT+8 · Taiwan Time", "GMT+5:30 · India Time"]));
      // From west to east.
      expect(labels.indexOf("GMT−10 · Honolulu Time")).toBeLessThan(labels.findIndex((l) => l.includes("Toronto")));
      expect(labels.findIndex((l) => l.includes("Toronto"))).toBeLessThan(labels.indexOf("GMT+8 · Taiwan Time"));
      await user.selectOptions(list, "Europe/Berlin");
      await user.click(within(dialog).getByRole("button", { name: "Save" }));
      expect(await screen.findByText("Germany Time")).toBeTruthy();
      expect(server.of("PATCH /v1/me").map((c) => c.body)).toEqual([{ timeZone: "America/Toronto" }, { timeZone: "Europe/Berlin" }]);
    });
  });

  it("says on every page that it will be deleted, and keeps it", async () => {
    const user = userEvent.setup();
    let deletionScheduledAt: string | null = null;
    const now = () => ({ ...me, account: { ...me.account, deletionScheduledAt } });
    const server = fakeServer({
      "GET /v1/me": now,
      "DELETE /v1/me": () => ({ deletionScheduledAt: (deletionScheduledAt = "2027-01-23T10:00:00.000Z") }),
      "POST /v1/me/keep": () => ((deletionScheduledAt = null), now()),
    });
    open("/settings/account", server);
    await user.click(await screen.findByRole("button", { name: "Delete account" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("dana@example.com");
    expect(dialog.textContent).toContain("docs.example.org");
    await user.click(within(dialog).getByRole("button", { name: "Delete account" }));
    expect(await screen.findByText(/will be deleted on/)).toBeTruthy();
    await user.click(screen.getAllByRole("link", { name: /Trash/ })[0]!);
    expect(await screen.findByRole("heading", { level: 1, name: "Trash" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Keep my account" }));
    await waitFor(() => expect(screen.queryByText(/will be deleted on/)).toBeNull());
  });
});

describe("the storage", () => {
  it("exports what lies on the server through the server", async () => {
    const user = userEvent.setup();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const server = fakeServer({
      "POST /v1/export": { jobId: "j1" },
      "GET /v1/export/j1": { status: "ready", downloadUrl: "http://localhost:8787/v1/files/abc.def" },
    });
    open("/settings/storage", server);
    expect(await screen.findByText(/4\.8 MB used/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    // Under the address this browser knows the server by, not the one it calls itself.
    expect((click.mock.contexts[0] as HTMLAnchorElement).href).toBe("https://docs.example.org/v1/files/abc.def");
    // Nothing is fetched one by one.
    expect(server.calls.filter((c) => c.route.endsWith("/file"))).toEqual([]);
  });

  it("shows no plans to somebody with their own server", async () => {
    open("/settings", fakeServer());
    await screen.findAllByRole("link", { name: "Account" });
    await waitFor(() => expect(screen.queryByRole("link", { name: "Plans" })).toBeNull());
  });

  it("does not show them by their address either", async () => {
    open("/settings/plans", fakeServer());
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
    expect(screen.queryByText(/100/)).toBeNull();
  });
});

describe("connected AIs", () => {
  const folder = (id: string, name: string): Folder => ({ id, libraryId: "lib-me", parentId: null, name, path: name, sensitive: false });
  const grant = (clientId: string, more: Partial<AiGrant> = {}): AiGrant => ({ clientId, folders: [], defaultLevel: "read", profileCards: false, shareLinks: false, expiresAt: null, updatedAt: "2026-12-24T10:00:00.000Z", ...more });
  const client = (id: string, name: string, more: Partial<AiClient> = {}, g: Partial<AiGrant> = {}) => ({ id, name, kind: "claude" as const, connectedAt: "2026-12-20T10:00:00.000Z", revokedAt: null, callsToday: 3, grant: grant(id, g), ...more });

  it("disconnects one after asking, and doesn't show it any more", async () => {
    const user = userEvent.setup();
    const clients = [client("c1", "Claude"), client("c0", "Old AI", { revokedAt: "2026-12-21T10:00:00.000Z" })];
    const server = fakeServer({
      "GET /v1/ai/clients": () => clients,
      "DELETE /v1/ai/clients/c1": () => ((clients[0]!.revokedAt = "2026-12-24T11:00:00.000Z"), { ok: true }),
    });
    open("/settings/ai", server);
    await user.click(await screen.findByRole("button", { name: "Disconnect: Claude" }));
    expect(server.of("DELETE /v1/ai/clients/c1")).toEqual([]);
    expect(screen.queryByText("Old AI")).toBeNull();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Claude" })).toBeNull());
    // What is left is how to connect one.
    expect(screen.getByRole("button", { name: "Copy address" })).toBeTruthy();
  });

  it("keeps a permission without an end when a folder changes, and gives an ended one again", async () => {
    const user = userEvent.setup();
    const server = fakeServer({
      "GET /v1/folders": [folder("f1", "Home")],
      "GET /v1/ai/clients": [client("c1", "Claude"), client("c2", "ChatGPT", {}, { expiresAt: "2026-01-01T10:00:00.000Z" })],
    });
    open("/settings/ai", server);
    const claude = await screen.findByRole("region", { name: "Claude" });
    await user.selectOptions(await within(claude).findByLabelText("Home"), "hidden");
    await waitFor(() => expect(server.of("PUT /v1/ai/clients/c1/grant")[0]!.body).toMatchObject({ duration: "forever", folders: [{ folderId: "f1", level: "hidden" }] }));
    const gpt = screen.getByRole("region", { name: "ChatGPT" });
    expect(gpt.textContent).toContain("Access ended");
    await user.click(within(gpt).getByRole("button", { name: "Allow for 30 more days" }));
    await waitFor(() => expect(server.of("PUT /v1/ai/clients/c2/grant")[0]!.body).toMatchObject({ duration: "30d" }));
  });

  it("puts folders with the same permission in one line, and gives one of them a line of its own", async () => {
    const user = userEvent.setup();
    const names = ["Home", "Car", "School", "Work", "Archive", "Taxes", "Health"];
    const folders = names.map((n, i) => ({ ...folder(`f${i}`, n), sensitive: n === "Taxes" || n === "Health" }));
    const levels = { f0: "propose", f1: "propose", f2: "propose", f3: "hidden", f4: "propose", f5: "hidden", f6: "hidden" } as const;
    const server = fakeServer({
      "GET /v1/folders": folders,
      "GET /v1/ai/clients": [client("c1", "Claude", {}, { defaultLevel: "hidden", folders: Object.entries(levels).map(([folderId, level]) => ({ folderId, level })) })],
    });
    open("/settings/ai", server);
    const claude = await screen.findByRole("region", { name: "Claude" });
    // Seven folders used to be seven fields. (The first is how long it may come.)
    const together = await within(claude).findByLabelText<HTMLSelectElement>("Home, Car, School, Archive");
    expect(together.value).toBe("propose");
    expect(within(claude).getAllByRole("combobox").length).toBe(5);
    // What is sensitive, and what has an answer of its own, stands for itself.
    expect(["Work", "Taxes", "Health"].map((n) => within(claude).getByLabelText<HTMLSelectElement>(n).value)).toEqual(["hidden", "hidden", "hidden"]);
    await user.selectOptions(together, "read");
    await waitFor(() => expect(server.of("PUT /v1/ai/clients/c1/grant").length).toBe(1));
    const sent = (n: number) => Object.fromEntries((server.of("PUT /v1/ai/clients/c1/grant")[n]!.body as unknown as AiGrant).folders.map((g) => [g.folderId, g.level]));
    expect(sent(0)).toEqual({ ...levels, f0: "read", f1: "read", f2: "read", f4: "read" });
    // One of them apart: nothing changes for it until somebody chooses.
    await user.click(within(claude).getByRole("button", { name: "Set one folder apart" }));
    await user.click(screen.getByRole("menuitem", { name: "School" }));
    expect(server.of("PUT /v1/ai/clients/c1/grant").length).toBe(1);
    await user.selectOptions(within(claude).getByLabelText("School"), "hidden");
    await waitFor(() => expect(server.of("PUT /v1/ai/clients/c1/grant").length).toBe(2));
    expect(sent(1)).toEqual({ ...levels, f2: "hidden" });
    expect(within(claude).getByLabelText("Home, Car, Archive")).toBeTruthy();
  });

  it("says in words what they did", async () => {
    const event = (id: string, more: Partial<AuditEvent>): AuditEvent => ({ id, at: "2026-12-24T10:00:00.000Z", actor: { kind: "ai", id: "c1", name: "Claude" }, action: "search_documents", documentIds: [], folderIds: [], outcome: "ok", ...more });
    const server = fakeServer({
      "GET /v1/audit": { items: [event("1", { documentIds: ["a", "b"] }), event("2", { action: "get_document", documentIds: ["a"] }), event("3", { action: "apply_edit", outcome: "denied" }), event("4", { action: "unknown_tool:rm" })], nextCursor: null },
      "GET /v1/documents/a": { id: "a", title: "Lease 2027" },
    });
    open("/settings/ai", server);
    await screen.findByRole("link", { name: "Lease 2027" });
    const rows = screen.getAllByRole("listitem").filter((li) => li.closest(".audit-list"));
    expect(rows.map((r) => r.querySelector(".audit-list__what")!.textContent)).toEqual(["Searched your documents2 documents", "Read a documentLease 2027", "Changed a documentnot allowed", "Tried something it can't do"]);
  });
});

describe("the family", () => {
  const family = (more: Partial<Family> = {}): Family => ({
    id: "fam",
    libraryId: "lib-fam",
    ownerAccountId: "me",
    members: [
      { accountId: "me", displayName: "dana", role: "manager", joinedAt: "2026-12-01T10:00:00.000Z" },
      { accountId: "eve", displayName: "Eve", role: "viewer", joinedAt: "2026-12-02T10:00:00.000Z" },
    ],
    sharedFolderIds: [],
    emergencyAccess: [],
    createdAt: "2026-12-01T10:00:00.000Z",
    ...more,
  });

  it("takes the invitation of a mail, and says why one doesn't work", async () => {
    const user = userEvent.setup();
    let mine: Family | null = null;
    let first = true;
    const server = fakeServer({
      "GET /v1/family": () => mine,
      "POST /v1/family/join": () => {
        if (first) {
          first = false;
          return new Refused(403, "forbidden");
        }
        return (mine = family({ ownerAccountId: "eve" }));
      },
    });
    open("/settings/family?invite=TOKEN", server);
    await user.click(await screen.findByRole("button", { name: "Join" }));
    expect((await screen.findByRole("alert")).textContent).toContain("sent to another address");
    await user.click(screen.getByRole("button", { name: "Join" }));
    expect(await screen.findByText("dana (you)")).toBeTruthy();
    expect(server.of("POST /v1/family/join")[1]!.body).toEqual({ inviteToken: "TOKEN" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Join" })).toBeNull());
  });

  it("shares folders, changes what somebody may do, and shows the link of an invitation", async () => {
    const user = userEvent.setup();
    const server = fakeServer({
      "GET /v1/family": family(),
      "GET /v1/folders": [
        { id: "f1", libraryId: "lib-me", parentId: null, name: "Home", path: "Home", sensitive: false },
        { id: "f2", libraryId: "lib-fam", parentId: null, name: "Family", path: "Family", sensitive: false, shared: true },
      ],
      "POST /v1/family/invites": { inviteUrl: "https://app.test/settings/family?invite=abc" },
    });
    open("/settings/family", server);
    await user.click(await screen.findByRole("switch", { name: "Home" }));
    await waitFor(() => expect(server.of("PUT /v1/family/shared-folders")[0]!.body).toEqual({ folderIds: ["f1"] }));
    // The family's own folder is everybody's already.
    expect(screen.queryByRole("switch", { name: "Family" })).toBeNull();
    await user.selectOptions(screen.getByLabelText("What Eve can do"), "editor");
    await waitFor(() => expect(server.of("PATCH /v1/family/members/eve")[0]!.body).toEqual({ role: "editor" }));
    await user.type(screen.getByLabelText("Email or phone"), "finn@example.com");
    await user.click(screen.getByRole("button", { name: "Invite" }));
    expect(await screen.findByText("https://app.test/settings/family?invite=abc")).toBeTruthy();
    expect(screen.getByText(/Only finn@example.com can accept it/)).toBeTruthy();
  });

  it("lets somebody say no in time when access is asked for in an emergency", async () => {
    const user = userEvent.setup();
    const asked = { trusteeAccountId: "eve", ownerAccountId: "me", folderIds: ["f1"], waitingDays: 7, request: { requestedAt: "2026-12-24T10:00:00.000Z", status: "pending" as const, grantsAt: "2026-12-31T10:00:00.000Z" } };
    const server = fakeServer({ "GET /v1/family": family({ emergencyAccess: [asked] }) });
    open("/settings/family", server);
    expect(await screen.findByText(/Eve asked for access. It opens on/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Say no" }));
    await waitFor(() => expect(server.of("POST /v1/family/emergency-access/decide")[0]!.body).toEqual({ trusteeAccountId: "eve", decision: "deny" }));
  });
});

describe("what somebody uses it for", () => {
  it("goes to the server, with the folders for it", async () => {
    const user = userEvent.setup();
    const server = fakeServer();
    open("/settings/home", server);
    await user.click((await screen.findAllByRole("button", { pressed: false })).find((b) => b.closest(".settings-card"))!);
    await waitFor(() => expect(server.of("POST /v1/folders/defaults")).toHaveLength(1));
    const { uses } = (server.of("PATCH /v1/me")[0]!.body as { useProfile: { uses: string[] } }).useProfile;
    expect(uses).toHaveLength(1);
    expect(server.of("POST /v1/folders/defaults")[0]!.body).toMatchObject({ uses, locale: "en" });
  });

  it("so does the language", async () => {
    const user = userEvent.setup();
    const server = fakeServer();
    open("/settings/language", server);
    await user.click(await screen.findByRole("radio", { name: "繁體中文" }));
    await waitFor(() => expect(server.of("PATCH /v1/me")[0]!.body).toEqual({ locale: "zh-Hant" }));
  });
});
