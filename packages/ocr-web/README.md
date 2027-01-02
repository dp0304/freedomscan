# @freedomscan/ocr-web

The networks of `@freedomscan/ocr`, `@freedomscan/vision` and `@freedomscan/translate` in the browser:
one set reads text, one network tells handwriting from print, one reads formulas, a pair translates.
They run in workers, the first three with [onnxruntime-web](https://github.com/microsoft/onnxruntime) (MIT), translation with
its own WebAssembly. The site serves all files itself; no picture, no text and no request goes to
anybody else.

| Entry | What it does | Download, once | Time per page (M4, Chrome) |
|---|---|---|---|
| `@freedomscan/ocr-web` | text, paragraphs, tables | 29.4 MB | 5 s on four lanes, 6 on two, 10 on one |
| – and `@freedomscan/ocr-web/scripts` | Korean, Cyrillic, Thai, Arabic, Greek, Devanagari | 7.2–8.3 MB each | adds what the lines in that script take |
| `@freedomscan/ocr-web/writing` | what is written, what is printed | 5.5 MB | 0.7 s |
| `@freedomscan/ocr-web/formula` | a picture of a formula → LaTeX | 31 MB | about 1 s a formula |
| `@freedomscan/ocr-web/translate` | text in another language | 22–34 MB a direction | 0.6 s for 57 lines |

The first three share the WebAssembly (3.5 MB of it). What was fetched stays in the browser's cache
`freedomscan-reader`, checked by its SHA-256 at every start, and works offline from then on. An
update of the site replaces only the files that changed. Language packs, the formula network and the
readers for other scripts have caches of their own, `freedomscan-translate`, `freedomscan-formula` and
`freedomscan-scripts`, so that their space can be freed by itself (`removePacks`, `removeFormula`,
`removeScripts`).

## In a page

```ts
import { canRead, createWebReader, downloadSize, missingSize, removeStored } from "@freedomscan/ocr-web";
import files from "virtual:freedomscan-reader"; // null: built without the networks

if (files && canRead()) {
  const reader = createWebReader({ files });
  await missingSize(files);                     // bytes still to fetch; ask before 29 MB go over a phone's line
  await reader.prepare({ onProgress, signal }); // or simply `read`, which does it by itself
  const page = await reader.read(pixels, { page: 0, dpi: 200, onProgress, signal }); // DocPage of @freedomscan/ocr
  reader.rest();                                // memory back (100 MB a lane); it goes home by itself after a minute
}
await removeStored();                           // the files out of the cache
```

`read` takes the pixels with it: the array is empty afterwards.

Pages in other scripts say which reader they lack. Nothing is fetched before somebody agrees to it:

```ts
import { loadScript, removeScripts, storedScripts } from "@freedomscan/ocr-web/scripts";
import scripts from "virtual:freedomscan-scripts"; // { kore: { url, download, … }, … }: those this site has

const reader = createWebReader({ files, scripts });
const here = await storedScripts(scripts);          // ["kore"]: already in this browser
const page = await reader.read(pixels, { scripts: here });
if (page.wants && scripts[page.wants]) {            // "cyrl"
  // Ask, with the size (scripts.cyrl.download); then:
  await loadScript("cyrl", scripts, { onProgress, signal });
  await reader.read(again, { scripts: [...here, "cyrl"] }); // the pixels of the first time are gone
}
await reader.read(pixels, { scripts: here, main: "kore" }); // somebody said what the page is written in
await removeScripts();
```

`@freedomscan/ocr/README.md` ("Other scripts") tells when a line goes to which reader, and how well each of them reads.

```ts
import { inkPlane, withReadableLetters } from "@freedomscan/imaging";
import { canRunNets, createWritingFinder, HANDWRITING_SIDE } from "@freedomscan/ocr-web/writing";
import files from "virtual:freedomscan-writing";

const finder = createWritingFinder({ files });
const segmentation = await finder.find(withReadableLetters(inkPlane(page, HANDWRITING_SIDE)), { signal });
cleanExamPaper(page, { segmentation });         // @freedomscan/imaging: a blank exam paper
```

`page` is a flat, straightened page in its own colours. Without the network `cleanExamPaper` decides
by the colour and shape of the ink; black pen stays then.

```ts
import { createFormulaReader, missingFormula } from "@freedomscan/ocr-web/formula";
import files from "virtual:freedomscan-formula";

const formulas = createFormulaReader({ files });
const { tex, trust } = await formulas.read(pixels, { signal }); // one formula; `trust`: good | check | none
```

```ts
import { bytesOf, createWebTranslator, route, storedPacks } from "@freedomscan/ocr-web/translate";
import files from "virtual:freedomscan-tongues"; // null: built without language packs

const translator = createWebTranslator({ files });
const from = await translator.tongue(blocks);     // "ja"; null: nothing tells. Takes no download
const packs = route(from, "zh-Hant");             // ["ja-en", "en-zh"]; []: between the Chinese scripts; null: no way
const missing = packs.filter((p) => !files.packs.includes(p)); // this site doesn't have them
await storedPacks(files);                         // those in the browser; ask before the others are fetched (bytesOf)
await translator.prepare(packs, { onProgress, signal });
await translator.translate(blocks, { to: "zh-Hant", packs, around: wholePaper, onPart, signal });
```

`blocks` are `{ id, text }`; what comes back per block is `text`, or `skipped` when a number would have
been lost (see `packages/translate`). `around` is the text of the whole paper when these are the blocks
of one page: names are written the same way on all of them.

Import only the entry you need: a bundler packs every worker it can see. `./crew` has what a worker of
your own needs: jobs that can be stopped, and rest after a while without one.

## In the build

```ts
// vite.config.ts, or `vite.plugins` of astro.config.ts
import { readerFiles, tongueFiles } from "@freedomscan/ocr-web/vite";
export default defineConfig({ plugins: [readerFiles(), tongueFiles()] });
```

The plugin packs the files with gzip, names them by their hash and puts them into `reader/`
(`dir`), but only those a page asks for through its virtual module. It takes onnxruntime's own
unpacked copy of the WebAssembly (13 MB) out of the bundle. The networks that read are not in the
repository: without `pnpm --filter @freedomscan/ocr models` the build warns, works and has no text
recognition. The one for handwriting is part of `@freedomscan/vision`. The same command fetches the readers for
other scripts: a page that imports `virtual:freedomscan-scripts` adds about 45 MB to the files of the site,
which nobody loads who doesn't ask for them. A site offers those that were there when it was built.

`tongueFiles` copies the language packs into `tongues/`: those that lie in `packages/translate/models`,
which `pnpm --filter @freedomscan/translate models en-zh zh-en ja-en …` fetches (all 16: 409 MB). The
site offers the languages it has packs for. `tongueFiles({ url })` takes them from another address
instead, which has to allow requests from the site (CORS) and to use the same file names.

They are Mozilla's files (Firefox Translations, MPL-2.0; `LICENCE.txt` goes with them). Why not from
Mozilla's own server: it answers Chrome and Edge with HTTP 406 and lets only Firefox and Safari pass,
and it would learn who translates what language.

Leave `reader/` and `tongues/` out of a service worker's list of files to fetch at once; the caches
above keep them. Types: add `packages/ocr-web/src/files.d.ts` to the project's `include`.

## Good to know

- One thread per worker. Several threads would need cross-origin isolation, which a site with
  sign-in windows cannot switch on; several lanes side by side are as fast.
- Phones and machines with little memory get two lanes, others up to four. When a worker breaks
  (memory, most likely), what waited for it fails, and the next page is tried with half the lanes.
- Workers start with the first job and stop after a minute without one.
- Needs WebAssembly with SIMD and `DecompressionStream`: Chrome 91/80, Safari 16.4, Firefox 113.
- An address without https (a NAS at home) has no cache for this; the browser's ordinary one has to do.

`pnpm test` runs the crew, the store, the translator with small stand-ins for its networks, and real
builds. The networks themselves are tested where they live (`packages/ocr`, `packages/vision`,
`packages/translate`).
