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
| `imagesToPdf(pages, { meta?, title?, author?, language? })` | JPEG not packed again (EXIF orientation via matrix), PNG lossless; invisible text layer (glyphless font, CJK and non-BMP text); `fit` / A4 / Letter |
| `textToPdf({ title, markdown, paper?, meta?, font?, language?, author?, fontSizePt?, pageNumbers? })` | Markdown subset: headings, lists, quotes, code, tables, rules, bold/italic/code, links. CJK line breaking with kinsoku. Real text |
| `embedDocumentMeta`, `readDocumentMeta`, `readDocumentMetaDetailed`, `readDocumentId`, `parseDocumentJson` | `document.json` attachment, Info dictionary and XMP. Accepts any `1.x` |
| `getPdfInfo` | page sizes, rotation, encrypted, title, hasDocumentMeta |
| `extractText(pdf, { pages?, password?, includeArtifacts?, fields? })`, also from `@freedomscan/pdf/text` | the words of each page with normalized boxes, in the order they are read (see "The text of a PDF"); watermarks (artifacts) are skipped by default; `fields: false` leaves out what stands in the fields of a form |
| `mergePdfs`, `splitPdf`, `editPages` | rotate, delete, reorder, insert blank or PDF, crop. Ops apply in order |
| `encryptPdf`, `decryptPdf` | AES-256 (R6); a wrong password gives `wrong_password` |
| `addWatermark` | text (CJK via `font`, or drawn by `paint`) or image; centered or tiled; opacity; angle; marked as `/Artifact` |
| `stampImage({ image, page, box, fit? })` | PNG with alpha for signatures and stamps |
| `annotate(pdf, annotations, { font? })` | highlight (multiply), text (auto-fit), ink, stamp. Flattened |
| `listFormFields`, `fillForm(pdf, values, { flatten?, font?, paint? })` | AcroForm text, checkbox, radio, dropdown. Unknown fields are rejected. A `FormField` tells its `label` (what the form calls it for people), every place it is shown at (`places`, with the `option` of a radio button), `multiline`, `maxLength`, `required`, `readOnly`: enough to type right on the page |
| `compressPdf(pdf, { preset } \| { maxBytes }, deps)` | see below; returns `achieved`, `reason`/`reasonCode` and `suggestions`/`suggestionCodes` |
| `redact(pdf, regions, deps)` | true removal, see below |
| `comparePdfText(a, b)` | line diff, then word diff (CJK per character) |
| `pdfToDocx`, `pdfToXlsx`, `tablesToXlsx`, `pdfToPptx(pdf, deps)`, `pdfToImages(pdf, opts, deps)` | hand-written OOXML (fflate). Word: headings, paragraphs, lists, tables and pictures; Excel: a sheet for each table; PowerPoint: the page behind real text boxes. Scans come out as pictures. Checked with python-docx, openpyxl, python-pptx and LibreOffice |
| `documentToDocx`, `…Xlsx`, `…Pptx`, `…Html`, `…Markdown`, `…Text`, `…Csv`, `invoicesToXlsx`, `statementsToXlsx` from `@freedomscan/pdf/office` | the same for a page that was read from a picture: takes an `OcrDocument` of `@freedomscan/ocr`, see its README |
| `pdfToDocument(pdf, opts?)`, `openPdfDocument(pdf, { password?, pages?, signal?, onProgress? })` | a PDF with text as an `OcrDocument` (layout, tables, pictures), the input of the writers above. Pages without text come back without lines: read their picture. The second one stays open and also gives the pictures (`images()`) until `close()`. The pages of the result are numbered 1, 2, … |
| `inspectPdf(pdf, { password?, signal?, onProgress?, checkpoint? })` from `@freedomscan/pdf/traces` | signs that a file was changed after it was made: words under a patch, words that differ from the version before, one number in two fonts; also the programs that wrote it, additions, signatures. Nothing found proves nothing |
| `jpegsToPdf(pages, { title?, language? })`, `placePicture` from `@freedomscan/pdf/photos` | photos to PDF without pdf-lib (a few KB), for pages that must load fast. What a photo says about itself (place, time, name of the owner) stays behind |
| `samePages(one, other)` from `@freedomscan/pdf/same` | whether two files show the same pages: compared object by object, not by how they are packed, what they say about themselves, or when our text layer was made. In doubt, and for locked files, the answer is no |
| `storedPictures(pdf, { pages?, password? })` from `@freedomscan/pdf/stored` | the photos of a scanned PDF byte for byte as they lie in it, for whoever looks for traces of editing |
| `said(words)`, `stands(…)` from `@freedomscan/pdf/said` | whether a text says a value: 1988-03-05 stands in 民國77年3月5日. Whoever blackens the words finds the data that say the same |
| `setFontLoader`, `setPdfjs` | global configuration (below); from `@freedomscan/pdf/setup` they don't load the library |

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
- `renderPage(pdf, pageIndex, { dpi, whole: true })` wants all of a page: when a picture (CCITT, JBIG2, JPEG 2000
  without their decoders) or a font can't be drawn, it throws `PdfError("unsupported_image")` instead of returning a
  page with a hole. Redaction, compression to pictures and conversions to pictures ask for that: a scan that came out
  white was saved white before.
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

A browser has the fonts, but does not hand out their files. There the text can be drawn as a picture instead:

```ts
import { createTextPainter } from "@freedomscan/pdf/canvas-text";
const paint = createTextPainter();                     // system fonts on a canvas
await addWatermark(pdf, { text: "僅供簽證使用", paint });
await fillForm(pdf, { name: "王小明" }, { paint });       // the words can still be selected and found
```

`paint` is only used for text that the built-in fonts cannot write and no font was given for.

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
  the boxes, thumbnails and the structure tree are removed. What `document.json` says about a covered
  spot is deleted with its reminders, however it was printed (1988-03-05 for 民國77年3月5日), unless it
  can still be read elsewhere on the pages; hashes are cleared. Attached files, scripts, the data behind
  a form and what the file says about its author go as a whole; title and bookmarks stay unless they
  name what was covered. The tests check that the original image stream, the text and its copies are gone
  (`test/redact.test.ts`, `test/private.test.ts`). Earlier versions could leave dates, amounts,
  attachments and form data behind: black such a PDF out again, from the original.
- **editPages** keeps `document.json` as it is. Callers update `pages` and `pageInfo` with `embedDocumentMeta`.
- **Photos**: the place, the time, the owner and the small picture that a camera wrote into a JPEG stay behind (`imagesToPdf` and `jpegsToPdf`;
  `test/private.test.ts`). PDFs made by earlier versions may still have them.
- **Passwords**: `encryptPdf` also locks the title, tags, form entries, notes, bookmarks and the names of attachments; earlier versions left
  them open. A file that only forbids printing or copying opens for everybody, although `getPdfInfo` calls it `encrypted`. Of a file that needs
  a password the pages can't always be counted: `pageCount` is 0 then.
- **Files made to harm**: when a stream, or all that says how a file is built, unpacks to more than 256 MB, or the list of pages has no end,
  the file is refused as `invalid_pdf` (`test/unpack.test.ts`).

### The text of a PDF

A PDF draws its text in any pieces and in any order, and tells only how wide a whole piece is. `extractText` and
`pdfToDocument` make lines of it as somebody reads them:

- **Where a word stands** inside a piece follows from how wide such characters are in common fonts
  (`@freedomscan/ocr/metrics`), exact in fonts of fixed pitch, otherwise about a tenth of a character off.
- **Blanks** are those that are drawn, and the ones a program only left room for. Spread titles (姓　名), sums, the dots before
  a price and the narrow gap between Chinese and digits don't get any that nobody wrote.
- **Columns that run down** are read down, with the numbers lying on their side in them.
- **Right to left**: Arabic, Persian and Hebrew come in the order they are read, whatever end the program drew them from; numbers and Latin
  words in them keep their own direction. Word, Excel and PowerPoint files of such pages run from the right, too.
- **Characters** are the ones people use: ⼈ (a radical, as Chrome writes it) is 人, ligatures and the joined shapes of Arabic
  letters are letters, the marks of symbol fonts are ☑ and •. Characters of a font that doesn't say what they mean are left
  out; `extractPage` tells their share (`unreadable`), and with many of them the picture of the page is the better source.

## Limits / not done

- XFA forms are not supported (pdf-lib). `mergePdfs` and `splitPdf` keep widgets but not the AcroForm field tree (§8.4).
- Shared/inherited page `/Resources` are modified in place when drawing (harmless key additions; TODO clone-on-write).
- `compressPdf` skips JBIG2, CCITT, JPX, 1-bit and masked images. Images with an `/SMask` keep their mask. ICC profiles of re-encoded images become DeviceRGB.
- `pdfToDocx`, `pdfToXlsx` and `pdfToPptx` work on the text that is in the file. A scan needs reading first (`@freedomscan/ocr`, then `documentToDocx` and the others). None of the outputs was opened in Word, Excel, PowerPoint or WPS yet.
- `redact` on images that are shared by several pages, or that have soft masks, uses the rasterize path, so it needs `deps.rasterizer`.
- `splitPdf` has no bookmark-based variant yet (§8.4 "依書籤").
- No signature (PKCS#7) support. `stampImage` places a visible signature image only.

## Tests

`pnpm --filter @freedomscan/pdf test` (Vitest, fixtures generated in code, including a hermetic CJK
test font). Also checked by hand with MuPDF, pypdf and Apple PDFKit (text layer search),
python-docx, openpyxl and python-pptx, and LibreOffice (Office outputs).
