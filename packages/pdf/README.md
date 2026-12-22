# @freedomscan/pdf

The PDF toolbox (§8.4) and the Freedomscan file format (§8.9.2, App. C, spec:
[`docs/specs/file-format.md`](../../docs/specs/file-format.md)). Pure TypeScript and runs in browsers and Node.
Rendering and image codecs are **injected**, so the core has no canvas or native dependency.

Library: [`@cantoo/pdf-lib`](https://github.com/cantoo-scribe/pdf-lib), a maintained pdf-lib fork that
adds encryption, plus `pdfjs-dist` (text extraction and rendering, lazily imported).

## API

Every tool returns **new bytes** and never modifies its input. Page numbers are 1-based. Boxes are
normalized `[x0, y0, x1, y1]` with the origin at the top-left of the displayed page. Errors are
`PdfError` with a stable `code`: `invalid_pdf | encrypted | wrong_password | font_required |
page_out_of_range | invalid_argument | unsupported_image | unsupported`.

| Function | Notes |
|---|---|
| `imagesToPdf(pages, { meta?, title?, author?, language? })` | JPEG kept as-is (EXIF orientation via matrix), PNG lossless; invisible text layer (glyphless font, CJK and non-BMP text); `fit` / A4 / Letter |
| `textToPdf({ title, markdown, paper?, meta?, font?, language?, author?, fontSizePt?, pageNumbers? })` | Markdown subset: headings, lists, quotes, code, tables, rules, bold/italic/code, links. CJK line breaking with kinsoku. Real text |
| `embedDocumentMeta`, `readDocumentMeta`, `readDocumentMetaDetailed`, `readDocumentId`, `parseDocumentJson` | `document.json` attachment, Info dictionary and XMP. Accepts any `1.x` |
| `getPdfInfo` | page sizes, rotation, encrypted, title, hasDocumentMeta |
| `extractText(pdf, { pages?, password?, includeArtifacts? })` | pdf.js; words with normalized boxes; watermarks (artifacts) skipped by default |
| `mergePdfs`, `splitPdf`, `editPages` | rotate, delete, reorder, insert blank or PDF, crop. Ops apply in order |
| `encryptPdf`, `decryptPdf` | AES-256 (R6); a wrong password gives `wrong_password` |
| `addWatermark` | text (CJK via font) or image; centered or tiled; opacity; angle; marked as `/Artifact` |
| `stampImage({ image, page, box, fit? })` | PNG with alpha for signatures and stamps |
| `annotate(pdf, annotations, { font? })` | highlight (multiply), text (auto-fit), ink, stamp. Flattened |
| `listFormFields`, `fillForm(pdf, values, { flatten?, font? })` | AcroForm text, checkbox, radio, dropdown. Unknown fields are rejected |
| `compressPdf(pdf, { preset } \| { maxBytes }, deps)` | see below; returns `achieved`, `reason`/`reasonCode` and `suggestions`/`suggestionCodes` |
| `redact(pdf, regions, deps)` | true removal, see below |
| `comparePdfText(a, b)` | line diff, then word diff (CJK per character) |
| `pdfToDocx`, `pdfToXlsx`, `tablesToXlsx`, `pdfToPptx(pdf, deps)`, `pdfToImages(pdf, opts, deps)` | hand-written OOXML (fflate). Checked with python-docx, openpyxl, python-pptx and LibreOffice |
| `setFontLoader`, `setPdfjs` | global configuration (below) |

`textToPdf`, `extractText`, the watermark, stamp and annotation tools, forms, `compressPdf`,
`redact`, `comparePdfText` and the converters load lazily through dynamic `import()` as separate
chunks. Code that only calls `imagesToPdf` and the metadata functions stays small (pdf-lib plus the
format code).

## Wiring

### Rasterizer and codec (`RenderDeps`)

```ts
import { createPdfjsRasterizer, setPdfjs } from "@freedomscan/pdf/pdfjs";   // pdf.js
import { createCanvasCodec } from "@freedomscan/pdf/canvas-codec";         // browsers
import { createJsCodec } from "@freedomscan/pdf/js-codec";                 // Node / workers (jpeg-js + fast-png)

const deps = { rasterizer: createPdfjsRasterizer(), codec: createCanvasCodec() };
await compressPdf(pdf, { maxBytes: 1_000_000 }, deps);
```

- Browsers: pdf.js runs its worker code on the main thread unless you hand it a worker. Apps that
  already ship pdf.js can pass `setPdfjs({ workerSrc: new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url) })`
  (or `workerPort`, or `loader: () => import("pdfjs-dist")`) so that no second worker is shipped.
  Set `cMapUrl` / `standardFontDataUrl` / `wasmUrl` when your bundler does not serve them.
- Node: `createPdfjsRasterizer()` renders when the optional `@napi-rs/canvas` package (a pdfjs-dist
  optional dependency) is installed. Use `createJsCodec()` as the codec.
- Mobile: implement `Rasterizer` with PDFKit / PdfRenderer and `ImageCodec` natively. Contract:
  render the page as displayed on white; JPEG composites alpha on white; quality 0..1.
- Call `rasterizer.dispose()` (pdf.js adapter) when you are done.

### Fonts for non-Latin text

The built-in fonts cover WinAnsi (Western European) only. For CJK and other scripts, inject a TTF,
OTF or TTC (subset-embedded with fontkit, loaded lazily):

```ts
setFontLoader(async ({ text, purpose, language }) => fetchBytes(language?.startsWith("ja") ? "/fonts/NotoSansJP.otf" : "/fonts/NotoSansTC.otf"));
// or per call: textToPdf({ …, font }), addWatermark(pdf, { text, font }), annotate(pdf, anns, { font }), fillForm(pdf, values, { font })
```

Pass an array to get a per-character fallback chain. Without a font, such text fails with
`PdfError("font_required")`. The invisible OCR text layer never needs a font.

## Behaviour notes

- **compressPdf**: drops unreachable objects and writes object streams. Page images are downscaled
  to a target effective DPI (measured from how large each image is drawn) and re-encoded as JPEG; an
  image is replaced only if the result is smaller. `maxBytes` binary-searches a (DPI, quality) ladder
  from 300 dpi/0.85 down to 50 dpi/0.30 and confirms with a real save. If images alone are not enough,
  pages with real text or vector content are rasterized (≥ 96 dpi) and rebuilt with a text layer. If
  the target still cannot be met, the result has `achieved: false`, the smallest file produced, a
  reason and suggestions. The result is never larger than the input. Presets: high 300/0.85,
  balanced 200/0.72, smallest 120/0.5.
- **redact**: on scanned pages (images plus our text layer) the boxes are burned into the image
  pixels and the words under them are deleted. Any other page is rasterized at 200 dpi, the boxes
  are burned in, and the page is rebuilt with the remaining words. Annotations and form values under
  the boxes, thumbnails and the structure tree are removed. `document.json` fields in the boxes, or
  containing removed text, are deleted and hashes cleared. The tests check that the original image
  stream and the text are gone.
- **editPages** keeps `document.json` as it is. Callers update `pages` and `pageInfo` with `embedDocumentMeta`.

## Limits / not done

- XFA forms are not supported (pdf-lib). `mergePdfs` and `splitPdf` keep widgets but not the AcroForm field tree (§8.4).
- Shared/inherited page `/Resources` are modified in place when drawing (harmless key additions; TODO clone-on-write).
- `compressPdf` skips JBIG2, CCITT, JPX, 1-bit and masked images. Images with an `/SMask` keep their mask. ICC profiles of re-encoded images become DeviceRGB.
- `pdfToDocx` is text only (no images or tables). `pdfToXlsx` guesses columns from word positions. `pdfToPptx` puts the text only in the notes (§8.4: the cloud "high quality" conversion is separate).
- `redact` on images that are shared by several pages, or that have soft masks, uses the rasterize path, so it needs `deps.rasterizer`.
- `splitPdf` has no bookmark-based variant yet (§8.4 "依書籤").
- No signature (PKCS#7) support. `stampImage` places a visible signature image only.

## Tests

`pnpm --filter @freedomscan/pdf test` (Vitest, fixtures generated in code, including a hermetic CJK
test font). Also checked by hand with MuPDF, pypdf and Apple PDFKit (text layer search),
python-docx, openpyxl and python-pptx, and LibreOffice (Office outputs).
