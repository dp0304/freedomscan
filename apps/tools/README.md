# @freedomscan/tools — free tool pages (SEO site)

Static Astro site with one React island per page (design doc §8.19). Every tool runs in the
browser: files are never uploaded, and the pages have no trackers or cookies. AGPL-3.0-only.

```sh
pnpm --filter @freedomscan/tools typecheck   # tsc (see "Type checking")
pnpm --filter @freedomscan/tools test        # vitest, --maxWorkers=2
pnpm --filter @freedomscan/tools build       # international site → dist/   (+ JS size report)
pnpm --filter @freedomscan/tools build:cn    # mainland China edition → dist-cn/
```

## Pages

`/{locale}/{slug}/` for en, zh-Hant, zh-Hans, ja, ko, es, pt, fr, de, it. Slugs are English and
stable; titles, descriptions, H1s, steps and FAQs are translated (`src/i18n/*.ts`).

| Slug | Tool | Libraries |
|---|---|---|
| `photo-to-scan` | photo → flattened, cleaned scan (PDF/JPG) | imaging `detectDocument` / `warpPerspective` / `applyFilter`, pdf `imagesToPdf` |
| `id-card-front-back`, `passport-copy` | card front + back, passport page: one sheet at true size, optional watermark | imaging `layoutCopies`, `findMrz`, pdf |
| `remove-handwriting` | photos of filled-in exam papers → blank ones, brush for touch-ups | imaging `cleanExamPaper` / `applyBrush`, `ocr-web` (network that tells writing from print) |
| `carbon-copy-scan` | carbon copies and customs forms → readable scan | imaging `cleanCarbonForm` + the looks of `photo-to-scan` |
| `remove-signature-background` | signature photo → transparent PNG | imaging `removeSignatureBackground` |
| `compress-pdf`, `compress-pdf-to-{200kb,500kb,1mb,2mb}` | compress to a size limit (custom too) | pdf `compressPdf` + pdf.js rasterizer |
| `pdf-to-word` | PDF → .docx on the device | pdf `pdfToDocx` |
| `jpg-to-pdf` | images → PDF (A4 / Letter / image size) | pdf `imagesToPdf` |
| `merge-pdf` | merge PDFs | pdf `mergePdfs`, `getPdfInfo` |
| `id-photo/`, `id-photo/{spec}/` | ID photo per spec: guides, background, checks, 4×6 sheet | regions `listIdPhotoSpecs`, imaging ID photo API |
| `upload-requirements/`, `upload-requirements/{preset}/` | institution upload rules + file checker with fixes | regions `listDestinationPresets`, pdf |

Plus a localized home per locale, `/` (language list; a 0.5 KB inline script sends first-time
visitors to their language), `404.html`, `sitemap.xml` (with hreflang alternates) and `robots.txt`.

Each page: one-thing H1 → lead → privacy line → tool → 3 steps → spec table + official source
(spec pages) → FAQ → related tools → "Save it to your free library" / "Get the app".
SEO: unique title + description, canonical, hreflang + x-default, Open Graph, JSON-LD
(WebApplication, HowTo, FAQPage, BreadcrumbList; WebSite on homes).

## Data and editions

- ID photo specs and upload presets come only from `@freedomscan/regions` and are validated
  against the schema at build time. **No spec data is invented here**; tests use clearly-labeled
  fixtures. The records' notes are written in English: `src/i18n/spec-notes.ts` has them in the other
  nine languages, and a test fails when a new record's note is missing there.
- A spec/preset without `source.checkedAt` shows "Not yet verified — check the official site before
  you submit."
- `EDITION=cn`: zh-Hans only, no hreflang, CNY offer, ICP line in the footer, no Google or other
  foreign services.
- Env: `SITE_URL` (the site's own address: canonical links, `hreflang`, sitemap; without it the pages
  say `http://localhost:4321` and the build warns), `APP_URL` (the web app that "Save it to your free
  library" leads to; without it no page offers that, and "Get the app" leads to the source),
  `SOURCE_URL` (AGPL source link in the footer: a changed copy needs its own; empty hides it),
  `ICP_NUMBER`, `EDITION`. Neither edition has an address of its own yet (`@freedomscan/regions`).

## Runtime

- Islands hydrate with `client:load` and import only React + their own code (76–87 KB gzip per tool
  page, mostly React; `node scripts/js-report.mjs dist`). The pdf/imaging engines and pdf.js are
  loaded on first use, in a worker; the small writer that puts photos in a PDF comes with the first
  photo.
- **Nothing that takes a moment runs on the page's thread.** An island asks for a job by name,
  `work("look", …)` for pixels and `pdfWork("compress", …)` for PDFs (`src/islands/shared/engine.ts`),
  and gets back a picture to show or a file to save; a test keeps the image library and the canvas
  out of the islands. The jobs are plain functions in `src/lib/photo/engine.ts` and
  `src/lib/pdf/engine.ts`, each run by one worker (`*.worker.ts`) through `src/lib/jobs/`:
  - one job at a time, what somebody is looking at first, then a file they wait for, then the rest;
  - a job says what it does and how far it is (`at("clean", 0.5, 0.9)` → `ui.steps` and the bar).
    That is also where a "stop" is heard; a worker still busy 150 ms after it is ended, and the next
    job starts another. A job that crashes the worker or its memory is tried once more in a new one;
  - between two jobs only `Memo` keeps pictures, within what the device can spare (128 MB where the
    browser doesn't say, as in Safari). Whatever is gone is made again from the photo, so twenty
    photos fit on a phone;
  - photos are scaled down while they are decoded (to 3200 px for a scan, and never to a canvas over
    Safari's 16.7 million pixels: `browser/canvas.ts`). What can't be opened is told by its first
    bytes: an iPhone's HEIC gets a sentence that says what to do;
  - where a browser has no worker that can draw (Safari before 16.4, Firefox before 105) the same
    jobs run on the page, with a pause for painting between their steps.
  A page of a PDF that has to become a picture is drawn by the page for the worker: pdf.js needs the
  browser's fonts for that.
- pdf.js assets (CMaps, standard fonts, wasm, ICC) are copied to `/pdfjs/` at build and served
  by the dev server (`scripts/pdfjs-assets.ts` of the repository). Without the wasm part a scan stored as
  fax, JBIG2 or JPEG 2000 can't be drawn; `@freedomscan/pdf` refuses to redact such a page then. The host must serve `.mjs` as JavaScript and `.wasm` as
  `application/wasm`.
- The network that tells handwriting from print (`@freedomscan/ocr-web/writing`, 5.5 MB with its
  WebAssembly) lies in `/reader/` and is fetched with the first photo of `remove-handwriting`, or
  when the look 去除手寫 is chosen, and stays in the browser. When it takes longer than a moment, the
  page is cleaned by the colour of the ink first and once more when it is here
  (`src/islands/shared/useWriting.ts`); without it black pen stays and the page says so.
- Browser adapters (`src/lib/browser/`): canvas ↔ `RgbaImage`, canvas `ImageCodec`, pdf.js
  `Rasterizer`, text renderer for watermarks. They work on the page and in a worker alike; the PDF
  worker (or `src/lib/pdf/library.ts` on the page) registers pdf.js with `@freedomscan/pdf` `setPdfjs`.
- A library that fails on a file ends in one calm sentence in the page's language, never a crash.
- Sizes use decimal units (200 KB = 200,000 bytes), so a "200 KB" result is under the limit
  however the receiving site counts.

## Layout

```
src/i18n/      copy: types.ts (contract), en/zh-Hant/zh-Hans + 7 more, format.ts (client-safe)
src/lib/       routes, seo, sitemap, site config, build data, page-model (everything a page renders),
               specs/presets display + checker, pure helpers, browser/ adapters,
               jobs/ (work off the page's thread), photo/ and pdf/ (what is done there)
src/islands/   one React component per tool + shared/ (file picker, status, chips…)
src/components Layout.astro, PageBody.astro (dumb templates over page-model)
src/pages/     [...path].astro (route table), index.astro, 404.astro, sitemap.xml.ts, robots.txt.ts
test/          vitest: routes, seo, addresses, sitemap, i18n completeness, specs/presets, helpers, the jobs and
               their worker, islands (happy-dom)
scripts/       js-report.mjs (JS shipped per page type, gzip)
```

## Type checking

`astro check` isn't used: it doesn't support the TypeScript 7 native compiler yet. `tsc` checks
all `.ts/.tsx`; `.astro` files hold no logic (it lives in `src/lib/page-model.ts`).
