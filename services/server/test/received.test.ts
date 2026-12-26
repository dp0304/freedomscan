import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { embedDocumentMeta, encryptPdf, imagesToPdf, mergePdfs, readDocumentMeta } from "@freedomscan/pdf";
import type { DocumentDetail, DocumentMeta, DocumentSummary, InboxItem, ListedReminder } from "@freedomscan/schema";
import { afterEach, describe, expect, it } from "vitest";
import { jpegImage } from "../../../packages/pdf/test/helpers/fixtures.ts";
import { LOCKED } from "../../../packages/pdf/test/helpers/locked.ts";
import { Db } from "../src/db/db.ts";
import { createPdfLib } from "../src/lib/pdf.ts";
import { makeEnv, metaFor, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

/** Papers that others send by link: what the server reads in them, and what it leaves to an app that can read pictures. */

let env: TestEnv;
afterEach(() => env?.close());

/** The first line is printed large, as the title. */
const paper = (text: string): Promise<Uint8Array> => env.deps.libs.pdf.textToPdf({ title: text.split("\n")[0]!, markdown: text.split("\n").slice(1).join("\n") });
const photo = async (): Promise<Uint8Array> => (await jpegImage(300, 400, { seed: 3, noise: 40 })).bytes;
/** The same as a PDF. */
const scan = async (words?: { text: string; box: [number, number, number, number] }[]): Promise<Uint8Array> => {
  const { bytes } = await jpegImage(300, 400, { seed: 3, noise: 40 });
  return imagesToPdf([{ image: { bytes, mimeType: "image/jpeg", width: 300, height: 400, dpi: 72 }, ...(words ? { words } : {}) }]);
};

const BILL = "Example Power Company\n\nElectric bill\n\nAccount number: 4471 2210 88\n\nBilling period: November 12, 2026 to December 11, 2026\n\nTotal amount due: $84.20\n\nPayment due date: January 8, 2027";
const PAY = "Example Bakery LLC\n\nPay stub\n\nEmployee: Jane Doe\n\nPay period: 12/01/2026 - 12/15/2026\n\nPay date: 12/18/2026\n\nGross pay: $2,150.00\n\nNet pay: $1,702.35";

interface Sent {
  item?: Partial<InboxItem>;
  bytes: Uint8Array;
  name?: string;
}

/** A link that asks for `items`, and somebody who has begun to send: `file` answers as the server does. */
async function begin(token: string, items: InboxItem[], sender: string) {
  const [folder] = await env.ok("GET", "/v1/folders", { token });
  const link = await env.ok("POST", "/v1/inbox-links", {
    token,
    json: { name: "Rental application", items, destinationFolderId: folder.id, expiresAt: "2027-01-31T00:00:00Z", verification: "none", notifyOnSubmission: false },
  });
  const path = `/v1/public/inbox/${link.url.split("/").pop()}/submissions`;
  const sub = await env.ok("POST", path, { json: { senderName: sender } });
  const headers = { "X-Upload-Token": sub.uploadToken };
  return {
    file(itemId: string, bytes: Uint8Array, name = "scan.pdf"): Promise<Response> {
      const form = new FormData();
      form.append("itemId", itemId);
      form.append("file", new Blob([bytes as BlobPart]), name);
      return env.call("POST", `${path}/${sub.submissionId}/files`, { form, headers });
    },
    submit: () => env.ok("POST", `${path}/${sub.submissionId}/submit`, { json: {}, headers }),
    close: () => env.ok("DELETE", `/v1/inbox-links/${link.id}`, { token }),
  };
}

/** Somebody sends these by link, each for an item of its own. What the owner has then, in their order. */
async function receive(token: string, files: Sent[], sender = "Jane Doe"): Promise<DocumentDetail[]> {
  const items = files.map((f, i) => ({ id: `i${i}`, name: `Paper ${i + 1}`, required: true, ...f.item }));
  const sending = await begin(token, items, sender);
  for (const [i, f] of files.entries()) expect((await sending.file(`i${i}`, f.bytes, f.name)).status, f.name).toBe(200);
  const done = await sending.submit();
  await sending.close();
  return Promise.all(items.map(({ id }) => env.ok("GET", `/v1/documents/${done.files.find((f: { itemId: string }) => f.itemId === id).documentId}`, { token })));
}

const value = (d: Pick<DocumentDetail, "fields">, key: string) => d.fields.find((f) => f.key === key)?.value;
const listed = async (token: string, id: string): Promise<DocumentSummary> => (await env.ok("GET", "/v1/documents", { token })).items.find((d: DocumentSummary) => d.id === id);

/** A version as an app sends it that has read the pages. */
async function version(token: string, doc: DocumentDetail, bytes: Uint8Array, parts: Record<string, unknown>): Promise<DocumentDetail> {
  const form = new FormData();
  form.append("file", new Blob([bytes as BlobPart], { type: "application/pdf" }), "document.pdf");
  for (const [k, v] of Object.entries(parts)) form.append(k, typeof v === "string" ? v : JSON.stringify(v));
  return env.ok("POST", `/v1/documents/${doc.id}/versions`, { token, form });
}

describe("a paper with text", () => {
  it("says itself what it is and what stands on it", async () => {
    env = makeEnv();
    const { token } = await env.login("owner@example.com");
    const [bill, pay] = await receive(token, [{ bytes: await paper(BILL) }, { bytes: await paper(PAY) }]);

    // Named by what was asked for, not by what it says.
    expect(bill).toMatchObject({ title: "Paper 1 - Jane Doe", type: "bill", language: "en", versionNumber: 1, needsReview: false, folderPath: expect.stringMatching(/Jane Doe$/) });
    expect(value(bill!, "amountDue")).toBe(84.2);
    expect(value(bill!, "dueDate")).toBe("2027-01-08");
    expect(pay).toMatchObject({ title: "Paper 2 - Jane Doe", type: "pay_stub", documentDate: "2026-12-18", versionNumber: 1 });
    expect(value(pay!, "netPay")).toBe(1702.35);
    for (const d of [bill!, pay!]) expect(await listed(token, d.id)).not.toHaveProperty("needsReading");

    // It is found like any other, and reminds of its day like any other.
    const found = await env.ok("GET", `/v1/search?q=${encodeURIComponent("type:bill")}`, { token });
    expect(found.hits.map((h: { document: DocumentSummary }) => h.document.id)).toEqual([bill!.id]);
    const reminders: ListedReminder[] = await env.ok("GET", "/v1/reminders", { token });
    expect(reminders.filter((r) => r.documentId === bill!.id).map((r) => r.dueDate)).toEqual(["2027-01-08"]);
  });

  it("is read in the language of its own, and dates as they are written there", async () => {
    const text = "房屋租賃契約書\n\n出租人：王大明\n\n承租人：陳小美\n\n租賃期間：自民國115年1月1日起至民國115年12月31日止\n\n每月租金：新臺幣18,000元";
    env = makeEnv({ writes: text });
    const { token } = await env.login("landlord@example.com");
    await env.ok("PATCH", "/v1/me", { token, json: { locale: "zh-Hant" } });
    const [lease] = await receive(token, [{ bytes: await paper(text), item: { name: "租約" } }], "陳小美");
    expect(lease).toMatchObject({ title: "租約 - 陳小美", type: "lease", language: "zh-Hant", documentDate: "2026-01-01" });
    expect([value(lease!, "endDate"), value(lease!, "monthlyRent")]).toEqual(["2026-12-31", 18000]);
  });

  it("stays the kind that was asked for; its fields are those of that kind", async () => {
    env = makeEnv();
    const { token } = await env.login("asked@example.com");
    const [asked] = await receive(token, [{ bytes: await paper(BILL), item: { suggestedMode: "invoice" } }]);
    expect(asked).toMatchObject({ type: "invoice", typeConfidence: 1 });
    expect(value(asked!, "amount")).toBe(84.2);
    expect(value(asked!, "amountDue")).toBeUndefined();
  });

  it("has to be looked at when it is not clear what it is", async () => {
    env = makeEnv();
    const { token } = await env.login("unsure@example.com");
    const real = env.deps.libs.pdf.readPaper;
    env.deps.libs.pdf.readPaper = async (...a) => ({ ...(await real(...a))!, typeConfidence: 0.4 });
    const [doc] = await receive(token, [{ bytes: await paper(PAY) }]);
    expect(doc).toMatchObject({ type: "pay_stub", needsReview: true });
  });
});

describe("a paper that is only a picture", () => {
  it("is marked for an app that can read it; what that finds goes into one version", async () => {
    env = makeEnv();
    const { token } = await env.login("photos@example.com");
    const { cursor } = await env.ok("GET", "/v1/documents/changes", { token });
    const [doc, id] = await receive(token, [{ bytes: await photo(), name: "photo.jpg" }, { bytes: await scan(), item: { suggestedMode: "id_card" } }]);
    expect(doc).toMatchObject({ type: "other", needsReading: true, needsReview: false });
    // The kind is known because it was asked for. What stands on it is not.
    expect(id).toMatchObject({ type: "id_card", needsReading: true });
    expect((await env.ok("GET", `/v1/documents/changes?cursor=${cursor}`, { token })).changed.map((d: DocumentSummary) => d.needsReading)).toEqual([true, true]);

    // An app sends the pages with their text, and says in the file what the paper is.
    const words = [{ text: "Example Power Company", box: [0.1, 0.1, 0.6, 0.15] as [number, number, number, number] }];
    const meta: DocumentMeta = await env.ok("GET", `/v1/documents/${doc!.id}/meta`, { token });
    const told = await embedDocumentMeta(await scan(words), { ...meta, type: "bill", typeConfidence: 0.95, documentDate: "2026-12-11", language: "en", fields: [{ key: "dueDate", value: "2027-01-08", confidence: 0.95 }] });
    const read = await version(token, doc!, told, { basedOn: "1", reason: "Text recognized", text: [{ page: 1, text: "Example Power Company" }] });
    expect(read).toMatchObject({ versionNumber: 2, type: "bill", title: "Paper 1 - Jane Doe", documentDate: "2026-12-11", language: "en", needsReview: false });
    expect(read).not.toHaveProperty("needsReading");
    expect(value(read, "dueDate")).toBe("2027-01-08");
    expect(read.reminders.map((r) => r.dueDate)).toEqual(["2027-01-08"]);
    expect((await env.ok("GET", `/v1/search?q=${encodeURIComponent("Example Power")}`, { token })).hits).toHaveLength(1);

    // Another window read the same page at the same time: nothing is saved twice.
    const form = new FormData();
    form.append("file", new Blob([told as BlobPart], { type: "application/pdf" }), "document.pdf");
    form.append("basedOn", "1");
    expect((await env.call("POST", `/v1/documents/${doc!.id}/versions`, { token, form })).status).toBe(409);
  });

  it("without any text is done when an app says so, without a version for it", async () => {
    env = makeEnv();
    const { token } = await env.login("cat@example.com");
    const [doc] = await receive(token, [{ bytes: await photo(), name: "cat.jpg" }]);
    const { cursor } = await env.ok("GET", "/v1/documents/changes", { token });
    const path = `/v1/documents/${doc!.id}`;
    expect((await env.call("PATCH", path, { token, json: { needsReading: true } })).status).toBe(400);
    const after = await env.ok("PATCH", path, { token, json: { needsReading: false } });
    expect(after.versionNumber).toBe(1);
    expect(after).not.toHaveProperty("needsReading");
    // The other windows hear of it.
    const { changed } = await env.ok("GET", `/v1/documents/changes?cursor=${cursor}`, { token });
    expect(changed.map((d: DocumentSummary) => [d.id, d.needsReading])).toEqual([[doc!.id, undefined]]);
  });

  it("waits on while somebody renames, corrects or crops it; a phone that sends its text has read it", async () => {
    env = makeEnv();
    const { token } = await env.login("busy@example.com");
    const [doc] = await receive(token, [{ bytes: await scan() }]);
    const path = `/v1/documents/${doc!.id}`;
    expect(await env.ok("PATCH", path, { token, json: { title: "Meter", type: "bill", needsReview: false } })).toMatchObject({ versionNumber: 2, needsReading: true });
    const { bytes } = await jpegImage(200, 300, { seed: 4, noise: 40 });
    const cropped = await imagesToPdf([{ image: { bytes, mimeType: "image/jpeg", width: 200, height: 300, dpi: 72 } }]);
    expect(await version(token, doc!, cropped, { reason: "Cropped" })).toMatchObject({ versionNumber: 3, needsReading: true });

    const meta: DocumentMeta = await env.ok("GET", `${path}/meta`, { token });
    const phone = await embedDocumentMeta(await scan([{ text: "Meter 0815", box: [0.1, 0.1, 0.4, 0.15] }]), meta);
    expect(await version(token, doc!, phone, { reason: "sync" })).not.toHaveProperty("needsReading");
    // Going back to the first version is what somebody wants: nobody reads it again.
    expect(await env.ok("POST", `${path}/versions/1/restore`, { token })).not.toHaveProperty("needsReading");
  });

  it("behind a page with text: the server says what the first one is, an app reads the second", async () => {
    env = makeEnv();
    const { token } = await env.login("mixed@example.com");
    const [mixed] = await receive(token, [{ bytes: await mergePdfs([await paper(BILL), await scan()]) }]);
    expect(mixed).toMatchObject({ type: "bill", pages: 2, needsReading: true });
  });
});

describe("a paper from somebody who has Freedomscan", () => {
  const theirs = (over: Partial<DocumentMeta>) => metaFor({ id: "01J8ZZZZZZZZZZZZZZZZZZZZ77", title: "My passport", tags: ["mine"], ...over });

  it("was read there: that counts, and is not read once more", async () => {
    env = makeEnv();
    const { token } = await env.login("friend@example.com");
    let asked = 0;
    const real = env.deps.libs.pdf.readPaper;
    env.deps.libs.pdf.readPaper = (...a) => (asked++, real(...a));
    const pdf = await embedDocumentMeta(await scan([{ text: "PASSPORT", box: [0.1, 0.1, 0.4, 0.15] }]), theirs({ type: "passport", typeConfidence: 0.9, fields: [{ key: "expiryDate", value: "2031-05-02", confidence: 0.99, confirmed: true }] }));
    const [doc] = await receive(token, [{ bytes: pdf }]);
    expect(doc).toMatchObject({ title: "Paper 1 - Jane Doe", type: "passport", tags: [] });
    expect(doc!.fields).toEqual([{ key: "expiryDate", value: "2031-05-02", confidence: 0.99 }]);
    expect(doc).not.toHaveProperty("needsReading");
    expect(asked).toBe(0);
  });

  it("but was never read there either: then it waits like the others", async () => {
    env = makeEnv();
    const { token } = await env.login("friend2@example.com");
    const [doc] = await receive(token, [{ bytes: await embedDocumentMeta(await scan(), theirs({})) }]);
    expect(doc).toMatchObject({ type: "other", needsReading: true });
  });
});

describe("a file that can't be read", () => {
  it("in time keeps nobody waiting twice, and is left to the apps", async () => {
    env = makeEnv();
    const { token } = await env.login("slow@example.com");
    let asked = 0;
    env.deps.libs.pdf.readPaper = async () => (asked++, null);
    const docs = await receive(token, [{ bytes: await paper(BILL) }, { bytes: await paper(PAY) }]);
    expect(asked).toBe(1);
    for (const d of docs) expect(d).toMatchObject({ type: "other", needsReading: true });
    // It is found by its words all the same.
    expect((await env.ok("GET", "/v1/search?q=Bakery", { token })).hits).toHaveLength(1);
  });

  it("because it opens only with a password asks nothing of anybody", async () => {
    env = makeEnv();
    const { token } = await env.login("locked@example.com");
    // Of the one its pages can be counted, of the other (as Acrobat makes them) not even that.
    const docs = await receive(token, [{ bytes: await encryptPdf(samplePdf(["Secret"]), { userPassword: "moon" }) }, { bytes: LOCKED }]);
    expect(docs.map((d) => [d.pages, d.type, d.needsReading])).toEqual([[1, "other", undefined], [0, "other", undefined]]);
    expect(await createPdfLib().readPaper(new TextEncoder().encode("%PDF-1.4 nothing of the sort"), { pages: 1, locale: "en", region: "intl-us", today: "2026-12-21" })).toBeNull();
  });
});

describe("a file that can't be taken", () => {
  it("is refused at once, while the sender can still send another one", async () => {
    env = makeEnv();
    const { token } = await env.login("strict@example.com");
    const sending = await begin(token, [{ id: "a", name: "Lease", required: true }], "Jane Doe");
    const damaged = await sending.file("a", new TextEncoder().encode("%PDF-1.7\nthe rest got lost on the way"));
    expect([damaged.status, (await damaged.json()).error.message]).toEqual([400, "This file can't be opened. It is damaged, or not a PDF."]);
    // A PNG of a few bytes that says it is 30,000 pixels wide and high.
    const png = Buffer.alloc(64);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    png.writeUInt32BE(13, 8);
    png.write("IHDR", 12, "latin1");
    png.writeUInt32BE(30_000, 16);
    png.writeUInt32BE(30_000, 20);
    expect((await sending.file("a", png, "photo.png")).status).toBe(413);
    // Neither stands in the way of what comes now.
    expect((await sending.file("a", samplePdf(["Lease"]))).status).toBe(200);
    expect((await sending.submit()).files).toHaveLength(1);
  });
});

it("papers that somebody adds themselves are not marked: an app has seen them", async () => {
  env = makeEnv();
  const { token } = await env.login("own@example.com");
  const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(await scan()) });
  expect(doc).not.toHaveProperty("needsReading");
});

it("a server from before marks what came by link and is still nothing in particular", () => {
  const dir = mkdtempSync(join(tmpdir(), "fs-received-"));
  try {
    const file = join(dir, "db.sqlite");
    const old = new Db(file);
    old.exec("ALTER TABLE documents DROP COLUMN needs_reading; DELETE FROM schema_migrations WHERE version = 16; PRAGMA foreign_keys = OFF;");
    const doc = (id: string, type: string, kind: string, pages = 1) => {
      old.run(
        `INSERT INTO documents (id, library_id, owner_account_id, folder_id, title, type, captured_at, pages, sensitivity, tags, needs_review, current_version, size_bytes, content_sha256, created_at, updated_at)
         VALUES (?, 'l', 'a', 'f', 't', ?, '', ?, 'normal', '[]', 0, 2, 1, '', '', '')`,
        id,
        type,
        pages,
      );
      old.run("INSERT INTO document_versions (document_id, number, blob_key, size_bytes, sha256, meta, author, created_at) VALUES (?, 2, 'k', 1, '', ?, '{}', '')", id, JSON.stringify({ source: { kind } }));
    };
    doc("by link", "other", "inbox_link");
    doc("by link, read since", "bill", "inbox_link");
    doc("by link, locked", "other", "inbox_link", 0);
    doc("scanned", "other", "camera");
    old.close();
    const now = new Db(file);
    expect(now.all("SELECT id FROM documents WHERE needs_reading = 1")).toEqual([{ id: "by link" }]);
    now.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("the file itself says what the server has read, for whoever downloads it", async () => {
  env = makeEnv();
  const { token } = await env.login("file@example.com");
  const [doc] = await receive(token, [{ bytes: await paper(BILL) }]);
  const { url } = await env.ok("GET", `/v1/documents/${doc!.id}/file`, { token });
  const bytes = new Uint8Array(await (await env.call("GET", new URL(url).pathname + new URL(url).search)).arrayBuffer());
  expect(await readDocumentMeta(bytes)).toMatchObject({ type: "bill", title: "Paper 1 - Jane Doe", source: { kind: "inbox_link" } });
});
