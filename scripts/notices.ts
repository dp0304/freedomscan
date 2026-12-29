/**
 * `licences.txt` next to a build, with the licence texts of all the packages that ended up in it, of what they bring
 * along, and of the tables of others that lie in our own files. Most licences ask for exactly that. `notices()` is a
 * Vite plugin for the apps in the browser; the server's build calls `licences()` itself.
 * (The networks and language packs have a LICENCE.txt of their own, see packages/ocr-web/vite.ts.)
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

export interface Notice {
  /** "react 19.3.0", or what a file is. */
  name: string;
  licence: string;
  url?: string;
  text: string;
}

export const NOTICES_FILE = "licences.txt";

/** The folder of the package a file belongs to, or undefined for our own files. */
function packageOf(id: string): string | undefined {
  const file = id.replace(/^\0/, "").replace(/\?.*$/, "");
  const at = file.lastIndexOf("node_modules/");
  if (at < 0) return undefined;
  const rest = file.slice(at + 13).split("/");
  const dir = file.slice(0, at + 13) + rest.slice(0, rest[0]!.startsWith("@") ? 2 : 1).join("/");
  return path.isAbsolute(dir) && existsSync(path.join(dir, "package.json")) ? dir : undefined;
}

const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

const TEXTS = path.join(path.dirname(fileURLToPath(import.meta.url)), "licences");

/** The whole text of "MIT", "Apache-2.0", "OFL-1.1" or "Unicode-3.0", below the lines that say whose the work is. */
export function under(licence: string, holders?: string): string {
  const text = licence === "MIT" ? MIT : readFileSync(path.join(TEXTS, `${licence}.txt`), "utf8").trim();
  return holders ? `${holders}\n\n${text}` : text;
}

/** Whose they are, where package.json names somebody who published them. */
const HOLDERS: Record<string, string> = { "onnxruntime-web": "Microsoft Corporation" };

/** Loads `imaging.wasm`, which has parts of these in it. */
const NATIVE = /\/packages\/imaging\/src\/native\/index\.ts$/;
const SUN = "exp, log, pow, sin, cos, tan, acos and atan: Copyright (C) 1993, 2004 by Sun Microsystems, Inc. All rights reserved.\nPermission to use, copy, modify, and distribute this software is freely granted, provided that this notice is preserved.";

/** Work of others inside files of ours: named by every build that has the file. */
const TAKEN: readonly [file: RegExp, notice: () => Notice][] = [
  [/\/packages\/translate\/src\/chinese\/data\.ts$/, () => ({ name: "OpenCC dictionaries", licence: "Apache-2.0", url: "https://github.com/BYVoid/OpenCC", text: under("Apache-2.0", "Copyright BYVoid and the contributors of OpenCC") })],
  [/\/packages\/ocr\/src\/(?:dictionary|scripts\/letters)\.ts$/, () => ({ name: "PaddleOCR, its lists of characters", licence: "Apache-2.0", url: "https://github.com/PaddlePaddle/PaddleOCR", text: under("Apache-2.0", "Copyright (c) 2020 PaddlePaddle Authors. All Rights Reserved.") })],
  [
    /\/packages\/ocr\/src\/scripts\/korean\.ts$/,
    () => ({
      name: "Tatoeba, how often a syllable begins or ends a Korean word",
      licence: "CC-BY-2.0",
      url: "https://tatoeba.org",
      text: "Counted in sentences by the contributors of Tatoeba, which are under the Creative Commons Attribution 2.0 licence:\nhttps://creativecommons.org/licenses/by/2.0/legalcode",
    }),
  ],
  [NATIVE, () => ({ name: "Rust, its standard library", licence: "MIT", url: "https://github.com/rust-lang/rust", text: under("MIT", "Copyright (c) The Rust Project Contributors") })],
  [NATIVE, () => ({ name: "libm", licence: "MIT", url: "https://github.com/rust-lang/compiler-builtins", text: `${under("MIT", "Copyright (c) 2018 Jorge Aparicio\nCopyright © 2005-2020 Rich Felker, et al.")}\n\n${SUN}` })],
  [/\/packages\/(?:core\/src\/util\/han-pairs|i18n\/src\/(?:format|plural))\.ts$/, () => ({ name: "Unicode data (CLDR, Unihan)", licence: "Unicode-3.0", url: "https://www.unicode.org/license.txt", text: under("Unicode-3.0") })],
];

const KATEX_FONTS = "AMS Caligraphic Fraktur Main Math SansSerif Script Size1 Size2 Size3 Size4 Typewriter".split(" ").map((n) => `KaTeX_${n}`);

/** What pdf.js fetches (pdfjs-assets.ts), with the files that hold the licences. */
const PDFJS: readonly { name: string; licence: string; url: string; files: string[] }[] = [
  { name: "Adobe CMap Resources, in pdf.js", licence: "BSD-3-Clause", url: "https://github.com/adobe-type-tools/cmap-resources", files: ["cmaps/LICENSE"] },
  { name: "Foxit fonts, in pdf.js", licence: "BSD-3-Clause", url: "https://pdfium.googlesource.com/pdfium", files: ["standard_fonts/LICENSE_FOXIT"] },
  { name: "JBIG2 decoder of PDFium, in pdf.js", licence: "BSD-3-Clause, Apache-2.0", url: "https://pdfium.googlesource.com/pdfium", files: ["wasm/LICENSE_JBIG2", "wasm/LICENSE_PDFJS_JBIG2"] },
  // (its sources, as the GPL asks: https://packages.debian.org/source/bookworm/fonts-liberation)
  { name: "Liberation Sans 1.07.4, in pdf.js", licence: "GPL-2.0 with font exception", url: "https://packages.debian.org/source/bookworm/fonts-liberation", files: ["standard_fonts/LICENSE_LIBERATION"] },
  { name: "OpenJPEG, in pdf.js", licence: "BSD-2-Clause", url: "https://github.com/uclouvain/openjpeg", files: ["wasm/LICENSE_OPENJPEG", "wasm/LICENSE_PDFJS_OPENJPEG"] },
  { name: "qcms, in pdf.js", licence: "MIT", url: "https://github.com/FirefoxGraphics/qcms", files: ["wasm/LICENSE_QCMS", "wasm/LICENSE_PDFJS_QCMS"] },
  { name: "Compact ICC profile, in pdf.js", licence: "CC0-1.0", url: "https://github.com/saucecontrol/Compact-ICC-Profiles", files: ["iccs/LICENSE"] },
];

/** What packages bring along that their own licence file is silent about. */
const BROUGHT: Record<string, (dir: string) => Notice[]> = {
  katex: () => [
    {
      name: "KaTeX fonts",
      licence: "OFL-1.1",
      url: "https://github.com/KaTeX/katex-fonts",
      text: under("OFL-1.1", `Copyright (c) 2009-2010, Design Science, Inc. (www.mathjax.org)\nCopyright (c) 2014-2018 Khan Academy (www.khanacademy.org),\nwith Reserved Font Names ${KATEX_FONTS.join(", ")}.`),
    },
  ],
  "zxing-wasm": () => [{ name: "ZXing-C++", licence: "Apache-2.0", url: "https://github.com/zxing-cpp/zxing-cpp", text: under("Apache-2.0", "Copyright the contributors of ZXing-C++") }],
  "pdfjs-dist": (dir) => {
    // Scripts inside documents are never run: what runs them (QuickJS) isn't shipped.
    const all = ["cmaps", "standard_fonts", "wasm", "iccs"].flatMap((d) => readdirSync(path.join(dir, d)).filter((f) => LICENCE_FILE.test(f.replace("_", ".")) && !/quickjs/i.test(f)).map((f) => `${d}/${f}`));
    const unknown = all.filter((f) => !PDFJS.some((n) => n.files.includes(f)));
    if (unknown.length) throw new Error(`pdfjs-dist has parts that scripts/notices.ts doesn't know: ${unknown.join(", ")}`);
    return PDFJS.map(({ files, ...n }) => ({ ...n, text: files.map((f) => readFileSync(path.join(dir, f), "utf8").replace(/\r/g, "").trim()).join("\n\n") }));
  },
};

const LICENCE_FILE = /^(?:licen[cs]e|copying|notice|third-?party-?notices?)(?:[.-].*)?$/i;

/** Of a package and of what it brings along. */
function noticesOf(dir: string): Notice[] {
  const p = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { name: string; version: string; license?: string | { type?: string }; author?: string | { name?: string }; repository?: string | { url?: string }; homepage?: string };
  const licence = typeof p.license === "string" ? p.license : (p.license?.type ?? "");
  const texts = readdirSync(dir)
    .filter((f) => LICENCE_FILE.test(f) && !/\.(?:js|json)$/.test(f))
    .sort()
    .map((f) => readFileSync(path.join(dir, f), "utf8").replace(/\r/g, "").trim());
  const author = HOLDERS[p.name] ?? (typeof p.author === "string" ? p.author : p.author?.name)?.replace(/\s*[<(].*$/, "");
  if (p.name.startsWith("@freedomscan/")) return [];
  if (!texts.length && licence !== "MIT") throw new Error(`${p.name}: no licence text (${licence || "no licence"})`);
  const url = (typeof p.repository === "string" ? p.repository : p.repository?.url)?.replace(/^git\+/, "").replace(/^(?:git|ssh):\/\/(?:git@)?|^git@/, "https://").replace(/^(https:\/\/github\.com):/, "$1/").replace(/\.git$/, "") ?? p.homepage;
  return [{ name: `${p.name} ${p.version}`, licence, ...(url ? { url } : {}), text: texts.join("\n\n") || under("MIT", `Copyright (c) ${author ?? `the authors of ${p.name}`}`) }, ...(BROUGHT[p.name]?.(dir) ?? [])];
}

/** The whole file, from the source files that went into a build. `also`: what only that build knows (fonts, pictures). */
export function licences(files: Iterable<string>, also: Notice[] = []): string {
  const sources = [...files].map((f) => f.replace(/\?.*$/, ""));
  const dirs = new Set(sources.map(packageOf).filter((d) => d !== undefined));
  const taken = TAKEN.filter(([file]) => sources.some((f) => file.test(f))).map(([, notice]) => notice());
  const list = [...[...dirs].flatMap(noticesOf), ...taken, ...also].sort((a, b) => a.name.localeCompare(b.name));
  const rule = "-".repeat(80);
  const parts = [...new Map(list.map((n) => [n.name, n])).values()].map((n) => `${rule}\n${n.name}${n.licence ? ` — ${n.licence}` : ""}${n.url ? `\n${n.url}` : ""}\n\n${n.text}\n`);
  return `Freedomscan is free software under the AGPL-3.0-only. It is made with the following software and fonts, each under its own licence.\n\n${parts.join("\n")}`;
}

/** `worker()` goes into `worker.plugins`. */
export function notices(also: Notice[] = []): Plugin & { worker: () => Plugin } {
  const files = new Set<string>();
  const collect = (bundle: Record<string, { type: string; moduleIds?: string[] }>) => {
    for (const part of Object.values(bundle)) for (const id of part.type === "chunk" ? (part.moduleIds ?? []) : []) files.add(id);
  };
  return {
    name: "freedomscan-notices",
    apply: "build",
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        // (a site that is rendered first has a build for that, too: nobody gets to see it)
        if (this.environment.name !== "client") return;
        collect(bundle as never);
        this.emitFile({ type: "asset", fileName: NOTICES_FILE, source: licences(files, also) });
      },
    },
    worker: () => ({ name: "freedomscan-notices-worker", apply: "build", generateBundle: (_, bundle) => collect(bundle as never) }),
  };
}
