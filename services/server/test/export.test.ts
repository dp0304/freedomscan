import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { zipStream } from "../src/util/zip-stream.ts";
import { makeEnv, metaFor, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

/** Taking everything along: a promise of the product, so it has to work for any size and be complete. */

let env: TestEnv;
afterEach(() => env?.close());

const id = (n: number) => `018f4444-0000-7000-8000-00000000000${n}`;

async function collect(pieces: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const all: Uint8Array[] = [];
  for await (const p of pieces) all.push(p);
  return Buffer.concat(all);
}

describe("the export", () => {
  it("brings every document with its folder, its facts and an index, and says what is missing", async () => {
    env = makeEnv();
    const { token } = await env.login("dana@example.com");
    const put = (n: number, title: string, folder: string) => env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf([title]), metaFor({ id: id(n), title, folder })) });
    await put(1, "合約 2027", "住家");
    await put(2, "合約 2027", "住家");
    const lost = await put(3, "Receipt", "Finance/Receipts");
    const trashed = await put(4, "Old", "Home");
    await env.ok("DELETE", `/v1/documents/${trashed.id}`, { token });
    await env.deps.blobs.delete(env.deps.db.get<{ blob_key: string }>("SELECT blob_key FROM document_versions WHERE document_id = ?", lost.id)!.blob_key);

    const { jobId } = await env.ok("POST", "/v1/export", { token });
    const { status, downloadUrl } = await env.ok("GET", `/v1/export/${jobId}`, { token });
    expect(status).toBe("ready");
    const res = await env.app.request(new URL(downloadUrl).pathname);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="Freedomscan 2026-12-21\.zip"/);
    const zip = new Uint8Array(await res.arrayBuffer());

    // Another account, or another server, takes it back: same folder, same titles.
    const other = await env.login("eve@example.com");
    const bring = (who: string) => {
      const form = new FormData();
      form.append("files[]", new Blob([zip]), "export.zip");
      return env.ok("POST", "/v1/import", { token: who, form });
    };
    expect(await bring(other.token)).toEqual({ imported: 2, duplicates: 0, failed: [] });
    expect((await env.ok("GET", "/v1/documents", { token: other.token })).items.map((d: { title: string; folderPath: string }) => [d.title, d.folderPath])).toEqual([["合約 2027", "住家"], ["合約 2027", "住家"]]);
    // Here nothing is new.
    expect(await bring(token)).toEqual({ imported: 0, duplicates: 2, failed: [] });
    // A program that knows nothing of Freedomscan reads it, too.
    const dir = mkdtempSync(join(tmpdir(), "fs-export-"));
    try {
      const file = join(dir, "export.zip");
      writeFileSync(file, zip);
      const seen = JSON.parse(execFileSync("python3", ["-I", "-c", "import json,sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nprint(json.dumps({n: z.read(n).decode('utf8') if not n.endswith('.pdf') else len(z.read(n)) for n in z.namelist()}))", file], { encoding: "utf8" }));
      expect(JSON.parse(seen["Freedomscan/index.json"]).map((m: { id: string }) => m.id)).toEqual([id(1), id(2)]);
      expect(seen["Freedomscan/index.csv"]).toContain("合約 2027");
      expect(seen["Freedomscan/MISSING.txt"]).toBe("Finance/Receipts/Receipt.pdf");
      expect(Object.keys(seen).filter((n) => n.endsWith(".pdf"))).toEqual(["Freedomscan/住家/合約 2027.pdf", "Freedomscan/住家/合約 2027 (2).pdf"]);
    } finally {
      rmSync(dir, { recursive: true });
    }
    // Somebody else can't ask for it, and the link ends.
    expect((await env.call("GET", `/v1/export/${jobId}`, { token: other.token })).status).toBe(404);
    env.clock.advanceDays(1);
    expect((await env.app.request(new URL(downloadUrl).pathname)).status).toBe(410);
  });

  it("goes beyond 65 535 files", async () => {
    const zip = await collect(zipStream(Array.from({ length: 70_000 }, (_, i) => ({ path: `f/${i}.txt`, bytes: new Uint8Array(0), modified: new Date("2026-12-24T10:00:00Z") }))));
    const end = zip.byteLength - 22;
    expect(zip.readUInt32LE(end)).toBe(0x06054b50);
    expect(zip.readUInt16LE(end + 10)).toBe(0xffff);
    const locator = end - 20;
    expect(zip.readUInt32LE(locator)).toBe(0x07064b50);
    const zip64 = Number(zip.readBigUInt64LE(locator + 8));
    expect(zip.readUInt32LE(zip64)).toBe(0x06064b50);
    expect(Number(zip.readBigUInt64LE(zip64 + 32))).toBe(70_000);
  });
});
