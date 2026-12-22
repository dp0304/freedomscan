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
| `id-card-front-back` | ID card front + back on one page at true size, optional watermark | imaging `layoutIdCard`, pdf |
| `remove-signature-background` | signature photo → transparent PNG | imaging `removeSignatureBackground` |
| `compress-pdf`, `compress-pdf-to-{200kb,500kb,1mb,2mb}` | compress to a size limit (custom too) | pdf `compressPdf` + pdf.js rasterizer |
| `pdf-to-word` | PDF → .docx on the device | pdf `pdfToDocx` (still a stub → "coming soon") |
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
  against the schema at build time. **No spec data is invented here.** While regions is a stub,
  those page families are skipped with a build warning; tests use clearly-labeled fixtures.
- A spec/preset without `source.checkedAt` shows "Not yet verified — check the official site before
  you submit."
- `EDITION=cn`: zh-Hans only, no hreflang, CNY offer, ICP line in the footer, no Google or other
  foreign services. Origin is a placeholder (`https://tools.cn-domain-pending.example`) until a
  domain exists.
- Env overrides: `SITE_URL`, `APP_URL`, `SOURCE_URL` (AGPL source link in the footer; hidden if
  unset), `ICP_NUMBER`, `EDITION`. Without them, origins come from the regions profile, then defaults.

## Runtime

- Islands hydrate with `client:load` and import only React + their own code (~76 KB gzip per tool
  page, mostly React). The pdf/imaging engines and pdf.js are dynamic imports loaded on first use.
- pdf.js assets (CMaps, standard fonts, wasm, ICC) are copied to `/pdfjs/` at build and served
  by the dev server (`astro.config.ts`). The host must serve `.mjs` as JavaScript and `.wasm` as
  `application/wasm`.
- Browser adapters (`src/lib/browser/`): canvas ↔ `RgbaImage`, canvas `ImageCodec`, pdf.js
  `Rasterizer`, text renderer for watermarks. Islands register the pdf.js loader with
  `@freedomscan/pdf` `setPdfjs`.
- A library function that throws "not implemented" shows a calm "almost ready" state, never a crash.
- Sizes use decimal units (200 KB = 200,000 bytes), so a "200 KB" result is under the limit
  however the receiving site counts.

## Layout

```
src/i18n/      copy: types.ts (contract), en/zh-Hant/zh-Hans + 7 more, format.ts (client-safe)
src/lib/       routes, seo, sitemap, site config, build data, page-model (everything a page renders),
               specs/presets display + checker, pure helpers, browser/ adapters
src/islands/   one React component per tool + shared/ (file picker, status, chips…)
src/components Layout.astro, PageBody.astro (dumb templates over page-model)
src/pages/     [...path].astro (route table), index.astro, 404.astro, sitemap.xml.ts, robots.txt.ts
test/          vitest: routes, seo, sitemap, i18n completeness, specs/presets, helpers, island (happy-dom)
scripts/       js-report.mjs (JS shipped per page type, gzip)
```

## Type checking

`astro check` isn't used: it doesn't support the TypeScript 7 native compiler yet. `tsc` checks
all `.ts/.tsx`; `.astro` files hold no logic (it lives in `src/lib/page-model.ts`).
