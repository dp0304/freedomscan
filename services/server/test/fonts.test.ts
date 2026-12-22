import { existsSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { makeEnv, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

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
