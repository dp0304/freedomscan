/**
 * Makes the small fonts of the Chinese sample documents: just the characters that the samples use.
 * Run it after changing a text in src/data/seed-zh.ts:
 *
 *   node --no-warnings scripts/sample-fonts.mjs <folder with the fonts>
 *
 * The folder holds NotoSansTC.ttf, NotoSansSC.ttf and LXGWWenKaiTC.ttf as they are in
 * https://github.com/google/fonts (ofl/notosanstc, ofl/notosanssc, ofl/lxgwwenkaitc), all three
 * under the SIL Open Font License 1.1. `uv` has to be installed: fonttools does the cutting.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { chineseSpecs } from "../src/data/seed-zh.ts";

const from = process.argv[2];
if (!from) throw new Error("Which folder are the fonts in?");
const OUT = new URL("../src/data/sample-fonts/", import.meta.url);

/** A font that has everything, to lay the pages out with. */
const all = { data: new Uint8Array(), size: 0, chars: Array.from({ length: 0xffff - 0x20 }, (_, i) => String.fromCharCode(i + 0x20)), widths: Array(0xffff - 0x20).fill(1000) };

/** The characters of the pages; every day of a year, as the samples carry dates. */
function used(script) {
  const text = new Set(Array.from({ length: 95 }, (_, i) => String.fromCharCode(i + 32)));
  const hand = new Set("0123456789");
  for (let day = 0; day < 366; day++) {
    for (const spec of chineseSpecs(new Date(2026, 0, 1 + day), script, { text: all, hand: all })) {
      for (const page of spec.pages) {
        for (const line of page.lines) for (const ch of line.text + (line.right ?? "")) (line.hand ? hand : text).add(ch);
      }
    }
  }
  return { text: [...text].sort(), hand: [...hand].sort() };
}

const CUT = `
import json, sys
from fontTools.ttLib import TTFont
from fontTools.subset import Subsetter, Options
from fontTools.varLib.instancer import instantiateVariableFont
source, out, chars = sys.argv[1], sys.argv[2], open(sys.argv[3], encoding="utf-8").read()
font = TTFont(source)
missing = [c for c in chars if ord(c) not in font.getBestCmap()]
if missing: sys.exit("Not in " + source + ": " + "".join(missing))
if "fvar" in font: font = instantiateVariableFont(font, {"wght": 400})
o = Options()
o.hinting = False
o.layout_features = []
o.notdef_outline = False
o.name_IDs = []
o.drop_tables += ["GSUB", "GPOS", "GDEF", "BASE", "DSIG", "STAT", "vhea", "vmtx", "VORG", "meta", "gasp", "avar", "MVAR", "HVAR", "VVAR"]
s = Subsetter(o)
s.populate(unicodes=[ord(c) for c in chars])
s.subset(font)
# Two characters may share a drawing (a space and a wide one don't, some marks do): one glyph for each.
order = font.getGlyphOrder()
cmap = font.getBestCmap()
by = {}
for code, name in cmap.items():
    if name in by: sys.exit("One drawing for %s and %s" % (chr(by[name]), chr(code)))
    by[name] = code
extra = [n for n in order if n not in by and n != ".notdef"]
units = font["head"].unitsPerEm
print(json.dumps({"chars": [chr(by[n]) if n in by else "" for n in order[1:]], "widths": [round(font["hmtx"][n][0] * 1000 / units) for n in order[1:]], "extra": extra}))
for t in ["cmap", "name", "OS/2", "post"]:
    if t in font and t != "post": del font[t]
font["post"].formatType = 3.0
font.save(out)
`;

const work = mkdtempSync(join(tmpdir(), "sample-fonts-"));
function cut(file, chars) {
  writeFileSync(join(work, "cut.py"), CUT);
  writeFileSync(join(work, "chars.txt"), chars.join(""));
  const out = execFileSync("uv", ["run", "--quiet", "--no-project", "--with", "fonttools", "python", join(work, "cut.py"), resolve(from, file), join(work, "out.ttf"), join(work, "chars.txt")], { encoding: "utf8", maxBuffer: 1 << 26 });
  const { chars: order, widths, extra } = JSON.parse(out);
  const font = readFileSync(join(work, "out.ttf"));
  const data = deflateSync(font, { level: 9 });
  console.log(`${file}: ${chars.length} characters, ${extra.length} parts, ${(font.length / 1024).toFixed(0)} KB, packed ${(data.length / 1024).toFixed(0)} KB`);
  return `font(${JSON.stringify(data.toString("base64"))}, ${font.length}, ${JSON.stringify(order)}, ${JSON.stringify(widths)})`;
}

try {
  for (const [script, text] of [["hant", "NotoSansTC.ttf"], ["hans", "NotoSansSC.ttf"]]) {
    const chars = used(script);
    const notice = readFileSync(resolve(from, `OFL-${text.replace(".ttf", "").toLowerCase()}.txt`), "utf8").split("\n")[0];
    const written = readFileSync(resolve(from, "OFL-lxgwwenkaitc.txt"), "utf8").split("\n")[0];
    writeFileSync(
      new URL(`${script}.ts`, OUT),
      `// Made by scripts/sample-fonts.mjs. Both fonts are cut from fonts under the SIL Open Font License 1.1 (OFL.txt).
// ${text}: ${notice}
// LXGWWenKaiTC.ttf: ${written}
import { font } from "./font.ts";

export const text = ${cut(text, chars.text)};
export const hand = ${cut("LXGWWenKaiTC.ttf", chars.hand)};
`,
    );
  }
} finally {
  rmSync(work, { recursive: true });
}
