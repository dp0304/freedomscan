import { describe, expect, it } from "vitest";
import { docTypeLabel } from "@freedomscan/i18n";
import type { Field } from "@freedomscan/schema";
import { callTool, executeProposal, maskOf } from "../src/index.ts";
import { ctx, grant, setup, text } from "./fixtures.ts";

/** What an AI outside the sensitive folders can find out about a number that is masked for it. */

const S = (r: { structuredContent?: unknown }) => r.structuredContent as Record<string, any>;
const NUMBER = "4417382905";
const field = (key: string, value: Field["value"]): Field => ({ key, value, confidence: 1 });

function withBill(more: { title?: string; text?: string; fields?: Field[]; tags?: string[] } = {}) {
  const all = setup();
  const bill = all.dataSource.documents.get("d_bill")!;
  bill.summary.title = more.title ?? "Water bill";
  bill.summary.tags = more.tags ?? [];
  bill.pages = [{ page: 1, text: more.text ?? `Waterworks. Account ${NUMBER}. Amount due 120.50` }];
  bill.fields = more.fields ?? [field("accountNumber", NUMBER), field("amount", 120.5)];
  const reads = ctx(grant({ f_home: "read" }));
  const writes = ctx(grant({ f_home: "write", f_bank: "write" }));
  const look = async (c = reads) => S(await callTool(c, all.opts, "get_document", { id: "d_bill" }));
  const find = async (input: object, c = reads) => S(await callTool(c, all.opts, "search_documents", input)).results.map((r: { id: string }) => r.id) as string[];
  return { ...all, bill, reads, writes, look, find };
}

describe("a masked number", () => {
  it("is not found digit by digit, nor by a condition", async () => {
    const { find } = withBill();
    expect(await find({ query: "waterworks" })).toEqual(["d_bill"]);
    // The last four are what it sees anyway.
    expect(await find({ query: "2905" })).toEqual(["d_bill"]);
    for (let d = 0; d <= 9; d++) expect(await find({ query: `${d}2905` })).toEqual([]);
    for (const query of [NUMBER, "4417", "44"]) expect(await find({ query })).toEqual([]);
    const by = (op: string, value: string) => find({ query: "", fields: [{ key: "accountNumber", op, value }] });
    expect(await by("=", NUMBER)).toEqual([]);
    expect(await by("~", "4417")).toEqual([]);
    // Neither does a wrong guess look like another answer than a right one.
    expect(await by("!=", NUMBER)).toEqual(await by("!=", "1111111111"));
    expect(await find({ query: "", fields: [{ key: "amount", op: ">", value: 100 }] })).toEqual(["d_bill"]);
  });

  it("is hidden however it is written, and wherever", async () => {
    const eastern = [...NUMBER].map((d) => String.fromCodePoint(0x660 + Number(d))).join("");
    const wide = [...NUMBER].map((d) => String.fromCodePoint(0xff10 + Number(d))).join("");
    const forms = [NUMBER, "4417-382-905", "4417 3829 05", "4417.3829.05", "44 17 / 38 29 / 05", wide, eastern];
    const { look, find } = withBill({
      title: `Water ${NUMBER}`,
      tags: ["home", `no ${NUMBER}`],
      text: forms.join("\n"),
      fields: [field("accountNumber", "4417 3829 05"), field("notes", `customer ${NUMBER}`)],
    });
    const seen = await look();
    expect(seen.title).toBe("Water •••• 2905");
    expect(seen.tags).toEqual(["home", "no •••• 2905"]);
    expect(seen.fields.map((f: Field) => f.value)).toEqual(["•••• 2905", "customer •••• 2905"]);
    expect(seen.text.match(/•••• 2905/g)!.length).toBeGreaterThanOrEqual(forms.length + 1);
    for (const x of forms) expect(JSON.stringify(seen)).not.toContain(x);
    for (const query of ["4417", wide.slice(0, 4), eastern]) expect(await find({ query })).toEqual([]);
  });

  it("does not take other numbers with it", () => {
    const mask = maskOf("bill", [field("accountNumber", "12345")])!;
    // Five digits with a dot between them are an amount or a day.
    expect(mask.text("12.345 12345 12-345 123456 98.12")).toBe("12.345 •••• 2345 •••• 2345 •••• 23456 98.12");
    expect(maskOf("receipt", [field("total", 9.75)])).toBeNull();
    // Too short to look for: only its own field says •••• for it.
    const short = maskOf("bill", [field("accountNumber", "12")])!;
    expect(short.text("Room 12, 12 May")).toBe("Room 12, 12 May");
    expect(short.fields([field("accountNumber", "12"), field("amount", 12)]).map((f) => f.value)).toEqual(["••••", 12]);
  });

  it("does not stand in the title of a search result or of a reminder", async () => {
    const { dataSource, opts, reads } = withBill({ title: `Water ${NUMBER}` });
    dataSource.reminders.find((r) => r.id === "r_bill")!.title = `Pay ${NUMBER}`;
    const hit = S(await callTool(reads, opts, "search_documents", { query: "water" })).results[0];
    expect(hit.title).toBe("Water •••• 2905");
    expect(await callTool(reads, opts, "search_documents", { query: "4417" }).then(S)).toEqual({ results: [] });
    const due = S(await callTool(reads, opts, "list_reminders", {})).reminders.find((r: { documentId: string }) => r.documentId === "d_bill");
    expect(due).toMatchObject({ title: "Pay •••• 2905", documentTitle: "Water •••• 2905" });
    // With titles alone, too.
    const titles = ctx(grant({ f_home: "titles" }));
    expect(S(await callTool(titles, opts, "search_documents", { query: "water" })).results[0].title).toBe("Water •••• 2905");
    expect(S(await callTool(titles, opts, "search_documents", { query: "4417" })).results).toEqual([]);
  });

  it("shows, and is found, where the user has opened the sensitive folder", async () => {
    const { bill, dataSource, find, look } = withBill();
    bill.summary.folderId = "f_bank";
    bill.summary.folderPath = "Finance/Bank";
    dataSource.documents.set("d_bill", bill);
    const opened = ctx(grant({ f_bank: "read" }));
    expect((await look(opened)).text).toContain(NUMBER);
    expect(await find({ query: "44173" }, opened)).toEqual(["d_bill"]);
  });
});

describe("a yes is needed even with full access", () => {
  const pending = (r: { structuredContent?: unknown }) => expect(S(r).status).toBe("pending_confirmation");

  it("to change a value the AI can't see; and it stays hidden when it is gone from the data", async () => {
    const { opts, writes, notifier, look, bill, find, dataSource } = withBill();
    const cut = await callTool(writes, opts, "apply_edit", { documentId: "d_bill", action: { kind: "set_fields", fields: { accountNumber: null } } });
    pending(cut);
    expect(text(cut)).toMatch(/masked for this AI/);
    expect(bill.fields).toHaveLength(2);
    // The person reads the new number in full, the old one as the AI knows it.
    await callTool(writes, opts, "apply_edit", { documentId: "d_bill", action: { kind: "set_fields", fields: { accountNumber: "4417382906" } } });
    expect(notifier.sent.at(-1)!.diff).toEqual([{ label: expect.any(String), before: "•••• 2905", after: "4417382906" }]);

    await executeProposal(dataSource, writes, dataSource.proposals.get(S(cut).proposalId)!);
    const after = await look(writes);
    expect(after.fields.map((f: Field) => f.key)).toEqual(["amount"]);
    expect(after.text).toContain("Account •••• 2905");
    expect(after.pdfUrl).toBeUndefined();
    expect(await find({ query: "4417" }, writes)).toEqual([]);
    // Other values it changes as before.
    expect(S(await callTool(writes, opts, "apply_edit", { documentId: "d_bill", action: { kind: "set_fields", fields: { amount: 12 } } })).status).toBe("applied");
  });

  it("to move a paper into or out of a sensitive folder", async () => {
    const { opts, writes, bill } = withBill();
    const move = (folderId: string) => callTool(writes, opts, "apply_edit", { documentId: "d_bill", action: { kind: "move", folderId } });
    pending(await move("f_bank"));
    expect(bill.summary.folderId).toBe("f_bills");
    expect(S(await move("f_home")).status).toBe("applied");
  });

  it("to fetch something from an address: the address could carry words out", async () => {
    const { opts, writes, notifier, dataSource } = withBill();
    const before = dataSource.documents.size;
    pending(await callTool(writes, opts, "save_document", { title: "Copy", folderId: "f_home", sourceUrl: "https://example.com/?q=waterworks" }));
    expect(dataSource.documents.size).toBe(before);
    expect(notifier.sent[0]!.diff.map((d) => d.after)).toContain("https://example.com/?q=waterworks");
    expect(S(await callTool(writes, opts, "save_document", { title: "Note", folderId: "f_home", content: "Hello" })).status).toBe("applied");
  });

  it("for a share link, which names every paper with its kind and place", async () => {
    const { opts, notifier } = withBill({ title: "Water\nbill" });
    const c = ctx(grant({ f_home: "read" }, { shareLinks: true }));
    pending(await callTool(c, opts, "create_share_link", { documentIds: ["d_receipt", "d_bill"] }));
    expect(notifier.sent[0]!.diff[0]!.after).toBe(`Coffee receipt · ${docTypeLabel("receipt", "en")} · Home\nWater bill · ${docTypeLabel("bill", "en")} · Home/Bills`);
  });

  it("for a form; filled in, this AI can't open it any more", async () => {
    const { opts, dataSource } = withBill();
    const c = ctx(grant({ f_home: "write" }, { profileCards: true }));
    const asked = await callTool(c, opts, "fill_form", { documentId: "d_receipt", profileCardId: "pc_anna" });
    pending(asked);
    expect(text(asked)).toMatch(/can then no longer open it/);
    await executeProposal(dataSource, c, dataSource.proposals.get(S(asked).proposalId)!);
    expect(dataSource.documents.get("d_receipt")!.summary.sensitivity).toBe("sensitive");
    expect(text(await callTool(c, opts, "get_document", { id: "d_receipt" }))).toMatch(/not found/);
  });
});
