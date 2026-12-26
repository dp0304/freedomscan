import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { testFont } from "../../../packages/pdf/test/helpers/fixtures.ts";
import { findFonts } from "../src/lib/fonts.ts";
import { createDataSource } from "../src/mcp/index.ts";
import { makeEnv, metaFor, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(() => env?.close());

/** A system font with CJK glyphs, if this machine has one (macOS / Debian with fonts-noto-cjk). */
const CJK_FONT = [
  "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
  "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
  "/usr/share/fonts/truetype/arphic/uming.ttc",
].find((f) => existsSync(f));

async function summarizeAndSave(e: TestEnv) {
  const { token } = await e.login("fonts@example.com");
  const doc = await e.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Minutes"]), undefined, {}, "會議紀錄.pdf") });
  const res = await e.call("POST", "/v1/ai/tasks", { token, json: { task: "summarize", scope: { kind: "document", id: doc.id }, saveAsDocument: true } });
  return { token, res, body: await res.json() };
}

describe("PDF fonts for non-Latin text", () => {
  it("without fonts, saving a CJK result keeps the answer and explains why it wasn't saved", async () => {
    env = makeEnv();
    const { res, body } = await summarizeAndSave(env);
    expect(res.status).toBe(200);
    expect(body.text).toContain("Deterministic answer");
    expect(body.documentId).toBeUndefined();
    expect(body.saveError).toMatchObject({ code: "internal", details: { feature: "pdf.font", notImplemented: true } });
  });

  it.skipIf(!CJK_FONT)("PDF_FONT_FILES makes CJK titles and watermarks work", async () => {
    env = makeEnv({ env: { PDF_FONT_FILES: `/nonexistent/font.ttf,${CJK_FONT}` } });
    const { token, body } = await summarizeAndSave(env);
    expect(body.saveError).toBeUndefined();
    const saved = await env.ok("GET", `/v1/documents/${body.documentId}`, { token });
    expect(saved.title).toBe("Summary - 會議紀錄");
  }, 30_000);
});

describe("the fonts of the system", () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));
  const put = (name: string, bytes: Uint8Array) => {
    const dir = mkdtempSync(join(tmpdir(), "fs-fonts-"));
    dirs.push(dir);
    writeFileSync(join(dir, name), bytes);
    return join(dir, name);
  };
  /** Several fonts in one file, as Noto Sans CJK, Songti and Microsoft JhengHei come. */
  const collection = (fonts: Uint8Array[]): Uint8Array => {
    const head = 12 + 4 * fonts.length;
    const out = new Uint8Array(head + fonts.reduce((n, f) => n + f.length, 0));
    const v = new DataView(out.buffer);
    out.set(new TextEncoder().encode("ttcf"));
    v.setUint32(4, 0x10000);
    v.setUint32(8, fonts.length);
    let at = head;
    fonts.forEach((f, i) => {
      v.setUint32(12 + 4 * i, at);
      out.set(f, at);
      for (let t = 0; t < v.getUint16(at + 4); t++) v.setUint32(at + 12 + 16 * t + 8, v.getUint32(at + 12 + 16 * t + 8) + at);
      at += f.length;
    });
    return out;
  };

  it("takes the face of a collection that writes as the reader does", async () => {
    const chars = "中文字體直骨角會議紀錄";
    const file = put("Noto.ttc", collection(["NotoSansCJKjp-Regular", "NotoSansCJKtc-Bold", "NotoSansCJKsc-Regular", "NotoSansCJKtc-Regular"].map((name) => testFont(chars, name))));
    expect(findFonts([file]).chinese()).toEqual({ name: "NotoSansCJKtc-Regular", file });
    expect(findFonts([file], "zh-Hans").chinese()?.name).toBe("NotoSansCJKsc-Regular");
    // Alone in a file of its own it is a font that a PDF takes.
    env = makeEnv({ env: { PDF_FONT_FILES: file } });
    const page = await env.deps.libs.pdf.textToPdf({ title: "會議紀錄", markdown: "直骨角" });
    expect((await env.deps.libs.pdf.extractText(page))![0]!.text).toContain("直骨角");
  });

  it("knows which characters a font has, and puts two together where one isn't enough", () => {
    const [kanji, cyrillic] = [put("a.ttf", testFont("中文字體")), put("b.ttf", testFont("Привет"))];
    const fonts = findFonts([kanji, cyrillic]);
    expect(fonts.forText({ text: "中文" })).toHaveLength(1);
    // A picture sign that nobody has does no harm.
    expect(fonts.forText({ text: "中文 Привет 😀" })).toHaveLength(2);
    expect(fonts.canWrite("Zoë paid 12 €")).toBe(true);
    const none = findFonts(["none"]);
    expect([none.canWrite("中文"), none.canWrite("Hello"), none.chinese(), none.forText({ text: "中文" })]).toEqual([false, true, null, null]);
  });

  it.skipIf(!CJK_FONT)("are found without a setting, and write Chinese on a shared page", async () => {
    env = makeEnv({ env: { PDF_FONT_FILES: "" } });
    const { token } = await env.login("fonts@example.com");
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Lease"])) });
    const link = await env.ok("POST", "/v1/share-links", { token, json: { documentIds: [doc.id], expiresInDays: 7, allowDownload: true, watermarkText: "僅供申請房貸使用" } });
    const view = await env.ok("GET", `/v1/public/share/${link.token}`);
    const file = await env.call("GET", new URL(view.documents[0].fileUrl).pathname);
    expect(file.status).toBe(200);
    expect(Buffer.from(await file.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
  }, 30_000);
});

describe("a server without a font for Chinese", () => {
  it("says so to whoever shares, not to the person who opens the link", async () => {
    env = makeEnv();
    const { token } = await env.login("fonts@example.com");
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Lease"])) });
    const share = (watermarkText: string, status = 200) => env.ok("POST", "/v1/share-links", { token, json: { documentIds: [doc.id], expiresInDays: 7, allowDownload: true, watermarkText }, status });
    expect((await share("僅供申請房貸使用", 501)).error).toMatchObject({ details: { feature: "pdf.font" }, message: expect.stringContaining("PDF_FONT_FILES") });
    expect(await env.ok("GET", "/v1/share-links", { token })).toEqual([]);
    await share("Only for the bank 2026-12-24");
  });

  it("tells an AI at once, before anybody is asked", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("fonts@example.com");
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Lease"]), metaFor({ id: "01JW3000000000000000000000", title: "Lease", type: "contract" })) });
    const ctx = { accountId, now: env.clock.now(), plan: "free", client: { id: "01JAICLIENT000000000000000", name: "Claude", kind: "claude" }, grant: {} } as never;
    const ask = (text: string) =>
      createDataSource(env.deps).createProposal(ctx, {
        clientId: "01JAICLIENT000000000000000",
        clientName: "Claude",
        kind: "edit",
        summary: "Add a page",
        documentId: doc.id,
        diff: [],
        payload: { tool: "edit", documentId: doc.id, action: { kind: "append_text_page", text } },
      } as never);
    await expect(ask("# 摘要\n\n押金兩個月")).rejects.toMatchObject({ status: 501, details: { feature: "pdf.font" } });
    expect(await env.ok("GET", "/v1/proposals", { token })).toEqual([]);
    await ask("# Summary\n\nTwo months of deposit");
    expect(await env.ok("GET", "/v1/proposals", { token })).toHaveLength(1);
  });
});
