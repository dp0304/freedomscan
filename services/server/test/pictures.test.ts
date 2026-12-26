import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DocumentDetail } from "@freedomscan/schema";
import { afterEach, describe, expect, it } from "vitest";
import { MIGRATIONS } from "../src/db/migrations.ts";
import { Db } from "../src/db/db.ts";
import { runJobs } from "../src/jobs/index.ts";
import { createPdfLib } from "../src/lib/pdf.ts";
import { makeEnv, metaFor, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(() => env?.close());
const { firstPicture } = createPdfLib();

/** Width and height as a WebP says them, and what kind it is. */
function sizeOf(webp: Uint8Array): { width: number; height: number } {
  const b = Buffer.from(webp);
  expect(b.toString("latin1", 0, 4) + b.toString("latin1", 8, 12)).toBe("RIFFWEBP");
  const kind = b.toString("latin1", 12, 16);
  if (kind === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  if (kind === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
  throw new Error(`a WebP of the kind ${kind}`);
}

/** A PDF with one page and one font, which it doesn't bring along. */
function pdfWithFont(font: string, opts: { box?: string; encrypt?: boolean } = {}): Uint8Array {
  const stream = "BT /F1 32 Tf 60 700 Td (Plain words) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [${opts.box ?? "0 0 595 842"}] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    `<< /Type /Font /Subtype /Type1 /BaseFont /${font} /FontDescriptor 6 0 R /FirstChar 32 /LastChar 33 /Widths [300 300] >>`,
    `<< /Type /FontDescriptor /FontName /${font} /Flags 32 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 90 >>`,
    // Opens only with a password that nobody knows.
    ...(opts.encrypt ? [`<< /Filter /Standard /V 2 /R 3 /Length 128 /P -44 /O <${"ab".repeat(32)}> /U <${"cd".repeat(32)}> >>`] : []),
  ];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const offset = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${opts.encrypt ? ` /Encrypt 7 0 R /ID [<${"01".repeat(16)}> <${"01".repeat(16)}>]` : ""} >>\nstartxref\n${xref}\n%%EOF`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}

describe("the small picture of a document", () => {
  const upload = (token: string, pdf = samplePdf(["Rent receipt"]), title = "Rent"): Promise<DocumentDetail> => env.ok("POST", "/v1/documents", { token, form: uploadForm(pdf, undefined, {}, `${title}.pdf`) });
  const keys = () => [...env.blobs.data.keys()].filter((k) => k.startsWith("pic/"));

  it("shows the first page, 400 pixels wide, to those who may see the document", async () => {
    env = makeEnv();
    const { token } = await env.login("pictures@example.com");
    const doc = await upload(token);
    const listed = (await env.ok("GET", "/v1/documents", { token })).items[0];
    expect(listed.thumbnailUrl).toBe(`/v1/documents/${doc.id}/picture?v=1`);

    const res = await env.call("GET", listed.thumbnailUrl, { token });
    expect([res.status, res.headers.get("content-type"), res.headers.get("cache-control")]).toEqual([200, "image/webp", "no-store"]);
    const picture = new Uint8Array(await res.arrayBuffer());
    expect(sizeOf(picture)).toEqual({ width: 400, height: 518 }); // Letter
    expect(picture.length).toBeLessThan(10_000);

    const other = await env.login("somebody@example.com");
    expect((await env.call("GET", listed.thumbnailUrl, { token: other.token })).status).toBe(404);
    expect((await env.call("GET", listed.thumbnailUrl)).status).toBe(401);
  });

  it("is drawn once, and again when the page changes, not for another title or tag", async () => {
    let drawn = 0;
    env = makeEnv({ overrides: { libs: {} } });
    const draw = env.deps.libs.pdf.firstPicture;
    env.deps.libs.pdf.firstPicture = (pdf) => (drawn++, draw(pdf));
    const { token } = await env.login("once@example.com");
    const doc = await upload(token);
    const look = async (url: string) => Buffer.from(await (await env.call("GET", url, { token })).arrayBuffer());

    // Two windows at the same moment, and later once more.
    const [first, same] = await Promise.all([look(doc.thumbnailUrl!), look(doc.thumbnailUrl!)]);
    expect(first.equals(same) && first.equals(await look(doc.thumbnailUrl!))).toBe(true);
    expect(drawn).toBe(1);

    const renamed: DocumentDetail = await env.ok("PATCH", `/v1/documents/${doc.id}`, { token, json: { title: "Rent, May", tags: ["home"] } });
    expect([renamed.versionNumber, renamed.thumbnailUrl]).toEqual([2, doc.thumbnailUrl]);
    await look(renamed.thumbnailUrl!);
    expect(drawn).toBe(1);

    const form = new FormData();
    form.append("file", new Blob([samplePdf(["Another page", "with more on it"]) as BlobPart], { type: "application/pdf" }), "new.pdf");
    const changed: DocumentDetail = await env.ok("POST", `/v1/documents/${doc.id}/versions`, { token, form });
    expect(changed.thumbnailUrl).toBe(`/v1/documents/${doc.id}/picture?v=3`);
    expect(first.equals(await look(changed.thumbnailUrl!))).toBe(false);
    expect(drawn).toBe(2);
    expect(keys()).toEqual([`pic/${doc.id}`]); // the old one has gone
  });

  it("isn't made of a file that opens only with a password or lacks its fonts; nobody tries twice", async () => {
    let tried = 0;
    env = makeEnv();
    const draw = env.deps.libs.pdf.firstPicture;
    env.deps.libs.pdf.firstPicture = (pdf) => (tried++, draw(pdf));
    const { token } = await env.login("locked@example.com");
    for (const [pdf, title] of [[pdfWithFont("Helvetica", { encrypt: true }), "Locked"], [pdfWithFont("Tahoma"), "Without its font"]] as const) {
      const doc = await upload(token, pdf, title);
      tried = 0;
      for (let i = 0; i < 3; i++) expect((await env.call("GET", doc.thumbnailUrl!, { token })).status, title).toBe(404);
      expect(tried, title).toBe(1);
    }
    expect(keys()).toEqual([]);
    // The same page with a font that everybody has.
    expect(sizeOf((await firstPicture(pdfWithFont("Helvetica")))!)).toEqual({ width: 400, height: 566 });
  });

  it("shows the upper end of a long receipt, and the beginning of a strip of paper", async () => {
    expect(sizeOf((await firstPicture(pdfWithFont("Helvetica", { box: "0 0 200 2000" })))!)).toEqual({ width: 400, height: 1050 });
    // (as a whole it would be 40 pixels high)
    expect(sizeOf((await firstPicture(pdfWithFont("Helvetica", { box: "0 0 2000 200" })))!)).toEqual({ width: 400, height: 235 });
  });

  it("stays while the document is in the trash and goes with it", async () => {
    env = makeEnv();
    const { token } = await env.login("bin@example.com");
    const doc = await upload(token);
    await env.call("GET", doc.thumbnailUrl!, { token });
    await env.ok("DELETE", `/v1/documents/${doc.id}`, { token });
    const [trashed] = await env.ok("GET", "/v1/trash", { token });
    expect((await env.call("GET", trashed.thumbnailUrl, { token })).status).toBe(200);
    await env.ok("DELETE", `/v1/trash/${doc.id}`, { token });
    expect(keys()).toEqual([]);
    expect(env.deps.db.all("SELECT * FROM document_pictures")).toEqual([]);
  });

  it("leaves nothing behind when the document is deleted for good while it is being drawn", async () => {
    env = makeEnv();
    const { token } = await env.login("race@example.com");
    const doc = await upload(token);
    const draw = env.deps.libs.pdf.firstPicture;
    env.deps.libs.pdf.firstPicture = async (pdf) => {
      const picture = await draw(pdf);
      await env.ok("DELETE", `/v1/documents/${doc.id}`, { token });
      await env.ok("DELETE", `/v1/trash/${doc.id}`, { token });
      return picture;
    };
    expect((await env.call("GET", doc.thumbnailUrl!, { token })).status).toBe(404);
    expect(keys()).toEqual([]);
    expect(env.deps.db.all("SELECT * FROM document_pictures")).toEqual([]);
  });

  it("is there before anybody asks: the job draws the newest first; of documents that are gone it takes them away", async () => {
    env = makeEnv();
    const { token } = await env.login("job@example.com");
    const ids: string[] = [];
    for (const day of ["01", "03", "02"]) {
      const meta = metaFor({ id: `01J8ZZZZZZZZZZZZZZZZZZZZ${day}`, title: `Paper ${day}`, capturedAt: `2026-11-${day}T08:00:00.000Z` });
      ids.push((await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf([`Paper ${day}`]), meta) })).id);
    }
    const order: string[] = [];
    const put = env.blobs.put.bind(env.blobs);
    env.blobs.put = async (key, bytes) => {
      if (key.startsWith("pic/")) order.push(key.slice(-2));
      await put(key, bytes);
    };
    const ran = await runJobs(env.deps);
    expect(ran["picturesDrawn"]).toBe(3);
    expect(order).toEqual(["03", "02", "01"]);
    expect((await runJobs(env.deps))["picturesDrawn"]).toBe(0);

    // The server was stopped after the document had gone and before its picture had.
    env.deps.db.run("DELETE FROM documents WHERE id = ?", ids[0]!);
    expect((await runJobs(env.deps))["lostPictures"]).toBe(1);
    expect(keys()).toHaveLength(2);
  });

  it("a server from before knows which version the pages are of", () => {
    const dir = mkdtempSync(join(tmpdir(), "fs-pictures-"));
    try {
      const file = join(dir, "db.sqlite");
      const old = new Db(file);
      old.exec("DROP TABLE document_pictures; ALTER TABLE documents DROP COLUMN pages_version; DELETE FROM schema_migrations WHERE version = 13; PRAGMA foreign_keys = OFF;");
      const doc = (id: string, current: number) =>
        old.run(
          `INSERT INTO documents (id, library_id, owner_account_id, folder_id, title, type, captured_at, pages, sensitivity, tags, needs_review, current_version, size_bytes, content_sha256, created_at, updated_at)
           VALUES (?, 'l', 'a', 'f', 't', 'other', '', 1, 'normal', '[]', 0, ?, 1, '', '', '')`,
          id,
          current,
        );
      const version = (id: string, number: number, pages: number | null) =>
        old.run("INSERT INTO document_versions (document_id, number, blob_key, size_bytes, sha256, meta, author, created_at, pages_version) VALUES (?, ?, 'k', 1, '', '{}', '{}', '', ?)", id, number, pages);
      doc("renamed", 4);
      version("renamed", 2, 2);
      version("renamed", 4, 2);
      doc("ancient", 3); // from before versions knew whose pages they have
      version("ancient", 3, null);
      old.close();
      const now = new Db(file);
      expect(now.all("SELECT id, pages_version FROM documents ORDER BY id")).toEqual([{ id: "ancient", pages_version: 3 }, { id: "renamed", pages_version: 2 }]);
      now.close();
      expect(MIGRATIONS.at(-1)!.version).toBeGreaterThanOrEqual(13);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("doesn't keep the server from ending", () => {
    // The worker sleeps for a minute after its last page.
    const url = JSON.stringify(new URL("../src/lib/pdf.ts", import.meta.url).href);
    const pdf = Buffer.from(pdfWithFont("Helvetica")).toString("base64");
    const code = `const { createPdfLib } = await import(${url}); console.log((await createPdfLib().firstPicture(new Uint8Array(Buffer.from("${pdf}", "base64")))).length > 100);`;
    const started = Date.now();
    const run = spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", code], { encoding: "utf8", timeout: 50_000 });
    expect(run.stdout.trim()).toBe("true");
    expect(Date.now() - started).toBeLessThan(30_000);
  });
});
