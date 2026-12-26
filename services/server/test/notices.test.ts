import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { licences } from "../../../scripts/notices.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
/** Where a package that is really installed lies. (Not every one lets its package.json be asked for.) */
const inPackage = (name: string, file: string) => {
  const found = [join(root, "services/server/node_modules", name), join(root, "node_modules", name)].find((dir) => existsSync(join(dir, "package.json")));
  if (!found) throw new Error(`${name} is not installed`);
  return join(found, file);
};
/** "react 19.3.0 — MIT", … of a file as it goes with a build. */
const named = (files: string[]) => licences(files).split(`${"-".repeat(80)}\n`).slice(1).map((part) => part.split("\n")[0]!);

describe("licences.txt of a build", () => {
  it("names the packages, what they bring along, and nothing twice", () => {
    const hono = inPackage("hono", "dist/index.js");
    expect(named([hono, hono, join(root, "packages/core/src/index.ts")])).toEqual([expect.stringMatching(/^hono \d+\.\d+\.\d+ — MIT$/)]);
    const pdfjs = named([inPackage("pdfjs-dist", "legacy/build/pdf.mjs")]);
    expect(pdfjs.map((n) => n.replace(/^(pdfjs-dist) .* —/, "$1 —"))).toEqual([
      "Adobe CMap Resources, in pdf.js — BSD-3-Clause",
      "Compact ICC profile, in pdf.js — CC0-1.0",
      "Foxit fonts, in pdf.js — BSD-3-Clause",
      "JBIG2 decoder of PDFium, in pdf.js — BSD-3-Clause, Apache-2.0",
      "Liberation Sans 1.07.4, in pdf.js — GPL-2.0 with font exception",
      "OpenJPEG, in pdf.js — BSD-2-Clause",
      "pdfjs-dist — Apache-2.0",
      "qcms, in pdf.js — MIT",
    ]);
  });

  it("names whose tables lie in our own files, only where they are part of the build", () => {
    const of = (file: string) => named([join(root, file)]);
    expect(of("packages/translate/src/chinese/data.ts")).toEqual(["OpenCC dictionaries — Apache-2.0"]);
    expect(of("packages/ocr/src/dictionary.ts")).toEqual(["PaddleOCR, its lists of characters — Apache-2.0"]);
    expect(of("packages/ocr/src/scripts/letters.ts")).toEqual(["PaddleOCR, its lists of characters — Apache-2.0"]);
    expect(of("packages/ocr/src/scripts/korean.ts")).toEqual(["Tatoeba, how often a syllable begins or ends a Korean word — CC-BY-2.0"]);
    for (const f of ["core/src/util/han-pairs", "i18n/src/format", "i18n/src/plural"]) expect(of(`packages/${f}.ts`)).toEqual(["Unicode data (CLDR, Unihan) — Unicode-3.0"]);
    expect(of("packages/ocr/src/index.ts")).toEqual([]);
  });

  it("gives the text of each licence, with whose work it is on top", () => {
    const text = licences([join(root, "packages/i18n/src/format.ts"), join(root, "packages/translate/src/chinese/data.ts?worker")]);
    expect(text).toMatch(/Copyright © 1991-\d{4} Unicode, Inc\./);
    expect(text).toContain("Copyright BYVoid and the contributors of OpenCC\n\n");
    expect(text).toContain("TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION");
  });
});
