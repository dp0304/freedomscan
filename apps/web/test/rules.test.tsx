import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { folderLabel } from "@freedomscan/i18n/core";
import type { DefaultFolderKey, DocumentType, Field, FilingRule } from "@freedomscan/schema";
import { ApiClient } from "../src/api/client.ts";
import { ApiDataSource } from "../src/data/api-source.ts";
import { forgetHabits, visitHabits } from "../src/data/habits.ts";
import { LocalDataSource } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import type { CreateDocumentInput } from "../src/data/types.ts";
import { ruleAt, ruledBy } from "../src/features/rules/apply.ts";
import { noticeMove } from "../src/features/rules/moves.ts";
import { filingOf, standingOf, trialOf, withDraft, type Trial } from "../src/features/rules/standing.ts";
import { applyTrials } from "../src/features/rules/trial.ts";
import { saveDocument } from "../src/features/upload/ingest.ts";
import { pdfFile, renderApp, samplePdf } from "./helpers.tsx";
import { fakeServer, Refused } from "./server.ts";

const labels = { folderKey: (key: DefaultFolderKey) => folderLabel(key, "en"), docType: (type: DocumentType) => type };
const field = (key: string, value: Field["value"]): Field => ({ key, value, confidence: 0.95 });

/** A library of its own without the samples. */
async function library() {
  const store = new MemoryStore();
  const ds = new LocalDataSource({ store, locale: "en", labels, seedSamples: false, uses: ["work", "household"] });
  await ds.init();
  const folder = async (key: DefaultFolderKey) => (await ds.defaultFolder(key, 2026)).id;
  const input = async (vendor: string, more: Partial<CreateDocumentInput> = {}): Promise<CreateDocumentInput> => ({
    file: new Blob([samplePdf([vendor]) as Uint8Array<ArrayBuffer>], { type: "application/pdf" }),
    fileName: `${vendor}.pdf`,
    title: `${vendor} receipt`,
    type: "receipt",
    folderId: await folder("finance_receipts"),
    pages: 1,
    fields: [field("vendor", vendor), field("total", 25)],
    source: { kind: "upload" },
    ...more,
  });
  /** As if somebody had chosen where it goes. */
  const add = async (vendor: string, more: Partial<CreateDocumentInput> = {}) => ds.createDocument({ ...(await input(vendor, more)), filed: true });
  const names = async () => {
    const at = new Map((await ds.listFolders()).map((f) => [f.id, f.name]));
    return (await ds.allDocuments()).map((d) => `${d.title}: ${at.get(d.folderId)}`).sort();
  };
  return { store, ds, folder, input, add, names };
}
type Library = Awaited<ReturnType<typeof library>>;

const rule = (id: string, vendor: string, to: string, more: Partial<FilingRule> = {}): FilingRule => ({
  id,
  name: vendor,
  order: 0,
  enabled: true,
  match: "all",
  conditions: [{ field: "type", op: "eq", value: "receipt" }, { field: "party", op: "contains", value: vendor }],
  action: { moveToFolderId: to },
  ...more,
});

describe("filing rules of the library in this browser", () => {
  it("decide where a new document goes, but not over somebody who has chosen", async () => {
    const { ds, folder, input } = await library();
    const home = await folder("home");
    await ds.saveRules([rule("a", "Costco", home, { action: { moveToFolderId: home, addTags: ["groceries"] } })]);
    const ruled = await ds.createDocument(await input("COSTCO WHOLESALE #481"));
    expect([ruled.folderPath, ruled.tags]).toEqual(["Housing", ["groceries"]]);
    const chosen = await ds.createDocument({ ...(await input("Costco")), filed: true });
    expect([chosen.folderPath, chosen.tags]).toEqual(["Finance/Receipts", []]);
    expect((await ds.createDocument(await input("Suberg"))).folderPath).toBe("Finance/Receipts");
  });

  it("are asked when something is added, and the note can say so", async () => {
    const { ds, folder, input } = await library();
    const home = await folder("home");
    await ds.saveRules([rule("a", "Costco", home)]);
    const receipts = (await ds.listFolders()).find((f) => f.systemKey === "finance_receipts")!;
    const save = async (vendor: string, chosen: boolean) => saveDocument(ds, { ...(await input(vendor)), place: { folder: receipts, ...(chosen ? { chosen } : {}) } }, "text");
    const saved = await save("Costco", false);
    expect([saved.folderPath, saved.rule?.id]).toEqual(["Housing", "a"]);
    // As long as it lies there nobody has put it there by hand.
    await vi.waitFor(async () => expect((await ds.habits.get()).ruled).toEqual({ [saved.id]: home }));
    const mine = await save("Costco", true);
    expect([mine.folderPath, mine.rule]).toEqual(["Finance/Receipts", undefined]);
    expect((await save("Bakery", false)).rule).toBeUndefined();
  });

  it("lose no papers with their folder: the rule stays, switched off, and waits for another one", async () => {
    const { ds, add, names } = await library();
    const shop = await ds.createFolder({ name: "Shopping", parentId: null });
    await ds.saveRules([rule("a", "Costco", shop.id), rule("b", "Uber", shop.id, { action: { moveToFolderId: shop.id, addTags: ["expenses"] } })]);
    await add("Costco", { folderId: shop.id });
    await ds.deleteFolder(shop.id);
    expect(await names()).toEqual(["Costco receipt: Inbox"]);
    expect((await ds.listRules()).map((r) => [r.id, r.enabled, r.action])).toEqual([
      ["a", false, {}],
      ["b", true, { addTags: ["expenses"] }],
    ]);
  });
});

describe("what a rule means for the papers that are there", () => {
  it("counts them by the first rule that fits, and leaves alone what somebody put there", async () => {
    const { ds, folder, add } = await library();
    const [home, work] = [await folder("home"), await folder("work")];
    const uber = await add("Uber");
    await add("Uber");
    const placed = await add("Costco", { folderId: work });
    await add("Costco");
    await ds.saveRules([rule("cheap", "Uber", home), rule("all", "Uber|Costco", home), rule("late", "Uber", work), rule("off", "Costco", home, { enabled: false })]);
    const filing = await filingOf(ds);
    const at = standingOf(filing);
    expect(at.get("cheap")).toEqual({ fits: 2, open: 2, above: 0 });
    // Of the two from Costco one lies in Work: that is not where the app puts receipts.
    expect(at.get("all")).toEqual({ fits: 2, open: 1, above: 0 });
    expect(at.get("late")).toEqual({ fits: 0, open: 0, above: 2 });
    expect(at.get("off")).toEqual({ fits: 2, open: 0, above: 0 });
    expect(trialOf("all", filing).map((x) => [x.doc.id === placed.id, x.hand])).toEqual(expect.arrayContaining([[true, true], [false, false]]));
    expect(trialOf("cheap", filing).map((x) => x.doc.id)).toContain(uber.id);
    // A rule that is only being written stands where it would go: before those that ask for less.
    const draft = rule("new", "Uber", work, { conditions: [...rule("x", "Uber", work).conditions, { field: "amount", op: "eq", value: "20.." }] });
    expect(withDraft(await ds.listRules(), draft).map((r) => r.id)).toEqual(["new", "cheap", "all", "late", "off"]);
  });

  it("asks the next rule when the folder of one is out of reach, and says that it is switched off", async () => {
    const { ds, folder, input } = await library();
    const home = await folder("home");
    // (somebody has left the family: the rule is still there, the folder isn't)
    vi.spyOn(ds, "listRules").mockResolvedValue([rule("theirs", "Uber", "gone"), rule("mine", "Uber", home, { order: 1 })]);
    expect((await ruledBy(ds, await input("Uber")))?.rule.id).toBe("mine");
    const doc = await ds.createDocument({ ...(await input("Uber")), filed: true });
    const filing = await filingOf(ds);
    const at = standingOf(filing);
    expect(at.get("theirs")).toEqual({ fits: 1, open: 0, above: 0 });
    expect(at.get("mine")).toEqual({ fits: 1, open: 1, above: 0 });
    expect(trialOf("mine", filing).map((x) => x.doc.id)).toEqual([doc.id]);
  });

  it("files them, and puts them back exactly as they were", async () => {
    const { ds, folder, add, names } = await library();
    const home = await folder("home");
    await add("Costco");
    await add("Costco", { tags: ["groceries"] });
    const mine = await add("Costco", { folderId: await folder("work") });
    await ds.habits.change((h) => ({ ...h, hand: [mine.id] }));
    await ds.saveRules([rule("a", "Costco", home, { action: { moveToFolderId: home, addTags: ["groceries"] } })]);
    const [before, habits] = [await names(), await ds.habits.get()];
    const trials = trialOf("a", await filingOf(ds));
    expect(trials.filter((x) => x.hand).map((x) => x.doc.id)).toEqual([mine.id]);
    const { done, failed, undo } = await applyTrials(ds, trials);
    expect([done, failed]).toEqual([3, 0]);
    expect(await names()).toEqual(Array(3).fill("Costco receipt: Housing"));
    // Nothing is left to do, and none of them counts as placed by hand.
    expect(trialOf("a", await filingOf(ds))).toEqual([]);
    expect((await ds.habits.get()).hand).toEqual([]);
    await undo();
    expect(await names()).toEqual(before);
    expect((await ds.allDocuments()).map((d) => d.tags.length).sort()).toEqual([0, 0, 1]);
    expect(await ds.habits.get()).toEqual(habits);
  });

  it("says about a document which rule put it there, or that one could be made from it", async () => {
    const { ds, folder, add } = await library();
    const [home, work] = [await folder("home"), await folder("work")];
    await ds.saveRules([rule("a", "Costco", home), rule("words", "Costco", work, { conditions: [{ field: "text", op: "contains", value: "travel" }] })]);
    const at = async (vendor: string, more: Partial<CreateDocumentInput>) => ruleAt(ds, await add(vendor, more));
    expect((await at("Costco", { folderId: home }))?.has?.id).toBe("a");
    expect((await at("Bakery", { folderId: work, text: [{ page: 1, text: "Travel costs" }] }))?.has?.id).toBe("words");
    expect(await at("Costco", { folderId: work })).toEqual({ has: null });
    // Where the app puts them anyway there is nothing to say, nor about a paper that says nothing.
    expect(await at("Costco", {})).toBeNull();
    expect(await at("", { type: "other", folderId: work, fields: [] })).toBeNull();
  });
});

describe("the offer after papers were moved by hand", () => {
  const move = async ({ ds }: Library, docs: { id: string; type: DocumentType; sensitivity: "normal" | "sensitive" }[], to: string) => {
    for (const d of docs) await ds.updateDocument(d.id, { folderId: to });
    return noticeMove(ds, docs, to);
  };

  it("comes with the third one of a sender, and never for what is sensitive", async () => {
    const lib = await library();
    const home = await lib.folder("home");
    const three = [await lib.add("Costco"), await lib.add("COSTCO WHOLESALE"), await lib.add("好市多")];
    expect((await move(lib, three.slice(0, 2), home)).proposal).toBeNull();
    const { proposal, forget } = await move(lib, three.slice(2), home);
    expect(proposal?.rule.conditions).toContainEqual({ field: "party", op: "contains", value: "好市多" });
    // The move was taken back: so is what was remembered of it.
    await forget();
    expect((await lib.ds.habits.get()).moves).toHaveLength(2);
    const passports = [1, 2, 3].map(() => lib.add("Passport office", { type: "passport", sensitivity: "sensitive" }));
    expect((await move(lib, await Promise.all(passports), home)).proposal).toBeNull();
    expect(JSON.stringify(await lib.ds.habits.get())).not.toContain("Passport");
  });

  /** The receipts of the library, all of them moved to Housing on the screen. */
  async function moveAll(user: ReturnType<typeof userEvent.setup>) {
    fireEvent.click((await screen.findAllByRole("checkbox", { name: /^Select / }))[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Select all" }));
    await user.click(screen.getByRole("button", { name: "Move to…" }));
    const dialog = await screen.findByRole("dialog", { name: /^Move \d/ });
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Folder" }), "Housing");
    await user.click(within(dialog).getByRole("button", { name: "Move" }));
  }

  it("asks in passing, and one press makes the rule", async () => {
    const user = userEvent.setup();
    const lib = await library();
    for (const vendor of ["Costco", "Costco", "COSTCO WHOLESALE"]) await lib.add(vendor);
    renderApp("/documents", { store: lib.store });
    await moveAll(user);
    const offer = (await screen.findByText("Put every receipt from Costco in Housing from now on?")).closest("li")!;
    // (the way back of the move stands beside it)
    expect(screen.getByText("Moved 3 documents to Housing")).toBeTruthy();
    await user.click(within(offer).getByRole("button", { name: "Yes" }));
    await user.click(within((await screen.findByText(/^Done from now on/)).closest("li")!).getByRole("button", { name: "Show rule" }));
    expect(await screen.findByRole("button", { name: "Receipt from Costco" })).toBeTruthy();
    expect((await lib.ds.listRules()).map((r) => [r.enabled, r.name])).toEqual([[true, "Receipt from Costco"]]);
    expect((await lib.ds.createDocument(await lib.input("Costco"))).folderPath).toBe("Housing");
  });

  it("is over with the move, and with “No thanks” for good", async () => {
    const user = userEvent.setup();
    const lib = await library();
    for (const vendor of ["Costco", "Costco", "Costco"]) await lib.add(vendor);
    renderApp("/documents", { store: lib.store });
    await moveAll(user);
    await screen.findByText(/^Put every receipt/);
    // (whoever doesn't answer is asked again after two more papers)
    await lib.add("Costco");
    await lib.add("Costco");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(screen.queryByText(/^Put every receipt/)).toBeNull());
    await waitFor(async () => expect((await lib.ds.habits.get()).moves).toEqual([]));
    expect(await screen.findAllByRole("checkbox", { name: /^Select / })).toHaveLength(5);
    await moveAll(user);
    await user.click(within((await screen.findByText(/^Put every receipt/)).closest("li")!).getByRole("button", { name: "No thanks" }));
    await waitFor(async () => expect((await lib.ds.habits.get()).no).toHaveLength(1));
    expect(await lib.ds.listRules()).toEqual([]);
    const { proposal } = await noticeMove(lib.ds, [await lib.add("Costco"), await lib.add("Costco"), await lib.add("Costco")], await lib.folder("home"));
    expect(proposal).toBeNull();
  });
});

describe("the page of the rules", () => {
  it("starts with examples from the user's own papers", async () => {
    const user = userEvent.setup();
    const lib = await library();
    for (let i = 0; i < 3; i++) await lib.add("Costco");
    renderApp("/settings/rules", { store: lib.store });
    expect(await screen.findByRole("heading", { name: "Papers that file themselves" })).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "Use: Receipt from Costco" }));
    const dialog = await screen.findByRole("dialog", { name: "New rule" });
    expect(await within(dialog).findByText("Fits 3 of your papers")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    // It says at once what it would do with the papers that are there.
    const saved = (await screen.findByText("Rule saved")).closest("li")!;
    await user.click(within(saved).getByRole("button", { name: "File 3 earlier papers, too" }));
    const trial = await screen.findByRole("dialog", { name: "File earlier papers" });
    await waitFor(() => expect(within(trial).getAllByRole("checkbox")).toHaveLength(3));
    fireEvent.click(within(trial).getAllByRole("checkbox")[0]!);
    await user.click(within(trial).getByRole("button", { name: "File 2 papers" }));
    expect(await screen.findByText("2 papers filed")).toBeTruthy();
    const [made] = await lib.ds.listRules();
    const inside = async () => (await lib.ds.listDocuments({ folderId: made!.action.moveToFolderId! })).items.length;
    expect(await inside()).toBe(2);
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect(await inside()).toBe(0));
  });

  it("makes one by hand, with the names that are on the papers", async () => {
    const user = userEvent.setup();
    const lib = await library();
    await lib.add("好市多", { fields: [field("vendor", "好市多"), field("total", 80)] });
    await lib.add("COSTCO WHOLESALE", { fields: [field("vendor", "COSTCO WHOLESALE"), field("total", 20)] });
    renderApp("/settings/rules", { store: lib.store });
    await user.click(await screen.findByRole("button", { name: "New rule" }));
    const dialog = await screen.findByRole("dialog", { name: "New rule" });
    const save = within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await user.click(await within(dialog).findByRole("button", { name: /^Receipt/ }));
    // By another spelling, and that one says why it is found.
    await user.type(within(dialog).getByRole("combobox", { name: "Shop or sender" }), "cost");
    expect(within(within(dialog).getByRole("listbox", { name: "Shop or sender" })).getAllByRole("option").map((o) => o.textContent)).toEqual(["好市多COSTCO WHOLESALE2", "Add “cost”"]);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(within(dialog).queryByRole("listbox")).toBeNull();
    expect(await within(dialog).findByText("Fits 2 of your papers")).toBeTruthy();
    expect(within(dialog).getByText("Now choose where they go")).toBeTruthy();
    await user.type(within(dialog).getByRole("textbox", { name: "At least" }), "50");
    expect(await within(dialog).findByText("Fits 1 of your papers")).toBeTruthy();
    await user.type(within(dialog).getByRole("textbox", { name: "At most" }), "30");
    expect(within(dialog).getByText("This is less than the lowest amount")).toBeTruthy();
    await user.clear(within(dialog).getByRole("textbox", { name: "At most" }));
    // A folder that is not there yet.
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Folder" }), "New folder…");
    expect(save.disabled).toBe(true);
    await user.type(within(dialog).getByRole("textbox", { name: "Folder name" }), "Groceries");
    await user.type(within(dialog).getByRole("combobox", { name: "Tags" }), "#food");
    await user.click(save);
    expect(await screen.findByRole("button", { name: "Receipt from 好市多, 50 or more" })).toBeTruthy();
    const [made] = await lib.ds.listRules();
    expect((await lib.ds.listFolders()).find((f) => f.id === made!.action.moveToFolderId)?.path).toBe("Groceries");
    expect(made!.action.addTags).toEqual(["food"]);
  });

  it("asks before it throws away what somebody has written", async () => {
    const user = userEvent.setup();
    const lib = await library();
    await lib.ds.saveRules([rule("a", "Costco", await lib.folder("home"))]);
    renderApp("/settings/rules", { store: lib.store });
    await user.click(await screen.findByRole("button", { name: "Receipt from Costco" }));
    const dialog = await screen.findByRole("dialog", { name: "Filing rule" });
    // Nothing changed: closed without a word.
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Filing rule" })).toBeNull());
    await user.click(screen.getByRole("button", { name: "Receipt from Costco" }));
    const again = await screen.findByRole("dialog", { name: "Filing rule" });
    await user.type(within(again).getByRole("combobox", { name: "Tags" }), "food{Enter}");
    fireEvent.keyDown(again, { key: "Escape" });
    expect((await within(again).findByRole("alert")).textContent).toBe("This rule isn’t saved yet.");
    await user.click(within(again).getByRole("button", { name: "Don’t save" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Filing rule" })).toBeNull());
    expect((await lib.ds.listRules())[0]!.action.addTags).toBeUndefined();
  });

  it("changes the order with the keyboard and the menu, switches one off, and brings a deleted one back", async () => {
    const user = userEvent.setup();
    const lib = await library();
    const home = await lib.folder("home");
    await lib.ds.saveRules([rule("a", "Costco", home), rule("b", "Uber", home), rule("c", "Bakery", home)]);
    renderApp("/settings/rules", { store: lib.store });
    const order = async () => (await lib.ds.listRules()).map((r) => r.id).join("");
    (await screen.findByRole("button", { name: /^Move: Receipt from Costco/ })).focus();
    await user.keyboard("{ArrowDown}");
    await waitFor(async () => expect(await order()).toBe("bac"));
    // The cursor goes with it, and it is said where it is now.
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Move: Receipt from Costco/));
    expect(screen.getByText("Now number 2 of 3")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "More for: Receipt from Bakery" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move up" }));
    await waitFor(async () => expect(await order()).toBe("bca"));
    await user.click(screen.getByRole("switch", { name: /Uber/ }));
    await waitFor(async () => expect((await lib.ds.listRules())[0]!.enabled).toBe(false));
    await user.click(screen.getByRole("button", { name: "More for: Receipt from Bakery" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete rule" }));
    await waitFor(async () => expect(await order()).toBe("ba"));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(async () => expect(await order()).toBe("bca"));
  });

  it("opens with a rule, or with a new one from a document", async () => {
    const lib = await library();
    const work = await lib.folder("work");
    await lib.ds.saveRules([rule("a", "Costco", await lib.folder("home"))]);
    const doc = await lib.add("Uber", { folderId: work });
    const first = renderApp("/settings/rules?edit=a", { store: lib.store });
    expect(await screen.findByRole("dialog", { name: "Filing rule" })).toBeTruthy();
    first.unmount();
    renderApp(`/d/${doc.id}`, { store: lib.store });
    fireEvent.click(await screen.findByRole("link", { name: "Always file papers like this here…" }));
    const dialog = await screen.findByRole("dialog", { name: "New rule" });
    expect(within(dialog).getByText("Receipt from Uber")).toBeTruthy();
    expect((within(dialog).getByRole("combobox", { name: "Folder" }) as HTMLSelectElement).value).toBe(work);
  });
});

describe("a paper that a rule files", () => {
  it("says so in the note after it was added, and leads to the rule", async () => {
    const user = userEvent.setup();
    const lib = await library();
    await lib.ds.saveRules([rule("a", "Costco", await lib.folder("home"))]);
    renderApp("/documents", { store: lib.store, prefs: { readText: false } });
    const add = async (name: string, lines: string[]) => {
      await user.click((await screen.findAllByRole("button", { name: "Upload" }))[0]!);
      await user.upload(await screen.findByTestId("upload-input"), [pdfFile(name, samplePdf(lines))]);
      await user.click(screen.getByRole("button", { name: "Save" }));
    };
    await add("scan.pdf", ["COSTCO WHOLESALE #481", "Date: 2026-03-14", "SUBTOTAL 80.00", "TAX 3.20", "TOTAL 83.20", "VISA ****1234"]);
    const note = (await screen.findByText(/^Saved to Housing by your rule\. Some details need a quick look/)).closest("li")!;
    expect(within(note).getByRole("button", { name: "Open" })).toBeTruthy();
    await user.click(within(note).getByRole("button", { name: "Show rule" }));
    expect(await screen.findByRole("dialog", { name: "Filing rule" })).toBeTruthy();
    expect((await lib.ds.allDocuments()).map((d) => [d.type, d.folderPath])).toEqual([["receipt", "Housing"]]);
  });
});

describe("filing rules of a server", () => {
  const source = (answers: Parameters<typeof fakeServer>[0] = {}) => {
    const server = fakeServer(answers);
    return { ...server, ds: new ApiDataSource(new ApiClient({ baseUrl: "https://docs.example.org", fetch: server.fetchImpl })) };
  };

  /** Three hundred papers, every third one from Uber. */
  const papers = Array.from({ length: 300 }, (_, i) => ({ id: `d${i}`, libraryId: "l", folderId: "f", folderPath: "Finance", title: i % 3 ? "Costco" : "Uber", type: "receipt", documentDate: null, capturedAt: new Date(Date.UTC(2026, 11, 24) - i * 86_400_000).toISOString(), pages: 1, sensitivity: "normal", tags: [], needsReview: false, versionNumber: 1 }));
  const list = { "GET /v1/documents": { items: papers, nextCursor: null, total: papers.length } };
  const fit = (r: FilingRule) => papers.filter((d) => d.title === r.name);

  it("are saved in their order, and what they fit is asked once for all of them", async () => {
    const { ds, of } = source({ ...list, "GET /v1/rules": [rule("b", "Uber", "f", { order: 1 }), rule("a", "Costco", "f")], "POST /v1/rules/matches": ({ body }) => ({ matches: (body as { rules: FilingRule[] }).rules.map((r) => fit(r).map((d) => d.id)) }) });
    expect((await ds.listRules()).map((r) => r.id)).toEqual(["a", "b"]);
    await ds.saveRules([rule("b", "Uber", "f", { order: 7 }), rule("a", "Costco", "f")]);
    expect((of("PUT /v1/rules")[0]!.body as unknown as FilingRule[]).map((r) => [r.id, r.order])).toEqual([["b", 0], ["a", 1]]);
    // One that asks for the same as another is no second question.
    const [costco, uber, again] = await ds.matchRules([rule("a", "Costco", "f"), rule("b", "Uber", "f"), rule("c", "Costco", "g")]);
    expect([costco!.length, uber!.length, again!.length]).toEqual([200, 100, 200]);
    expect(uber![1]).toMatchObject({ id: "d3", title: "Uber" });
    expect((of("POST /v1/rules/matches")[0]!.body as { rules: FilingRule[] }).rules).toHaveLength(2);
    await ds.matchRules([rule("a", "Costco", "elsewhere")]);
    expect(of("POST /v1/rules/matches")).toHaveLength(1);
  });

  it("are looked up one by one on an older server, and again after an answer that failed", async () => {
    let down = true;
    const { ds, of } = source({
      ...list,
      "POST /v1/rules/matches": () => (down ? new Refused(500, "internal") : new Refused(404, "not_found")),
      "POST /v1/rules/dry-run": ({ body }) => ({ matches: fit((body as { rule: FilingRule }).rule) }),
    });
    const both = [rule("a", "Costco", "f"), rule("b", "Uber", "f")];
    await expect(ds.matchRules(both)).rejects.toMatchObject({ status: 500 });
    down = false;
    expect((await ds.matchRules(both)).map((docs) => docs.length)).toEqual([200, 100]);
    expect(of("POST /v1/rules/dry-run")).toHaveLength(2);
  });

  it("say how far they are while they file hundreds of papers", async () => {
    const { ds, of } = source({ "POST /v1/documents/batch": ({ body }) => ({ ok: (body as { ids: string[] }).ids.length, failed: [] }) });
    // The last fifty lie there already and only get the tag.
    const trials = papers.slice(0, 250).map((doc, i) => ({ doc, to: i < 200 ? "g" : null, tags: ["x"], hand: false })) as unknown as Trial[];
    const heard: number[] = [];
    expect(await applyTrials(ds, trials, (n) => heard.push(n))).toMatchObject({ done: 250, failed: 0 });
    expect(heard).toEqual([55, 111, 166, 222, 250]);
    expect(of("POST /v1/documents/batch").map((c) => (c.body as { ids: string[] }).ids.length)).toEqual([100, 100, 100, 100, 50]);
  });

  it("leave alone what was filed here already", async () => {
    const { ds, of } = source({ "POST /v1/documents": { id: "d" } });
    const lib = await library();
    await ds.createDocument({ ...(await lib.input("Costco")), filed: true });
    await ds.createDocument(await lib.input("Costco"));
    expect(of("POST /v1/documents").map((c) => (c.body as FormData).get("applyRules"))).toEqual(["false", "true"]);
  });

  it("are forgotten with whom somebody has moved papers for when they sign out", async () => {
    const note = { id: "d", type: "receipt" as const, sender: "Costco", to: "f", at: "2026-12-25T00:00:00.000Z" };
    const habits = visitHabits();
    await habits.change((h) => ({ ...h, moves: [note] }));
    expect((await visitHabits().get()).moves).toHaveLength(1);
    await act(forgetHabits);
    expect((await visitHabits().get()).moves).toEqual([]);
    // What was still being written when they left stays away, too.
    await habits.change((h) => ({ ...h, moves: [note] }));
    expect((await visitHabits().get()).moves).toEqual([]);
  });
});
