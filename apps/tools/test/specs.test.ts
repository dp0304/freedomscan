import { describe, expect, it } from "vitest";
import { getCopy } from "../src/i18n/index.ts";
import { createBuildData } from "../src/lib/build-data.ts";
import { buildPageView } from "../src/lib/page-model.ts";
import { checkFilesAgainstPreset, describeIssue, detectFileKind, presetPageText, presetTableRows } from "../src/lib/presets.ts";
import { findRoute, pageKey } from "../src/lib/routes.ts";
import { isHalfInchMultiple, sourceLine, specPageText, specSizeLabel, specTableRows } from "../src/lib/specs.ts";
import { PLACED, PRESETS, SPECS, mockRegions } from "./fixtures.ts";

const data = createBuildData(PLACED, mockRegions());
const en = getCopy("en");
const [usPassport, cnId, schengen] = SPECS as [(typeof SPECS)[0], (typeof SPECS)[0], (typeof SPECS)[0]];
const [uscis, twPortal] = PRESETS as [(typeof PRESETS)[0], (typeof PRESETS)[0]];

describe("ID photo spec pages (from regions data)", () => {
  it("sizes read naturally", () => {
    expect(isHalfInchMultiple(51)).toBe(true);
    expect(isHalfInchMultiple(35)).toBe(false);
    expect(specSizeLabel(usPassport, "en")).toBe("2×2 in (51×51 mm)");
    expect(specSizeLabel(schengen, "en")).toBe("35×45 mm");
  });

  it("page text is unique per spec and localized", () => {
    const a = specPageText(usPassport, "en", en);
    const b = specPageText(schengen, "en", en);
    expect(a.title).not.toBe(b.title);
    expect(a.h1).toContain("2×2 in");
    expect(a.faq[0]?.a).toContain("600×600");
    const zh = specPageText(cnId, "zh-Hans", getCopy("zh-Hans"));
    expect(zh.name).toMatch(/中国/);
    expect(zh.title).toContain("26×32");
  });

  it("spec table shows only the rules the spec has", () => {
    const rows = specTableRows(usPassport, "en", en).map((r) => r.label);
    expect(rows).toEqual(expect.arrayContaining([en.idPhoto.table.size, en.idPhoto.table.pixels, en.idPhoto.table.headHeight, en.idPhoto.table.fileSize]));
    const cnRows = specTableRows(cnId, "en", en);
    expect(cnRows.map((r) => r.label)).not.toContain(en.idPhoto.table.headHeight);
    expect(cnRows.find((r) => r.label === en.idPhoto.table.fileSize)?.value).toMatch(/14.*40/);
  });

  it("source line: verified date, or 'not yet verified'", () => {
    const v = sourceLine(usPassport.source, "en", en);
    expect(v.verified).toBe(true);
    expect(v.text).toContain("2026");
    expect(v.url).toBe("https://example.gov/photos");
    const n = sourceLine(cnId.source, "en", en);
    expect(n.verified).toBe(false);
    expect(n.text).toBe(en.site.source.notVerified);
    expect(n.url).toBeNull();
  });

  it("page view wires the ID photo island with the spec", () => {
    const route = findRoute(data.table, "en", pageKey({ kind: "idPhoto", specId: "cn-id-card", slug: "cn-id-card" }));
    const v = buildPageView(route!, { data });
    expect(v.island?.name).toBe("IdPhotoMaker");
    if (v.island?.name !== "IdPhotoMaker") return;
    expect(v.island.props.spec.id).toBe("cn-id-card");
    expect(v.island.props.backgrounds.map((b) => b.value)).toEqual(["white"]);
    expect(v.island.props.fileSizeRule).toMatch(/File size/);
    expect(v.specTable?.source.verified).toBe(false);
    expect(v.breadcrumbs).toHaveLength(3);
  });

  it("index groups specs by region", () => {
    const route = findRoute(data.table, "en", "idPhotoIndex");
    const v = buildPageView(route!, { data });
    expect(v.sections.flatMap((s) => s.cards)).toHaveLength(SPECS.length);
  });
});

describe("institution upload presets", () => {
  it("page text and table", () => {
    const t = presetPageText(twPortal, "en", en);
    expect(t.title).toContain("Government portal & co");
    const rows = presetTableRows(twPortal, "en", en, "One file only.");
    expect(rows.at(-1)).toEqual({ label: en.presets.table.notes, value: "One file only." });
    expect(rows.find((r) => r.label === en.presets.table.dpi)?.value).toMatch(/200.*300/);
    expect(rows.find((r) => r.label === en.presets.table.combine)?.value).toBe(en.presets.combine.single_file);
  });

  it("detects file kinds by magic bytes first", () => {
    const head = (s: number[]) => new Uint8Array([...s, ...new Array(16 - s.length).fill(0)]);
    expect(detectFileKind(head([0x25, 0x50, 0x44, 0x46, 0x2d]), "x.jpg")).toBe("pdf");
    expect(detectFileKind(head([0xff, 0xd8, 0xff]), "scan.pdf")).toBe("jpg");
    expect(detectFileKind(head([0x89, 0x50, 0x4e, 0x47]), "")).toBe("png");
    expect(detectFileKind(new Uint8Array(4), "photo.HEIC")).toBe("heic");
    expect(detectFileKind(new Uint8Array(4), "notes.txt", "text/plain")).toBe("other");
  });

  it("checks files and proposes fixes", () => {
    const r = checkFilesAgainstPreset(
      [
        { name: "a.pdf", kind: "pdf", bytes: 7_000_000, pages: 12 },
        { name: "b.png", kind: "png", bytes: 100_000, pages: 1 },
        { name: "c.pdf", kind: "pdf", bytes: 10_000, pages: null },
      ],
      uscis,
    );
    expect(r.ok).toBe(false);
    expect(r.files[0]?.fixes).toEqual(["split", "compress"]);
    expect(r.files[1]?.issues.map((i) => i.id)).toEqual(["format"]);
    expect(r.files[1]?.fixes).toEqual(["convert"]);
    expect(r.files[2]?.issues.map((i) => i.id)).toEqual(["pagesUnknown"]);
    const text = describeIssue(r.files[0]!.issues[1]!, uscis, "en", en.presets.ui);
    expect(text).toContain("7 MB");
    const txt = checkFilesAgainstPreset([{ name: "notes.txt", kind: "other", bytes: 2, pages: 1 }], uscis);
    expect(describeIssue(txt.files[0]!.issues[0]!, uscis, "en", en.presets.ui)).toBe("TXT files aren't accepted. Allowed: PDF or JPG.");

    const one = checkFilesAgainstPreset(
      [
        { name: "a.pdf", kind: "pdf", bytes: 3_000_000, pages: 1 },
        { name: "b.pdf", kind: "pdf", bytes: 3_000_000, pages: 1 },
      ],
      twPortal,
    );
    expect(one.combine).toBe(true);
    expect(one.total).toEqual({ bytes: 6_000_000, max: 5_000_000 });
    expect(checkFilesAgainstPreset([{ name: "ok.pdf", kind: "pdf", bytes: 1000, pages: 2 }], twPortal).ok).toBe(true);
  });

  it("preset page view wires the checker", () => {
    const route = findRoute(data.table, "fr", pageKey({ kind: "preset", presetId: "us-uscis-online", slug: "us-uscis-online" }));
    const v = buildPageView(route!, { data });
    expect(v.island?.name).toBe("PresetChecker");
    expect(v.specTable?.rows.length).toBeGreaterThan(3);
    expect(v.meta.canonical).toBe("https://tools.example.org/fr/upload-requirements/us-uscis-online/");
  });
});

describe("region names", () => {
  it("Schengen specs say Schengen, not EU", () => {
    expect(specPageText(schengen, "ja", getCopy("ja")).name).toContain("シェンゲン");
    expect(specPageText(schengen, "en", en).name).toBe("Schengen visa");
  });
});
