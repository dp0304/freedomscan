/**
 * The web app's own client on the real server: every method with what the screens send, through a `fetch` with a
 * browser's rules. The web's tests answer with a made-up API and the server's with requests written by hand; only
 * here do the two meet.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AiClient,
  AiGrant,
  AuditEvent,
  Device,
  DocumentDetail,
  DocumentSummary,
  Family,
  Folder,
  InboxLink,
  Mistake,
  Packet,
  ProfileCard,
  Reminder,
  ShareAccessEvent,
  ShareLink,
  SmartFolder,
  DocumentType,
  reminderSpec,
  type Field,
} from "@freedomscan/schema";
import { z } from "zod";
import type { ApiDataSource } from "../../../apps/web/src/data/api-source.ts";
import type { CreateDocumentInput } from "../../../apps/web/src/data/types.ts";
import { parseTextPart } from "../src/http/multipart.ts";
import { signInWeb, type BrowserOptions, type Web } from "./browser.ts";
import { makeEnv, metaFor, samplePdf, type TestEnv } from "./helpers.ts";

let env: TestEnv;
beforeEach(() => {
  env = makeEnv();
});
afterEach(() => env.close());

const signIn = (email?: string, o?: BrowserOptions & { baseUrl?: string }): Promise<Web> => signInWeb(env, email, o);

/** Checks an answer against the shared model: nothing missing, nothing that the model does not know. */
function as<T extends z.ZodType>(model: T, value: unknown): z.infer<T> {
  expect(model.parse(value)).toEqual(value);
  return value as z.infer<T>;
}

const pdfBlob = (lines: string[] = ["Hello"]) => new Blob([samplePdf(lines) as Uint8Array<ArrayBuffer>], { type: "application/pdf" });

const inboxOf = async (data: ApiDataSource) => (await data.listFolders()).find((f) => f.systemKey === "inbox")!;

/** What `prepareDocument` (features/upload/ingest.ts) makes of a photographed receipt. */
const receipt = (folderId: string, over: Partial<CreateDocumentInput> = {}): CreateDocumentInput => ({
  file: pdfBlob(["Receipt"]),
  fileName: "全聯福利中心 收據 #1.pdf",
  title: "2026-12-20 全聯福利中心 收據",
  type: "receipt",
  folderId,
  pages: 1,
  fields: [
    { key: "vendor", value: "全聯福利中心", confidence: 0.94, page: 1, box: [0.1, 0.1, 0.5, 0.14] },
    { key: "date", value: "2026-12-20", confidence: 0.97, page: 1 },
    { key: "total", value: 355, currency: "TWD", confidence: 0.72, page: 1, needsReview: true },
    { key: "returnBy", value: "2027-01-19", confidence: 0.9 },
  ],
  tags: [],
  documentDate: "2026-12-20",
  sensitivity: "normal",
  typeConfidence: 0.93,
  language: "zh-Hant",
  needsReview: true,
  source: { kind: "upload", originalFileName: "全聯福利中心 收據 #1.jpg" },
  text: [{ page: 1, text: "全聯福利中心\n鮮乳 95\n合計 355" }],
  reminders: [{ kind: "return_by", fieldKey: "returnBy", dueDate: "2027-01-19", leadTimes: [{ days: 7 }, { days: 1 }], enabled: true, title: "2026-12-20 全聯福利中心 收據", nextFireAt: null }],
  ...over,
});

/** What "Save to documents" of a tool sends (features/tools/common.tsx). */
const toolOutput = (folderId: string, file = pdfBlob(["Merged"]), title = "合併後的文件"): CreateDocumentInput => ({
  file,
  fileName: `${title}.pdf`,
  title,
  type: "other",
  folderId,
  pages: 1,
  source: { kind: "upload", originalFileName: `${title}.pdf` },
  language: "zh-Hant",
});

describe("signing in", () => {
  it("with the code from the e-mail, stays signed in, and signs out", async () => {
    const web = await signIn();
    const me = await web.api.call("GET /v1/me");
    expect(me.account).toMatchObject({ id: web.accountId, email: "lin@example.com" });
    expect((await web.api.call("GET /v1/devices")).map((d) => as(Device, d))).toEqual([expect.objectContaining({ name: "Web", current: true })]);
    await web.api.call("POST /v1/auth/logout");
    await expect(web.data.listFolders()).rejects.toMatchObject({ status: 401, code: "unauthorized" });
    expect(web.signedOut()).toBe(1);
  });
});

describe("folders", () => {
  it("are listed, made, renamed, moved and marked sensitive", async () => {
    const { data } = await signIn();
    for (const f of await data.listFolders()) as(Folder, f);
    const trip = as(Folder, await data.createFolder({ name: "旅行 2027/日本", parentId: null, sensitive: false }));
    expect(trip.name).toBe("旅行 2027 日本");
    const tickets = as(Folder, await data.createFolder({ name: "機票", parentId: trip.id, sensitive: true }));
    expect(tickets).toMatchObject({ path: "旅行 2027 日本/機票", sensitive: true });
    expect(await data.updateFolder(tickets.id, { name: "機票與車票" })).toMatchObject({ path: "旅行 2027 日本/機票與車票" });
    expect(await data.updateFolder(tickets.id, { parentId: null })).toMatchObject({ parentId: null, path: "機票與車票" });
    await expect(data.createFolder({ name: "機票與車票", parentId: null })).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("adding documents", () => {
  it("takes a photographed receipt with everything the browser found out about it", async () => {
    const { data } = await signIn();
    const inbox = await inboxOf(data);
    const input = receipt(inbox.id);
    const doc = as(DocumentDetail, await data.createDocument(input));
    expect(doc).toMatchObject({
      title: input.title,
      type: "receipt",
      folderId: inbox.id,
      documentDate: "2026-12-20",
      capturedAt: "2026-12-21T10:00:00.000Z",
      pages: 1,
      language: "zh-Hant",
      typeConfidence: 0.93,
      needsReview: true,
      versionNumber: 1,
      source: input.source,
      fields: input.fields,
    });
    expect(doc.reminders).toEqual([expect.objectContaining({ kind: "return_by", dueDate: "2027-01-19", enabled: true, leadTimes: [{ days: 7 }, { days: 1 }] })]);
    expect(await data.getDocumentText(doc.id)).toEqual(input.text);
    expect((await data.search({ q: "鮮乳", semantic: false, limit: 50 })).hits.map((h) => h.document.id)).toEqual([doc.id]);
    expect(await data.listReminders(60)).toEqual([expect.objectContaining({ documentId: doc.id })]);
  });

  it("goes into the folder that was chosen, also a sensitive one", async () => {
    const { data } = await signIn();
    const health = await data.createFolder({ name: "健康", parentId: null, sensitive: true });
    const doc = await data.createDocument(receipt(health.id));
    expect(doc).toMatchObject({ folderId: health.id, folderPath: "健康", sensitivity: "sensitive" });
  });

  it("keeps the name of a version, for an exam that is saved with its blank copy", async () => {
    const { data } = await signIn();
    const doc = await data.createDocument(receipt((await inboxOf(data)).id, { type: "exam_paper", versionLabel: "原卷", tags: ["數學", "期末考"] }));
    expect(doc.versions).toEqual([expect.objectContaining({ number: 1, label: "原卷" })]);
    expect(doc.tags).toEqual(["數學", "期末考"]);
  });

  it("takes what a tool made", async () => {
    const { data } = await signIn();
    const doc = as(DocumentDetail, await data.createDocument(toolOutput((await inboxOf(data)).id)));
    expect(doc).toMatchObject({ title: "合併後的文件", type: "other", pages: 1 });
  });

  it("takes every kind of document", async () => {
    const { data } = await signIn();
    const inbox = await inboxOf(data);
    const kinds: DocumentType[] = ["id_card", "contract", "bank_statement", "notes", "other"];
    for (const type of kinds) expect((await data.createDocument(receipt(inbox.id, { type, fields: [], reminders: [], file: pdfBlob([type]) }))).type).toBe(type);
  });

  it("takes the same file twice, as two documents", async () => {
    const { data } = await signIn();
    const inbox = await inboxOf(data);
    const [a, b] = [await data.createDocument(receipt(inbox.id)), await data.createDocument(receipt(inbox.id))];
    expect(a.id).not.toBe(b.id);
    expect((await data.listDocuments({ limit: 1000 })).items).toHaveLength(2);
  });

  it("takes a copy of a document that it holds already: what comes out of a tool still says whose file it was", async () => {
    const { data } = await signIn();
    const inbox = await inboxOf(data);
    const doc = await data.createDocument(receipt(inbox.id));
    const stored = await data.getDocumentFile(doc.id);
    const copy = await data.createDocument(toolOutput(inbox.id, new Blob([stored as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), "收據的複本"));
    expect(copy.id).not.toBe(doc.id);
    expect(copy).toMatchObject({ title: "收據的複本", versionNumber: 1 });
    // And when the first one lies in the trash.
    await data.trashDocument(doc.id);
    expect((await data.createDocument(receipt(inbox.id, { file: new Blob([stored as Uint8Array<ArrayBuffer>], { type: "application/pdf" }) }))).id).not.toBe(doc.id);
  });

  it("takes a file that somebody else on the same server has, too", async () => {
    const mine = await signIn("lin@example.com");
    const theirs = await signIn("chen@example.com");
    const doc = await mine.data.createDocument(receipt((await inboxOf(mine.data)).id));
    const file = new Blob([(await mine.data.getDocumentFile(doc.id)) as Uint8Array<ArrayBuffer>], { type: "application/pdf" });
    expect(await theirs.data.createDocument(receipt((await inboxOf(theirs.data)).id, { file }))).toMatchObject({ title: doc.title });
  });

  it("says in a word why a file is refused", async () => {
    const { data } = await signIn();
    const inbox = await inboxOf(data);
    await expect(data.createDocument(receipt(inbox.id, { file: new Blob(["not a pdf"], { type: "application/pdf" }) }))).rejects.toMatchObject({ code: "validation" });
    await expect(data.createDocument(receipt(inbox.id, { file: new Blob([], { type: "application/pdf" }) }))).rejects.toMatchObject({ code: "validation" });
  });
});

describe("the list of documents", () => {
  it("is complete although the server hands out 200 at a time", async () => {
    const { data, accountId } = await signIn();
    const inbox = await inboxOf(data);
    const first = await data.createDocument(receipt(inbox.id));
    // 449 more rows like the first one: uploading as many would take the test a minute.
    const cols = env.deps.db.all<{ name: string }>("SELECT name FROM pragma_table_info('documents')").map((c) => c.name);
    env.deps.db.run(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 449)
       INSERT INTO documents (${cols.join(", ")}) SELECT ${cols.map((c) => (c === "id" ? "'copy' || i" : c === "title" ? "title || ' ' || i" : c)).join(", ")} FROM documents, n WHERE documents.id = ?`,
      first.id,
    );
    expect(accountId).toBeTruthy();
    const all = await data.listDocuments({ sort: "title", limit: 1000 });
    expect(all.items).toHaveLength(450);
    expect(new Set(all.items.map((d) => d.id)).size).toBe(450);
    expect(all.nextCursor).toBeNull();
    for (const d of all.items.slice(0, 5)) as(DocumentSummary, d);
    expect((await data.listDocuments({ needsReview: true, limit: 1000 })).items).toHaveLength(450);
    expect((await data.listDocuments({ sort: "captured_at", limit: 300 })).items).toHaveLength(300);
    expect((await data.listDocuments({ sort: "captured_at", limit: 6 })).items).toHaveLength(6);
    // "Select all" and move: more than the server takes at once.
    const trip = await data.createFolder({ name: "旅行", parentId: null });
    const ids = [...all.items.map((d) => d.id), ...Array.from({ length: 100 }, (_, i) => `gone${i}`)];
    const moved = await data.batch({ ids, action: "delete" });
    expect(moved.ok + moved.failed.length).toBe(550);
    expect(trip.id).toBeTruthy();
  }, 60_000);

  it("finds by folder with everything below it, by tag and by type", async () => {
    const { data } = await signIn();
    const inbox = await inboxOf(data);
    const trip = await data.createFolder({ name: "旅行", parentId: null });
    const japan = await data.createFolder({ name: "日本", parentId: trip.id });
    const a = await data.createDocument(receipt(trip.id, { title: "A" }));
    const b = await data.createDocument(receipt(japan.id, { title: "B", tags: ["京都"] }));
    await data.createDocument(receipt(inbox.id, { title: "C", type: "notes", fields: [] }));
    const ids = async (q: Parameters<ApiDataSource["listDocuments"]>[0]) => (await data.listDocuments({ sort: "title", limit: 1000, ...q })).items.map((d) => d.id);
    expect(await ids({ folderId: trip.id })).toEqual([a.id, b.id]);
    expect(await ids({ folderId: japan.id })).toEqual([b.id]);
    expect(await ids({ tag: "京都" })).toEqual([b.id]);
    expect(await ids({ type: "receipt" })).toEqual([a.id, b.id]);
    expect(await data.listTags()).toEqual([{ name: "京都", count: 1 }]);
  });
});

describe("a document", () => {
  it("is renamed, moved, tagged, given a type and confirmed", async () => {
    const { data } = await signIn();
    const inbox = await inboxOf(data);
    const doc = await data.createDocument(receipt(inbox.id));
    const trip = await data.createFolder({ name: "旅行", parentId: null });
    expect(await data.updateDocument(doc.id, { title: "聖誕採買" })).toMatchObject({ title: "聖誕採買", versionNumber: 2 });
    expect(await data.updateDocument(doc.id, { folderId: trip.id })).toMatchObject({ folderPath: "旅行" });
    expect(await data.updateDocument(doc.id, { tags: ["年貨", "家用"] })).toMatchObject({ tags: ["年貨", "家用"] });
    const one = await data.updateDocument(doc.id, { fields: doc.fields.map((f) => (f.key === "total" ? { ...f, confirmed: true, needsReview: false } : f)) });
    expect(one.needsReview).toBe(false);
    const type = as(DocumentDetail, await data.updateDocument(doc.id, { type: "invoice" }));
    expect(type).toMatchObject({ type: "invoice", typeConfidence: 1 });
  });

  it("is no longer to be checked once somebody has said that everything is right", async () => {
    const { data } = await signIn();
    const inbox = await inboxOf(data);
    // A paper that no rule knows: "other", unsure.
    const fields: Field[] = [{ key: "date", value: "2026-12-20", confidence: 0.6, needsReview: true }];
    const doc = await data.createDocument(receipt(inbox.id, { type: "other", typeConfidence: 0.3, fields, reminders: [] }));
    expect(doc.needsReview).toBe(true);
    const done = await data.updateDocument(doc.id, { fields: fields.map((f) => ({ ...f, confirmed: true, needsReview: false })), needsReview: false });
    expect(done.needsReview).toBe(false);
    expect((await data.listDocuments({ needsReview: true, limit: 1000 })).items).toEqual([]);
  });

  it("that a tool made is nothing to check", async () => {
    const { data } = await signIn();
    expect((await data.createDocument(toolOutput((await inboxOf(data)).id))).needsReview).toBe(false);
  });

  it("gets new versions and goes back to old ones", async () => {
    const { data } = await signIn();
    const doc = await data.createDocument(receipt((await inboxOf(data)).id, { text: [] }));
    // "Read the text" (features/upload/recognize.ts): the same pages with a text layer, and what was read.
    const read = as(DocumentDetail, await data.addVersion(doc.id, { file: pdfBlob(["Receipt", "with text"]), reason: "辨識文字", pages: 1, text: [{ page: 1, text: "統一編號 12345678" }], label: "可搜尋" }));
    expect(read.versions.map((v) => [v.number, v.reason, v.label])).toEqual([[2, "辨識文字", "可搜尋"], [1, undefined, undefined]]);
    expect(await data.getDocumentText(doc.id)).toEqual([{ page: 1, text: "統一編號 12345678" }]);
    expect((await data.search({ q: "12345678", limit: 50 })).hits).toHaveLength(1);
    const back = await data.restoreVersion(doc.id, 1);
    expect(back.versionNumber).toBe(3);
    expect(await data.getDocumentFile(doc.id, 1)).not.toEqual(await data.getDocumentFile(doc.id, 2));
  });

  it("takes a file as a new version although it once belonged to another document", async () => {
    const { data } = await signIn();
    const inbox = await inboxOf(data);
    const [a, b] = [await data.createDocument(receipt(inbox.id)), await data.createDocument(receipt(inbox.id, { title: "另一張" }))];
    const file = new Blob([(await data.getDocumentFile(a.id)) as Uint8Array<ArrayBuffer>], { type: "application/pdf" });
    expect(await data.addVersion(b.id, { file, reason: "頁面已更換" })).toMatchObject({ id: b.id, title: "另一張", versionNumber: 2 });
  });

  it("changed in another window is not overwritten without a word", async () => {
    const here = await signIn();
    const there = await signIn();
    const doc = await here.data.createDocument(receipt((await inboxOf(here.data)).id));
    const seen = await there.data.getDocument(doc.id);
    await here.data.addVersion(doc.id, { file: pdfBlob(["from here"]), reason: "a", basedOn: doc.versionNumber });
    await expect(there.data.addVersion(doc.id, { file: pdfBlob(["from there"]), reason: "b", basedOn: seen.versionNumber })).rejects.toMatchObject({ status: 409, code: "conflict" });
  });

  it("goes to the trash and comes back, or goes for good", async () => {
    const { data } = await signIn();
    const inbox = await inboxOf(data);
    const [a, b] = [await data.createDocument(receipt(inbox.id)), await data.createDocument(receipt(inbox.id))];
    expect((await data.trashDocument(a.id)).trashedAt).toBeTruthy();
    expect(await data.batch({ ids: [b.id], action: "delete" })).toEqual({ ok: 1, failed: [] });
    for (const d of await data.listTrash()) as(DocumentSummary, d);
    expect(await data.listTrash()).toHaveLength(2);
    as(DocumentSummary, await data.restoreDocument(a.id));
    await data.purgeDocument(b.id);
    expect(await data.listTrash()).toEqual([]);
    expect((await data.listDocuments({ limit: 1000 })).items.map((d) => d.id)).toEqual([a.id]);
    await expect(data.getDocument(b.id)).rejects.toMatchObject({ status: 404 });
  });

  it("is moved, tagged and untagged with others", async () => {
    const { data } = await signIn();
    const inbox = await inboxOf(data);
    const trip = await data.createFolder({ name: "旅行", parentId: null });
    const ids = [(await data.createDocument(receipt(inbox.id))).id, (await data.createDocument(receipt(inbox.id))).id];
    expect(await data.batch({ ids, action: "move", folderId: trip.id })).toEqual({ ok: 2, failed: [] });
    expect(await data.batch({ ids, action: "tag", addTags: ["報帳"] })).toEqual({ ok: 2, failed: [] });
    expect(await data.batch({ ids, action: "tag", removeTags: ["報帳"] })).toEqual({ ok: 2, failed: [] });
    expect((await data.listDocuments({ folderId: trip.id, limit: 1000 })).items.map((d) => d.tags)).toEqual([[], []]);
  });

  it("opens under whatever address the server was reached", async () => {
    // Signed in over the Wi-Fi address, while the server's own setting says something else.
    const { data } = await signIn("lin@example.com", { baseUrl: "http://192.168.1.20:8787", reachable: ["http://192.168.1.20:8787"] });
    const doc = await data.createDocument(receipt((await inboxOf(data)).id));
    expect(new TextDecoder("latin1").decode((await data.getDocumentFile(doc.id)).slice(0, 5))).toBe("%PDF-");
  });
});

describe("what comes along with documents", () => {
  it("searches: snippets, by meaning, saved searches", async () => {
    const { data } = await signIn();
    const doc = await data.createDocument(receipt((await inboxOf(data)).id));
    const { hits } = await data.search({ q: "合計", semantic: false, limit: 50 });
    as(DocumentSummary, hits[0]!.document);
    expect(hits[0]!.document.id).toBe(doc.id);
    expect(hits[0]!.snippets[0]!.text).toContain("合計");
    expect((await data.search({ q: "超市的收據", semantic: true, limit: 50 })).hits).toBeInstanceOf(Array);
    expect((await data.search({ q: "type:receipt total>300", limit: 500 })).hits.map((h) => h.document.id)).toEqual([doc.id]);
    const saved = as(SmartFolder, await data.createSmartFolder({ name: "超過三百的收據", query: "type:receipt total>300" }));
    expect(await data.listSmartFolders()).toEqual([saved]);
    await data.deleteSmartFolder(saved.id);
    expect(await data.listSmartFolders()).toEqual([]);
  });

  it("reminds, and lets one be switched off", async () => {
    const { data } = await signIn();
    await data.createDocument(receipt((await inboxOf(data)).id));
    const [r] = await data.listReminders(60);
    as(Reminder.extend({ documentTitle: z.string(), documentType: DocumentType }), r);
    expect(as(Reminder, await data.updateReminder(r!.id, { enabled: false }))).toMatchObject({ id: r!.id, enabled: false, nextFireAt: null });
  });

  it("corrects what was read, with the date and the reminder that hang on it", async () => {
    const { data } = await signIn();
    const input = receipt((await inboxOf(data)).id);
    const doc = await data.createDocument(input);
    const fields = doc.fields.map((f): Field => (f.key === "returnBy" ? { ...f, value: "2027-01-29", confidence: 1, confirmed: true } : f.key === "total" ? { ...f, value: 12.5, confidence: 1, confirmed: true, needsReview: false } : f));
    const next = as(DocumentDetail, await data.updateDocument(doc.id, { fields, documentDate: "2026-12-19", reason: "已改成正確的值" }));
    expect(next).toMatchObject({ documentDate: "2026-12-19", fields, needsReview: false, versionNumber: 2 });
    expect(next.versions[0]).toMatchObject({ number: 2, reason: "已改成正確的值" });
    expect(next.reminders).toEqual([expect.objectContaining({ id: doc.reminders[0]!.id, dueDate: "2027-01-29", leadTimes: [{ days: 7 }, { days: 1 }] })]);
    expect((await data.search({ q: "total<13", limit: 50 })).hits.map((h) => h.document.id)).toEqual([doc.id]);
    expect((await data.listDocuments({ sort: "document_date" })).items[0]!.documentDate).toBe("2026-12-19");
  });

  it("keeps reminders of one's own, lists them with their document, and puts them into calendars", async () => {
    const { data } = await signIn();
    const doc = await data.createDocument(receipt((await inboxOf(data)).id));
    const spec = (title: string, dueDate: string) => ({ kind: "custom" as const, title, dueDate, leadTimes: [{ days: 1 }], enabled: true });
    const old = doc.reminders.map((r) => reminderSpec(r, doc.title));
    const two = as(DocumentDetail, await data.updateDocument(doc.id, { reminders: [...old, spec("帶發票去換", "2027-01-10"), spec("問保固", "2027-01-10")] }));
    expect(two.reminders.map((r) => [r.kind, r.title, r.dueDate]).sort()).toEqual([["custom", "問保固", "2027-01-10"], ["custom", "帶發票去換", "2027-01-10"], ["return_by", doc.title, "2027-01-19"]].sort());
    const [change, warranty] = ["帶發票去換", "問保固"].map((title) => two.reminders.find((r) => r.title === title)!);

    // One of them gets another day, the other one goes. The one that is left is the same one as before.
    const left = await data.updateDocument(doc.id, { reminders: [...old, { ...reminderSpec(change!, two.title), dueDate: "2026-12-01" }] });
    expect(left.reminders.map((r) => r.id).sort()).toEqual([doc.reminders[0]!.id, change!.id].sort());
    expect(left.reminders.some((r) => r.id === warranty!.id)).toBe(false);
    // A new name for the document leaves the words alone.
    await data.updateDocument(doc.id, { title: "全聯 12 月" });
    const listed = { documentId: doc.id, documentTitle: "全聯 12 月", documentType: "receipt" };
    expect(await data.listReminders()).toMatchObject([{ ...listed, title: "帶發票去換", dueDate: "2026-12-01" }, { ...listed, title: "全聯 12 月", dueDate: "2027-01-19" }]);
    expect((await data.listReminders(60)).map((r) => r.dueDate)).toEqual(["2027-01-19"]);

    // The address works without signing in, as a calendar asks for it.
    const { pathname, search } = new URL((await data.calendarFeed())!);
    expect((await (await env.call("GET", pathname + search)).text()).replace(/\r\n /g, "")).toContain("SUMMARY:帶發票去換");
  });

  it("collects packets, also for a purpose of two characters", async () => {
    const { data } = await signIn();
    await data.createDocument(receipt((await inboxOf(data)).id, { type: "passport", title: "護照", fields: [], reminders: [] }));
    const p = as(Packet, await data.createPacket({ templateId: "us-rental-application" }));
    expect(await data.getPacket(p.id)).toEqual(p);
    as(Packet, await data.refreshPacket(p.id));
    const own = as(Packet, await data.createPacket({ purpose: "簽證" }));
    expect((await data.listPackets()).map((x) => x.id).sort()).toEqual([own.id, p.id].sort());
    await data.deletePacket(p.id);
    expect(await data.listPackets()).toHaveLength(1);
  });

  it("keeps the mistake book and the profile cards", async () => {
    const { data } = await signIn();
    const doc = await data.createDocument(receipt((await inboxOf(data)).id, { type: "exam_paper" }));
    const m = as(Mistake, await data.createMistake({ documentId: doc.id, page: 1, box: [0.1, 0.2, 0.9, 0.4], subject: "數學", knowledgePoint: "二次函數", cause: "careless" }));
    expect((await data.listMistakes({})).map((x) => x.id)).toEqual([m.id]);
    expect(await data.listMistakes({ due: true })).toBeInstanceOf(Array);
    as(Mistake, await data.reviewMistake(m.id, "good"));
    const card = as(ProfileCard, await data.createProfileCard({ displayName: "小美", relation: "child", values: [] }));
    const at = "2026-12-21T10:00:00.000Z";
    expect(as(ProfileCard, await data.updateProfileCard(card.id, { displayName: "林小美", relation: "child", values: [{ key: "fullName", value: "林小美", sensitive: false, confirmedAt: at }, { key: "birthDate", value: "2016-05-04", sensitive: false, confirmedAt: at }] })).values).toHaveLength(2);
    expect(await data.listProfileCards()).toHaveLength(1);
    await data.deleteProfileCard(card.id);
    expect(await data.listProfileCards()).toEqual([]);
  });
});

describe("links and settings", () => {
  it("shares a document with password, note and end, and takes it back", async () => {
    env.close();
    env = makeEnv({ writes: "僅供申請房貸使用" });
    const { data, api } = await signIn();
    const doc = await data.createDocument(receipt((await inboxOf(data)).id));
    const link = as(ShareLink, await api.call("POST /v1/share-links", { body: { documentIds: [doc.id], expiresInDays: 7, allowDownload: true, password: "1225", watermarkText: "僅供申請房貸使用 2026-12-24", requireEmailVerification: false } }));
    expect(link.hasPassword).toBe(true);
    // The list is about documents, not about addresses.
    expect((await api.call("GET /v1/share-links")).map((l) => as(ShareLink, l))).toEqual([expect.objectContaining({ id: link.id, titles: [doc.title] })]);
    for (const e of await api.call("GET /v1/share-links/:id/access", { params: { id: link.id } })) as(ShareAccessEvent, e);
    await api.call("DELETE /v1/share-links/:id", { params: { id: link.id } });
    await data.trashDocument(doc.id);
    const [ended] = await api.call("GET /v1/share-links");
    expect(ended!.revokedAt).toBeTruthy();
    expect(ended!.titles).toEqual([]);
  });

  it("collects papers from others by link", async () => {
    const { data, api } = await signIn();
    const link = as(
      InboxLink,
      await api.call("POST /v1/inbox-links", {
        body: {
          name: "租屋申請資料",
          items: ["身分證正反面", "在職證明", "最近三個月薪資單"].map((name, i) => ({ id: `item-${i + 1}`, name, required: true })),
          destinationFolderId: (await inboxOf(data)).id,
          expiresAt: "2027-01-20T10:00:00.000Z",
          verification: "none",
          notifyOnSubmission: true,
        },
      }),
    );
    expect(await api.call("GET /v1/inbox-links")).toEqual([link]);
    await api.call("DELETE /v1/inbox-links/:id", { params: { id: link.id } });
  });

  it("shows storage, AI connections, the record of what they did, plans and the family", async () => {
    env.close();
    env = makeEnv({ env: { SELF_HOSTED: "true" } }); // where nobody has to pay for a family
    const { api } = await signIn();
    expect(await api.call("GET /v1/storage/targets")).toBeInstanceOf(Array);
    for (const c of await api.call("GET /v1/ai/clients")) as(AiClient.extend({ grant: AiGrant, callsToday: z.number() }), c);
    for (const e of (await api.call("GET /v1/audit", { query: {} })).items) as(AuditEvent, e);
    expect(await api.call("DELETE /v1/ai/clients")).toEqual({ revoked: 0 });
    expect(await api.call("GET /v1/plans")).toBeInstanceOf(Array);
    expect(await api.call("GET /v1/family")).toBeNull();
    as(Family, await api.call("POST /v1/family"));
    expect((await api.call("POST /v1/family/invites", { body: { emailOrPhone: "mei@example.com", role: "viewer" } })).inviteUrl).toMatch(/^http/);
  });

  it("changes the name, exports everything, ends other devices and closes the account", async () => {
    const web = await signIn();
    const phone = await signIn();
    expect((await web.api.call("PATCH /v1/me", { body: { displayName: "林怡君", locale: "zh-Hant" } })).account).toMatchObject({ displayName: "林怡君", locale: "zh-Hant" });
    const other = (await web.api.call("GET /v1/devices")).find((d) => !d.current)!;
    await web.api.call("DELETE /v1/devices/:id", { params: { id: other.id } });
    await expect(phone.data.listFolders()).rejects.toMatchObject({ status: 401 });
    const { jobId } = await web.api.call("POST /v1/export");
    await env.deps.background.idle();
    expect(await web.api.call("GET /v1/export/:jobId", { params: { jobId } })).toMatchObject({ status: "ready" });
    expect((await web.api.call("DELETE /v1/me")).deletionScheduledAt).toBeTruthy();
  });
});

describe("large and many", () => {
  it("takes 600 pages with their text, and ten files at once", async () => {
    const { data } = await signIn();
    const inbox = await inboxOf(data);
    const { buildTextPdf } = await import("../src/util/pdf-builder.ts");
    const long = buildTextPdf(Array.from({ length: 600 }, (_, i) => [`Page ${i + 1}`]), { title: "600 pages" });
    const text = Array.from({ length: 600 }, (_, i) => ({ page: i + 1, text: `第 ${i + 1} 頁的內容，${"合約條款 ".repeat(200)}` }));
    const doc = await data.createDocument(receipt(inbox.id, { file: new Blob([long as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), pages: 600, text, fields: [], reminders: [] }));
    expect(doc.pages).toBe(600);
    expect(await data.getDocumentText(doc.id)).toHaveLength(600);
    const many = await Promise.all(Array.from({ length: 10 }, (_, i) => data.createDocument(receipt(inbox.id, { title: `第 ${i} 份`, file: pdfBlob([`File ${i}`]) }))));
    expect(new Set(many.map((d) => d.id)).size).toBe(10);
  }, 120_000);

  it("takes the text of a book of any length, and of a page that is one long list", () => {
    const book = Array.from({ length: 12_000 }, (_, i) => ({ page: i + 1, text: "a" }));
    expect(parseTextPart(JSON.stringify(book))).toHaveLength(12_000);
    const list = "名單，".repeat(100_000);
    expect(parseTextPart(JSON.stringify([{ page: 1, text: list }]))![0]!.text).toHaveLength(list.length);
  });

  it("still takes a document.json that says everything, from a phone or a backup", async () => {
    const { data, token } = await signIn();
    const meta = metaFor({ id: "phone-1", title: "手機掃描", folder: "財務/收據/2026", tags: ["手機"] });
    const form = new FormData();
    form.append("file", pdfBlob(["Phone"]), "scan.pdf");
    form.append("meta", JSON.stringify(meta));
    const doc = await env.ok("POST", "/v1/documents", { token, form });
    expect(doc).toMatchObject({ id: "phone-1", folderPath: "財務/收據/2026" });
    expect((await data.getDocument("phone-1")).title).toBe("手機掃描");
  });
});
