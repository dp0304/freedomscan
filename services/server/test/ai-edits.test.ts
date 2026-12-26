import { extractText, imagesToPdf, readDocumentMeta, textToPdf } from "@freedomscan/pdf";
import { createJsCodec } from "@freedomscan/pdf/js-codec";
import type { Box, EditAction, Field } from "@freedomscan/schema";
import { afterEach, describe, expect, it } from "vitest";
import { createDataSource } from "../src/mcp/index.ts";
import type { Libs } from "../src/lib/index.ts";
import { makeEnv, metaFor, uploadForm, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(() => env?.close());

const W2 = "01JW2000000000000000000000";
const field = (key: string, value: Field["value"], more: Partial<Field> = {}): Field => ({ key, value, confidence: 0.99, confirmed: true, ...more });

/** An AI connection with everything the user can do; what it may do is tested in mcp.test.ts. */
function ai(e: TestEnv, accountId: string) {
  const ctx = { accountId, now: e.clock.now(), plan: "free", client: { id: "01JAICLIENT000000000000000", name: "Claude", kind: "claude" }, grant: {} } as never;
  const ds = createDataSource(e.deps);
  return {
    edit: (id: string, action: EditAction) => ds.applyEdit(ctx, id, action),
    describe: (id: string, action: EditAction) => ds.describeRedaction!(ctx, id, action as never),
  };
}

const redact = (targets: string[], more: Partial<Extract<EditAction, { kind: "redact" }>> = {}): EditAction => ({ kind: "redact", targets, saveAsNewDocument: true, ...more });

async function stored(e: TestEnv, token: string, id: string): Promise<Uint8Array> {
  const res = await e.call("GET", new URL((await e.ok("GET", `/v1/documents/${id}/file`, { token })).url).pathname);
  return new Uint8Array(await res.arrayBuffer());
}
const textOf = async (pdf: Uint8Array): Promise<string> => (await extractText(pdf)).map((p) => p.text).join("\n\f\n");

const LETTER = `Employee: Dana Placeholder
Social security number: 123-45-6789

Date of birth: May 3, 1990

Wages, tips: $85,000.00

Paid to Dana Placeholder on 2026-01-31. Reference 123 45 6789.

Phone (555) 010-0199`;

async function withLetter(more: { title?: string; fields?: Field[] } = {}): Promise<{ token: string; accountId: string }> {
  env = makeEnv();
  const who = await env.login("ai@example.com");
  const pdf = await textToPdf({ title: "Wage statement", markdown: LETTER, paper: "Letter" });
  const fields = more.fields ?? [field("taxpayerId", "123-45-6789"), field("birthDate", "1990-05-03"), field("amount", 85000, { currency: "USD" }), field("payer", "Maple Corp")];
  await env.ok("POST", "/v1/documents", { token: who.token, form: uploadForm(pdf, metaFor({ id: W2, title: more.title ?? "W-2 Dana Placeholder 2026", type: "tax_form", fields, tags: ["Dana Placeholder", "2026"] })) });
  return who;
}

describe("redaction for an AI connection", () => {
  it("blacks out every notation of a value and leaves the original alone", async () => {
    const { token, accountId } = await withLetter();
    const { documentId, versionNumber } = await ai(env, accountId).edit(W2, redact(["ssn", "Dana Placeholder"]));
    expect(versionNumber).toBe(1);
    expect(documentId).not.toBe(W2);

    const out = await stored(env, token, documentId!);
    const text = await textOf(out);
    expect(text).toContain("Wages");
    expect(text).not.toMatch(/6789|123.45|Placeholder/);
    const raw = new TextDecoder("latin1").decode(out);
    expect([raw.includes("123-45-6789"), raw.includes("Placeholder")]).toEqual([false, false]);

    // Nor does what goes with the file say it.
    const copy = await env.ok("GET", `/v1/documents/${documentId}`, { token });
    expect(copy).toMatchObject({ title: "W-2 2026 (redacted)", type: "tax_form", tags: ["2026"], sensitivity: "sensitive" });
    expect(copy.fields.map((f: Field) => f.key)).toEqual(["birthDate", "amount", "payer"]);
    expect(copy.versions[0].author).toMatchObject({ kind: "ai", name: "Claude" });
    expect(JSON.stringify(await readDocumentMeta(out))).not.toMatch(/6789|Placeholder/);
    const found = (q: string) => env.ok("GET", `/v1/search?q=${encodeURIComponent(q)}`, { token }).then((r) => r.hits.map((h: { document: { id: string } }) => h.document.id));
    expect(await found("Placeholder")).toEqual([W2]);
    expect(await found("wages")).toHaveLength(2);

    const original = await env.ok("GET", `/v1/documents/${W2}`, { token });
    expect(original).toMatchObject({ versionNumber: 1, title: "W-2 Dana Placeholder 2026" });
    expect(await textOf(await stored(env, token, W2))).toContain("123-45-6789");
  }, 60_000);

  it("a date and an amount go in every spelling, with the fields that mean the same", async () => {
    const { token, accountId } = await withLetter();
    const { documentId } = await ai(env, accountId).edit(W2, redact(["date of birth", "amount"]));
    const text = await textOf(await stored(env, token, documentId!));
    expect(text).not.toMatch(/1990|85,000/);
    expect(text).toContain("123-45-6789");
    expect((await env.ok("GET", `/v1/documents/${documentId}`, { token })).fields.map((f: Field) => f.key)).toEqual(["taxpayerId", "payer"]);
  }, 60_000);

  it("tells the user what it will black out, and saves nothing when something can't be found", async () => {
    const { token, accountId } = await withLetter();
    const rows = await ai(env, accountId).describe(W2, redact(["ssn", "email", "Somebody Else"]));
    expect(rows.map((r) => r.after)).toEqual(["“ssn”: 2 places on page 1", "“email”: not found on the pages", "“Somebody Else”: not found on the pages", "a new redacted copy (original kept)"]);
    await expect(ai(env, accountId).edit(W2, redact(["ssn", "Somebody Else"]))).rejects.toMatchObject({ status: 400, message: expect.stringContaining("Somebody Else") });
    await expect(ai(env, accountId).edit(W2, redact(["email"]))).rejects.toMatchObject({ status: 400 });
    expect((await env.ok("GET", "/v1/documents", { token })).items).toHaveLength(1);
  }, 60_000);

  it("takes no more of a Chinese line than was asked for, and the pixels too", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("scan@example.com");
    const [width, height] = [600, 800];
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    const line = "姓名王小明住臺北市信義區範例路12號";
    const box: Box = [0.1, 0.1, 0.9, 0.14];
    // Print where the line stands, so that its pixels can be looked at afterwards.
    for (let y = Math.round(0.1 * height); y < 0.14 * height; y++) for (let x = 0.1 * width; x < 0.9 * width; x++) if (x % 7 < 3) data.set([90, 90, 90, 255], (y * width + x) * 4);
    const jpeg = await createJsCodec().encodeJpeg({ width, height, data }, 0.95);
    const pdf = await imagesToPdf([{ image: { bytes: jpeg, mimeType: "image/jpeg", width, height, dpi: 72 }, words: [{ text: line, box }, { text: "其他內容", box: [0.1, 0.3, 0.3, 0.34] }] }]);
    const id = "01JSCAN0000000000000000000";
    await env.ok("POST", "/v1/documents", { token, form: uploadForm(pdf, metaFor({ id, title: "掃描", type: "other", language: "zh-Hant" })) });
    const regions: { page: number; box: Box }[] = [];
    const pdfLib: Libs["pdf"] = env.deps.libs.pdf;
    const before = pdfLib.redact;
    pdfLib.redact = (bytes, r) => (regions.push(...r), before(bytes, r));
    const { documentId } = await ai(env, accountId).edit(id, redact(["王小明"]));
    // 18 characters over 0.8 of the page, 王小明 the third to the fifth of them, and half a character of room.
    expect(regions).toHaveLength(1);
    expect(regions[0]!.box[0]).toBeGreaterThan(0.165);
    expect(regions[0]!.box[0]).toBeLessThan(0.2);
    expect(regions[0]!.box[2]).toBeGreaterThan(0.33);
    expect(regions[0]!.box[2]).toBeLessThan(0.36);
    const out = await stored(env, token, documentId!);
    expect(await textOf(out)).toBe("其他內容");
  }, 60_000);

  it("does not claim to have blacked out what the file only knows as a picture", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("blind@example.com");
    const jpeg = await createJsCodec().encodeJpeg({ width: 60, height: 80, data: new Uint8ClampedArray(60 * 80 * 4).fill(255) }, 0.9);
    const pdf = await imagesToPdf([{ image: { bytes: jpeg, mimeType: "image/jpeg", width: 60, height: 80, dpi: 72 } }]);
    const id = "01JBLND0000000000000000000";
    await env.ok("POST", "/v1/documents", { token, form: uploadForm(pdf, metaFor({ id, title: "Scan" }), { text: JSON.stringify([{ page: 1, text: "Dana Placeholder, 123-45-6789" }]) }) });
    expect((await ai(env, accountId).describe(id, redact(["ssn"])))[0]!.after).toContain("by hand");
    await expect(ai(env, accountId).edit(id, redact(["Dana Placeholder"]))).rejects.toMatchObject({ status: 400, message: expect.stringContaining("page 1") });
    // An area is enough, and then the library forgets the text of that page.
    const { documentId } = await ai(env, accountId).edit(id, redact([], { regions: [{ page: 1, box: [0, 0, 1, 0.5] }], targets: undefined }));
    expect((await env.ok("GET", `/v1/documents/${documentId}/text`, { token })).pages.map((p: { text: string }) => p.text).join("")).toBe("");
  }, 60_000);

  it("doesn't put a page without its picture in the place of one it can't draw", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("fax@example.com");
    const id = "01JFAX00000000000000000000";
    const words = "BT /F 12 Tf 60 700 Td (Social security number: 123-45-6789) Tj ET q 200 0 0 200 60 400 cm /Im Do Q";
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F 4 0 R >> /XObject << /Im 6 0 R >> >> /Contents 5 0 R >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      `<< /Length ${words.length} >>\nstream\n${words}\nendstream`,
      // (a picture that was damaged on its way)
      "<< /Type /XObject /Subtype /Image /Width 100 /Height 100 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /JPXDecode /Length 12 >>\nstream\nnot a pictur\nendstream",
    ];
    const pdf = new TextEncoder().encode(`%PDF-1.7\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join("")}trailer\n<< /Size 7 /Root 1 0 R >>\n%%EOF\n`);
    await env.ok("POST", "/v1/documents", { token, form: uploadForm(pdf, metaFor({ id, title: "Fax", fields: [field("taxpayerId", "123-45-6789")] })) });
    await expect(ai(env, accountId).edit(id, redact(["ssn"]))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/picture on it that the server can't draw, so nothing was blacked out/) });
    expect((await env.ok("GET", "/v1/documents", { token })).items).toHaveLength(1);
  }, 60_000);

  it("as a new version: the old one can still be restored, with its own text", async () => {
    const { token, accountId } = await withLetter();
    expect(await ai(env, accountId).edit(W2, redact(["ssn"], { saveAsNewDocument: false }))).toEqual({ versionNumber: 2 });
    const search = async (q: string) => (await env.ok("GET", `/v1/search?q=${encodeURIComponent(q)}`, { token })).hits.length;
    expect(await search("6789")).toBe(0);
    await env.ok("POST", `/v1/documents/${W2}/versions/1/restore`, { token });
    expect(await search("6789")).toBe(1);
    await env.ok("POST", `/v1/documents/${W2}/versions/2/restore`, { token });
    expect(await search("6789")).toBe(0);
    expect(await search("wages")).toBe(1);
  }, 60_000);
});

describe("pages for an AI connection", () => {
  it("reorders pages together with everything that points to them", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("order@example.com");
    const parts = await Promise.all(["Alpha", "Bravo", "Charlie"].map((title) => textToPdf({ title, markdown: `Page of ${title}` })));
    const pdf = await env.deps.libs.pdf.mergePdfs(parts);
    const id = "01J0RDER000000000000000000";
    const info = [1, 2, 3].map((index) => ({ index, textHash: `h${index}` }));
    await env.ok("POST", "/v1/documents", { token, form: uploadForm(pdf, metaFor({ id, title: "Three", pages: 3, pageInfo: info, fields: [field("amount", 12, { page: 3, box: [0, 0, 0.1, 0.1] })] })) });
    const cut = await env.ok("POST", "/v1/mistakes", { token, json: { documentId: id, page: 2, box: [0, 0, 1, 0.5], subject: "math" }, status: 201 }).catch(() => env.ok("POST", "/v1/mistakes", { token, json: { documentId: id, page: 2, box: [0, 0, 1, 0.5], subject: "math" } }));
    expect(await ai(env, accountId).edit(id, { kind: "reorder_pages", order: [3, 1, 2] })).toEqual({ versionNumber: 2 });
    expect((await extractText(await stored(env, token, id))).map((p) => /Page of (\w+)/.exec(p.text)![1])).toEqual(["Charlie", "Alpha", "Bravo"]);
    expect((await env.ok("GET", `/v1/documents/${id}/text`, { token })).pages.map((p: { page: number; text: string }) => [p.page, /Page of (\w+)/.exec(p.text)![1]])).toEqual([[1, "Charlie"], [2, "Alpha"], [3, "Bravo"]]);
    const meta = (await readDocumentMeta(await stored(env, token, id)))!;
    expect(meta.fields[0]!.page).toBe(1);
    expect(meta.pageInfo!.map((p) => p.textHash)).toEqual(["h3", "h1", "h2"]);
    const cuts = await env.ok("GET", "/v1/mistakes", { token });
    expect((cuts.items ?? cuts).find((m: { id: string }) => m.id === cut.id).page).toBe(3);
  }, 60_000);

  it("adds text on a page of the same paper", async () => {
    const { token, accountId } = await withLetter();
    expect(await ai(env, accountId).edit(W2, { kind: "append_text_page", text: "# Notes\n\nAsk the employer about box 12." })).toEqual({ versionNumber: 2 });
    const doc = await env.ok("GET", `/v1/documents/${W2}`, { token });
    expect(doc).toMatchObject({ pages: 2, title: "W-2 Dana Placeholder 2026" });
    expect((await env.ok("GET", "/v1/search?q=employer", { token })).hits).toHaveLength(1);
    const pages = await extractText(await stored(env, token, W2));
    expect(pages[1]!.text).toBe("Notes\nAsk the employer about box 12.");
    expect(await env.deps.libs.pdf.paperOf(await stored(env, token, W2), "A4")).toBe("Letter");
  }, 60_000);
});
