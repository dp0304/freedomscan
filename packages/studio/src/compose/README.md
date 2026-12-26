# Composed pages (`@freedomscan/studio/compose`)

New pages made from pictures and text: collage (拼圖), long image (長圖), watermark-camera stamps (水印相機),
photo records (電子證據), greeting cards (賀卡), résumés and everyday documents, ID photo sheets and card copies,
QR codes and barcodes.

Pure Canvas 2D on `OffscreenCanvas`: runs in a worker, no DOM, no network, system fonts only. The same input gives the
same picture at every size, so render a small preview and the final file with the same call.

**The signatures below are settled.** Types: [`types.ts`](./types.ts).

## Listing templates (safe in React Native: no canvas code)

```ts
import { TEMPLATES, templatesIn, templateInfo, sampleContent } from "@freedomscan/studio/compose/registry";

templatesIn("card");                        // [{ id: "card-spring-festival", group, name, aspect, aspects, slots, sample }, …]
templateInfo("card-mid-autumn").name["zh-Hant"]; // 中秋
sampleContent("card-mid-autumn", "zh-Hant"); // { title: "中秋快樂", message: "但願人長久…", … }: start the form with it
```

- `aspect` is the shape of the tile in a picker, `slots` is the form: key in the content object, kind of field, label in
  three languages, hint, `max` (how many characters still look their best).
- Content is plain JSON. Pictures are never inside it, they are separate arguments. Only QR codes have a level more: the slot
  key `data.ssid` means `content.data.ssid`.
- Every text is optional unless `required`. Missing texts are left out and the design closes the gap; long texts are set
  smaller, then wrapped, then cut with "…" (résumés and documents go on over more pages instead). Nothing runs over an edge.
- A card without `title` (`undefined`) gets its usual greeting; an empty string means "no title".
- `date` slots take `"2027-09-15"` (printed the way the design and language like it) or any text (printed as it is).

| `group` | content / options from `sample(lang)` | render with |
|---|---|---|
| `collage` | `CollageOptions` | `collageSheets(photos, options)` |
| `long` | `LongImageOptions` | `longImageParts(pages, options)` |
| `stamp` | `StampFields` | `cameraStamp(photo, { design: id, fields, lang })`, `cameraStampLayer(size, …)` |
| `evidence` | `EvidenceInput` without `picture`s | `evidenceSheets(input, options)` |
| `card` | `CardContent` | `greetingCard(id, content, { photo, aspect, width, lang })` |
| `resume` | `ResumeData` | `resume(id, data, { photo, lang, paper, dpi })`, `resumeModel(data, { lang })` |
| `document` | values by slot key | `documentPages(id, content, options)`, `documentModel(id, content, { lang })` |
| `id` | `CardCopyOptions` (`id-photo-sheet`: size and `IdSheetOptions`) | `cardCopy(front, back, options)`, `idSheet(photos, size, options)` |
| `qr` | `{ data, style }`; posters: `{ data, title, text, footer }` | `qrCode(data, style)`, `qrPoster(data, { design: id, … })` |
| `barcode` | `BarcodeData` + `title` | `barcode(data, style)` |

Thumbnails for the picker, with a drawn stand-in for every missing photo:

```ts
renderSample(id: string, options: { lang: Lang; width: number; aspect?: CardAspect; photo?: Picture | null; content?: object }): Promise<Canvas>
```

With `content` in place of the sample texts it is also a quick preview while a form is filled in (first page only).

## Functions

Results are `OffscreenCanvas`es. A `Sheet` is `{ canvas, widthMm, heightMm, index, count }`: use the millimetres as PDF page
size. Functions that take many pictures accept lazy ones, `{ width, height, load(), free?() }`, and give their pages one by
one, so that only what is being drawn is in memory. Save each canvas before you ask for the next.

```ts
// Collage
collageSheets(pictures: PictureSource[], options?: CollageOptions): AsyncGenerator<Sheet>
collage(pictures: PictureSource[], options?: CollageOptions): Promise<Sheet[]>
planCollage(sizes: Size[], options?: CollageOptions): CollagePlan        // geometry only (mm), for a live layout preview
suggestLayout(sizes: Size[]): { layout, perSheet }                       // what "auto" picks for these pictures

// Long image
longImageParts(pages: PictureSource[], options?: LongImageOptions): AsyncGenerator<LongImagePart>
longImage(pages: PictureSource[], options?: LongImageOptions): Promise<LongImagePart[]>
planLongImage(sizes: Size[], options?: LongImageOptions): LongImagePlan  // width, height, where it is cut

// Watermark camera
cameraStamp(photo: Picture, options: StampOptions): Canvas               // photo with the stamp burned in
cameraStampLayer(size: Size, options: StampOptions): StampLayer          // { canvas, x, y, width, height }, transparent, cropped

// Photo record
evidenceSheets(input: EvidenceInput, options?: EvidenceOptions): AsyncGenerator<Sheet>
evidenceSheet(input: EvidenceInput, options?: EvidenceOptions): Promise<Sheet[]>
evidenceCode(photo: EvidencePhoto): string                               // what the QR code on the sheet says
exactTime(when, timeZone?: string): string                               // 2026-12-22 14:03:11 UTC+08:00
sha256Hex(bytes: Uint8Array): string                                     // of the original file; works without crypto.subtle

// Greeting cards
greetingCard(template: CardId, content: CardContent, options?: CardOptions): Canvas

// Résumé and documents
resume(template: ResumeId, data: ResumeData, options?: ResumeOptions): Sheet[]
resumeModel(data: ResumeData, options?: { lang?: Lang; photo?: boolean; order?: ResumeSectionId[] }): DocBlock[]
documentPages(template: DocumentId, content: DocumentContent, options?: DocumentOptions): Sheet[]
documentModel(template: DocumentId, content: DocumentContent, options?: { lang?: Lang; era?: "ad" | "roc" }): DocBlock[]
amountInWords(amount: number, currency: string, lang: Lang): string      // 新臺幣伍萬元整 / Two thousand five hundred US dollars
amountInFigures(amount: number, currency: string, lang: Lang): string    // NT$50,000

// ID photos and copies
idSheet(photos: Picture | Picture[], size: IdPhotoSize | IdPhotoSize[], options?: IdSheetOptions): Sheet
planIdSheet(sizes: IdPhotoSize[], options?: IdSheetOptions): IdSheetPlan // how many fit, and where
cardCopy(front: Picture, back: Picture | null, options?: CardCopyOptions): Sheet
purposeText(purpose: string, lang: Lang): string                         // 僅供辦理租屋申請使用

// Codes
qrText(data: QrData): string                                             // WIFI:…, BEGIN:VCARD…, geo:…
encodeQr(text: string, options?: { level?: QrLevel; minVersion?: number; mask?: number }): QrMatrix
qrCode(data: QrData | string, style?: QrStyle): Canvas
qrPoster(data: QrData | string, options: QrPosterOptions): Canvas
barcode(data: BarcodeData, style?: BarcodeStyle): Canvas
eanCheckDigit(first12: string): number
```

`era: "roc"` writes Traditional Chinese documents with 民國 years. Unknown template ids throw a `RangeError`.

`DocBlock` is a superset of the `Block` of `@freedomscan/pdf`, so the Word and PDF writers take a résumé as they take
Markdown. Extra: `align`, first-line `indent`, column `widths`, and a `picture` block that marks where the photo goes.

## In the engine

`engine/src/compose/templates.ts` of the Android repository wraps all of this: files in, files out, typed through
`engine.call(name, params)`. A picture has `uri, width, height, thumbUri`, a page also `widthMm, heightMm`.

| task | parameters | result |
|---|---|---|
| `compose.templates` | `{ group?, lang? }` | the registry as data; with `lang` each entry has its `sample` |
| `compose.sample` | `{ id, lang, width, aspect?, content?, photo? }` | one JPEG: picker tile or form preview (`photo: null` leaves the slot empty) |
| `compose.collage` | `{ pictures: { uri, width, height }[], options?, quality? }` | pages |
| `image.long` | `{ pages, options, layers?, quality? }` | the parts from top to bottom |
| `compose.stamp` | `{ uri, options: StampOptions, quality? }` | the stamped photo |
| `compose.stampLayer` | `{ width, height, options }` | clear PNG with `x, y` for the live preview |
| `compose.evidence` | `{ input: { …, photos: { uri, width, height, original?, … }[] }, options?, quality? }` | pages; SHA-256 and file size are worked out from `original ?? uri` |
| `compose.card` | `{ template, content, photo?, options?: { aspect, width, lang }, quality? }` | picture |
| `compose.resume` | `{ template, data, photo?, options?, quality? }` | pages |
| `compose.document` | `{ template, content, signature?, seal?, options?, quality? }` | pages |
| `compose.blocks` | `{ template, content, lang?, photo?, era? }` | `DocBlock[]` for Word |
| `compose.idSheet` | `{ photos: uri[], size, options?, quality? }` | page |
| `compose.cardCopy` | `{ front, back?, options?, quality? }` | page |
| `compose.qr` | `{ data, style?, poster?, logo? }` | PNG; with `poster` a JPEG |
| `compose.barcode` | `{ data, style? }` | PNG |

## Looking at it

```sh
node gallery/run.ts --out <folder>                                    # everything, three languages, contact sheets
node gallery/run.ts --out <folder> --only card,stamp-site --langs en --aspects 3:4,1:1 --photo both
node gallery/run.ts --out <folder> --fonts android --android-fonts <folder with the phone's font files>
```

Android has no Kai, no round and no Didone face: 楷體 titles are set in Noto Serif there, script titles in Dancing Script.
Look at a design with both sets of fonts.

`test/compose/render.test.ts` draws every template in Chrome and listens to every `fillText`: no text may leave the page,
cover another or be too pale, with the samples, with texts three times too long and with an empty form.

## Adding a design

1. `registry/…`: id (also in the union in `types.ts`), names, slots, `sample` in three languages.
2. The drawing. Cards are 1000 units wide (`cards/kit.ts`), stamps a thousandth of the shorter side (`stamp/common.ts`),
   pages are millimetres (`kit/sheet.ts`, `kit/flow.ts`). Set text with `stack()` (cards), `fit()` (stamps) or `typeFit`
   and `rich` in a box; never `fillText` at a fixed size.
3. Gallery with both font sets, then the tests: they pick the new id up by themselves.
