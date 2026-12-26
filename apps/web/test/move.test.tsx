import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FilingRule } from "@freedomscan/schema";
import { App } from "../src/app/App.tsx";
import { LocalDataSource } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import enMessages from "../src/i18n/locales/en/index.ts";
import { localConfig, samplePdf } from "./helpers.tsx";
import { fakeServer, Refused, signedIn } from "./server.ts";

afterEach(() => vi.restoreAllMocks());

const labels = { folderKey: (key: string) => key, docType: (type: string) => type };
/** A browser that was used without an account: the samples, `titles`, and what `more` puts there. */
async function usedBrowser(titles: string[], more?: (library: LocalDataSource, ids: string[]) => Promise<unknown>) {
  const store = new MemoryStore();
  const library = new LocalDataSource({ store, locale: "en", labels });
  await library.init();
  const inbox = (await library.listFolders()).find((f) => f.systemKey === "inbox")!;
  const ids: string[] = [];
  for (const title of titles) ids.push((await library.createDocument({ file: new Blob([samplePdf([title]) as Uint8Array<ArrayBuffer>]), fileName: `${title}.pdf`, title, type: "other", folderId: inbox.id, pages: 1, source: { kind: "upload" } })).id);
  await more?.(library, ids);
  return store;
}
const open = (path: string, server: ReturnType<typeof fakeServer>, store: MemoryStore) =>
  render(<App initialEntries={[path]} config={localConfig} locale="en" messages={enMessages} store={store} initialPrefs={{ onboarded: true }} initialSession={signedIn} fetchImpl={server.fetchImpl} />);
const folders = { "GET /v1/folders": [{ id: "in", libraryId: "lib-me", parentId: null, name: "Inbox", path: "Inbox", sensitive: false, systemKey: "inbox" }] };

describe("signing in on a browser that has documents already", () => {
  it("says so on Home, and takes them to the server", async () => {
    const user = userEvent.setup();
    let made = 0;
    const server = fakeServer({ ...folders, "POST /v1/documents": () => ({ id: `d${++made}` }) });
    open("/", server, await usedBrowser(["Lease", "Payslip"]));
    expect(await screen.findByRole("heading", { name: "2 documents are only in this browser" })).toBeTruthy();
    expect(screen.getByText(/Once it is on docs\.example\.org/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Move to the server" }));
    expect(await screen.findByText("All of it is on docs.example.org now")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/only in this browser/)).toBeNull());
    expect(server.of("POST /v1/documents")).toHaveLength(2);
  });

  it("leaves them where they are when the server is away, and can be put off", async () => {
    const user = userEvent.setup();
    const server = fakeServer({ ...folders, "POST /v1/documents": () => new Refused(503, "internal") });
    open("/", server, await usedBrowser(["Lease"]));
    await user.click(await screen.findByRole("button", { name: "Move to the server" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/server/i);
    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByText("One document is only in this browser")).toBeNull();
    // The settings still offer it.
    await user.click(screen.getAllByRole("link", { name: /Settings/ })[0]!);
    await user.click((await screen.findAllByRole("link", { name: /Storage/ }))[0]!);
    expect(await screen.findByRole("heading", { name: "One document is only in this browser" })).toBeTruthy();
  });

  it("takes along what belongs to them, and says what the server doesn't want and why", async () => {
    const user = userEvent.setup();
    const at = "2026-12-01T00:00:00.000Z";
    const store = await usedBrowser(["Lease", "Big scan"], async (library, [lease, big]) => {
      await library.createProfileCard({ relation: "self", displayName: "Ann Lee", values: [{ key: "fullName", value: "Ann Lee", sensitive: false, sourceDocumentId: lease!, confirmedAt: at }] });
      await library.createSmartFolder({ name: "Coffee", query: "type:receipt coffee" });
      await library.createMistake({ documentId: lease!, page: 1, box: [0, 0, 1, 0.5], subject: "math" });
      await library.createMistake({ documentId: big!, page: 1, box: [0, 0, 1, 0.5], subject: "math" });
    });
    let uploads = 0;
    const server = fakeServer({
      ...folders,
      "POST /v1/documents": () => (++uploads === 2 ? new Refused(413, "validation", { maxBytes: 1024 ** 2 * 50 }) : { id: "d1" }),
      "POST /v1/profile-cards": { id: "c1" },
      "POST /v1/smart-folders": { id: "s1" },
      "POST /v1/mistakes": { id: "m1" },
    });
    open("/", server, store);
    expect(within(await screen.findByRole("region", { name: "2 documents are only in this browser" })).getAllByRole("listitem").map((x) => x.textContent)).toEqual([
      "2 documents",
      "1 data card",
      "1 smart folder",
      "2 questions of the mistake book",
    ]);
    await user.click(screen.getByRole("button", { name: "Move to the server" }));
    expect(await screen.findByText("The rest is on docs.example.org now")).toBeTruthy();
    expect(server.of("POST /v1/profile-cards").map((c) => c.body)).toMatchObject([{ displayName: "Ann Lee", values: [{ sourceDocumentId: "d1" }] }]);
    expect(server.of("POST /v1/mistakes").map((c) => c.body)).toMatchObject([{ documentId: "d1", status: "new", step: 0 }]);
    // The other one stays, with the question that stands on it.
    const rest = await screen.findByRole("region", { name: "One document is only in this browser" });
    expect(within(rest).getByText("The server didn't take this. It is still in this browser.")).toBeTruthy();
    expect(within(rest).getByText("Big scan").parentElement!.textContent).toMatch(/The server takes up to 5\d/);
    expect(within(rest).getByText("1 question of the mistake book")).toBeTruthy();
  });

  it("takes the filing rules along, behind those of the server and into the folders there", async () => {
    const user = userEvent.setup();
    const rule = (id: string, vendor: string, to: string): FilingRule => ({ id, name: vendor, order: 0, enabled: true, match: "all", conditions: [{ field: "party", op: "contains", value: vendor }], action: { moveToFolderId: to } });
    const store = await usedBrowser(["Lease"], async (library) => {
      const [inbox, shop] = [(await library.listFolders()).find((f) => f.systemKey === "inbox")!, await library.createFolder({ name: "Shopping", parentId: null })];
      await library.saveRules([rule("same", "Uber", inbox.id), rule("mine", "Costco", shop.id)]);
    });
    const server = fakeServer({
      ...folders,
      "POST /v1/documents": { id: "d1" },
      "POST /v1/folders": ({ body }) => ({ ...(body as object), id: "shop", libraryId: "lib-me", path: "Shopping" }),
      "GET /v1/rules": [rule("theirs", "Uber", "in")],
    });
    open("/", server, store);
    await user.click(await screen.findByRole("button", { name: "Move to the server" }));
    expect(await screen.findByText("All of it is on docs.example.org now")).toBeTruthy();
    const [sent] = server.of("PUT /v1/rules");
    expect((sent!.body as unknown as FilingRule[]).map((r) => [r.id, r.order, r.action.moveToFolderId])).toEqual([["theirs", 0, "in"], ["mine", 1, "shop"]]);
    expect(await store.get("meta", "rules")).toEqual([]);
  });

  it("asks also where there is no document, only a search that somebody has saved", async () => {
    const user = userEvent.setup();
    const server = fakeServer({ ...folders, "POST /v1/smart-folders": { id: "s1" } });
    open("/", server, await usedBrowser([], (library) => library.createSmartFolder({ name: "Coffee", query: "coffee" })));
    await user.click(within(await screen.findByRole("region", { name: "Something is only in this browser" })).getByRole("button", { name: "Move to the server" }));
    expect(await screen.findByText("All of it is on docs.example.org now")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Something is only in this browser")).toBeNull());
  });

  it("says nothing where the browser only has the samples, or was never used without an account", async () => {
    for (const store of [await usedBrowser([]), new MemoryStore()]) {
      const { unmount } = open("/settings/storage", fakeServer(folders), store);
      await screen.findByText("Export");
      await new Promise((r) => setTimeout(r, 50));
      expect(screen.queryByRole("button", { name: "Move to the server" })).toBeNull();
      // Nor is a library made for nobody.
      if ((await store.getAll("documents")).length === 0) expect(await store.getAll("folders")).toEqual([]);
      unmount();
    }
  });
});
