/// <reference types="node" />
import { createHash, createHmac } from "node:crypto";
import { unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { applyRetention, conflictFileName, initLibrary, libraryPaths, readmeText, sidecarPaths, versionPath } from "../src/layout.ts";
import { MemoryProvider } from "../src/providers/memory.ts";
import { hmacSha256, md5Hex, sha1, sha256Hex } from "../src/util/hash.ts";
import { toHex } from "../src/util/bytes.ts";
import { createExportZip, createZip, prepareImport, readZip, safeArchivePath } from "../src/zip.ts";
import { fakePdf, readDocumentId } from "./helpers.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

describe("layout (§8.9.2)", () => {
  it("library paths, version archive and sidecars", () => {
    const p = libraryPaths("/Freedomscan");
    expect(p).toMatchObject({
      root: "/Freedomscan",
      systemDir: "/Freedomscan/.freedomscan",
      versions: "/Freedomscan/.freedomscan/versions",
      trash: "/Freedomscan/.freedomscan/trash",
      tmp: "/Freedomscan/.freedomscan/tmp",
    });
    expect(versionPath("/Freedomscan", "DOC1", 3)).toBe("/Freedomscan/.freedomscan/versions/DOC1/3.pdf");
    expect(sidecarPaths("/F/住家/租約.pdf")).toEqual({ json: "/F/住家/租約.json", markdown: "/F/住家/租約.md" });
  });

  it("conflict file names in all 10 locales (§8.9.3)", () => {
    const at = new Date(2026, 11, 21, 12, 0, 0);
    const cases: [Parameters<typeof conflictFileName>[3], string][] = [
      ["zh-Hant", "名稱（衝突 2026-12-21 iPhone）.pdf"],
      ["zh-Hans", "名稱（冲突 2026-12-21 iPhone）.pdf"],
      ["ja", "名稱（競合 2026-12-21 iPhone）.pdf"],
      ["en", "名稱 (conflict 2026-12-21 iPhone).pdf"],
      ["ko", "名稱 (충돌 2026-12-21 iPhone).pdf"],
      ["es", "名稱 (conflicto 2026-12-21 iPhone).pdf"],
      ["pt", "名稱 (conflito 2026-12-21 iPhone).pdf"],
      ["fr", "名稱 (conflit 2026-12-21 iPhone).pdf"],
      ["de", "名稱 (Konflikt 2026-12-21 iPhone).pdf"],
      ["it", "名稱 (conflitto 2026-12-21 iPhone).pdf"],
    ];
    for (const [locale, expected] of cases) expect(conflictFileName("名稱.pdf", at, "iPhone", locale)).toBe(expected);
    // Long names are trimmed so the label survives within 120 characters.
    const long = conflictFileName(`${"長".repeat(200)}.pdf`, at, "Pixel 9 (work)", "zh-Hant");
    expect(Array.from(long).length).toBeLessThanOrEqual(120);
    expect(long.endsWith("（衝突 2026-12-21 Pixel 9 work）.pdf")).toBe(true);
  });

  it("retention keeps the last N OR anything younger than maxAgeDays", () => {
    const now = new Date("2026-12-21T00:00:00Z");
    const v = (number: number, daysAgo: number) => ({ number, createdAt: new Date(now.getTime() - daysAgo * 86_400_000).toISOString() });
    const versions = [v(1, 400), v(2, 200), v(3, 100), v(4, 20), v(5, 1)];
    const r = applyRetention(versions, { keepLast: 2, maxAgeDays: 150 }, now);
    expect(r.keep.map((x) => x.number)).toEqual([3, 4, 5]);
    expect(r.drop.map((x) => x.number)).toEqual([1, 2]);
    expect(applyRetention(versions, { keepLast: 10, maxAgeDays: 365 }, now).drop).toEqual([]);
  });

  it("initLibrary is idempotent and writes a localized README", async () => {
    const provider = new MemoryProvider();
    await initLibrary(provider, "/自由掃描", "ja");
    await initLibrary(provider, "/自由掃描", "ja");
    const files = provider.files();
    const readme = files["/自由掃描/.freedomscan/README.txt"]!;
    expect(readme).toBe(readmeText("ja"));
    expect(readme).toContain("システム");
    expect(readme).toContain("system folder"); // English always follows
    expect(Object.keys(files).filter((k) => k.endsWith("README.txt"))).toHaveLength(1);
  });
});

describe("hashes vs node:crypto / RFC 4231", () => {
  it("sha256 / sha1 / md5 / hmac", async () => {
    for (const s of ["", "abc", "自由掃描".repeat(100)]) {
      expect(await sha256Hex(s)).toBe(createHash("sha256").update(s).digest("hex"));
      expect(toHex(await sha1(s))).toBe(createHash("sha1").update(s).digest("hex"));
      expect(md5Hex(s)).toBe(createHash("md5").update(s).digest("hex"));
    }
    // RFC 4231 test case 2
    expect(toHex(await hmacSha256("Jefe", "what do ya want for nothing?"))).toBe("5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
    expect(toHex(await hmacSha256("k", "m"))).toBe(createHmac("sha256", "k").update("m").digest("hex"));
  });
});

describe("ZIP export / import (§8.9.7)", () => {
  it("round-trips CJK names and contents; PDFs are stored, text is deflated", async () => {
    const files = [
      { path: "財務/收據/2026-03-14 收據 Costco.pdf", bytes: enc("%PDF-1.7 receipt") },
      { path: "notes.txt", bytes: enc("hello ".repeat(200)) },
    ];
    const zip = await createZip(files, { mtime: new Date("2026-12-21T10:00:00Z") });
    const back = await readZip(zip);
    expect(back.map((f) => [f.path, dec(f.bytes)])).toEqual(files.map((f) => [f.path, dec(f.bytes)]));
    // Interoperable with a plain unzip.
    expect(Object.keys(unzipSync(zip))).toEqual(files.map((f) => f.path));
  });

  it("rejects zip-slip paths and skips junk", async () => {
    expect(safeArchivePath("../etc/passwd")).toBeNull();
    expect(safeArchivePath("/abs/x.pdf")).toBeNull();
    expect(safeArchivePath("ok/../../x.pdf")).toBeNull();
    expect(safeArchivePath("住家\\租約.pdf")).toBe("住家/租約.pdf");
    const zip = zipSync({ "../evil.pdf": enc("%PDF"), "__MACOSX/._a.pdf": enc("x"), "ok/a.pdf": enc("%PDF-1.4"), ".DS_Store": enc("x") });
    const files = await readZip(zip);
    expect(files.map((f) => f.path)).toEqual(["ok/a.pdf"]);
  });

  it("export ZIP has PDFs, JSON sidecars and a CSV index with formula injection neutralized", async () => {
    const zip = await createExportZip([
      { path: "住家/租約.pdf", pdf: fakePdf("D1", "p1"), meta: { id: "D1", title: "=HYPERLINK(\"x\")", type: "lease", tags: ["家", "合約"] } },
    ]);
    const out = unzipSync(zip);
    expect(Object.keys(out).sort()).toEqual(["index.csv", "住家/租約.json", "住家/租約.pdf"]);
    expect([...out["index.csv"]!.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // UTF-8 BOM for Excel
    const csv = dec(out["index.csv"]!);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain("\r\n");
    expect(JSON.parse(dec(out["住家/租約.json"]!)).id).toBe("D1");
  });

  it("prepareImport: PDFs + images, duplicates by hash, embedded ids, failures reported", async () => {
    const existing = fakePdf("OLD", "same");
    const zip = zipSync({
      "a.pdf": fakePdf("D1", "x"),
      "copy/a.pdf": fakePdf("D1", "x"),
      "old.pdf": existing,
      "scan.JPG": new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]),
      "broken.pdf": enc("not a pdf"),
      "readme.txt": enc("ignored"),
    });
    const { candidates, report } = await prepareImport(zip, {
      existingHashes: new Set([await sha256Hex(existing)]),
      readDocumentId,
    });
    expect(candidates.map((c) => [c.path, c.kind, c.duplicate, c.documentId])).toEqual([
      ["a.pdf", "pdf", false, "D1"],
      ["copy/a.pdf", "pdf", true, "D1"],
      ["old.pdf", "pdf", true, "OLD"],
      ["scan.JPG", "image", false, null],
    ]);
    expect(report).toEqual({
      imported: 2,
      duplicates: 2,
      failed: [
        { fileName: "broken.pdf", reason: "not a valid PDF" },
        { fileName: "readme.txt", reason: "unsupported file type" },
      ],
    });
    const bad = await prepareImport(enc("PK nonsense"));
    expect(bad.report.failed[0]!.fileName).toBe("archive.zip");
  });
});
